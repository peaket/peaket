// SCR-015 결과 화면 값 시험: 주문 번호·상품·수령 안내·교환권·실패 문구.
// 정본: openapi ShopOrderDetail·ShopPaymentStatus, docs/design/d5 §5.29, SCR-015 결과.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fulfillmentTextOf, pickupWindowText, toShopOrderView } from './result.ts';
import { shopPaymentFailureText } from './problems.ts';

const detail = {
  orderId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01',
  orderNumber: '2026120200001',
  fulfillment: 'PICKUP',
  status: 'PAID',
  totalAmount: 38000,
  shippingFee: 0,
  items: [
    { name: 'LUMEN 공식 응원봉', quantity: 1, unitPrice: 35000, options: { 색상: '화이트' }, status: 'READY' },
    { name: 'LUMEN 스티커', quantity: 1, unitPrice: 3000, options: {}, status: 'READY' },
  ],
  delivery: null,
  pickupWindow: { startsAt: '2026-10-25T06:00:00Z', endsAt: '2026-10-25T07:30:00Z' },
  pickupVoucher: { code: 'PV-1234-5678' },
  seller: { legalName: '(주)스텔라엔터테인먼트' },
};

test('SCR-015 결과 ⑤ 주문 상세를 주문 번호·상품·현장 수령 시간대·교환권으로 바꾼다', () => {
  const v = toShopOrderView(detail);
  assert.equal(v.orderNumber, '2026120200001');
  assert.equal(v.totalAmount, 38000);
  assert.equal(v.items.length, 2);
  assert.equal(v.items[0].optionText, '화이트');
  assert.equal(v.items[1].optionText, undefined);
  assert.equal(v.pickupWindowText, '10/25(일) 15:00~16:30');
  assert.equal(v.pickupVoucherCode, 'PV-1234-5678');
  assert.equal(v.sellerName, '(주)스텔라엔터테인먼트');
  assert.equal(fulfillmentTextOf(v), '현장 수령 10/25(일) 15:00~16:30');
});

test('SCR-015 결과 ⑤ 주문 번호가 없으면 주문 ID를 보이고, 택배는 가린 연락처와 주소를 보인다', () => {
  const v = toShopOrderView({
    orderId: 'o-1',
    fulfillment: 'DELIVERY',
    totalAmount: 48000,
    shippingFee: 3000,
    items: [],
    delivery: { recipientName: '지민', recipientPhoneMasked: '010-****-5678', address: '서울특별시 가상구 예시로 10' },
  });
  assert.equal(v.orderNumber, 'o-1');
  assert.equal(fulfillmentTextOf(v), '택배 배송 서울특별시 가상구 예시로 10');
  assert.equal(v.delivery.recipientPhoneMasked, '010-****-5678');
  assert.equal(pickupWindowText(null), undefined);
  assert.equal(pickupWindowText({ startsAt: '2026-10-25T06:00:00Z' }), '10/25(일) 15:00부터');
});

test('SCR-015 결과 ⑤ 실패 범주를 화면 문구로 바꾸고 모르는 범주는 일반 문구다', () => {
  assert.match(shopPaymentFailureText('CARD_DECLINED'), /카드사/);
  assert.match(shopPaymentFailureText('USER_ABORTED'), /취소/);
  assert.match(shopPaymentFailureText('EXPIRED'), /시간이 지나/);
  assert.match(shopPaymentFailureText(undefined), /결제를 처리하지 못했습니다/);
  assert.match(shopPaymentFailureText('SOMETHING_NEW'), /결제를 처리하지 못했습니다/);
});
