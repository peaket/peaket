// 문의하기의 관련 주문 선택지 시험(R-T27, d5 §5.30, openapi InquiryCreate.orderRef·OrderSummary).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goodsOrderOptionOf, orderOptionOf, orderOptionsOf } from './orders.ts';

const order = (over = {}) => ({
  orderId: 'ord-1',
  bookingNumber: '2026101400123',
  eventId: 'evt-lumen',
  eventTitle: 'LUMEN 콘서트 2026 서울',
  eventStartsAt: '2026-10-25T09:00:00.000Z',
  tiers: [{ tierName: 'R석', quantity: 2 }],
  amount: 308000,
  status: 'CONFIRMED',
  createdAt: '2026-10-14T08:00:00.000Z',
  ...over,
});

test('R-T27 ② 내 주문을 예매번호(orderRef)·공연·회차·좌석·매수로 된 선택지로 바꾼다', () => {
  assert.deepEqual(orderOptionOf(order()), {
    value: '2026101400123',
    label: 'LUMEN 콘서트 2026 서울 · 10/25(일) 18:00 · R석 2매 · 예매번호 2026101400123',
  });
  // 굿즈처럼 회차·좌석이 없는 주문도 예매번호로 고를 수 있다
  assert.deepEqual(orderOptionOf(order({ eventTitle: 'LUMEN 공식 응원봉', eventStartsAt: undefined, tiers: [] })), {
    value: '2026101400123',
    label: 'LUMEN 공식 응원봉 · 예매번호 2026101400123',
  });
  assert.equal(orderOptionOf(order({ bookingNumber: '  ' })), undefined);
});

test('R-T27 ② 같은 예매번호는 한 번만 고르게 하고, 주문이 없으면 빈 목록이다', () => {
  const list = orderOptionsOf([order(), order({ orderId: 'ord-2' }), order({ bookingNumber: '2026101800010', orderId: 'ord-3' })]);
  assert.deepEqual(
    list.map((o) => o.value),
    ['2026101400123', '2026101800010'],
  );
  assert.deepEqual(orderOptionsOf([]), []);
});

const goods = (over = {}) => ({
  orderId: 'shop-1',
  orderNumber: 'M261203000001',
  fulfillment: 'DELIVERY',
  status: 'PAID',
  totalAmount: 15300,
  items: [{ itemId: 'item-1', productId: 'p-1', name: '공식 응원봉', quantity: 1, status: 'SHIPPED' }],
  createdAt: '2026-12-03T01:00:00.000Z',
  ...over,
});

test('F-06-5 관련 주문 선택지에 굿즈 주문번호도 넣는다', () => {
  assert.deepEqual(goodsOrderOptionOf(goods()), {
    value: 'M261203000001',
    label: '공식 응원봉 · 12/3(목) 10:00 · 택배 · 주문번호 M261203000001',
  });
  assert.deepEqual(goodsOrderOptionOf(goods({ items: [goods().items[0], { ...goods().items[0], itemId: 'item-2', productId: 'p-2', name: '공식 후드' }] })), {
    value: 'M261203000001',
    label: '공식 응원봉 외 1건 · 12/3(목) 10:00 · 택배 · 주문번호 M261203000001',
  });
  assert.equal(goodsOrderOptionOf(goods({ orderNumber: '  ' })), undefined);
  assert.equal(goodsOrderOptionOf(goods({ fulfillment: 'PICKUP' }))?.label.includes('현장 수령'), true);
});

test('F-06-5 티켓·굿즈 선택지를 주문 시각 내림차순으로 섞고 같은 값은 한 번만 준다', () => {
  const list = orderOptionsOf([order({ createdAt: '2026-12-01T01:00:00.000Z' })], [goods()]);
  assert.deepEqual(
    list.map((o) => o.value),
    ['M261203000001', '2026101400123'],
  );
  assert.deepEqual(orderOptionsOf([order({ bookingNumber: 'M261203000001' })], [goods()]).length, 1);
});
