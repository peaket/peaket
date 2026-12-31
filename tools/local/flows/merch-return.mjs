#!/usr/bin/env node
// 굿즈를 사서 돌려주기까지 본다(로컬 서버 전용). 새 상품 둘을 게시해 택배로 사고, 송장을 넣고, 하나를 반품해 환급하고, 다른 주문은 현장에서 받는다.
// 결제사 흉내, 결제 원장, 주문의 환급액, 굿즈 정산의 숫자가 같은지 견준다. 만든 주문은 지우지 않고 상품은 끝에 숨긴다.
// 정산서는 셈만 하고 만들지 않는다. --settle-goods를 붙이면 진짜로 만든다: 같은 파트너의 정산되지 않은 다른 굿즈 주문도 함께 들고 지울 수 없다.
// 쓰는 법: node tools/local/flows/merch-return.mjs [--server-root <서버를 켠 폴더>] [--settle-goods]
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { createSellableEvent, TITLE_PREFIX } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { awaitingAmount, createGoodsStatements, expectedPayout, previewStatements, relabelMerchOrders, settlementSource } from './lib/goods-settlement.mjs';
import { confirmArrival, handOver, hideProduct, newTrackingNo, orderDelivery, orderPickup, partnerItems, payMerch, publishProduct, requestReturn, shipOrder, shopOrder, waitForMerchRefund, waitUntilPartlyReturnable } from './lib/merch.mjs';
import { simulatorOf } from './lib/payment.mjs';
import { lit } from './lib/stage.mjs';

const POSTCARD_PRICE = 20_000;
const POSTER_PRICE = 15_000;
const POSTER_STOCK = 10;
const SHIPPING_FEE = 3_000;
const RETURN_FEE = 2_500;
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

/** 엽서는 택배와 현장 수령을 다 받고, 포스터는 열 장뿐이다 */
async function publishProducts({ partner, event }) {
  const shipping = { shippingFee: SHIPPING_FEE, returnShippingFee: RETURN_FEE, returnAddress: '서울특별시 예시구 반품로 1', attributes: { descriptionText: '흐름 시험용 상품입니다' } };
  const pickupSlots = [{ eventId: event.eventId, startsAt: event.startsAt, endsAt: event.endsAt }];
  const postcard = await publishProduct(partner, { ...shipping, name: `${TITLE_PREFIX} 엽서`, price: POSTCARD_PRICE, fulfillments: ['DELIVERY', 'PICKUP'], pickupSlots });
  const poster = await publishProduct(partner, { ...shipping, name: `${TITLE_PREFIX} 포스터`, price: POSTER_PRICE, limitedQty: POSTER_STOCK, fulfillments: ['DELIVERY'] });
  return { postcard, poster };
}

/** 결제 원장에 남은 한 주문의 돈 */
function ledgerOf(stage, orderId) {
  const [row] = stage.rows(
    'payment',
    `select p.pg_payment_ref as "paymentKey", p.amount, p.cancelled_amount as canceled, p.status, coalesce((select sum(c.amount)::int from payment_cancel c where c.payment_id = p.id and c.status = 'CANCELED'), 0) as "cancelSum"
       from payment p where p.order_id = ${lit(orderId)}`,
  );
  return row;
}

const chargeOf = async (simulator, paymentKey) => (await simulator.ledger()).find((r) => r.payment_ref === paymentKey);

/** 엽서 하나와 포스터 둘을 한 상자로 산다 */
async function buyByMail({ stage, results, simulator, fan, products }) {
  const { orderId } = await orderDelivery(stage, fan, [{ productId: products.postcard.productId, quantity: 1 }, { productId: products.poster.productId, quantity: 2 }]);
  const paid = await payMerch({ stage, results, simulator, fan, orderId });
  const order = await shopOrder(fan, orderId);
  const total = POSTCARD_PRICE + POSTER_PRICE * 2 + SHIPPING_FEE;
  results.same('택배 주문이 결제된다', [paid.status, order.status], ['PAID', 'PAID']);
  results.same('상품 값과 배송비 = 주문 금액 = 결제 원장 = 결제사', [order.totalAmount, ledgerOf(stage, orderId).amount, (await chargeOf(simulator, paid.paymentKey)).amount], Array(3).fill(total));
  const [{ stock }] = stage.rows('core', `select stock from product_stock where product_id = ${lit(products.poster.productId)}`);
  results.same('한정 상품의 남은 수가 산 만큼 준다', stock, POSTER_STOCK - 2);
  return { order, paid };
}

