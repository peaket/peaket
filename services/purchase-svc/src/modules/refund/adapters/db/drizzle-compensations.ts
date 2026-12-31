// 배상 행의 purchase DB 어댑터(BAT-425 GAT-130 잔여, ADR-0317, purchase 0030, docs/data.md compensation).
// 목록·상세는 그 주문의 결제자(purchase_order.account_id)가 같은 건만 준다. 같은 목록에서 남의 건과 없는 건은 둘 다 없다(404).
// 계좌는 끝 4자리만 저장하고(계좌번호 원문은 받지 않는다, POL-014), 송금 결과는 ACCOUNT_PENDING일 때만 쓴다.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database, type DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { DrizzleOrderStore } from '../../../booking/index.js';
import type { CompensationPage, CompensationRecord, CompensationStatus, CompensationView } from '../../domain/compensation.js';
import type { CompensationRefreshStore, CompensationStore } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 목록 커서는 (만든 시각, ID)를 base64url로 감춘 값이다(guidelines §3). 해석할 수 없으면 처음부터 준다 */
const cursorOf = (createdAtMs: number, id: string): string => Buffer.from(`${createdAtMs}:${id}`, 'utf8').toString('base64url');
const afterOf = (cursor: string | undefined): { readonly createdAtMs: number; readonly id: string } | undefined => {
  if (cursor === undefined || cursor === '') return undefined;
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const at = text.indexOf(':');
  const createdAtMs = Number(text.slice(0, at));
  const id = text.slice(at + 1);
  if (at <= 0 || !Number.isSafeInteger(createdAtMs) || !UUID.test(id)) return undefined;
  return { createdAtMs, id };
};

interface Row {
  readonly id: string;
  readonly event_cancellation_request_id: string;
  readonly order_id: string;
  readonly event_id: string;
  readonly account_id: string | null;
  readonly promoter_id: string | null;
  readonly base_amount: number | string;
  readonly amount: number | string;
  readonly status: string;
  readonly account_last4: string | null;
  readonly transfer_id: string | null;
  readonly receivable_id: string | null;
  readonly failure_reason: string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly fault: string | null;
}

/** 원시 SQL(`select c.*`)은 드라이버에 따라 timestamptz를 글로 준다. Drizzle 열 매핑과 같은 Date로 맞춘다 */
const atOf = (v: Date | string): Date => (v instanceof Date ? v : new Date(v));

const recordOf = (r: Row): CompensationRecord => ({
  compensationId: r.id,
  eventCancellationRequestId: r.event_cancellation_request_id,
  orderId: r.order_id,
  eventId: r.event_id,
  ...(r.account_id !== null ? { accountId: r.account_id } : {}),
  ...(r.promoter_id !== null ? { promoterId: r.promoter_id } : {}),
  baseAmount: Number(r.base_amount),
  amount: Number(r.amount),
  status: r.status as CompensationStatus,
  ...(r.account_last4 !== null ? { accountLast4: r.account_last4 } : {}),
  ...(r.transfer_id !== null ? { transferId: r.transfer_id } : {}),
  ...(r.receivable_id !== null ? { receivableId: r.receivable_id } : {}),
  ...(r.failure_reason !== null ? { failureReason: r.failure_reason } : {}),
  createdAtMs: atOf(r.created_at).getTime(),
  updatedAtMs: atOf(r.updated_at).getTime(),
});

const viewOf = (r: Row): CompensationView => ({
  compensationId: r.id,
  orderId: r.order_id,
  amount: Number(r.amount),
  status: r.status as CompensationStatus,
  ...(r.account_last4 !== null ? { accountLast4: r.account_last4 } : {}),
  eventId: r.event_id,
  ...(r.fault === 'ORGANIZER' || r.fault === 'CONTENT_CHANGE' ? { reason: r.fault } : {}),
  createdAt: atOf(r.created_at).toISOString(),
});

