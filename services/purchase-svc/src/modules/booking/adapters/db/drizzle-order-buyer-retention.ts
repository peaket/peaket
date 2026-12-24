// 예매자 이름·연락처의 분리 보관과 파기(FR-044, ADR-0555, docs/data.md §6, docs/security/data-classification.md '예매자 성명 및 휴대폰 번호').
// - 탈퇴를 마친 계정의 주문은 이름·연락처를 retention.order_buyer로 옮긴다. 정비 일 order-buyer-separate가 날마다 한다.
// - 5년이 지나면 지운다. 정비 일 order-buyer-retention이 정비 시간에 한다. 세는 때는 주문과 마지막 상태 변화 가운데 늦은 때다.
// - 결제·환불·배상이 끝나지 않은 주문은 옮기지도 지우지도 않고, 분쟁·수사 표시(retention.order_hold)가 있으면 지우지 않는다.
// 서비스 역할(purchase_app)로 돈다. 정비 역할에는 이름·연락처를 열지 않는다(db/roles.sql).
import { type Clock, type Database, type DbTransaction, deleteInBatches, eraseAndRecord, type MaintenanceTask, uuidLowerBound } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import type { WithdrawnAccounts } from '../../domain/ports.js';

/** 한 트랜잭션에서 다루는 주문 수 1,000 [가정] */
export const ORDER_BUYER_BATCH = 1_000;
export const ORDER_BUYER_YEARS = 5;
/** 탈퇴 직전의 액세스 토큰으로 늦게 만든 주문까지 보려고 계정을 하루 [가정] 더 둔다 */
const ACCOUNT_KEEP_MS = 24 * 60 * 60_000;

const OPEN_ORDER = sql`(
  o.status in ('CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'AWAITING_DEPOSIT', 'APPROVED', 'UNKNOWN')
  or exists (select 1 from order_cancellation x where x.order_id = o.id and x.status in ('REQUESTED', 'REFUND_PENDING'))
  or exists (select 1 from order_compensation x where x.order_id = o.id and x.status <> 'COMPENSATED')
  or exists (select 1 from approval_refund x where x.order_id = o.id and x.status in ('REQUESTED', 'REFUND_PENDING'))
  or exists (select 1 from event_refund_item x where x.order_id = o.id and x.status not in ('REFUNDED', 'NOT_APPLIED'))
  or exists (select 1 from compensation x where x.order_id = o.id and x.status <> 'PAID'))`;
const HELD = sql`exists (select 1 from retention.order_hold h where h.order_id = o.id)`;
const HAS_BUYER = sql`(o.buyer_name is not null or o.buyer_phone is not null)`;

const idsOf = (r: unknown): string[] => (r as { rows: { id: string }[] }).rows.map((x) => x.id);

export class DrizzleOrderBuyerRetention implements WithdrawnAccounts {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** 탈퇴 참여자가 끝(DONE)을 답하기 전에 부른다. 두 번 불러도 처음 시각을 둔다 */
  async add(accountId: string): Promise<void> {
    await this.database.db.execute(sql`insert into retention.withdrawn_account (account_id, withdrawn_at) values (${accountId}::uuid, ${this.#at()}::timestamptz) on conflict do nothing`);
  }

