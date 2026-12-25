// 승인 금액이 주문과 다른 결제의 자동 취소(U-08, docs/features/payment.md §2 '금액이 다른 결제의 자동 취소', ADR-0565, P-T83).
// 돈이 스스로 움직이는 길이라 '취소하지 않는다'를 먼저 본다. 실제 PostgreSQL의 한 번 규칙은 test-int/payment-unknown-resolver.int.test.ts가 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PaymentUnknownResolver } from '../src/modules/payment/application/payment-unknown-resolver.js';
import type { CancelResult, PaymentGatewayPort, QueryResult } from '../src/modules/payment/domain/payment-gateway.js';
import { PgCallGuards } from '../src/modules/payment/domain/pg-call-guard.js';
import type { UnknownQueryJob } from '../src/modules/payment/domain/unknown-resolver.js';
import { EVENT_ID, NOW, ORDER_ID, PAYMENT_ID, SECRET_PAYMENT_KEY } from './confirm-cases.js';

const LEDGER = 55_000;
const CHARGED = 60_000;
type Found = Extract<QueryResult, { kind: 'FOUND' }>;
const found = (over: Partial<Found> = {}): QueryResult => ({ kind: 'FOUND', paymentRef: SECRET_PAYMENT_KEY, orderRef: ORDER_ID, status: 'APPROVED', amount: CHARGED, balanceAmount: CHARGED, method: 'CARD', ...over });

async function run(answers: (QueryResult | Error)[], o: { job?: Partial<UnknownQueryJob>; cancel?: CancelResult | Error; claim?: boolean | Error; off?: boolean } = {}) {
  const calls: string[] = [];
  const cancels: unknown[] = [];
  const done: unknown[] = [];
  const resolved: unknown[] = [];
  const logs: string[] = [];
  const gateway = {
    pg: 'SIMULATOR',
    capabilities: () => ({ callsPerSecond: 300 }),
    query: async () => {
      calls.push('query');
      const a = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (a instanceof Error) throw a;
      return a;
    },
    cancel: async (c: unknown) => {
      calls.push('cancel');
      cancels.push(c);
      const r = o.cancel ?? { outcome: 'CANCELLED', balanceAmount: 0 };
      if (r instanceof Error) throw r;
      return r;
    },
  } as unknown as PaymentGatewayPort;
  const clock = fakeClock({ now: NOW });
  const gateways = { of: () => gateway };
  const quiet = new Proxy({}, { get: (_t, name) => () => void logs.push(String(name)) });
  const job: UnknownQueryJob = { paymentId: PAYMENT_ID, orderId: ORDER_ID, eventId: EVENT_ID, attemptNo: 1, pg: 'SIMULATOR', paymentRef: SECRET_PAYMENT_KEY, amount: LEDGER, queryAttempts: 1, claimedNextQueryAtMs: NOW + 15_000, anomalyLogged: false, ...o.job };
  const resolver = new PaymentUnknownResolver({
    queries: { markAnomalyLogged: async () => true, rescheduleQuery: async () => true, finishLateDepositCheck: async () => true, finishReversalCheck: async () => true, markReversalOverdue: async () => true, resolve: async (_j: unknown, f: unknown) => (resolved.push(f), 'APPLIED') } as never,
    gateways,
    log: quiet as never,
    signals: new Proxy({}, { get: () => () => undefined }) as never,
    clock,
    guards: new PgCallGuards({ gateways, podCount: 1, clock, signals: new Proxy({}, { get: () => () => undefined }) as never, log: { throttledFirst: () => undefined } }),
    ...(o.off ? {} : {
      mismatchCancels: {
        claim: async () => {
          calls.push('claim');
          if (o.claim instanceof Error) throw o.claim;
          return o.claim ?? true;
        },
        done: (e: unknown) => void done.push(e),
      },
    }),
  });
  const outcome = await resolver.runJob(job);
  return { calls, cancels, done, resolved, logs, outcome };
}

