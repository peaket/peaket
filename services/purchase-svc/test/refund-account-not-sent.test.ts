// P-T79 ⑤: 같은 결제의 다른 환급이 끝나지 않아 보내지 않은 계좌 시도는 횟수를 쓰지 않는다(FIX-va-refund-settle-2026-12-17, 시험 담당 va-refund-1217-test).
// 정본: docs/features/transfer-refund.md §3.1(답이 REFUND_ACCOUNT_REQUIRED인데 그 시도의 결제 취소 건이 없으면 계좌 대기는 두고 refund_attempt만 앞 번호로), ADR-0474 결정 3.
// 이 파일은 '건이 만들어졌는가'의 세 답(없다·있다·모른다)을 본다. 실제 PostgreSQL·payment-svc·결제사로 이은 시험은 test-int/va-refund-settle.int.test.ts다.
// 대역은 포트의 짝이다: 취소 행 하나(RefundAccountWrites)와 payment-svc의 답(PaymentCancellations). 시도 되돌리기는 답과 같은 쓰기(saveAnswer)의 refundAttempt·onlyIfAttempt로 온다(계획 §5.2).
import { describe, expect, test } from 'vitest';
import { type CancellationOrders, type PaymentCancellations, RequestRefundAccount, type RefundAccountWrites } from '../src/modules/refund/index.js';

const NOW = Date.parse('2026-12-17T01:00:00.000Z');
const ACCOUNT_ID = '0193f474-0000-7000-8000-000000000011';
const ORDER_ID = '0193f474-0000-7000-8000-0000000000a1';
const TICKET_ID = '0193f474-0000-7000-8000-0000000000d1';
const CANCELLATION_ID = '0193f474-0000-7000-8000-0000000000c1';
const ACCOUNT = { bankCode: '88', accountNumber: '110-222-333333', holderName: '김환불' };
const REFUND_AMOUNT = 90_000;

/** 계좌를 기다리는 취소 행 하나와 그 쓰기 */
function waitingRow(refundAttempt: number) {
  const row = { attempt: refundAttempt, waiting: true, state: 'REFUND_PENDING' as 'REFUND_PENDING' | 'REFUNDED', answer: undefined as string | undefined };
  const orders: CancellationOrders = {
    findByTicket: async () => ({ orderId: ORDER_ID, eventId: ORDER_ID, ticketId: TICKET_ID, seatId: TICKET_ID, payerAccountId: ACCOUNT_ID, ticketPrice: 100_000, bookedAtMs: NOW, saleEndsAtMs: NOW, orderStatus: 'PARTIALLY_REFUNDED' }),
    findCancellation: async () => ({ cancellationId: CANCELLATION_ID, orderId: ORDER_ID, ticketId: TICKET_ID, refundAmount: REFUND_AMOUNT, state: row.state, refundAttempts: 0, refundAttempt: row.attempt, refundAccountRequired: row.waiting }),
  };
  const writes: RefundAccountWrites = {
    beginAttempt: async (q) => {
      if (!row.waiting || row.attempt !== q.oldAttempt) return undefined;
      row.attempt += 1;
      return { attempt: row.attempt, orderId: ORDER_ID, ticketId: TICKET_ID, refundAmount: REFUND_AMOUNT, reason: 'USER', retryAttempts: 0 };
    },
    saveAnswer: async (q: Parameters<NonNullable<RefundAccountWrites['saveAnswer']>>[0] & { readonly refundAttempt?: number; readonly onlyIfAttempt?: number }) => {
      row.answer = q.answer;
      // 실제 저장소의 clearWaiting과 같은 규칙: 지금 번호가 onlyIfAttempt일 때만 되돌린다
      if (q.refundAttempt !== undefined && (q.onlyIfAttempt === undefined || row.attempt === q.onlyIfAttempt)) row.attempt = q.refundAttempt;
    },
    clearWaiting: async () => {
      row.waiting = false;
    },
    updateStatus: async (q) => {
      if (q.status === 'REFUNDED') row.state = 'REFUNDED';
      row.waiting = false;
    },
    markFailed: async () => {
      row.waiting = false;
    },
  };
  return { row, orders, writes };
}

const refill = (f: ReturnType<typeof waitingRow>, payments: PaymentCancellations) =>
  new RequestRefundAccount({ orders: f.orders, writes: f.writes, payments, nowMs: () => NOW }).run({
    accountId: ACCOUNT_ID,
    cancellationId: CANCELLATION_ID,
    account: ACCOUNT,
    reauthToken: undefined,
    idempotencyKey: '0193f474-0000-4000-8000-0000000000e1',
  });

describe('P-T79 ⑤ 계좌가 다시 필요하다는 답과 시도 번호', () => {
  test.each([
    { what: '그 시도의 결제 취소 건이 없으면', before: 0, exists: async () => false, after: 0 },
    { what: '앞서 한 번 쓴 시도가 있고 그 시도의 건이 없으면', before: 1, exists: async () => false, after: 1 },
    { what: '결제사가 계좌를 거절해 건이 있으면', before: 0, exists: async () => true, after: 1 },
    { what: '건이 있는지 모르면(답 없음)', before: 0, exists: async () => undefined, after: 1 },
    { what: '건이 있는지 묻다가 던지면', before: 0, exists: async () => Promise.reject(new Error('payment-svc 멈춤')), after: 1 },
  ])('P-T79 ⑤ 단위 $what refund_attempt $before 은 끝에 $after 이고, 답은 422이며 계좌 대기는 그대로다', async ({ before, exists, after }) => {
    const f = waitingRow(before);
    const asked: number[] = [];
    const payments: PaymentCancellations = {
      cancel: async () => 'REFUND_ACCOUNT_REQUIRED',
      attemptExists: async (q) => {
        asked.push(q.refundAttempt);
        return exists();
      },
    };
    await expect(refill(f, payments)).rejects.toMatchObject({ name: 'RefundAccountRequiredAgain' });
    expect(f.row).toEqual({ attempt: after, waiting: true, state: 'REFUND_PENDING', answer: 'REFUND_ACCOUNT_REQUIRED' });
    // 이번에 올린 시도의 건을 물었다(앞 시도가 아니다)
    expect(asked).toEqual([before + 1]);
  });

  test('P-T79 ⑤ 단위 환급이 끝났으면 시도 번호를 되돌리지 않고 건이 있는지도 묻지 않는다', async () => {
    const f = waitingRow(0);
    let asked = 0;
    const payments: PaymentCancellations = {
      cancel: async () => 'CANCELLED',
      attemptExists: async () => {
        asked += 1;
        return false;
      },
    };
    await expect(refill(f, payments)).resolves.toEqual({ cancellationId: CANCELLATION_ID, status: 'REFUNDED', refundAmount: REFUND_AMOUNT });
    expect({ attempt: f.row.attempt, state: f.row.state, asked }).toEqual({ attempt: 1, state: 'REFUNDED', asked: 0 });
  });
});
