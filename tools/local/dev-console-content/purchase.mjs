// purchase DB: 주문·항목·상태 이력·판매 좌석·취소, 회차 취소의 일괄 환불 작업.
// 배경 작업:
// - 주문은 끝난 상태로만 둔다. 저장 작업(order_saga_job)·발권 작업·결제 시도에는 쓰지 않는다.
// - 환급을 기다리는 취소는 다음 시도를 비우고 CS 건을 연 것으로 둬 재시도 반복이 집지 않는다.
// - 일괄 환불의 남은 항목은 다음 시도를 1년 뒤로, 정산 알림은 보낸 것으로 둬 실행기가 결제사를 부르지 않는다.
import { DAY, HOUR, MIN, iso, json, table, uid } from './lib.mjs';

const YEAR = 365 * DAY;
/** 회차 취소 요청. ops의 event_cancellation_request와 같은 ID를 쓴다 */
export const cancellationRequestId = (event) => uid('event-cancellation', event.key);
export const cancellationIdOf = (item) => uid('ticket-cancellation', item.ticketId);
export const pgOf = (event) => (event.n % 2 === 0 ? 'PORTONE' : 'TOSS');
const JOB = Object.freeze({ RUNNING: 'RUNNING', COMPLETED: 'COMPLETED', REFUND_WINDOW: 'REFUND_WINDOW' });

/** CS 처리함의 환급 실패·환불 계좌 대기·이상 표시 건이 가리키는 취소(주문 열쇠, 몇째 표) */
export const STUCK_CANCELLATIONS = Object.freeze([
  { key: 'refund-failed', order: 'byeolmuri-fest-6', line: 1, status: 'REFUND_PENDING', failed: true },
  { key: 'account-wait', order: 'byeolmuri-fest-8', line: 1, status: 'REFUND_PENDING', account: true },
  { key: 'entry-flag', order: 'dalmuri-12', line: 1, status: 'REQUESTED', entry: true },
]);

const PATH = Object.freeze({
  CONFIRMED: ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'APPROVED', 'CONFIRMED'],
  PARTIALLY_REFUNDED: ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'APPROVED', 'CONFIRMED', 'PARTIALLY_REFUNDED'],
  REFUNDED: ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'APPROVED', 'CONFIRMED', 'REFUNDED'],
  EXPIRED: ['CREATED', 'EXPIRED'],
  FAILED: ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'FAILED'],
});
const refundedAt = (w, o) => Math.min(w.now - 2 * HOUR, Math.max(o.createdAt + 6 * HOUR, o.event.cancellation === 'RUNNING' || o.event.cancellation === 'COMPLETED' ? w.now - (o.event.cancellation === 'RUNNING' ? 5 : 12) * DAY : o.createdAt + 2 * DAY));

/** 취소한 표마다 한 줄. 회차 취소로 환불한 표는 요청 ID를 단다 */
export function cancellationsOf(w) {
  const normal = w.orders.flatMap((o) =>
    o.items.filter((x) => x.cancelled).map((x) => {
      const byEvent = o.event.cancellation === 'RUNNING' || o.event.cancellation === 'COMPLETED';
      const at = refundedAt(w, o);
      const deduction = byEvent ? 0 : Math.round(x.price * 0.1);
      return { order: o, item: x, at, byEvent, status: 'REFUNDED', deduction, refund: x.price - deduction, bp: byEvent ? 0 : 1000 };
    }),
  );
  const stuck = STUCK_CANCELLATIONS.map((s) => {
    const o = w.orders.find((x) => x.key === s.order);
    const x = o.items[s.line - 1];
    return { order: o, item: x, at: s.entry ? o.event.startsAt - 30 * HOUR : w.now - 30 * HOUR, byEvent: false, status: s.status, deduction: Math.round(x.price * 0.1), refund: x.price - Math.round(x.price * 0.1), bp: 1000, stuck: s };
  });
  return [...normal, ...stuck];
}