async function ship({ results, partner, fan, order }) {
  const trackingNo = newTrackingNo();
  await shipOrder(partner, order.orderId, await partnerItems(partner, order.orderNumber), trackingNo);
  const seen = await shopOrder(fan, order.orderId);
  results.same('송장을 넣으면 팬의 주문에 배송 중과 송장 번호가 보인다', seen.items.map((i) => [i.status, i.shipment?.trackingNo]), Array(2).fill(['SHIPPED', trackingNo]));
}

/** 엽서만 돌려준다. 반품 배송비만큼 덜 돌려받고, 처음 배송비는 포스터가 남아 돌려받지 않는다 */
async function returnPostcard({ stage, results, simulator, partner, fan, order, paid, products }) {
  await waitUntilPartlyReturnable(fan, order.orderId);
  const itemId = order.items.find((i) => i.productId === products.postcard.productId).itemId;
  const requested = await requestReturn(fan, order.orderId, [itemId]);
  results.same('반품을 요청하면 그 상품만 반품 요청이 된다', requested.items.map((i) => (i.itemId === itemId ? i.status : `그대로 ${i.status}`)).sort(), ['RETURN_REQUESTED', '그대로 SHIPPED'].sort());
  const { body: arrived } = await confirmArrival(partner, itemId);
  results.same('파트너가 도착을 확인한다', arrived.status, 'RETURN_RECEIVED');
  results.same('도착을 두 번 확인하지 못한다', (await confirmArrival(partner, itemId, { expected: [200, 409] })).status, 409);

  const refunded = await waitForMerchRefund(fan, order.orderId);
  const [refund] = refunded.refunds;
  const ledger = ledgerOf(stage, order.orderId);
  const charge = await chargeOf(simulator, paid.paymentKey);
  const expected = POSTCARD_PRICE - RETURN_FEE;
  results.same('환급은 한 번이고 반품 배송비를 뺀 값이다', refunded.refunds.map((r) => [r.refundAmount, r.deductedShippingFee]), [[expected, RETURN_FEE]]);
  results.same('주문의 환급액 = 결제 원장의 취소 = 결제사의 취소', [refund.refundAmount, ledger.canceled, ledger.cancelSum, charge.canceled_amount], Array(4).fill(expected));
  results.same('반품한 상품만 환급됨이 된다', refunded.items.map((i) => (i.itemId === itemId ? i.status : `그대로 ${i.status}`)).sort(), ['REFUNDED', '그대로 SHIPPED'].sort());
  return { refundId: refund.cancellationId, refundAmount: refund.refundAmount };
}

async function pickUp({ stage, results, simulator, partner, fan, products }) {
  const { orderId } = await orderPickup(fan, [{ productId: products.postcard.productId, quantity: 1 }], products.postcard.pickupSlots[0].pickupSlotId);
  const paid = await payMerch({ stage, results, simulator, fan, orderId });
  results.same('현장 수령 주문은 배송비 없이 결제된다', [paid.status, paid.amount, ledgerOf(stage, orderId).amount], ['PAID', POSTCARD_PRICE, POSTCARD_PRICE]);
  const { pickupVoucher } = await shopOrder(fan, orderId);
  if (!results.check('교환권이 나온다', pickupVoucher !== null, pickupVoucher === null ? 'core-svc에 PEAKET_MERCH_VOUCHER_KEY가 없으면 나오지 않음' : '있음')) return { orderId, paid, isPickedUp: false };
  const { body: handed } = await handOver(partner, pickupVoucher.code);
  results.same('교환권을 읽으면 건넨 것으로 적힌다', handed.items.map((i) => i.status), ['PICKED_UP']);
  results.same('같은 교환권을 다시 쓰지 못한다', (await handOver(partner, pickupVoucher.code, { expected: [200, 409] })).status, 409);
  const after = await shopOrder(fan, orderId);
  results.same('팬의 주문도 받음이 되고 교환권이 사라진다', [after.items[0].status, after.pickupVoucher], ['PICKED_UP', null]);
  return { orderId, paid, isPickedUp: true };
}

/** 주문 줄에 고정된 수수료율. 정산은 이 값을 쓴다 */
const ratesOf = (stage, orderIds) => stage.rows('core', `select distinct commission_rate_bp as rate from merch_order_item where order_id in (${orderIds.map(lit).join(', ')})`).map((r) => r.rate);

