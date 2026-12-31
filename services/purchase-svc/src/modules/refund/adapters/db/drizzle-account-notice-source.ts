// 계좌 입력 요청 훑기의 Drizzle 원천(F-07-15 I-02, purchase 0039, 정본 docs/features/notify.md).
// 읽는 표를 kind로 가른다: REFUND는 환급 대기 취소(order_cancellation), COMPENSATION은 배상(compensation).
// 계좌 대기 취소와 배상 대기 행을 읽고, count+1·next_at과 Outbox를 한 트랜잭션에 쓴다.
// claim의 조건(count = 읽을 때 값)이 두 파드의 동시 발송을 막는다: 진 쪽은 0행을 받고 보내지 않는다.
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { DATABASE, type Clock, type Database, writeOutbox } from '@peaket/platform';
import { orderCancellation, purchaseOrder } from '../../../booking/index.js';
import type { AccountNoticeRow, AccountNoticeSource } from '../../domain/account-request.js';
import type { EventRefundOutboxMessage } from '../../domain/event-refund-ports.js';
import { compensation } from './schema.js';

export class DrizzleAccountNoticeSource implements AccountNoticeSource {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    /** 어느 표를 읽고 쓸지: REFUND는 환급 대기 취소, COMPENSATION은 배상 */
    private readonly kind: 'REFUND' | 'COMPENSATION',
  ) {}

  /**
   * 보낼 시각(next_at)이 지난 행을 limit개까지 준다.
   * REFUND는 계좌 요구 표시가 있고 아직 환급 대기(REFUND_PENDING)이며 실패 표시가 없는 취소만 본다(실패한 건은 CS가 맡는다).
   * 배상은 계좌 대기(ACCOUNT_PENDING) 행만 본다.
   * 시각 칸은 DB의 timestamptz를 epoch ms로 바꿔 넘긴다(부르는 쪽이 날짜를 다루지 않게).
   */
  async listDue(nowMs: number, limit: number): Promise<readonly AccountNoticeRow[]> {
    const now = new Date(nowMs);
    if (this.kind === 'REFUND') {
      const rows = await this.database.db
        .select({
          id: orderCancellation.id,
          orderId: orderCancellation.orderId,
          eventId: purchaseOrder.eventId,
          accountId: purchaseOrder.accountId,
          amount: orderCancellation.refundAmount,
          requiredAtMs: sql<Date>`${orderCancellation.refundAccountRequiredAt}`,
          sentCount: orderCancellation.refundAccountNoticeCount,
          nextAtMs: orderCancellation.refundAccountNoticeNextAt,
        })
        .from(orderCancellation)
        .innerJoin(purchaseOrder, eq(purchaseOrder.id, orderCancellation.orderId))
        .where(
          and(
            eq(orderCancellation.status, 'REFUND_PENDING'),
            isNull(orderCancellation.refundFailedAt),
            sql`${orderCancellation.refundAccountRequiredAt} is not null`,
            // 보낼 시각이 빈 줄은 예전 회차 취소가 남긴 것이다. 아직 한 번도 묻지 않았으므로 지금 보낸다
            or(lte(orderCancellation.refundAccountNoticeNextAt, now), isNull(orderCancellation.refundAccountNoticeNextAt)),
          ),
        )
        .limit(limit);
      return rows.map((r) => {
        const { nextAtMs, ...rest } = r;
        return { ...rest, requiredAtMs: new Date(r.requiredAtMs).getTime(), ...(nextAtMs ? { nextAtMs: new Date(nextAtMs).getTime() } : {}) };
      });
    }
    const rows = await this.database.db
      .select({
        id: compensation.id,
        orderId: compensation.orderId,
        eventId: compensation.eventId,
        accountId: compensation.accountId,
        amount: compensation.amount,
        requiredAtMs: sql<Date>`${compensation.createdAt}`,
        sentCount: compensation.accountNoticeCount,
        nextAtMs: compensation.accountNoticeNextAt,
      })
      .from(compensation)
      .where(and(eq(compensation.status, 'ACCOUNT_PENDING'), lte(compensation.accountNoticeNextAt, now)))
      .limit(limit);
    return rows.flatMap(({ nextAtMs, accountId, ...rest }) =>
      // 매표소 표의 배상은 구매자 계정이 없어 알릴 곳이 없다(ADR-0691). 보낼 시각도 비어 있어 여기까지 오지 않는다
      accountId === null ? [] : [{ ...rest, accountId, requiredAtMs: new Date(rest.requiredAtMs).getTime(), ...(nextAtMs ? { nextAtMs: new Date(nextAtMs).getTime() } : {}) }],
    );
  }

  /**
   * 한 행을 선점하고 알림 Outbox 한 건을 같은 트랜잭션에 넣는다.
   * count가 읽을 때와 같을 때만 쓰므로 다른 파드가 먼저 보냈으면 0행이고 false다.
   * 다음 발송 시각도 함께 옮겨 같은 행을 매 훑기마다 다시 보내지 않는다.
   * Outbox 쓰기가 실패하면 선점도 함께 롤백된다(보냈다고 표시하지 않는다).
   */
  async claim(i: { id: string; expectedCount: number; nextAtMs: number; outbox: EventRefundOutboxMessage; nowMs: number }): Promise<boolean> {
    const nextAt = new Date(i.nextAtMs);
    return this.database.transaction(async (tx) => {
      if (this.kind === 'REFUND') {
        const rows = await tx
          .update(orderCancellation)
          .set({ refundAccountNoticeCount: sql`${orderCancellation.refundAccountNoticeCount} + 1`, refundAccountNoticeNextAt: nextAt })
          .where(
            and(
              eq(orderCancellation.id, i.id),
              eq(orderCancellation.refundAccountNoticeCount, i.expectedCount),
              eq(orderCancellation.status, 'REFUND_PENDING'),
              sql`${orderCancellation.refundAccountRequiredAt} is not null`,
            ),
          )
          .returning({ id: orderCancellation.id });
        if (rows.length === 0) return false;
      } else {
        const rows = await tx
          .update(compensation)
          .set({ accountNoticeCount: sql`${compensation.accountNoticeCount} + 1`, accountNoticeNextAt: nextAt })
          .where(and(eq(compensation.id, i.id), eq(compensation.accountNoticeCount, i.expectedCount), eq(compensation.status, 'ACCOUNT_PENDING')))
          .returning({ id: compensation.id });
        if (rows.length === 0) return false;
      }
      await writeOutbox(tx, this.clock, [{ topic: i.outbox.topic, key: i.outbox.key, payload: i.outbox.payload }]);
      return true;
    });
  }
}
