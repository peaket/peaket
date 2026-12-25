// 환불이 끝난 주문에 새 승인이 오면 '닫힌 주문에 과금'으로 SEV1과 CS 건 후보를 남긴다(소유자 결정 D25-8 라3, payment §2, P-T39).
import { describe, expect, test } from 'vitest';
import { decidePaymentResult, PAYMENT_RESULT_HOLD_LOG } from '../src/modules/booking/domain/payment-result.js';

const order = (over: Record<string, unknown> = {}) => ({ status: 'REFUNDED', amount: 55_000, acceptedPg: 'TOSS', paymentEventSeq: 3, ...over }) as never;
const event = (over: Record<string, unknown> = {}) => ({ type: 'APPROVED', eventSeq: 4, amount: 55_000, pg: 'TOSS', ...over }) as never;

describe('환불이 끝난 주문에 온 새 승인', () => {
  test('P-T39 새 순번의 승인·입금 대기는 닫힌 주문 과금으로 보류하고 SEV1이다', () => {
    for (const type of ['APPROVED', 'AWAITING_DEPOSIT']) expect(decidePaymentResult(event({ type }), order())).toEqual({ kind: 'HOLD', reason: 'CHARGED_ON_CLOSED_ORDER' });
    expect(PAYMENT_RESULT_HOLD_LOG.CHARGED_ON_CLOSED_ORDER.severity).toBe('SEV1');
  });

  test('P-T39 이미 반영한 승인이 다시 오면 건너뛰고, 일부만 환불한 주문은 전처럼 SEV2 보류다', () => {
    expect(decidePaymentResult(event({ eventSeq: 3 }), order())).toEqual({ kind: 'SKIP', reason: 'DUPLICATE' });
    expect(decidePaymentResult(event(), order({ status: 'PARTIALLY_REFUNDED' }))).toEqual({ kind: 'HOLD', reason: 'IMPOSSIBLE' });
  });
});
