// 돌려준 돈을 네 곳에서 읽어 주문마다 나란히 놓는다: 결제사 흉내의 원장, 결제 원장의 합계와 취소 줄, 취소를 접수한 구매 서버의 원장.
import { lit } from './stage.mjs';

/**
 * 주문(매표소는 판매) 하나에 돌려준 금액. 네 값이 모두 같아야 한다
 * @typedef {{ orderId: string, paid: number, simulator: number, payment: number, cancels: number, purchase: number }} RefundRow
 */

/**
 * @param {{ charges: readonly { order_ref: string, amount: number, canceled_amount: number }[],
 *   payments: readonly { orderId: string, amount: number, cancelled: number, cancels: number }[],
 *   refunds: readonly { orderId: string, amount: number }[] }} ledgers
 * @param {readonly string[]} orderIds
 * @returns {RefundRow[]} 원장에 없는 주문의 값은 -1이다(0원 환불과 가른다). 취소 원장은 줄이 없으면 0원이다
 */
export function joinRefunds({ charges, payments, refunds }, orderIds) {
  return orderIds.map((orderId) => {
    const charge = charges.find((c) => c.order_ref === orderId);
    const payment = payments.find((p) => p.orderId === orderId);
    const purchase = refunds.filter((r) => r.orderId === orderId).reduce((sum, r) => sum + r.amount, 0);
    return { orderId, paid: payment?.amount ?? -1, simulator: charge?.canceled_amount ?? -1, payment: payment?.cancelled ?? -1, cancels: payment?.cancels ?? -1, purchase };
  });
}

/** @returns {Promise<RefundRow[]>} */
export async function refundsOf({ stage, simulator, eventId }, orderIds) {
  const id = lit(eventId);
  const payments = stage.rows(
    'payment',
    `select p.order_id as "orderId", p.amount, p.cancelled_amount as cancelled,
            (select coalesce(sum(c.amount), 0) from payment_cancel c where c.payment_id = p.id and c.status = 'CANCELED') as cancels
       from payment p where p.event_id = ${id} and p.approved_at is not null`,
  );
  const refunds = stage.rows(
    'purchase',
    `select c.order_id as "orderId", c.refund_amount as amount from order_cancellation c join purchase_order o on o.id = c.order_id where o.event_id = ${id} and c.status = 'REFUNDED'
     union all
     select s.id, s.refund_amount from walkup_sale s where s.event_id = ${id} and s.refund_status = 'DONE'`,
  );
  return joinRefunds({ charges: await simulator.ledger(), payments, refunds }, orderIds);
}

/** 네 원장의 값이 모두 바란 금액인지 표에 적는다. expected는 orderIds와 같은 차례다 */
export async function checkRefunds(results, name, sources, expected) {
  const rows = await refundsOf(sources, expected.map((e) => e.orderId));
  results.same(
    `${name}: 결제사 = 결제 원장 = 결제 취소 줄 = 취소 원장`,
    rows.map((r) => [r.simulator, r.payment, r.cancels, r.purchase]),
    expected.map((e) => Array(4).fill(e.amount)),
  );
}
