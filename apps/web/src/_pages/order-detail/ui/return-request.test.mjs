// SCR-055 굿즈 반품 요청과 SCR-060 굿즈 환불 계좌(P-T86 ⑪~⑮, ADR-0628, POL-016 §1.4). 실제 React로 그린다. 창을 열어 보내는 흐름은 브라우저에서 본다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};
const { allowsChangeOfMind, EMPTY_PICKUP, isReturnRefused, pickupBody, pickupError, returnFormOf, returnQuote, sendBackText } = await import('../model/return-request.ts');
const { goodsRefundViewOf } = await import('../../refund-account/model/live.ts');

const NOW = Date.parse('2026-12-20T00:00:00Z');
const item = (n, more = {}) => ({ itemId: `i-${n}`, productId: 'p', name: `응원봉 ${n}`, quantity: 1, status: 'DELIVERED', unitPrice: 20000, returnable: true, returnDueAt: '2999-12-25T00:00:00Z', ...more });
const order = (more = {}) => ({ orderId: 'o-2', orderNumber: 'M1', fulfillment: 'DELIVERY', status: 'PAID', totalAmount: 43000, shippingFee: 3000, paymentStore: 'STANDARD', escrow: false, items: [item(1), item(2)], returnPolicy: { returnShippingFee: 3500, returnAddress: '서울시 중구 1' }, refunds: [], createdAt: '2026-12-10T03:00:00Z', ...more });

test('P-T86 ⑪ 주문 전체를 반품하면 처음 배송비까지 환급하고, 단순 변심만 반품 배송비를 뺀다', () => {
  const f = returnFormOf(order(), NOW);
  assert.deepEqual(returnQuote(f, new Set(['i-1']), 'CHANGE_OF_MIND'), { fee: 3500, refund: 16500 });
  assert.deepEqual(returnQuote(f, new Set(['i-1', 'i-2']), 'CHANGE_OF_MIND'), { fee: 3500, refund: 39500 });
  assert.deepEqual(returnQuote(f, new Set(['i-1', 'i-2']), 'DEFECT_OR_MISMATCH'), { fee: 0, refund: 43000 });
});

test('P-T86 ⑫ 7일이 지난 상품은 단순 변심을 고를 수 없고, 구매 확정 전 예치 주문은 전체만 반품한다', () => {
  const late = returnFormOf(order({ items: [item(1, { returnDueAt: '2026-12-19T00:00:00Z' }), item(2)] }), NOW);
  assert.deepEqual([allowsChangeOfMind(late, new Set(['i-1'])), allowsChangeOfMind(late, new Set(['i-2']))], [false, true]);
  assert.equal(returnFormOf(order({ paymentStore: 'ESCROW', purchaseConfirmedAt: null }), NOW).wholeOnly, true);
  assert.equal(returnFormOf(order({ paymentStore: 'ESCROW', purchaseConfirmedAt: null, items: [item(1), item(2, { returnable: false })] }), NOW), null);
  assert.equal(returnFormOf(order({ items: [item(1, { returnable: false })] }), NOW), null);
  assert.match(sendBackText(returnFormOf(order({ fulfillment: 'WALLET', returnPolicy: undefined }), NOW)), /고객센터/);
  assert.match(sendBackText(late), /택배비를 따로 내지 마세요/);
});

test('P-T89 ⑤ 현장에서 받은 상품은 반품 배송비를 빼고, 가지러 갈 주소와 동의를 받아 보낸다', () => {
  const f = returnFormOf(order({ fulfillment: 'PICKUP', shippingFee: 0, totalAmount: 40000 }), NOW);
  assert.deepEqual([f.needsPickup, returnQuote(f, new Set(['i-1']), 'CHANGE_OF_MIND')], [true, { fee: 3500, refund: 16500 }]);
  assert.equal(returnFormOf(order(), NOW).needsPickup, false);
  const filled = { recipientName: ' 박수거 ', postalCode: '04524', address: '서울 중구 세종대로 110', addressDetail: ' ' };
  assert.match(pickupError(EMPTY_PICKUP, true), /이름/);
  assert.match(pickupError({ ...filled, postalCode: '' }, true), /주소/);
  assert.match(pickupError(filled, false), /동의/);
  assert.equal(pickupError(filled, true), null);
  assert.deepEqual(pickupBody(filled).pickup, { recipientName: '박수거', postalCode: '04524', address: '서울 중구 세종대로 110' });
});

test('P-T86 ⑬ 거절된 요청만 새 키로 보내고, 답을 잃은 요청은 같은 키로 다시 보낸다', () => {
  assert.deepEqual([409, 400, 401, 429, 503].map((s) => isReturnRefused({ status: s })), [true, true, false, false, false]);
  assert.equal(isReturnRefused(new TypeError('fetch failed')), false);
});

test('P-T86 ⑭ 굿즈 환급은 그 줄의 금액을 보이고, ID가 바뀌었으면 계좌를 기다리는 줄을 쓴다', () => {
  const row = (id, need) => ({ cancellationId: id, refundAmount: 16500, deductedShippingFee: 3500, status: 'REFUND_PENDING', refundAccountRequired: need });
  const v = goodsRefundViewOf({ orderId: 'o-2', refunds: [row('a', false), row('b', true)] }, 'gone');
  assert.deepEqual([v.form, v.refundAmount, v.deductionAmount, v.deductionLabel, v.cancellationId], [true, 16500, 3500, '반품 배송비', 'gone']);
  assert.equal(goodsRefundViewOf({ orderId: 'o-2', refunds: [row('a', false), row('b', true)] }, 'a').form, false);
  assert.equal(goodsRefundViewOf({ orderId: 'o-2', refunds: [] }, 'a'), null);
});

async function show(t, detail) {
  const s = await open(t, {
    pathname: '/my/orders/o-2',
    server: fanServer({ 'GET /v1/orders/o-2': status(404, 'not-found'), 'GET /v1/shop/orders/o-2': ok(detail) }),
    screen: async () => {
      const { LiveOrderDetail } = await import('./LiveOrderDetail.tsx');
      return createElement(LiveOrderDetail, { orderId: 'o-2' });
    },
  });
  await s.until(() => s.text().includes('응원봉 1'), '주문');
  return s;
}
const returnButtons = (s) => s.all((n) => n.tag === 'button' && n.children.join('') === '반품 요청').length;

test('P-T86 ⑮ 반품할 상품이 있으면 [반품 요청]이 있다', async (t) => {
  assert.equal(returnButtons(await show(t, order())), 1);
});

test('P-T86 ⑮-2 반품할 상품이 없으면 [반품 요청]이 없고, 계좌를 기다리는 환급은 계좌 입력으로 잇는다', async (t) => {
  const refund = { cancellationId: 'r-1', refundAmount: 16500, deductedShippingFee: 3500, status: 'REFUND_PENDING', refundAccountRequired: true };
  const s = await show(t, order({ items: [item(1, { status: 'RETURN_RECEIVED', returnable: false })], refunds: [refund] }));
  assert.equal(returnButtons(s), 0);
  assert.deepEqual(s.all((n) => n.tag === 'a' && n.children.join('').includes('환불 계좌 입력')).map((n) => n.getAttribute('href')), ['/my/refunds/r-1/account?order=o-2']);
});
