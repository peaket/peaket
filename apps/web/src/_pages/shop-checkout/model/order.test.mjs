// SCR-015 주문 본문·실패 문구 시험: 계약 MerchOrderCreate 매핑과 400/409/422/503 → 화면 문구.
// 정본: openapi createShopOrder·createShopOrderPayment·createShopOrderPaymentAcceptance 응답표, docs/design/d5 §5.15.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SHOP_CONSENT_VERSION,
  createdShopOrderOf,
  deliveryErrors,
  orderIdOf,
  shopOrderFingerprint,
  shopOrderIdempotencyKey,
  toShopOrderBody,
} from './order.ts';
import { shopAcceptOutcome, shopAcceptText, shopOrderOutcome, shopOrderProblemText, shopPaymentStartOutcome, shopPaymentStartText } from './problems.ts';
import { addShopCartLine, shopCartGroups } from '../../../entities/product/cart.ts';

const PRODUCT = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const line = (over = {}) => ({
  id: 'l1',
  productId: PRODUCT,
  title: 'LUMEN 투어 티셔츠',
  icon: 'bag',
  sellerName: '(주)스텔라엔터테인먼트',
  unitPrice: 45000,
  shippingFee: 3000,
  quantity: 2,
  maxQuantity: 2,
  fulfillment: 'DELIVERY',
  options: { 사이즈: 'L' },
  ...over,
});
const group = (over = {}) => ({ id: 'g1', kind: 'ship', title: '택배로 받는 상품', sellerName: '(주)스텔라엔터테인먼트', showSeller: true, shippingFee: 3000, lines: [line()], ...over });

