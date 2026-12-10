// SCR-015 장바구니 값 시험: 담기·합치기·수량 한도·판매자/수령 방식별 묶음·합계·저장값.
// 정본: openapi MerchOrderCreate(한 주문은 한 판매자·한 수령 방식), d5 §5.15, docs/data.md 상품 가격.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addShopCartLine,
  pickupChoiceOf,
  readShopCart,
  removeShopCartLine,
  setShopCartLineQuantity,
  shopCartGroupTotal,
  shopCartGroups,
  shopCartInputOf,
  shopCartLineMeta,
  shopCartQuantities,
  shopCartTotal,
  writeShopCart,
  CART_STORAGE_KEY,
} from './cart.ts';

const tee = {
  id: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01',
  title: 'LUMEN 투어 티셔츠',
  icon: 'bag',
  price: 45000,
  shippingFee: 3000,
  sellerName: '(주)스텔라엔터테인먼트',
  perAccountLimit: 2,
};

const lightstick = {
  id: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  title: 'LUMEN 공식 응원봉',
  icon: 'box',
  price: 35000,
  shippingFee: 3000,
  sellerName: '(주)스텔라엔터테인먼트',
  perAccountLimit: 2,
};

test('SCR-015 장바구니 ① 같은 상품·옵션은 한 줄로 합치고 계정당 한도에서 자른다', () => {
  const first = addShopCartLine([], { product: tee, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  assert.equal(first.result, 'added');
  assert.equal(first.lines.length, 1);
  assert.equal(first.lines[0].quantity, 1);

  const second = addShopCartLine(first.lines, { product: tee, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  assert.equal(second.result, 'added');
  assert.equal(second.lines.length, 1);
  assert.equal(second.lines[0].quantity, 2);

  const third = addShopCartLine(second.lines, { product: tee, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  assert.equal(third.result, 'limit');
  assert.equal(third.max, 2);
  assert.equal(third.lines[0].quantity, 2, '한도를 넘겨 담지 않는다');

  // 한도는 옵션이 달라도 같은 상품을 합쳐 센다(서버와 같은 기준)
  const xlBlocked = addShopCartLine(third.lines, { product: tee, quantity: 1, options: { 사이즈: 'XL' }, fulfillment: 'DELIVERY' });
  assert.equal(xlBlocked.result, 'limit');
  assert.equal(xlBlocked.lines.length, 1);

  // 한도가 남아 있으면 옵션이 다른 줄은 따로 담긴다
  const other = { ...tee, id: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e09' };
  const firstOther = addShopCartLine([], { product: other, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  const xl = addShopCartLine(firstOther.lines, { product: other, quantity: 1, options: { 사이즈: 'XL' }, fulfillment: 'DELIVERY' });
  assert.equal(xl.lines.length, 2);

  assert.equal(setShopCartLineQuantity(xl.lines, xl.lines[0].id, 0)[0].quantity, 1, '수량은 1 아래로 내려가지 않는다');
  assert.equal(removeShopCartLine(xl.lines, xl.lines[0].id).length, 1);
});

test('SCR-015 장바구니 ② 판매자·수령 방식이 다르면 묶음이 갈리고 따로 결제한다고 알린다', () => {
  const first = addShopCartLine([], { product: tee, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  assert.equal(first.result, 'added');

  // 같은 판매자·같은 수령 방식은 같은 묶음
  const same = addShopCartLine(first.lines, { product: lightstick, quantity: 1, fulfillment: 'DELIVERY' });
  assert.equal(same.result, 'added');

  // 같은 판매자라도 현장 수령은 다른 묶음(한 주문은 한 수령 방식)
  const site = addShopCartLine(same.lines, { product: lightstick, quantity: 1, fulfillment: 'PICKUP', pickupSlot: { pickupSlotId: 'slot-1', text: '10/25(일) 15:00~16:30' } });
  assert.equal(site.result, 'separate');

  // 다른 판매자도 다른 묶음
  const other = addShopCartLine(site.lines, { product: { ...lightstick, id: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e03', sellerName: '(주)문라이트' }, quantity: 1, fulfillment: 'DELIVERY' });
  assert.equal(other.result, 'separate');

  const groups = shopCartGroups(other.lines);
  assert.equal(groups.length, 3);
  assert.deepEqual(
    groups.map((g) => [g.kind, g.sellerName, g.lines.length]),
    [
      ['ship', '(주)스텔라엔터테인먼트', 2],
      ['site', '(주)스텔라엔터테인먼트', 1],
      ['ship', '(주)문라이트', 1],
    ],
  );
  assert.match(shopCartLineMeta(groups[1].lines[0], true), /현장 수령 10\/25\(일\) 15:00~16:30/);
});

test('SCR-015 장바구니 ③ 배송비는 묶음마다 한 번(가장 큰 값)이고 합계는 서버 가격 기준이다', () => {
  const a = addShopCartLine([], { product: tee, quantity: 2, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' });
  const b = addShopCartLine(a.lines, {
    product: { ...lightstick, shippingFee: 5000 },
    quantity: 1,
    fulfillment: 'DELIVERY',
  });
  const groups = shopCartGroups(b.lines);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].shippingFee, 5000, '같은 판매자·택배는 배송비를 한 번, 가장 큰 값');
  assert.equal(shopCartGroupTotal(groups[0]), 45000 * 2 + 35000 + 5000);
  assert.equal(shopCartTotal(groups), 130000);
  assert.deepEqual(shopCartQuantities(b.lines), { [tee.id]: 2, [lightstick.id]: 1 });
});

test('SCR-015 장바구니 ④ 저장값이 깨졌거나 모양이 틀리면 버리고, 같은 줄은 한 번만 읽는다', () => {
  const memory = new Map();
  const storage = {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, v),
    removeItem: (k) => memory.delete(k),
  };
  assert.deepEqual(readShopCart(storage), []);
  memory.set(CART_STORAGE_KEY, '{');
  assert.deepEqual(readShopCart(storage), []);

  const added = addShopCartLine([], { product: tee, quantity: 1, options: { 사이즈: 'L' }, fulfillment: 'DELIVERY' }).lines;
  writeShopCart(storage, added);
  assert.deepEqual(readShopCart(storage), added);

  memory.set(CART_STORAGE_KEY, JSON.stringify([added[0], added[0], { id: 'broken' }, { ...added[0], id: 'second', quantity: 99 }]));
  const read = readShopCart(storage);
  assert.equal(read.length, 2);
  assert.equal(read[1].quantity, 2, '한도를 넘은 저장값은 한도로 자른다');
});