async function settle({ stage, results, cleanup, partner, mail, pickup, refund, isReal }) {
  const orderIds = [mail.order.orderId, ...(pickup.isPickedUp ? [pickup.orderId] : [])];
  const before = await awaitingAmount(partner);
  const restore = relabelMerchOrders(stage, results, orderIds);
  if (!isReal) cleanup(restore);
  const kept = POSTER_PRICE * 2 + SHIPPING_FEE;
  const handed = pickup.isPickedUp ? POSTCARD_PRICE : 0;
  const after = await awaitingAmount(partner);
  if (before === null || after === null) results.skip('파트너 화면의 정산 대기 금액', '정산 원천을 읽지 못해 금액이 비어 있음');
  else results.same('파트너 화면의 정산 대기 금액이 남은 상품과 배송비만큼 는다', after - before, kept + handed);

  const source = await settlementSource(stage, { orderIds, refundIds: [refund.refundId] });
  results.same('정산 원천에 돌려준 상품은 없고, 뺀 반품 배송비가 판매자 몫으로 있다', [sum(source.lines.map((l) => l.grossAmount)), sum(source.lines.map((l) => l.refundedAmount)), sum(source.returnFees.map((f) => f.amount))], [kept + handed, 0, RETURN_FEE]);
  results.same('받은 돈에서 돌려준 돈을 뺀 값 = 정산할 판매 대금 + 반품 배송비', sum(source.lines.map((l) => l.grossAmount)) + RETURN_FEE, mail.paid.amount - refund.refundAmount + handed);

  const [commissionRateBp, ...others] = ratesOf(stage, orderIds);
  if (others.length > 0) throw new Error('주문 줄의 수수료율이 하나가 아닙니다');
  // 배송비는 한 줄에만 실린다. 정산은 줄마다 수수료를 버림하므로 상품 줄과 같은 줄에 더한다
  const byStore = [{ sales: [{ amount: kept, commissionRateBp }], returnFee: RETURN_FEE }, ...(handed > 0 ? [{ sales: [{ amount: handed, commissionRateBp }], returnFee: 0 }] : [])];
  const statements = await previewStatements(stage, source);
  results.same('정산서의 셈(택배 상점, 현장 수령 상점)이 따로 센 지급액과 같다', statements.map((s) => s.payoutAmount), byStore.map(expectedPayout));

  if (!isReal) return results.skip('상품 정산서 만들기', '같은 파트너의 다른 굿즈 주문까지 정산되고 지울 수 없어 셈만 봄(--settle-goods로 만든다)');
  const { status, amounts } = await createGoodsStatements(stage, source);
  results.same('상품 정산서에 우리 몫이 그대로 실린다', [(amounts.GROSS ?? 0) + (amounts.SHIPPING ?? 0), amounts.REFUND ?? 0, amounts.RETURN_FEE ?? 0], [kept + handed, 0, RETURN_FEE]);
  if (status !== 200) console.log(`  정산 계산이 ${status}로 답했다. 같은 기간의 다른 판매자나 옛 주문의 실패일 수 있다`);
}

async function flow({ stage, results, step, values, cleanup }) {
  const simulator = simulatorOf(stage);
  const [partner, operator] = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho'].map((key) => loginAdmin(stage, key))));
  for (const admin of [partner, operator]) cleanup(() => signOutAdmin(admin));
  const fan = await step('새 팬', () => createFan(stage, 'goods'));
  const event = await step('현장 수령을 할 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `굿즈 반품 ${new Date().toISOString().slice(0, 16)}` }));
  const context = { stage, results, simulator, partner, fan, cleanup };
  const products = await step('상품 게시', () => publishProducts({ partner, event }));
  for (const { productId } of Object.values(products)) cleanup(() => hideProduct(partner, productId));

  const mail = await step('택배로 사기', () => buyByMail({ ...context, products }));
  await step('송장', () => ship({ ...context, order: mail.order }));
  const refund = await step('반품과 환급', () => returnPostcard({ ...context, ...mail, products }));
  const pickup = await step('현장 수령', () => pickUp({ ...context, products }));
  await step('굿즈 정산', () => settle({ ...context, mail, pickup, refund, isReal: values['settle-goods'] === true }));
  results.skip('결제대금예치를 고른 주문의 구매 확정', '토스 결제창에서 사람이 고르고 확정해야 함');
}

await runFlow(import.meta.url, { options: { 'settle-goods': 'flag' }, usage: '[--server-root <폴더>] [--settle-goods]', flow });