describe('취소하지 않는다', () => {
  test('P-T83 금액이 같은 정상 결제는 승인으로 끝나고 취소를 부르지 않는다', async () => {
    const r = await run([found({ amount: LEDGER, balanceAmount: LEDGER })]);
    expect(r.resolved).toEqual([expect.objectContaining({ status: 'APPROVED' })]);
    expect(r.calls).toEqual(['query']);
  });

  test.each<[string, QueryResult | Error]>([
    ['다시 물으니 금액이 맞다', found({ amount: LEDGER, balanceAmount: LEDGER })],
    ['다시 물으니 또 다른 금액이다', found({ amount: CHARGED + 1, balanceAmount: CHARGED + 1 })],
    ['다시 물으니 이미 취소됐다', found({ status: 'CANCELED', balanceAmount: 0 })],
    ['다시 물으니 결제가 없다', { kind: 'NOT_FOUND' }],
    ['다시 묻기가 실패한다', { kind: 'UNKNOWN' }],
    ['다시 묻기가 던진다', new Error('timeout')],
  ])('P-T83 한 번은 금액이 달라도 %s면 취소하지 않고 결과 모름으로 둔다', async (_name, second) => {
    const r = await run([found(), second]);
    expect(r.calls).toEqual(['query', 'query']);
    expect(r.resolved).toEqual([]);
    expect(r.logs).toContain('amountMismatch');
  });

  test.each<[string, Partial<Found>, Partial<UnknownQueryJob>]>([
    ['다른 주문의 결제', { orderRef: '0194f000-0000-7000-8000-0000000000ff' }, {}],
    ['다른 결제 키의 답', { paymentRef: 'other-key' }, {}],
    ['일부 취소된 결제', { status: 'PARTIAL_CANCELED', balanceAmount: 10_000 }, {}],
    ['남은 금액이 승인 금액과 다른 답', { balanceAmount: 10_000 }, {}],
    ['금액을 읽지 못한 답', { amount: Number.NaN }, {}],
    ['금액이 0인 답', { amount: 0, balanceAmount: 0 }, {}],
    ['가상계좌처럼 환급 계좌가 필요한 수단', { method: 'OTHER' }, {}],
    ['수단을 모르는 답', { method: undefined }, {}],
    ['입금 대기 결제', {}, { deposit: {} }],
    ['승인 원장의 입금 오류 확인', {}, { reversalCheck: {} }],
    ['실패로 끝난 결제의 늦은 입금 확인', {}, { lateDepositCheck: true }],
    ['이미 자동 취소를 보낸 결제', {}, { mismatchCancelled: true }],
  ])('P-T83 %s는 금액이 달라도 자동으로 취소하지 않는다', async (_name, over, job) => {
    const r = await run([found(over as Partial<Found>)], { job });
    expect(r.calls).not.toContain('claim');
    expect(r.calls).not.toContain('cancel');
  });

  test('P-T83 표시를 이번에 쓰지 못했거나(다른 파드가 먼저 보냄) 쓰기가 실패하면 부르지 않는다', async () => {
    for (const claim of [false, new Error('db')]) {
      const r = await run([found()], { claim });
      expect(r.calls).toEqual(['query', 'query', 'claim']);
      expect(r.done).toEqual([]);
    }
  });

  test('P-T83 기능을 끄면 전처럼 SEV1만 남긴다', async () => {
    const r = await run([found()], { off: true });
    expect(r.calls).toEqual(['query']);
    expect(r.logs).toContain('amountMismatch');
  });
});

describe('한 번만 전액 취소한다', () => {
  test('P-T83 두 번 물어 같은 금액이면 표시를 먼저 쓰고 결제마다 하나인 멱등키로 전액 취소하며, 답만으로 닫지 않는다', async () => {
    const r = await run([found()]);
    expect(r.calls).toEqual(['query', 'query', 'claim', 'cancel']);
    expect(r.cancels).toEqual([{ paymentRef: SECRET_PAYMENT_KEY, amount: 'ALL', reason: 'AMOUNT_MISMATCH', idemKey: `cancel-mismatch-${PAYMENT_ID}`, expectedBalance: CHARGED }]);
    expect(r.done).toEqual([{ orderId: ORDER_ID, result: 'cancelled' }]);
    expect(r.resolved).toEqual([]);
  });

  test.each<[string, CancelResult | Error]>([['모른다고 답함', { outcome: 'UNKNOWN' }], ['처리 중', { outcome: 'CANCEL_PENDING' }], ['거절', { outcome: 'REJECTED' }], ['던짐', new Error('socket')]])('P-T83 취소가 %s이면 결과 모름으로 두고 확인하지 못했다고 남긴다', async (_name, cancel) => {
    const r = await run([found()], { cancel });
    expect(r.calls.filter((c) => c === 'cancel')).toHaveLength(1);
    expect(r.done).toEqual([{ orderId: ORDER_ID, result: 'unconfirmed' }]);
    expect(r.resolved).toEqual([]);
  });

  test('P-T83 보낸 뒤 결제사가 전액 취소라고 답하면 돈을 받지 않은 결제로 닫고, 뒤늦게 금액이 맞는 승인이 와도 승인으로 쓰지 않는다', async () => {
    const closed = await run([found({ status: 'CANCELED', balanceAmount: 0 })], { job: { mismatchCancelled: true } });
    expect(closed.resolved).toEqual([expect.objectContaining({ status: 'CANCELED', result: 'DECLINED' })]);
    const late = await run([found({ amount: LEDGER, balanceAmount: LEDGER })], { job: { mismatchCancelled: true } });
    expect(late.resolved).toEqual([]);
    expect(late.calls).toEqual(['query']);
    // 우리가 보낸 적이 없는 취소는 전처럼 사람이 본다
    const theirs = await run([found({ status: 'CANCELED', balanceAmount: 0 })]);
    expect(theirs.resolved).toEqual([]);
    expect(theirs.logs).toContain('cancelledAtPg');
  });
});