  /** 탈퇴 회원의 주문 한 묶음을 옮기고 옮긴 수를 돌려준다 */
  separateBatch(limit: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      const found = idsOf(
        await tx.execute(sql`
          select o.id::text as id from purchase_order o
          where (o.account_id in (select account_id from retention.withdrawn_account)
              or o.account_id in (select m.absorbed_account_id from merged_account m join retention.withdrawn_account w on w.account_id = m.representative_account_id))
            and ${HAS_BUYER} and not ${OPEN_ORDER}
          order by o.id limit ${limit}`),
      );
      const ids = await this.#lock(tx, found, sql`${HAS_BUYER} and not ${OPEN_ORDER}`);
      if (ids.length > 0) await eraseAndRecord(tx, this.clock, { service: 'purchase-svc', target: 'order-buyer-separate', basis: 'WITHDRAWAL', refs: ids, erasedAt: this.clock.now() });
      return ids.length;
    });
  }

  /** 옮길 것이 남지 않은 계정을 목록에서 뺀다 */
  async forgetSeparated(): Promise<number> {
    const r = await this.database.db.execute(sql`
      delete from retention.withdrawn_account w
      where w.withdrawn_at < ${this.#at(ACCOUNT_KEEP_MS)}::timestamptz
        and not exists (
          select 1 from purchase_order o
          where ${HAS_BUYER} and (o.account_id = w.account_id or o.account_id in (select m.absorbed_account_id from merged_account m where m.representative_account_id = w.account_id)))`);
    return r.rowCount ?? 0;
  }

  /** 기한이 지난 주문 한 묶음의 이름·연락처를 지우고 지운 주문 수를 돌려준다 */
  purgeBatch(limit: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      const ids = await this.#lock(tx, await this.#dueIds(tx, limit), this.#due());
      if (ids.length > 0) await eraseAndRecord(tx, this.clock, { service: 'purchase-svc', target: 'order-buyer', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: this.clock.now() });
      return ids.length;
    });
  }

  /** 주문 ID가 시간순이라 5년 앞의 ID까지만 훑는다. 옮긴 주문은 보존 표의 지울 시각으로 찾는다 */
  async #dueIds(tx: DbTransaction, limit: number): Promise<string[]> {
    const boundary = new Date(this.clock.now());
    boundary.setUTCFullYear(boundary.getUTCFullYear() - ORDER_BUYER_YEARS);
    // 2월 29일처럼 달력이 어긋나는 날을 놓치지 않게 이틀 넉넉히 훑고, 날짜는 아래 조건이 정한다
    const before = uuidLowerBound(boundary.getTime() + 2 * 24 * 60 * 60_000);
    return idsOf(
      await tx.execute(sql`
        (select o.id::text as id from purchase_order o where o.id < ${before}::uuid and ${HAS_BUYER} and ${this.#due()} order by o.id limit ${limit})
        union
        (select o.id::text as id from retention.order_buyer r join purchase_order o on o.id = r.order_id
          where r.delete_at <= ${this.#at()}::timestamptz and ${this.#due()} order by r.delete_at limit ${limit})
        limit ${limit}`),
    );
  }

  /** 잠근 뒤 조건을 다시 본다: 고르는 사이에 표시가 붙거나 환불이 시작된 주문은 지우지 않는다 */
  async #lock(tx: DbTransaction, ids: string[], still: SQL): Promise<string[]> {
    if (ids.length === 0) return [];
    const locked = idsOf(await tx.execute(sql`select o.id::text as id from purchase_order o where o.id = any(${sql.param(ids)}::uuid[]) for update of o skip locked`));
    if (locked.length === 0) return [];
    return idsOf(await tx.execute(sql`select o.id::text as id from purchase_order o where o.id = any(${sql.param(locked)}::uuid[]) and ${still}`));
  }

  #due(): SQL {
    const now = sql`${this.#at()}::timestamptz`;
    const passed = (at: ReturnType<typeof sql>) => sql`(${at} at time zone 'UTC' + make_interval(years => ${ORDER_BUYER_YEARS}::int)) at time zone 'UTC' <= ${now}`;
    return sql`(${passed(sql`o.created_at`)}
      and not exists (select 1 from order_event e where e.order_id = o.id and not ${passed(sql`e.occurred_at`)})
      and not ${OPEN_ORDER} and not ${HELD})`;
  }

  #at(agoMs = 0): string {
    return new Date(this.clock.now() - agoMs).toISOString();
  }
}

export function orderBuyerRetentionTasks(database: Database, clock: Clock): MaintenanceTask[] {
  const store = new DrizzleOrderBuyerRetention(database, clock);
  const batches = (run: (limit: number) => Promise<number>, o: { signal?: AbortSignal; ignoreWindow?: boolean }) => deleteInBatches(clock, run, { batchSize: ORDER_BUYER_BATCH, ...o });
  return [
    {
      name: 'order-buyer-separate',
      when: 'daily',
      run: async (signal) => {
        const moved = await batches((n) => store.separateBatch(n), { ...(signal ? { signal } : {}), ignoreWindow: true });
        return { ...moved, forgotten: moved.stopped === 'done' ? await store.forgetSeparated() : 0 };
      },
    },
    {
      name: 'order-buyer-retention',
      when: 'window',
      run: async (signal) => {
        const r = await batches((n) => store.purgeBatch(n), signal ? { signal } : {});
        if (r.stopped === 'window') throw new Error(`정비 시간이 끝나 예매자 정보 지우기를 멈췄다(지운 주문 ${r.deleted}건). 다음에 이어 한다`);
        return r;
      },
    },
  ];
}
