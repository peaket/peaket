// 계정 병합 확인의 purchase DB 읽기(I-T31). seat_hold·purchase_order를 읽기만 한다. 질의와 인덱스는 docs/data.md §5.1 '계정 병합 확인' 줄.
// - heldHolds·sessionCandidates: 홀드 원장의 계정 인덱스 seat_hold_account_held_idx (account_id, held_at)(마이그레이션 0049)를 파티션마다 탄다.
//   회차 조건이 없어 파티션 가지치기는 없다. 만료·연장 여유는 SQL에 두지 않는다(도메인 mergeBlocksOf 몫).
// - pendingOrders·visibleOrderCount: purchase_order_account_idx (account_id, id)(0028). 상태 목록은 도메인 규칙에서 만든다.
// 읽기마다 짧은 읽기 전용 트랜잭션 하나에 문장 시간 한도를 건다(기본 400ms [가정], 탈퇴 참여자와 같은 꼴). 부르는 쪽이 차례로 부르므로 연결은 한 번에 하나다.
import type { Database } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import { type AccountMergeReads, MERGE_PAYMENT_PENDING_STATUSES, MERGE_SOLD_STATUSES, type MergeHeldHold, type MergePendingOrder, type MergeSessionCandidate } from '../../domain/account-merge.js';
import { ORDER_STATUSES } from '../../domain/order.js';
import { historyVisible } from '../../domain/order-history.js';

export interface DrizzleAccountMergeReadsOptions {
  database: Database;
  /** 읽기 한 문장의 시간 한도(ms). 기본 400 [가정] */
  statementTimeoutMs?: number;
}

const DEFAULT_STATEMENT_TIMEOUT_MS = 400;
const PENDING = [...MERGE_PAYMENT_PENDING_STATUSES];
const SOLD = [...MERGE_SOLD_STATUSES];
const VISIBLE = ORDER_STATUSES.filter(historyVisible);

const at = (v: Date | string): number => new Date(v).getTime();

export class DrizzleAccountMergeReads implements AccountMergeReads {
  readonly #database: Database;
  readonly #statementTimeoutMs: number;

  constructor(o: DrizzleAccountMergeReadsOptions) {
    this.#database = o.database;
    this.#statementTimeoutMs = o.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS;
  }

  async heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]> {
    if (i.accountIds.length === 0) return [];
    const rows = await this.#read<{ account_id: string; event_id: string; latest: Date | string }>(sql`
      select account_id, event_id, max(expires_at) as latest from seat_hold h
       where account_id = any(${sql.param([...i.accountIds])}::uuid[]) and held_at > ${new Date(i.sinceMs).toISOString()}::timestamptz
         and status = 'HELD' and kind = 'FAN'
         and not exists (select 1 from purchase_order o where o.hold_id = h.hold_id and o.status = any(${sql.param(SOLD)}::text[]))
       group by account_id, event_id order by account_id, event_id`);
    return rows.map((r) => ({ accountId: r.account_id, eventId: r.event_id, latestExpiresAtMs: at(r.latest) }));
  }

  async sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]> {
    if (i.accountIds.length === 0) return [];
    const rows = await this.#read<{ account_id: string; event_id: string; purchase_session_id: string }>(sql`
      select distinct account_id, event_id, purchase_session_id from seat_hold
       where account_id = any(${sql.param([...i.accountIds])}::uuid[]) and held_at > ${new Date(i.sinceMs).toISOString()}::timestamptz
         and kind = 'FAN' and purchase_session_id is not null`);
    return rows.map((r) => ({ accountId: r.account_id, eventId: r.event_id, sessionId: r.purchase_session_id }));
  }

  async pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]> {
    const rows = await this.#read<{ id: string }>(sql`
      select id from purchase_order
       where account_id = ${i.accountId}::uuid and status = any(${sql.param(PENDING)}::text[])
       order by id limit ${i.limit}`);
    return rows.map((r) => ({ accountId: i.accountId, orderId: r.id }));
  }

  async visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number> {
    if (i.accountIds.length === 0) return 0;
    const rows = await this.#read<{ n: number | string }>(sql`
      select count(*) as n from purchase_order
       where account_id = any(${sql.param([...i.accountIds])}::uuid[]) and status = any(${sql.param(VISIBLE)}::text[])`);
    return Number(rows[0]?.n ?? 0);
  }

  /** 짧은 읽기 전용 트랜잭션 하나에서 한 문장을 돌린다 */
  async #read<T>(query: SQL): Promise<T[]> {
    return this.#database.transaction(async (tx) => (await tx.execute(query)).rows as unknown as T[], {
      isolationLevel: 'read committed',
      accessMode: 'read only',
      statementTimeoutMs: this.#statementTimeoutMs,
    });
  }
}
