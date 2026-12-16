// 결제자의 고객 취소 수·훑기 목록(F-06-4 남은 몫 2026-12-04, R-T13 ①, ADR-0422 결정 4, docs/data.md order_cancellation).
// 고객 취소는 reason USER이고 무효(VOIDED)가 아닌 취소다(다른 사유는 세지 않는다). 취소 시각은 order_cancellation.created_at이다.
// - countSince: 결제자의 주문(purchase_order_account_idx) → 취소(order_cancellation_active_key)로 창 (afterMs, uptoMs]를 센다.
// - listSince: 훑기 커서 (created_at, id)보다 뒤이고 created_at ≤ uptoMs인 고객 취소를 (created_at, id) 차례로 limit개(order_cancellation_status_idx).
// purchase-svc 마이그레이션 없이 기존 색인만 쓴다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { AbuseFlagCrossing, UserCancellationCounts } from '../../domain/ports.js';

/**
 * 남용 판정(고객 취소가 창 안에 몇 번인가)의 Drizzle 읽기.
 * 창은 (afterMs, uptoMs]이다: 두 경계가 겹치지 않아 이어진 두 창이 같은 취소를 두 번 세지 않는다.
 * 읽기만 한다(표를 만들지 않고 기존 색인만 쓴다).
 */
export class DrizzleUserCancellationCounts implements UserCancellationCounts {
  constructor(private readonly database: Database) {}

  /** 결제자 계정의 주문에 달린 고객 취소 수(창 안, 무효 제외) */
  async countSince(i: { payerAccountId: string; afterMs: number; uptoMs: number }): Promise<number> {
    const r = await this.database.db.execute(sql`
      select count(*)::int as n
        from purchase_order o
        join order_cancellation c on c.order_id = o.id
       where o.account_id = ${i.payerAccountId}::uuid
         and c.reason = 'USER'
         and c.status <> 'VOIDED'
         and c.created_at > ${new Date(i.afterMs)}::timestamptz
         and c.created_at <= ${new Date(i.uptoMs)}::timestamptz`);
    return Number((r.rows[0] as { n?: number | string } | undefined)?.n ?? 0);
  }

  /**
   * 훑기 커서 (created_at, id)보다 뒤이면서 created_at ≤ uptoMs인 고객 취소를 (created_at, id) 차례로 limit개 준다.
   * 같은 시각의 취소가 여럿이어도 ID로 차례를 가르므로 페이지를 넘겨도 빠지거나 겹치지 않는다.
   */
  async listSince(i: { after: { atMs: number; cancellationId: string } | null; uptoMs: number; limit: number }): Promise<AbuseFlagCrossing[]> {
    const after = i.after === null ? sql`true` : sql`(c.created_at, c.id) > (${new Date(i.after.atMs)}::timestamptz, ${i.after.cancellationId}::uuid)`;
    const r = await this.database.db.execute(sql`
      select c.id, o.account_id, c.created_at
        from order_cancellation c
        join purchase_order o on o.id = c.order_id
       where c.reason = 'USER'
         and c.status <> 'VOIDED'
         and c.created_at <= ${new Date(i.uptoMs)}::timestamptz
         and ${after}
       order by c.created_at, c.id
       limit ${i.limit}`);
    return (r.rows as Array<{ id: string; account_id: string; created_at: Date | string }>).map((row) => ({ cancellationId: row.id, accountId: row.account_id, atMs: new Date(row.created_at).getTime() }));
  }
}