test('SCR-015 주문 ② 택배 본문: 배송지·판매자 제공 동의·옵션·수량을 계약 모양으로 보낸다', () => {
  const body = toShopOrderBody(group(), {
    delivery: { recipientName: ' 지민 ', recipientPhone: '010-1234-5678', postalCode: '01234', address: ' 서울특별시 가상구 예시로 10 ', addressDetail: '101동 1001호' },
    shipConsent: true,
  });
  assert.deepEqual(body, {
    fulfillment: 'DELIVERY',
    items: [{ productId: PRODUCT, quantity: 2, options: { 사이즈: 'L' } }],
    // 받는 분 연락처는 보내지 않는다(서버가 계정 등록 번호로 채운다, ADR-0503)
    delivery: { recipientName: '지민', postalCode: '01234', address: '서울특별시 가상구 예시로 10', addressDetail: '101동 1001호' },
    consents: { provisionToSeller: true, consentVersion: SHOP_CONSENT_VERSION },
  });
  // 동의하지 않았으면 false 그대로 보내 서버가 422 consent-required로 막는다
  assert.equal(toShopOrderBody(group(), { delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소' }, shipConsent: false }).consents.provisionToSeller, false);
  // 상세 주소가 비면 칸을 넣지 않는다(additionalProperties: false)
  const noDetail = toShopOrderBody(group(), { delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소', addressDetail: '' }, shipConsent: true });
  assert.equal('addressDetail' in noDetail.delivery, false);
  // 옵션이 없으면 options 칸을 넣지 않는다
  const noOptions = toShopOrderBody(group({ lines: [line({ options: undefined })] }), { delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소' }, shipConsent: true });
  assert.equal('options' in noOptions.items[0], false);
});

test('SCR-015 주문 ② 현장 수령 본문: 수령 시간대만 싣고 배송지·동의는 넣지 않는다', () => {
  const body = toShopOrderBody(group({ kind: 'site', lines: [line({ fulfillment: 'PICKUP', pickupSlotId: 'slot-1', pickupSlotText: '10/25(일) 15:00~16:30' })] }), {
    delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소' },
    shipConsent: true,
  });
  assert.deepEqual(body, { fulfillment: 'PICKUP', items: [{ productId: PRODUCT, quantity: 2, options: { 사이즈: 'L' } }], pickupSlotId: 'slot-1' });
  // 주문서에서 고른 시간대가 장바구니 값보다 먼저다
  assert.equal(toShopOrderBody(group({ kind: 'site', lines: [line({ fulfillment: 'PICKUP', pickupSlotId: 'slot-1' })] }), { delivery: { recipientName: '', recipientPhone: '', postalCode: '', address: '' }, shipConsent: false, pickupSlotId: 'slot-9' }).pickupSlotId, 'slot-9');
});

test('SCR-015 주문 ② 응답의 orderId/Location과 배송지 입력 검사, 멱등 키', () => {
  assert.equal(orderIdOf({ data: { orderId: 'o-1' }, location: null }), 'o-1');
  assert.equal(orderIdOf({ data: {}, location: '/v1/shop/orders/o%202' }), 'o 2');
  assert.equal(orderIdOf({ data: {}, location: null }), undefined);
  assert.deepEqual(createdShopOrderOf({ data: { orderId: 'o-1', paymentStore: 'ESCROW', stockReservedUntil: '2026-12-02T12:15:00Z' } }, 'ship'), {
    orderId: 'o-1',
    fulfillment: 'DELIVERY',
    paymentStore: 'ESCROW',
    stockReservedUntil: '2026-12-02T12:15:00Z',
  });
  assert.equal(createdShopOrderOf({ data: { orderId: 'o-2' } }, 'site').paymentStore, 'STANDARD');

  assert.deepEqual(deliveryErrors({ recipientName: '지민', postalCode: '01234', address: '주소' }), {});
  // 연락처는 입력이 아니라 계정 등록 번호다(ADR-0503): 본문 번호는 보지 않고, 등록 번호가 없다는 까닭을 주면 그 글이 연락처 오류다
  assert.deepEqual(deliveryErrors({ recipientName: '', recipientPhone: '010-123', postalCode: '1234', address: '' }, '휴대폰 인증으로 연락처를 등록해 주세요'), {
    recipientName: '받는 분 이름을 입력해 주세요',
    recipientPhone: '휴대폰 인증으로 연락처를 등록해 주세요',
    postalCode: '우편번호 5자리를 입력해 주세요',
    address: '주소를 입력해 주세요',
  });

  const body = toShopOrderBody(group(), { delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소' }, shipConsent: true });
  const fp = shopOrderFingerprint(body, 'g1');
  let n = 0;
  const key = () => `k${++n}`;
  const a = shopOrderIdempotencyKey(null, fp, key);
  assert.equal(shopOrderIdempotencyKey(a, fp, key), a, '같은 본문은 같은 키');
  assert.equal(shopOrderIdempotencyKey(a, `${fp}!`, key).key, 'k2', '본문이 바뀌면 새 키');
});

test('SCR-015 주문 ③ 409·422·503을 화면 문구로 가른다(품절·한도·동의·시간대)', () => {
  const order = (e) => shopOrderOutcome(e);
  assert.equal(order({ status: 409, type: 'merch-sold-out' }).kind, 'sold-out');
  assert.equal(order({ status: 409, type: 'merch-order-in-progress' }).kind, 'in-progress');
  assert.equal(order({ status: 422, type: 'merch-order-mixed' }).kind, 'mixed');
  assert.equal(order({ status: 422, type: 'consent-required' }).kind, 'consent');
  assert.equal(order({ status: 422, type: 'consent-version-outdated' }).kind, 'consent-outdated');
  assert.equal(order({ status: 422, type: 'merch-quantity-limit-exceeded' }).kind, 'quantity-limit');
  assert.equal(order({ status: 422, type: 'merch-options-invalid' }).kind, 'options');
  assert.equal(order({ status: 422, type: 'merch-product-unavailable' }).kind, 'product-unavailable');
  assert.equal(order({ status: 422, type: 'pickup-slot-unavailable' }).kind, 'pickup-slot');
  assert.equal(order({ status: 400 }).kind, 'input');
  assert.equal(order({ status: 401 }).kind, 'login');
  assert.equal(order({ status: 404 }).kind, 'not-found');
  assert.equal(order({ status: 503 }).kind, 'unavailable');
  assert.equal(order({ status: 429 }).kind, 'busy');
  assert.equal(order({}).kind, 'retry');

  assert.match(shopOrderProblemText(order({ status: 409, type: 'merch-sold-out' }), 'DELIVERY'), /품절/);
  assert.match(shopOrderProblemText(order({ status: 422, type: 'consent-required' }), 'DELIVERY'), /동의/);
  assert.match(shopOrderProblemText(order({ status: 422, type: 'consent-version-outdated' }), 'DELIVERY'), /문안이 바뀌었/);
  assert.match(shopOrderProblemText(order({ status: 422, type: 'merch-quantity-limit-exceeded' }), 'DELIVERY'), /수량/);
  assert.match(shopOrderProblemText(order({ status: 422, type: 'pickup-slot-unavailable' }), 'PICKUP'), /수령 시간대/);
  assert.match(shopOrderProblemText(order({ status: 503 }), 'DELIVERY'), /택배 주문의 결제를 준비/);
  assert.match(shopOrderProblemText(order({ status: 503 }), 'PICKUP'), /주문을 받지 못합니다/);
});

test('SCR-015 주문 ② 장바구니에 담은 줄과 주문 본문이 같은 상품·옵션·수량을 쓴다', () => {
  const product = { id: PRODUCT, title: 'LUMEN 투어 티셔츠', icon: 'bag', price: 45000, shippingFee: 3000, sellerName: '(주)스텔라엔터테인먼트', perAccountLimit: 2 };
  const cart = addShopCartLine([], { product, quantity: 2, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  const groups = shopCartGroups(cart.lines);
  assert.equal(groups.length, 1);
  const body = toShopOrderBody(groups[0], {
    delivery: { recipientName: '지민', recipientPhone: '01012345678', postalCode: '01234', address: '주소' },
    shipConsent: true,
  });
  assert.deepEqual(body.items, [{ productId: PRODUCT, quantity: 2, options: { 사이즈: 'L' } }]);
  assert.equal(body.fulfillment, 'DELIVERY');
});

test('SCR-015 결제 ④ 시도 시작·접수 실패를 구분한다(이미 접수·만료·시도 초과·일시 정지)', () => {
  const start = (e) => shopPaymentStartOutcome(e);
  assert.equal(start({ status: 409, type: 'payment-already-accepted' }).kind, 'already-accepted');
  assert.equal(start({ status: 409, type: 'payment-attempts-exceeded' }).kind, 'attempts-exceeded');
  assert.equal(start({ status: 409, type: 'order-expired' }).kind, 'expired');
  assert.equal(start({ status: 503, type: 'new-payment-paused' }).kind, 'paused');
  assert.equal(start({ status: 503, type: 'pg-unavailable' }).kind, 'unavailable');
  assert.equal(start({ status: 404 }).kind, 'not-found');
  assert.match(shopPaymentStartText(start({ status: 409, type: 'payment-already-accepted' }), 'DELIVERY'), /이미 결제를 접수/);
  assert.match(shopPaymentStartText(start({ status: 503, type: 'pg-unavailable' }), 'DELIVERY'), /택배 주문의 결제를 준비/);

  const accept = (e) => shopAcceptOutcome(e);
  assert.equal(accept({ status: 409, type: 'payment-already-accepted' }).kind, 'already-accepted');
  assert.equal(accept({ status: 409, type: 'order-expired' }).kind, 'expired');
  assert.equal(accept({ status: 409, type: 'merch-sold-out' }).kind, 'sold-out');
  assert.equal(accept({ status: 409, type: 'payment-attempt-mismatch' }).kind, 'mismatch');
  assert.equal(accept({ status: 404 }).kind, 'not-found');
  assert.equal(accept({ status: 503 }).kind, 'unavailable');
  assert.match(shopAcceptText(accept({ status: 409, type: 'merch-sold-out' })), /품절/);
  assert.match(shopAcceptText(accept({ status: 409, type: 'payment-attempt-mismatch' })), /결제 시도가 바뀌었/);
});
