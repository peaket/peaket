// 문의하기의 관련 주문 선택지 시험(R-T27, d5 §5.30, openapi InquiryCreate.orderRef·OrderSummary).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderOptionOf, orderOptionsOf } from './orders.ts';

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