@Injectable()
export class DrizzleCompensations implements CompensationStore, CompensationRefreshStore {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    /** 송금 결과를 같은 트랜잭션에서 팬에게 알리는 길(trade.orders). 없으면 알리지 않는다 */
    private readonly orders?: Pick<DrizzleOrderStore, 'announce'>,
  ) {}

  async list(accountId: string, q: { readonly cursor?: string; readonly limit?: number } = {}): Promise<CompensationPage> {
    if (!UUID.test(accountId)) return { items: [], nextCursor: null };
    const limit = Math.min(100, Math.max(1, Math.floor(q.limit ?? 20)));
    const after = afterOf(q.cursor);
    const rows = await this.database.db.execute(sql`
      select c.*, r.fault
        from compensation c
        join purchase_order o on o.id = c.order_id
        left join event_cancellation_request r on r.id = c.event_cancellation_request_id
       where o.account_id = ${accountId}::uuid
         ${after ? sql`and (c.created_at, c.id) < (${new Date(after.createdAtMs)}::timestamptz, ${after.id}::uuid)` : sql``}
       order by c.created_at desc, c.id desc
       limit ${limit + 1}`);
    const all = rows.rows as unknown as Row[];
    const page = all.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(viewOf), nextCursor: all.length > limit && last ? cursorOf(atOf(last.created_at).getTime(), last.id) : null };
  }

  async get(accountId: string, compensationId: string): Promise<CompensationView | undefined> {
    const row = await this.#find(accountId, compensationId);
    return row === undefined ? undefined : viewOf(row);
  }

  async findForAccount(accountId: string, compensationId: string): Promise<CompensationRecord | undefined> {
    const row = await this.#find(accountId, compensationId);
    return row === undefined ? undefined : recordOf(row);
  }

  async saveTransfer(q: {
    readonly compensationId: string;
    readonly status: Exclude<CompensationStatus, 'ACCOUNT_PENDING'>;
    readonly accountLast4: string;
    readonly transferId?: string;
    readonly receivableId?: string;
    readonly failureReason?: string;
    readonly nowMs: number;
  }): Promise<CompensationRecord | undefined> {
    const saved = await this.database.transaction(async (tx) => {
      const updated = await tx.execute(sql`
      update compensation
         set status = ${q.status},
             account_last4 = ${q.accountLast4},
             transfer_id = ${q.transferId ?? null},
             receivable_id = ${q.receivableId ?? null},
             failure_reason = ${q.failureReason ?? null},
             updated_at = ${new Date(q.nowMs)}::timestamptz
       where id = ${q.compensationId}::uuid and status = 'ACCOUNT_PENDING'
       returning *`);
      const row = updated.rows[0] as unknown as Row | undefined;
      // 바로 실패한 송금은 화면이 그 자리에서 알리므로 끝난 송금만 알린다
      if (row && q.status === 'PAID') await this.#announce(tx, row, 'COMPENSATION_PAID', q.nowMs);
      return row;
    });
    const row = saved ?? (await this.database.db.execute(sql`select * from compensation where id = ${q.compensationId}::uuid`)).rows[0];
    return row === undefined ? undefined : recordOf(row as unknown as Row);
  }

  /** 송금 결과 확정 바퀴(F-07-8 I-06): REQUESTED이고 송금 ID가 있는 행(오래된 차례, 부분 인덱스 compensation_requested_idx) */
  async listRequested(limit: number): Promise<readonly CompensationRecord[]> {
    const rows = await this.database.db.execute(sql`
      select c.*, null as fault from compensation c
       where c.status = 'REQUESTED' and c.transfer_id is not null
       order by c.updated_at, c.id
       limit ${Math.max(1, Math.floor(limit))}`);
    return (rows.rows as unknown as Row[]).map(recordOf);
  }

  /** REQUESTED 행만 PAID·FAILED로 쓴다(조건부 갱신). 겹친 두 바퀴·늦게 온 계좌 입력 답은 한 쪽만 쓴다 */
  async settleRequested(compensationId: string, q: { readonly status: 'PAID' | 'FAILED'; readonly receivableId?: string; readonly failureReason?: string; readonly nowMs: number }): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx.execute(sql`
      update compensation
         set status = ${q.status},
             receivable_id = ${q.status === 'PAID' ? (q.receivableId ?? null) : null}::uuid,
             failure_reason = ${q.status === 'FAILED' ? (q.failureReason ?? null) : null},
             updated_at = ${new Date(q.nowMs)}::timestamptz
       where id = ${compensationId}::uuid and status = 'REQUESTED'
       returning *`);
      const row = updated.rows[0] as unknown as Row | undefined;
      if (!row) return false;
      await this.#announce(tx, row, q.status === 'PAID' ? 'COMPENSATION_PAID' : 'COMPENSATION_FAILED', q.nowMs);
      return true;
    });
  }

  async #announce(tx: DbTransaction, row: Row, type: 'COMPENSATION_PAID' | 'COMPENSATION_FAILED', nowMs: number): Promise<void> {
    // 종이 표의 배상은 구매자 계정이 없고 order_id가 매표소 판매 번호라 알릴 주문이 없다(ADR-0691)
    if (row.account_id === null) return;
    await this.orders?.announce(tx, { orderId: row.order_id, subjectId: row.id, notice: { type, compensationAmount: Number(row.amount) }, nowMs });
  }

  async #find(accountId: string, compensationId: string): Promise<Row | undefined> {
    if (!UUID.test(accountId) || !UUID.test(compensationId)) return undefined;
    const rows = await this.database.db.execute(sql`
      select c.*, r.fault
        from compensation c
        join purchase_order o on o.id = c.order_id
        left join event_cancellation_request r on r.id = c.event_cancellation_request_id
       where c.id = ${compensationId}::uuid and o.account_id = ${accountId}::uuid
       limit 1`);
    return rows.rows[0] as unknown as Row | undefined;
  }
}
