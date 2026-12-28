// SCR-055 굿즈 주문 취소(P-T88, POL-016 §1.4, d5 §5.29). 실제 React로 그린다. 창을 열어 보내는 흐름은 브라우저에서 본다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};
const { cancelErrorText, cancelFormOf, isOrderChanged, needsReauth, needsRefundAccount } = await import('../model/cancel-request.ts');

const item = (n, more = {}) => ({ itemId: `i-${n}`, productId: 'p', name: `응원봉 ${n}`, quantity: 1, status: 'READY', unitPrice: 20000, cancellable: true, returnable: false, ...more });
const order = (more = {}) => ({ orderId: 'o-2', orderNumber: 'M1', fulfillment: 'DELIVERY', status: 'PAID', totalAmount: 43000, shippingFee: 3000, paymentStore: 'STANDARD', escrow: false, items: [item(1), item(2)], refunds: [], createdAt: '2026-12-10T03:00:00Z', ...more });
const sent = { status: 'SHIPPED', cancellable: false };

test('P-T88 ① 모두 발송 전이면 배송비까지 돌려받고, 일부를 보냈으면 남은 상품 값만 돌려받는다', () => {
  const whole = cancelFormOf(order());
  assert.deepEqual([whole.itemIds, whole.refund, whole.keepsShippingFee, whole.reason], [['i-1', 'i-2'], 43000, false, '발송 전이라']);
  const part = cancelFormOf(order({ items: [item(1), item(2, sent)] }));
  assert.deepEqual([part.itemIds, part.refund, part.keepsShippingFee], [['i-1'], 20000, true]);
  // 앞서 취소한 상품이 있으면 남은 상품 값과 배송비다
  assert.equal(cancelFormOf(order({ items: [item(1), item(2, { status: 'CANCELLED', cancellable: false })] })).refund, 23000);
});

test('P-T88 ② 결제 전이거나 모두 보냈으면 취소할 것이 없고, 구매 확정 전 예치 주문은 일부만 취소하지 못한다', () => {
  assert.equal(cancelFormOf(order({ status: 'CREATED' })), null);
  assert.equal(cancelFormOf(order({ items: [item(1, sent)] })), null);
  const partly = { paymentStore: 'ESCROW', items: [item(1), item(2, sent)] };
  assert.equal(cancelFormOf(order({ ...partly, purchaseConfirmedAt: null })), null);
  assert.equal(cancelFormOf(order({ ...partly, purchaseConfirmedAt: '2026-12-20T00:00:00Z' })).refund, 20000);
  assert.equal(cancelFormOf(order({ paymentStore: 'ESCROW', purchaseConfirmedAt: null })).refund, 43000);
});

test('P-T88 ③ 계좌가 필요한 답·확인이 끝난 답·바뀐 주문을 가르고, 답을 잃으면 같은 취소임을 알린다', () => {
  const p = (code, type) => ({ status: code, type: `https://peaket.example/problems/${type}` });
  assert.deepEqual([needsRefundAccount(p(422, 'refund-account-required')), needsRefundAccount(p(422, 'invalid-body'))], [true, false]);
  assert.equal(needsReauth(p(403, 'reauth-required')), true);
  assert.equal(isOrderChanged(p(409, 'merch-cancel-not-allowed')), true);
  assert.match(cancelErrorText(new TypeError('fetch failed')), /한 번만 취소됩니다/);
  assert.match(cancelErrorText(p(409, 'entry-started')), /입장이 시작되어/);
});

async function cancelButtons(t, detail) {
  const s = await open(t, {
    pathname: '/my/orders/o-2',
    server: fanServer({ 'GET /v1/orders/o-2': status(404, 'not-found'), 'GET /v1/shop/orders/o-2': ok(detail) }),
    screen: async () => {
      const { LiveOrderDetail } = await import('./LiveOrderDetail.tsx');
      return createElement(LiveOrderDetail, { orderId: 'o-2' });
    },
  });
  await s.until(() => s.text().includes('응원봉 1'), '주문');
  return s.all((n) => n.tag === 'button' && n.children.join('') === '주문 취소').length;
}

test('P-T88 ④ 발송 전 주문에 [주문 취소]가 있다', async (t) => {
  assert.equal(await cancelButtons(t, order()), 1);
});

test('P-T88 ④-2 모두 보낸 주문에는 [주문 취소]가 없다', async (t) => {
  assert.equal(await cancelButtons(t, order({ items: [item(1, sent)] })), 0);
});
