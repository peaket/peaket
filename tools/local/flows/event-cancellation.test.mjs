// 회차 취소·연기 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compensationOf } from './lib/event-change.mjs';
import { scheduleOf } from './lib/event.mjs';
import { joinRefunds } from './lib/money.mjs';
import { answerOf } from './lib/orders.mjs';

const MINUTE = 60_000;

test('LCH-150 짧은 판매 일정: 판매와 입장을 줄여도 공연 시작은 판매 종료 24시간 뒤다', () => {
  const openAt = Date.parse('2027-01-04T03:00:00.000Z');
  const short = scheduleOf(openAt, { saleMs: 6 * MINUTE, entryAfterSaleMs: 15 * MINUTE });
  assert.equal(short.entryOpensAt, '2027-01-04T03:21:00.000Z');
  assert.equal(short.startsAt, '2027-01-05T03:06:00.000Z');
  assert.deepEqual(scheduleOf(openAt), { openAt: '2027-01-04T03:00:00.000Z', entryOpensAt: '2027-01-04T04:00:00.000Z', startsAt: '2027-01-05T04:00:00.000Z', endsAt: '2027-01-05T06:00:00.000Z' });
});

test('LCH-150 배상 금액: 산 금액의 10%이고 원 미만은 올린다', () => {
  assert.deepEqual([66_000, 33_333, 0].map(compensationOf), [6_600, 3_334, 0]);
});

test('LCH-150 환불 견주기: 주문마다 네 원장을 나란히 놓고, 원장에 없는 결제는 0원 환불과 가른다', () => {
  const ledgers = {
    charges: [{ order_ref: 'a', amount: 100, canceled_amount: 70 }],
    payments: [{ orderId: 'a', amount: 100, cancelled: 70, cancels: 70 }],
    refunds: [{ orderId: 'a', amount: 30 }, { orderId: 'a', amount: 40 }, { orderId: 'other', amount: 9 }],
  };
  assert.deepEqual(joinRefunds(ledgers, ['a', 'b']), [
    { orderId: 'a', paid: 100, simulator: 70, payment: 70, cancels: 70, purchase: 70 },
    { orderId: 'b', paid: -1, simulator: -1, payment: -1, cancels: -1, purchase: 0 },
  ]);
});

test('LCH-150 거절한 답의 이름: 오류는 상태와 이름을, 성공은 상태만 적는다', () => {
  assert.equal(answerOf({ status: 409, body: { type: 'https://peaket.example/problems/event-cancelled' } }), '409/event-cancelled');
  assert.equal(answerOf({ status: 200, body: { type: 'x' } }), '200');
  assert.equal(answerOf({ status: 502, body: undefined }), '502');
});
