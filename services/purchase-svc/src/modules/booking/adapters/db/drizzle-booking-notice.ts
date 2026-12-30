// F-06-8 notice-view 어댑터: purchase DB에서 예매번호·주문 상태·알림 허용 여부·번호·회차·등급 ID를 읽는다.
// 응답의 phoneE164는 내부 HTTP에만 있고 알림 작업·기록·로그에는 넣지 않는다(notify §4.9.1).
import type { Database } from '@peaket/platform';
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { sql } from 'drizzle-orm';
import { noticeAllowedOf, type OrderStatus } from '../../domain/order.js';
import type { BookingNoticeReader, BookingNoticeView, OrderCancellationCause, OrderCancellationView } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface NoticeRow {
  booking_no: string | null;
  status: string;
  event_id: string;
  buyer_phone: string | null;
  refund_fees: RefundFeeBand[] | null;
  order_cancellation_active: boolean;
  event_cancellation_approval_pending: boolean;
}

const CAUSE: Record<string, OrderCancellationCause> = { EVENT_CANCELLED: 'EVENT_CANCELLATION', EVENT_POSTPONED: 'EVENT_POSTPONEMENT', EXCEPTION: 'OPERATOR', FRAUD: 'OPERATOR' };

export class DrizzleBookingNoticeReader implements BookingNoticeReader {
  constructor(private readonly db: Database) {}

  /** 주문 하나의 알림 판단에 필요한 값을 읽는다. 주문 ID가 소문자 UUID가 아니거나 행이 없으면 undefined다 */
  async get(orderId: string): Promise<BookingNoticeView | undefined> {
    if (!UUID.test(orderId)) return undefined;
    const head = await this.db.db.execute(sql`
      select o.booking_no, o.status, o.event_id, o.buyer_phone, o.refund_fees,
        exists(
          select 1 from order_cancellation c
          where c.order_id = o.id and c.status in ('REQUESTED', 'REFUND_PENDING')
        ) as order_cancellation_active,
        exists(
          select 1 from event_cancellation_request r
          where r.event_id = o.event_id and r.status not in ('COMPLETED', 'REJECTED')
        ) as event_cancellation_approval_pending
      from purchase_order o
      where o.id = ${orderId}::uuid`);
    const row = (head as unknown as { rows: NoticeRow[] }).rows[0];
    if (!row) return undefined;
    const items = await this.db.db.execute(sql`select distinct tier from order_item where order_id = ${orderId}::uuid order by tier`);
    const tierIds = (items as unknown as { rows: { tier: string }[] }).rows.map((r) => r.tier);
    return {
      bookingNo: row.booking_no,
      status: row.status as OrderStatus,
      noticeAllowed: noticeAllowedOf({
        status: row.status as OrderStatus,
        orderCancellationActive: row.order_cancellation_active,
        eventCancellationApprovalPending: row.event_cancellation_approval_pending,
      }),
      phoneE164: row.buyer_phone,
      eventId: row.event_id,
      tierIds,
      refundFees: row.refund_fees ?? [],
    };
  }

  /** 표를 취소하지 않는 재량 면제 행과, 아직 입장 기록을 확인하는 중(REQUESTED)이거나 무효가 된 취소는 뺀다 */
  async cancellations(orderId: string): Promise<readonly OrderCancellationView[] | undefined> {
    if (!UUID.test(orderId)) return undefined;
    const r = await this.db.db.execute(sql`
      select c.id, c.refund_amount, c.reason, c.created_at
        from purchase_order o
        left join order_cancellation c
          on c.order_id = o.id and c.status in ('REFUND_PENDING', 'REFUNDED') and c.approval_kind is distinct from 'DISCRETIONARY_WAIVER'
       where o.id = ${orderId}::uuid
       order by c.created_at, c.id`);
    const rows = (r as unknown as { rows: { id: string | null; refund_amount: number | string; reason: string; created_at: Date | string }[] }).rows;
    if (rows.length === 0) return undefined;
    return rows
      .filter((x) => x.id !== null)
      .map((x) => ({ cancellationId: x.id!, refundAmount: Number(x.refund_amount), cause: CAUSE[x.reason] ?? 'FAN', cancelledAt: new Date(x.created_at).toISOString() }));
  }
}
