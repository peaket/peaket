// SCR-015 장바구니 ①: 장바구니를 열 때 서버 가격·재고·수령 시간대로 다시 읽는다(openapi getShopProduct).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refreshShopCartLines } from './refresh.ts';

const line = {
  id: 'l1',
  productId: 'p1',
  title: '예전 이름',
  icon: 'bag',
  sellerName: '(주)스텔라엔터테인먼트',
  unitPrice: 45000,
  shippingFee: 3000,
  quantity: 1,
  maxQuantity: 2,
  fulfillment: 'PICKUP',
  pickupSlotId: 'slot-1',
  pickupSlotText: '10/25(일) 15:00~16:30',
};

const detail = (over = {}) => ({
  id: 'p1',
  title: 'LUMEN 투어 티셔츠',
  icon: 'bag',
  price: 49000,
  shippingFee: 3500,
  delivery: 'ship-or-site',
  perAccountLimit: 3,
  sellerName: '(주)스텔라엔터테인먼트',
  pickupSlots: [{ pickupSlotId: 'slot-1', startsAt: '2026-10-25T06:00:00Z', endsAt: '2026-10-25T07:30:00Z' }],
  saleStatus: 'ON_SALE',
  ...over,
});

test('SCR-015 장바구니 ① 서버의 지금 가격·배송비·한도·수령 시간대로 줄을 바꾼다', async () => {
  const r = await refreshShopCartLines([line], async () => detail());
  assert.equal(r.changed, true);
  assert.deepEqual(r.failed, []);
  assert.equal(r.lines[0].unitPrice, 49000);
  assert.equal(r.lines[0].shippingFee, 3500);
  assert.equal(r.lines[0].maxQuantity, 3);
  assert.equal(r.lines[0].title, 'LUMEN 투어 티셔츠');
  assert.equal(r.lines[0].pickupSlotId, 'slot-1', '아직 있는 시간대는 그대로');
});

test('SCR-015 장바구니 ① 품절·사라진 상품·사라진 수령 시간대를 표시한다', async () => {
  const sold = await refreshShopCartLines([{ ...line, fulfillment: 'DELIVERY', pickupSlotId: undefined, pickupSlotText: undefined }], async () => detail({ saleStatus: 'SOLD_OUT' }));
  assert.equal(sold.lines[0].soldOut, true);

  const gone = await refreshShopCartLines([line], async () => undefined);
  assert.equal(gone.changed, true);
  assert.equal(gone.lines[0].unavailable, true);

  const noSlot = await refreshShopCartLines([line], async () => detail({ pickupSlots: [] }));
  assert.equal(noSlot.lines[0].pickupSlotId, undefined, '없어진 시간대는 비워 주문서에서 다시 고르게 한다');
  assert.equal(noSlot.lines[0].pickupSlotText, undefined);
});

test('SCR-015 장바구니 ① 일시 장애는 저장한 값을 그대로 두고 실패로 알린다', async () => {
  const r = await refreshShopCartLines([line], async () => {
    throw new Error('offline');
  });
  assert.equal(r.changed, false);
  assert.deepEqual(r.failed, ['p1']);
  assert.deepEqual(r.lines, [line]);
});
