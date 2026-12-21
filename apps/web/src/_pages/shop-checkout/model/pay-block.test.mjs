// 굿즈 결제 버튼의 이유 있는 비활성(SCR-015): 배송지 필수 입력·동의·수령 시간대·재고 예약.
// 정본: docs/design/d2-design-system.md §3.6, docs/design/d5 §5.15.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHIP_CONSENT_PAY_REASON, shopPayBlockReason } from './pay-block.ts';
import { deliveryErrors, firstDeliveryError } from './order.ts';

const base = { problems: [], deliveryError: null, shipConsent: true, chosenSlot: 'slot-1', method: 'CARD', reservationExpired: false };

test('SCR-015 굿즈 결제 버튼은 배송지 필수 입력이 맞기 전에는 동의 여부와 무관하게 막는다', () => {
  assert.equal(shopPayBlockReason('ship', { ...base, deliveryError: '받는 분 이름을 입력해 주세요', shipConsent: true }), '받는 분 이름을 입력해 주세요');
  assert.equal(
    shopPayBlockReason('ship', { ...base, deliveryError: '우편번호 5자리를 입력해 주세요', shipConsent: false }),
    '우편번호 5자리를 입력해 주세요',
  );
});

test('SCR-015 배송지가 맞으면 동의·수령 시간대·재고 예약 순서로 막고 모두 맞으면 연다', () => {
  assert.equal(shopPayBlockReason('ship', { ...base, shipConsent: false }), SHIP_CONSENT_PAY_REASON);
  assert.equal(shopPayBlockReason('site', { ...base, chosenSlot: '' }), '수령 시간대를 고르면 결제할 수 있습니다');
  assert.equal(
    shopPayBlockReason('site', { ...base, reservationExpired: true }),
    '재고 예약 시간이 지났습니다. 장바구니에서 다시 주문해 주세요',
  );
  assert.equal(shopPayBlockReason('ship', base), null);
  assert.equal(shopPayBlockReason('site', base), null);
});

test('SCR-015 결제수단을 고르기 전에는 결제 버튼을 막는다', () => {
  assert.equal(shopPayBlockReason('ship', { ...base, method: null }), '결제수단을 골라 주세요');
  assert.equal(shopPayBlockReason('site', { ...base, method: null }), '결제수단을 골라 주세요');
  assert.equal(shopPayBlockReason('ship', { ...base, method: 'CARD' }), null);
});

test('SCR-015 장바구니 문제가 있으면 배송지 입력보다 먼저 막는다', () => {
  assert.equal(
    shopPayBlockReason('ship', {
      ...base,
      problems: ['방금 품절되었습니다', '수량을 줄여 주세요'],
      deliveryError: '받는 분 이름을 입력해 주세요',
      shipConsent: false,
    }),
    '방금 품절되었습니다',
  );
});

test('SCR-015 배송지 오류는 필수 입력 순서대로 첫 한 줄을 고른다', () => {
  const errors = deliveryErrors({ recipientName: '', recipientPhone: '010-123', postalCode: '1234', address: '' });
  assert.equal(firstDeliveryError(errors), '받는 분 이름을 입력해 주세요');
  assert.equal(firstDeliveryError(deliveryErrors({ recipientName: '지민', recipientPhone: '010-1234-5678', postalCode: '01234', address: '주소' })), null);
});
