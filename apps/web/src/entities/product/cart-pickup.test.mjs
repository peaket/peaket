// SCR-015 장바구니 ②: 옵션·수령 방식(현장 수령 시간대)을 담기 입력과 드로어 모양까지 잇는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addShopCartLine, pickupChoiceOf, shopCartGroups, shopCartInputOf } from './cart.ts';

const lightstick = {
  id: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  title: 'LUMEN 공식 응원봉',
  icon: 'box',
  price: 35000,
  shippingFee: 3000,
  sellerName: '(주)스텔라엔터테인먼트',
  perAccountLimit: 2,
};

test('SCR-015 장바구니 ② 수령 방식 값 → 주문 값: 택배·현장 수령 시간대·시간대 없는 현장 수령', () => {
  assert.deepEqual(pickupChoiceOf({ value: 'ship', label: '택배 배송' }), { value: 'ship', label: '택배 배송', fulfillment: 'DELIVERY' });
  assert.deepEqual(pickupChoiceOf({ value: 'slot:slot-1', label: '10/25(일) 15:00~16:30' }), {
    value: 'slot:slot-1',
    label: '10/25(일) 15:00~16:30',
    fulfillment: 'PICKUP',
    pickupSlotId: 'slot-1',
  });
  assert.deepEqual(pickupChoiceOf({ value: 'site', label: '현장 수령' }), { value: 'site', label: '현장 수령', fulfillment: 'PICKUP' });
  assert.equal(pickupChoiceOf({ value: 'slot:', label: '빈 시간대' }), undefined);
  assert.equal(pickupChoiceOf(undefined), undefined);
});

test('SCR-015 장바구니 ② 옵션·수량·현장 수령 시간대가 담은 줄과 드로어에 그대로 남는다', () => {
  const pickup = pickupChoiceOf({ value: 'slot:slot-1', label: '10/25(일) 15:00~16:30' });
  assert.ok(pickup);
  const input = shopCartInputOf(
    { ...lightstick, perAccountLimit: 2 },
    { 색상: '화이트' },
    2,
    pickup,
  );
  assert.deepEqual(input, {
    product: { ...lightstick, perAccountLimit: 2 },
    quantity: 2,
    options: { 색상: '화이트' },
    fulfillment: 'PICKUP',
    pickupSlot: { pickupSlotId: 'slot-1', text: '10/25(일) 15:00~16:30' },
  });

  const added = addShopCartLine([], input);
  assert.equal(added.result, 'added');
  assert.equal(added.lines[0].pickupSlotId, 'slot-1');
  assert.equal(added.lines[0].options['색상'], '화이트');

  const groups = shopCartGroups(added.lines);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'site');
  assert.equal(groups[0].lines[0].pickupSlotText, '10/25(일) 15:00~16:30');
});