export function purchaseTables(w) {
  const orders = w.orders.map((o) => ({
    id: o.id, account_id: o.fan.id, event_id: o.event.id, status: o.status, amount: o.amount, event_seq: PATH[o.status].length, payment_event_seq: o.sold ? 1 : 0, buyer_name: o.fan.name, buyer_phone: `+82${o.fan.phone.slice(1)}`,
    idempotency_key: uid('order-key', o.key), consent_version: '2026-10-30', seat_assignment: 'PICK', created_at: iso(o.createdAt), hold_id: uid('hold', o.key), purchase_session_id: uid('purchase-session', o.key), seat_gen: 1,
    failure_reason: o.status === 'EXPIRED' ? 'PAYMENT_TIMEOUT' : o.status === 'FAILED' ? 'CARD_DECLINED' : null, booking_no: o.sold ? o.bookingNo : null,
  }));
  const items = w.orders.flatMap((o) => o.items.map((x) => ({ order_id: o.id, line_no: x.line, seat_id: x.seatId, tier: x.tier, section_id: x.section, unit_price: x.price, ticket_id: o.sold ? x.ticketId : null })));
  const history = w.orders.flatMap((o) => {
    const path = PATH[o.status];
    return path.map((to, i) => ({ order_id: o.id, seq: i + 1, from_status: i === 0 ? null : path[i - 1], to_status: to, cause: `T${i + 1}`, actor: i === 0 ? 'fan' : 'system', occurred_at: iso(to.endsWith('REFUNDED') ? refundedAt(w, o) : o.createdAt + i * 8_000) }));
  });
  const seatSales = w.orders.filter((o) => o.sold).flatMap((o) => o.items.map((x) => ({ event_id: o.event.id, seat_id: x.seatId, order_id: o.id, account_id: o.fan.id, status: x.cancelled ? 'RETURNED' : 'SOLD', reserved_at: iso(o.createdAt + 24_000) })));
  const cancellations = cancellationsOf(w).map((c) => {
    const daysBefore = Math.max(0, Math.floor((c.order.event.startsAt - c.at) / DAY));
    return {
      id: cancellationIdOf(c.item), order_id: c.order.id, ticket_id: c.item.ticketId, event_cancellation_request_id: c.byEvent ? cancellationRequestId(c.order.event) : null, reason: c.byEvent ? 'EVENT_CANCELLED' : 'USER', days_before: daysBefore,
      within_24h: false, deduction_bp: c.bp, deduction_amount: c.deduction, refund_amount: c.refund, status: c.status, created_at: iso(c.at), status_changed_at: iso(c.at + (c.status === 'REFUNDED' ? 40_000 : 0)),
      refund_attempts: c.stuck?.failed ? 5 : c.status === 'REFUNDED' ? 1 : 0,
      refund_failed_at: c.stuck?.failed ? iso(c.at + 9 * HOUR) : null, refund_failed_opened_at: c.stuck?.failed ? iso(c.at + 9 * HOUR + MIN) : null, refund_last_error: c.stuck?.failed ? 'PG_REJECTED' : null,
      refund_account_required_at: c.stuck?.account ? iso(c.at + 5 * MIN) : null, refund_account_case_opened_at: c.stuck?.account ? iso(c.at + 6 * MIN) : null, refund_account_notice_count: c.stuck?.account ? 1 : 0,
      refund_account_notice_next_at: c.stuck?.account ? iso(w.now + YEAR) : null, entry_recorded_at: c.stuck?.entry ? iso(c.order.event.startsAt - 20 * MIN) : null, entry_flag_opened_at: c.stuck?.entry ? iso(c.order.event.startsAt - 19 * MIN) : null,
    };
  });

  const jobs = w.events.filter((e) => JOB[e.cancellation]);
  const itemsOf = (e) => w.orders.filter((o) => o.event === e && o.sold).flatMap((o) => o.items.map((x) => ({ o, x })));
  const requests = jobs.map((e) => {
    const all = itemsOf(e);
    const done = all.filter(({ x }) => x.cancelled).length;
    const orderIds = new Set(all.map(({ o }) => o.id));
    const started = w.now - (e.cancellation === 'RUNNING' ? 5 : e.cancellation === 'COMPLETED' ? 12 : 6) * DAY;
    const postpone = e.cancellation === 'REFUND_WINDOW';
    return {
      id: cancellationRequestId(e), event_id: e.id, kind: postpone ? 'POSTPONE' : 'CANCEL', status: JOB[e.cancellation], fault: postpone ? 'CONTENT_CHANGE' : 'ORGANIZER',
      fan_notice_reason: postpone ? '출연자 일정으로 공연 날짜를 옮깁니다' : '출연자 건강 문제로 공연을 열 수 없습니다', ruled_by: w.staff.sujin, confirmed_by: w.staff.second, target_orders: orderIds.size, refund_total: all.reduce((s, { x }) => s + x.price, 0),
      progress: json({ total: all.length, done, failed: 0, notApplied: postpone ? all.length - done : 0, perPg: [{ pg: pgOf(e), state: JOB[e.cancellation], done, failed: 0, remaining: all.length - done }] }),
      created_at: iso(started), updated_at: iso(started + 2 * HOUR), postponed_to: postpone ? iso(e.startsAt) : null, refund_window_closes_at: postpone ? iso(w.now + 25 * DAY) : null,
      settlement_hold_sent_at: iso(started + MIN), settlement_completion_sent_at: iso(started + 3 * HOUR), settlement_next_at: null,
    };
  });
  const refundItems = jobs.filter((e) => e.cancellation !== 'REFUND_WINDOW').flatMap((e) =>
    itemsOf(e).map(({ o, x }) => ({
      request_id: cancellationRequestId(e), ticket_id: x.ticketId, order_id: o.id, cancellation_id: cancellationIdOf(x), pg: pgOf(e), status: x.cancelled ? 'REFUNDED' : 'PENDING', attempts: x.cancelled ? 1 : 0,
      updated_at: iso(refundedAt(w, o)), applied_at: x.cancelled ? iso(refundedAt(w, o)) : null, next_attempt_at: x.cancelled ? null : iso(w.now + YEAR),
    })),
  );
  return [
    table('purchase_order', orders),
    table('order_item', items, ['order_id', 'line_no']),
    table('order_event', history, ['order_id', 'seq']),
    table('seat_sale', seatSales, ['event_id', 'seat_id', 'order_id']),
    table('order_cancellation', cancellations),
    table('event_cancellation_request', requests),
    table('event_refund_item', refundItems, ['request_id', 'ticket_id']),
  ];
}
