// 여러 장 취소의 값(ADR-0672): 함께 보일 표, 합계, 표마다의 결과.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retryableIdsOf, siblingsOf, ticketResultsOf, totalOf } from './cancel-tickets.ts';
import { quoteView } from './view.ts';

test('FR-047 같은 예매번호로 내가 가진 다른 표만 함께 보인다. 번호가 없는 표에는 함께 볼 표가 없다', () => {
  const ticket = { ticketId: 'a', bookingNumber: '2026101400123' };
  const held = [ticket, { ticketId: 'b', bookingNumber: '2026101400123' }, { ticketId: 'c', bookingNumber: '2026101400124' }, { ticketId: 'd', bookingNumber: null }, { ticketId: 'e' }];
  assert.deepEqual(siblingsOf(ticket, held).map((t) => t.ticketId), ['b']);
  // 받은 표와 옛 표는 번호가 없다. 번호 없는 표끼리 묶이면 남의 예매가 섞인다
  assert.deepEqual(siblingsOf({ ticketId: 'd', bookingNumber: null }, held), []);
  assert.deepEqual(siblingsOf({ ticketId: 'e' }, held), []);
});

test('FR-047 한 요청의 상한 10장을 넘겨 고르게 하지 않는다', () => {
  const held = Array.from({ length: 12 }, (_, i) => ({ ticketId: `t${i}`, bookingNumber: '1' }));
  assert.equal(siblingsOf(held[0], held).length + 1, 10);
});

test('FR-047 고른 표의 금액을 더하고, 한 장이라도 계좌가 필요하거나 입장 뒤 환급이면 알린다', () => {
  const quotes = [
    quoteView({ ticketPrice: 100_000, deductionAmount: 10_000, refundAmount: 90_000 }),
    quoteView({ ticketPrice: 50_000, deductionAmount: 5_000, refundAmount: 45_000, refundAccountRequired: true, refundAfterEntryClose: true }),
  ];
  assert.deepEqual(totalOf(quotes), { price: 150_000, deduction: 15_000, refund: 135_000, accountRequired: true, afterEntryClose: true });
  assert.equal(totalOf([]).refund, 0);
});

test('FR-047 표마다의 결과를 고른 차례로 옮기고, 거절된 까닭은 우리 문구로만 보인다', () => {
  const targets = ['a', 'b', 'c', 'd', 'e'].map((ticketId) => ({ ticketId, seatLabel: `좌석 ${ticketId}`, quote: null, blocked: null }));
  const results = ticketResultsOf(
    {
      results: [
        { ticketId: 'b', problem: 'transfer-pending' },
        { ticketId: 'a', cancellation: { cancellationId: 'c1', status: 'REFUNDED', refundAmount: 90_000 } },
        { ticketId: 'c', problem: 'refund-amount-changed' },
        { ticketId: 'd', problem: '<b>모르는 오류</b>' },
      ],
    },
    targets,
  );
  assert.deepEqual(results.map((r) => [r.ticketId, r.result?.kind ?? r.error.kind]), [['a', 'refunded'], ['b', 'transfer'], ['c', 'refund-changed'], ['d', 'conflict'], ['e', 'dependency']]);
  assert.doesNotMatch(results[3].error.text, /모르는 오류/);
  // 금액이 달라진 표와, 답이 없어 처리됐는지 모르는 표만 다시 하게 한다
  assert.deepEqual(retryableIdsOf(results), ['c', 'e']);
});

test('FR-047 모양이 틀린 응답은 모두 처리됐는지 모르는 것으로 본다', () => {
  const targets = [{ ticketId: 'a', seatLabel: '', quote: null, blocked: null }];
  for (const body of [null, {}, { results: '없음' }, { results: [null] }]) assert.equal(ticketResultsOf(body, targets)[0].error.kind, 'dependency');
});
