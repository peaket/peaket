// 굿즈의 한 바퀴: 상품 게시 → 주문 → 결제 → 송장·현장 수령 → 반품 → 환급. 파트너와 팬의 요청은 모두 진짜 API다.
import { randomInt, randomUUID } from 'node:crypto';
import { lit } from './stage.mjs';
import { waitFor } from './wait.mjs';

/** 반품 도착을 확인하면 릴레이가 환급을 만들어 결제사에 보낸다. 다시 보내는 주기(1분)까지 본다 */
const REFUND_TIMEOUT_MS = 180_000;
/** 파는 동안의 배송지. 실제 주소가 아니다 */
const DELIVERY = { recipientName: '흐름 시험', postalCode: '00000', address: '서울특별시 예시구 시험로 1', addressDetail: '101호' };

const once = () => ({ 'idempotency-key': randomUUID() });

/** 게시한 새 상품. 팔 준비(판매자 정보, 사업자 확인, 정산 계좌)가 덜 된 파트너면 409로 던진다 */
export async function publishProduct(partner, product) {
  const { body } = await partner.client.call('상품 게시', 'POST /v1/partner/products', { headers: once(), body: { type: 'MERCH', ticketLinked: false, status: 'PUBLISHED', ...product }, expected: [201] });
  return body;
}

/** 상품을 팬 화면에서 내린다. 주문은 남는다 */
export async function hideProduct(partner, productId) {
  const { body } = await partner.client.call('상품 보기', `GET /v1/partner/products/${productId}`);
  await partner.client.call('상품 숨기기', `PATCH /v1/partner/products/${productId}`, { headers: { 'if-match': `"${body.version}"` }, body: { status: 'HIDDEN' } });
}

/** 택배 주문. 받는 분 연락처는 서버가 계정의 번호로 채운다 */
export async function orderDelivery(stage, fan, items) {
  const consents = { provisionToSeller: true, consentVersion: stage.env('core').PEAKET_MERCH_CONSENT_VERSION };
  return (await fan.client.call('굿즈 택배 주문', 'POST /v1/shop/orders', { headers: once(), body: { fulfillment: 'DELIVERY', items, delivery: DELIVERY, consents }, expected: [201] })).body;
}

export async function orderPickup(fan, items, pickupSlotId) {
  return (await fan.client.call('굿즈 현장 수령 주문', 'POST /v1/shop/orders', { headers: once(), body: { fulfillment: 'PICKUP', items, pickupSlotId }, expected: [201] })).body;
}

export const shopOrder = async (fan, orderId) => (await fan.client.call('굿즈 주문 상세', `GET /v1/shop/orders/${orderId}`)).body;

/**
 * 굿즈 주문을 결제사 흉내로 결제한다. 굿즈의 결제사는 회차로 지정할 수 없고 택배는 늘 토스라서, 만든 결제 시도의 결제사만 흉내로 바꿔 적는다.
 * 접수·승인·원장은 그 뒤 모두 진짜 길이다
 * @returns {Promise<{ paymentKey: string, amount: number, status: string }>}
 */
export async function payMerch({ stage, results, simulator, fan, orderId }) {
  const { body: attempt } = await fan.client.call('굿즈 결제 시작', `POST /v1/shop/orders/${orderId}/payments`, { headers: once(), body: { payMethod: 'CARD' }, expected: [201] });
  if (attempt.pg !== 'SIMULATOR') {
    stage.write('core', `update merch_payment_attempt set pg = 'SIMULATOR' where id = ${lit(attempt.attemptId)} and order_id = ${lit(orderId)} and status = 'READY';`);
    results.adjusted(`core DB merch_payment_attempt: 굿즈 주문 ${orderId}의 결제 시도를 ${attempt.pg}에서 흉내(SIMULATOR)로(시험 결제창을 사람 없이 끝낼 수 없음)`);
  }
  const amount = attempt.checkout.amount ?? attempt.checkout.totalAmount;
  const { paymentKey } = await simulator.authenticate(orderId, amount);
  await fan.client.call('굿즈 결제 접수', `POST /v1/shop/orders/${orderId}/payment-acceptance`, { headers: once(), body: { pg: 'SIMULATOR', paymentKey, amount, attemptId: attempt.attemptId }, expected: [202] });
  let status;
  // 이 경로는 결과가 정해질 때까지 25초를 기다렸다 답한다
  const isSettled = async () => ['PAID', 'FAILED'].includes((status = (await fan.client.call('굿즈 결제 결과', `GET /v1/shop/orders/${orderId}/payment-status`)).body.status));
  await waitFor('굿즈 결제 결과', isSettled, { timeoutMs: 90_000, detail: () => status });
  return { paymentKey, amount, status };
}

/**
 * 결제대금예치(구매 확정 전까지 결제사가 돈을 맡아 두는 것)를 고르지 않은 주문임이 확인될 때까지 기다린다. 그 전에는 일부만 반품할 수 없다
 */
export const waitUntilPartlyReturnable = (fan, orderId) =>
  waitFor('결제대금예치 확인', async () => (await shopOrder(fan, orderId)).wholeOrderOnly === false, { timeoutMs: 180_000, everyMs: 3_000 });

/** 파트너가 보는 그 주문의 상품 줄(고칠 때 쓰는 판이 들어 있다) */
export const partnerItems = async (partner, orderNumber) => (await partner.client.call('배송·반품 목록', `GET /v1/partner/merch-order-items?orderNumber=${orderNumber}`)).body.items;

/** 아무 택배사도 쓰지 않을 시험 송장 번호 */
export const newTrackingNo = () => `FLOW${Date.now()}${randomInt(100)}`;

/** 한 상자의 송장을 주문의 모든 상품에 등록한다 */
export async function shipOrder(partner, orderId, items, trackingNo) {
  const body = { carrier: 'CJ', trackingNo, items: items.map(({ itemId, version }) => ({ itemId, version })) };
  return (await partner.client.call('송장 등록', `PUT /v1/partner/merch-orders/${orderId}/shipment`, { body })).body.items;
}

/** 단순 변심 반품 요청 */
export async function requestReturn(fan, orderId, itemIds) {
  return (await fan.client.call('반품 요청', `POST /v1/shop/orders/${orderId}/returns`, { headers: once(), body: { itemIds, reason: 'CHANGE_OF_MIND' }, expected: [200] })).body;
}

/** 반품이 도착했다고 확인한다. 구매자가 택배비를 내지 않아 환급에서 반품 배송비를 뺀다 */
export const confirmArrival = (partner, itemId, { expected } = {}) =>
  partner.client.call('반품 도착 확인', `POST /v1/partner/merch-order-items/${itemId}/arrival-confirmation`, { headers: once(), body: { buyerPaidShipping: false }, expected });

/** 현장에서 교환권을 읽어 상품을 건넨다 */
export const handOver = (partner, voucherToken, { expected } = {}) => partner.client.call('현장 수령 확인', 'POST /v1/partner/merch-pickups', { headers: once(), body: { voucherToken }, expected });

/** 환급이 끝난 주문 */
export async function waitForMerchRefund(fan, orderId) {
  let order;
  await waitFor(
    '굿즈 환급',
    async () => {
      order = await shopOrder(fan, orderId);
      return order.refunds.length > 0 && order.refunds.every((refund) => refund.status === 'REFUNDED');
    },
    { timeoutMs: REFUND_TIMEOUT_MS, everyMs: 3_000, detail: () => order.refunds },
  );
  return order;
}
