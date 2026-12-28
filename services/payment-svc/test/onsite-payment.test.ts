// 매표소 단말기 결제(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기', docs/features/box-office.md §5·§11 BX-T5·BX-T6).
// 결제사 흉내 서버와 실제 어댑터·쓰임새·조회 실행기를 잇고, 원장만 메모리다. 실제 DB로 도는 같은 시나리오는 test-int/onsite-payment.int.test.ts가 본다.
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { loadOnsiteTerminalConfig } from '../src/config.js';
import { SimulatorOnsiteGateway } from '../src/modules/payment/adapters/pg/simulator-onsite-gateway.js';
import { OnsitePayments } from '../src/modules/payment/application/onsite-payments.js';
import { parseConfirmPaymentInput, PaymentInputError, PaymentNotFoundError } from '../src/modules/payment/domain/confirm-command.js';
import { OnsitePaymentConflictError, type OnsiteTerminalPort, OnsiteUnavailableError, type StartOnsitePaymentInput } from '../src/modules/payment/domain/onsite-payment.js';
import type { PgName } from '../src/modules/payment/domain/payment-gateway.js';
import { parsePrepareCheckoutInput } from '../src/modules/payment/domain/pg-selection.js';
import type { PaymentUnknownLog, PaymentUnknownSignals } from '../src/modules/payment/domain/ports.js';
import { onsiteResolver } from '../src/onsite-assembly.js';
import { MemoryOnsiteLedger } from './support/memory-onsite-ledger.js';
import { simulatorFetch } from './support/simulator-fetch.js';

const KEY = 'sim_sk_test_0123456789abcdef';
const NOW = Date.parse('2027-01-09T08:00:00.000Z');
const SALE = '0195f3a0-0000-7000-8000-000000000001';
const EVENT = '0195f3a0-0000-7000-8000-0000000000e1';
const AMOUNT = 88_000;
const START: StartOnsitePaymentInput = { orderId: SALE, eventId: EVENT, amount: AMOUNT, orderName: '햄릿 2매', terminalId: 'device-1' };
const REF = `onsite_${SALE}`;

const open: { app: SimulatorApp; resolver: { stop(): Promise<void> } }[] = [];
afterEach(async () => {
  for (const { app, resolver } of open.splice(0)) {
    await resolver.stop();
    await app.close();
  }
});

function harness(o: { autoCancel?: boolean } = {}) {
  const clock = fakeClock({ now: NOW });
  const app = buildSimulatorApp({ secretKey: KEY, clock, sleep: async () => {}, confirmLatency: { kind: 'none' } });
  const ledger = new MemoryOnsiteLedger(clock);
  const gateway = new SimulatorOnsiteGateway('TOSS', { baseUrl: 'http://pg.test', secretKey: KEY, clock, fetch: simulatorFetch(app) });
  const outcomes: [PgName, string][] = [];
  const signals: PaymentUnknownSignals = { outcome: (pg, outcome) => void outcomes.push([pg, outcome]), overdue: () => undefined, inFlight: () => undefined, writeFailure: () => undefined };
  const sev1: string[] = [];
  const quiet = () => undefined;
  const log: PaymentUnknownLog = {
    amountMismatch: ({ orderId }) => void sev1.push(`amount:${orderId}`),
    orderMismatch: ({ orderId }) => void sev1.push(`order:${orderId}`),
    cancelledAtPg: ({ orderId }) => void sev1.push(`cancelled:${orderId}`),
    lateDeposit: quiet, overdue: quiet, noAdapter: quiet, writeFailed: quiet, staleAnswer: quiet, depositReversed: quiet, reversalUnconfirmed: quiet, reversalOverdue: quiet, reversalNoTime: quiet, runError: quiet,
  };
  const reports: string[] = [];
  const resolver = onsiteResolver({ gateway, close: async () => undefined }, { queries: ledger, log, signals, clock, podCount: 1, ...(o.autoCancel === true ? { mismatchCancels: ledger } : {}), mismatchReport: ({ event }) => void reports.push(event) });
  const rejected: string[] = [];
  let woken = 0;
  const payments = new OnsitePayments({ store: ledger, terminal: { port: gateway, pg: 'TOSS' }, clock, log: { rejected: ({ code }) => void rejected.push(code) }, wakeQueries: () => void (woken += 1) });
  open.push({ app, resolver });
  const control = async (url: string, body: object) => {
    const r = await app.inject({ method: 'POST', url, headers: { authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}` }, payload: body });
    return r.statusCode;
  };
  return {
    clock, ledger, payments, outcomes, sev1, reports, rejected,
    woken: () => woken,
    /** 시계를 밀고 조회 실행기를 한 번 돌린다. 부른 조회 수를 준다 */
    async queryAfter(ms: number): Promise<number> {
      clock.advance(ms);
      const { claimed } = await resolver.tick();
      await resolver.whenIdle();
      return claimed;
    },
    tap: (body: object) => control(`/sim/onsite/payments/${REF}/tap`, body),
    fault: async (f: object) => expect(await control('/sim/faults', { orderId: SALE, times: 1, ...f })).toBe(204),
    async pg(): Promise<Record<string, unknown>> {
      const r = await app.inject({ method: 'GET', url: `/v1/payments/${REF}`, headers: { authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}` } });
      return r.json();
    },
  };
}

describe('시작', () => {
  test('BX-T5 ① 원장에 결과 모름으로 적은 뒤에만 단말기로 보내고, 첫 조회는 1초 뒤다', async () => {
    const clock = fakeClock({ now: NOW });
    const ledger = new MemoryOnsiteLedger(clock);
    const atCall: unknown[] = [];
    const port: OnsiteTerminalPort = {
      requestPayment: async (r) => {
        atCall.push({ status: ledger.row(r.orderId).record.status, paymentRef: r.paymentRef, amount: r.amount, terminalId: r.terminalId });
        return { kind: 'SENT' };
      },
      stop: async () => 'STOPPED',
    };
    const payments = new OnsitePayments({ store: ledger, terminal: { port, pg: 'TOSS' }, clock, log: { rejected: () => undefined } });
    const answer = await payments.start(START, { remainingMs: 3_000 });
    expect(answer).toEqual({ paymentId: ledger.row(SALE).record.paymentId, result: 'SENT' });
    expect(atCall).toEqual([{ status: 'UNKNOWN', paymentRef: REF, amount: AMOUNT, terminalId: 'device-1' }]);
    expect(ledger.row(SALE).nextQueryAtMs).toBe(NOW + 1_000);
  });

  test('BX-T6 ① 다시 시작해도 결제는 하나고 같은 결제 ID를 준다', async () => {
    const h = harness();
    const first = await h.payments.start(START);
    expect(await h.payments.start(START)).toEqual(first);
    expect(h.ledger.rows.size).toBe(1);
  });

  test('BX-T6 ② 끝난 결제를 다시 시작하면 단말기에 다시 보내지 않는다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.tap({ result: 'APPROVE' });
    await h.queryAfter(1_000);
    await h.fault({ op: 'onsite-start', kind: 'decline', code: 'SHOULD_NOT_BE_SENT' });
    expect((await h.payments.start(START)).result).toBe('SENT');
    expect(h.rejected).toEqual([]);
  });

  test.each([
    ['금액', { amount: AMOUNT + 1_000 }],
    ['회차', { eventId: '0195f3a0-0000-7000-8000-0000000000e2' }],
  ])('BX-T6 ③ 같은 판매 ID에 %s이 다르면 ALREADY_EXISTS이고 앞 결제는 그대로다', async (_what, over) => {
    const h = harness();
    await h.payments.start(START);
    await expect(h.payments.start({ ...START, ...over })).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect(h.ledger.row(SALE).record).toMatchObject({ amount: AMOUNT, eventId: EVENT, status: 'UNKNOWN' });
  });

  test('BX-T6 ④ 온라인 결제가 이미 있는 주문 ID는 ALREADY_EXISTS다', async () => {
    const h = harness();
    h.ledger.online.add(SALE);
    await expect(h.payments.start(START)).rejects.toBeInstanceOf(OnsitePaymentConflictError);
  });

  test.each([
    ['order_id', { orderId: 'x' }],
    ['event_id', { eventId: '' }],
    ['amount', { amount: 0 }],
    ['amount', { amount: 1.5 }],
    ['order_name', { orderName: '두 줄\n이름' }],
    ['order_name', { orderName: '가'.repeat(101) }],
    ['terminal_id', { terminalId: '' }],
    ['terminal_id', { terminalId: 'a b' }],
  ])('BX-T6 ⑤ 틀린 입력(%s)은 원장에 적지 않는다 [ASVS v5.0.0-2.2.1]', async (field, over) => {
    const h = harness();
    await expect(h.payments.start({ ...START, ...over })).rejects.toEqual(new PaymentInputError(field));
    expect(h.ledger.rows.size).toBe(0);
  });

  test('BX-T5 ② 남은 시간이 모자라면 단말기를 부르지 않고 UNKNOWN으로 답한다(원장은 남는다)', async () => {
    const h = harness();
    expect((await h.payments.start(START, { remainingMs: 250 })).result).toBe('UNKNOWN');
    expect(await h.pg()).toMatchObject({ code: 'NOT_FOUND_PAYMENT' });
    expect(h.ledger.row(SALE).record.status).toBe('UNKNOWN');
  });
});

describe('단말기를 설정하지 않은 환경', () => {
  test('BX-T5 ③ 쓸 수 없다고 답하고, 시작은 FAILED_PRECONDITION이며 아무것도 적지 않는다', async () => {
    const clock = fakeClock({ now: NOW });
    const ledger = new MemoryOnsiteLedger(clock);
    const payments = new OnsitePayments({ store: ledger, clock, log: { rejected: () => undefined } });
    expect(payments.available()).toBe(false);
    await expect(payments.start(START)).rejects.toBeInstanceOf(OnsiteUnavailableError);
    expect(ledger.rows.size).toBe(0);
    expect(harness().payments.available()).toBe(true);
  });
});

describe('결과 확인', () => {
  test('BX-T5 ④ 1시간 동안 카드를 대지 않아도 끝내지 않고 늘 2초마다 묻다가, 승인되면 승인으로 쓴다', async () => {
    const h = harness();
    await h.payments.start(START);
    expect(await h.queryAfter(999)).toBe(0);
    expect(await h.queryAfter(1)).toBe(1);
    for (let i = 0; i < 30; i += 1) {
      expect(await h.queryAfter(1_999)).toBe(0);
      expect(await h.queryAfter(1)).toBe(1);
    }
    expect(await h.queryAfter(60 * 60_000)).toBe(1);
    expect(h.ledger.row(SALE).record.status).toBe('UNKNOWN');
    expect(h.outcomes).toEqual([]);
    await h.tap({ result: 'APPROVE' });
    await h.queryAfter(2_000);
    expect(h.ledger.row(SALE).finish).toEqual({ status: 'APPROVED', result: 'APPROVED', approvedAtMs: h.clock.now() - 2_000, payMethodCategory: 'CARD' });
    expect(h.outcomes).toEqual([['TOSS', 'approved']]);
  });

  test('BX-T6 ⑥ 카드 거절은 실패가 아니다: 다른 카드로 승인되면 승인이다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.tap({ result: 'DECLINE' });
    await h.queryAfter(1_000);
    expect(h.ledger.row(SALE).record.status).toBe('UNKNOWN');
    expect(h.ledger.row(SALE).cardDeclinedAtMs).toBe(NOW);
    await h.tap({ result: 'APPROVE' });
    await h.queryAfter(2_000);
    expect(h.ledger.row(SALE).record.status).toBe('APPROVED');
  });

  test('BX-T6 ⑭ 거절된 적이 없으면 거절 시각이 없고, 다시 거절되면 마지막 시각으로 바뀐다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.queryAfter(1_000);
    expect(h.ledger.row(SALE).cardDeclinedAtMs).toBeUndefined();
    await h.tap({ result: 'DECLINE' });
    await h.queryAfter(2_000);
    await h.tap({ result: 'DECLINE' });
    const again = h.clock.now();
    await h.queryAfter(2_000);
    expect([h.ledger.row(SALE).cardDeclinedAtMs, h.ledger.row(SALE).record.status]).toEqual([again, 'UNKNOWN']);
  });

  test('BX-T5 ⑤ 단말기로 간 답을 잃으면 UNKNOWN이고, 갔던 결제의 승인을 조회가 찾아낸다', async () => {
    const h = harness();
    await h.fault({ op: 'onsite-start', kind: 'pg-error', applied: true });
    expect((await h.payments.start(START)).result).toBe('UNKNOWN');
    await h.tap({ result: 'APPROVE' });
    await h.queryAfter(1_000);
    expect(h.ledger.row(SALE).record.status).toBe('APPROVED');
  });

  test('BX-T5 ⑥ 결제사가 답하지 않는 동안 원장을 바꾸지 않고, 돌아오면 이어서 확인한다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.tap({ result: 'APPROVE' });
    await h.fault({ op: 'query', kind: 'pg-error', applied: false, times: 20 });
    for (let i = 0; i < 20; i += 1) expect(await h.queryAfter(2_000)).toBe(1);
    expect(h.ledger.row(SALE).record.status).toBe('UNKNOWN');
    expect(await h.queryAfter(2_000)).toBe(1);
    expect(h.ledger.row(SALE).record.status).toBe('APPROVED');
  });

  test('BX-T6 ⑦ 금액이 다른 승인은 승인으로 쓰지 않고 SEV1을 한 번 낸다(자동 취소가 꺼져 있으면 돈은 그대로다)', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.tap({ result: 'APPROVE', amount: 8_800 });
    await h.queryAfter(1_000);
    await h.queryAfter(2_000);
    expect(h.ledger.row(SALE).record.status).toBe('UNKNOWN');
    expect(h.sev1).toEqual([`amount:${SALE}`]);
    expect(await h.pg()).toMatchObject({ status: 'DONE', balanceAmount: 8_800 });
  });

  test('BX-T6 ⑧ 자동 취소가 켜져 있으면 금액이 다른 승인을 전액 취소하고 취소로 닫는다', async () => {
    const h = harness({ autoCancel: true });
    await h.payments.start(START);
    await h.tap({ result: 'APPROVE', amount: 8_800 });
    await h.queryAfter(1_000);
    expect(await h.pg()).toMatchObject({ status: 'CANCELED', balanceAmount: 0 });
    expect(h.reports).toEqual(['sent', 'cancelled']);
    await h.queryAfter(2_000);
    expect(h.ledger.row(SALE).record).toMatchObject({ status: 'CANCELED', wasApproved: false });
    expect(await h.payments.stop(SALE)).toBe('STOPPED');
  });
});

describe('그만두기', () => {
  test('BX-T5 ⑦ 닫은 뒤 조회를 바로 당겨 실패(만료)로 끝낸다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.queryAfter(1_000);
    expect(await h.payments.stop(SALE)).toBe('STOPPED');
    expect(h.woken()).toBe(1);
    expect(await h.queryAfter(0)).toBe(1);
    expect(h.ledger.row(SALE).finish).toMatchObject({ status: 'FAILED', failureCategory: 'EXPIRED' });
    expect(await h.tap({ result: 'APPROVE' })).toBe(409);
    expect(await h.payments.stop(SALE)).toBe('STOPPED');
  });

  test('BX-T5 ⑧ 시작이 단말기에 닿지 않은 판매도 그만두면 끝나고, 늦은 시작은 카드를 받지 못한다', async () => {
    const h = harness();
    await h.fault({ op: 'onsite-start', kind: 'pg-error', applied: false });
    await h.payments.start(START);
    expect(await h.payments.stop(SALE)).toBe('STOPPED');
    expect((await h.payments.start(START)).result).toBe('UNKNOWN');
    expect(h.rejected).toEqual(['ONSITE_PAYMENT_CLOSED']);
    await h.queryAfter(0);
    expect(h.ledger.row(SALE).record.status).toBe('FAILED');
  });

  test('BX-T5 ⑨ 그사이 승인됐으면 ALREADY_APPROVED이고 승인으로 끝난다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.tap({ result: 'APPROVE' });
    expect(await h.payments.stop(SALE)).toBe('ALREADY_APPROVED');
    await h.queryAfter(0);
    expect(h.ledger.row(SALE).record.status).toBe('APPROVED');
    expect(await h.payments.stop(SALE)).toBe('ALREADY_APPROVED');
  });

  test('BX-T5 ⑩ 닫았는지 모르면 UNKNOWN이고, 조회가 결과를 정한다', async () => {
    const h = harness();
    await h.payments.start(START);
    await h.fault({ op: 'onsite-stop', kind: 'pg-error', applied: true });
    expect(await h.payments.stop(SALE)).toBe('UNKNOWN');
    await h.queryAfter(0);
    expect(h.ledger.row(SALE).record.status).toBe('FAILED');
  });

  test('BX-T5 ⑪ 없는 판매는 NOT_FOUND, 틀린 ID는 INVALID_ARGUMENT다', async () => {
    const h = harness();
    await expect(h.payments.stop(SALE)).rejects.toBeInstanceOf(PaymentNotFoundError);
    await expect(h.payments.stop('x')).rejects.toEqual(new PaymentInputError('order_id'));
  });
});

describe('온라인 결제와 섞이지 않는다', () => {
  test('BX-T6 ⑨ 승인 명령에 상점 ONSITE가 오면 INVALID_ARGUMENT다', () => {
    const input = { orderId: SALE, attemptId: SALE, attemptNo: 1, eventId: EVENT, pg: 'TOSS', pgStore: 'ONSITE', paymentRef: { kind: 'toss' as const, paymentKey: 'pk' }, amount: AMOUNT, authenticatedAtMs: NOW };
    expect(() => parseConfirmPaymentInput(input, NOW)).toThrow(new PaymentInputError('payment_store'));
    expect(parseConfirmPaymentInput({ ...input, pgStore: 'STANDARD' }, NOW).pgStore).toBe('STANDARD');
  });

  test('BX-T6 ⑩ 단말기 결제의 참조로 온라인 승인을 부를 수 없다', () => {
    const input = { orderId: SALE, attemptId: SALE, attemptNo: 1, eventId: EVENT, pg: 'TOSS', paymentRef: { kind: 'toss' as const, paymentKey: REF }, amount: AMOUNT, authenticatedAtMs: NOW };
    expect(() => parseConfirmPaymentInput(input, NOW)).toThrow(new PaymentInputError('payment_key'));
  });

  test('BX-T6 ⑪ 결제창 준비에 상점 ONSITE가 오면 INVALID_ARGUMENT다(POL-036)', () => {
    const input = { orderKind: 'TICKET', orderId: SALE, attemptId: SALE, eventId: EVENT, amount: AMOUNT, orderName: '햄릿 2매', payMethod: 'CARD', paymentStore: 'ONSITE' };
    expect(() => parsePrepareCheckoutInput(input)).toThrow(new PaymentInputError('payment_store'));
    expect(parsePrepareCheckoutInput({ ...input, paymentStore: 'STANDARD' }).amount).toBe(AMOUNT);
  });
});

describe('설정', () => {
  const env = { PEAKET_ENV: 'local', PEAKET_PG_ONSITE_URL: 'http://127.0.0.1:8790', PEAKET_PG_ONSITE_SECRET_KEY: KEY };

  test('BX-T5 ⑫ 값이 없으면 단말기 결제가 없고, 결제사는 비면 토스다', () => {
    expect(loadOnsiteTerminalConfig({ PEAKET_ENV: 'prod' })).toBeUndefined();
    expect(loadOnsiteTerminalConfig(env)).toEqual({ baseUrl: 'http://127.0.0.1:8790', secretKey: KEY, channel: 'TOSS' });
    expect(loadOnsiteTerminalConfig({ ...env, PEAKET_PG_ONSITE_CHANNEL: 'SIMULATOR' })?.channel).toBe('SIMULATOR');
  });

  test.each([
    ['운영', { PEAKET_ENV: 'prod' }, /local·ci·demo/],
    ['staging', { PEAKET_ENV: 'staging' }, /local·ci·demo/],
    ['환경 이름 없음', { PEAKET_ENV: undefined }, /local·ci·demo/],
    ['키 없음', { PEAKET_PG_ONSITE_SECRET_KEY: undefined }, /함께 적는다/],
    ['주소 없음', { PEAKET_PG_ONSITE_URL: '' }, /함께 적는다/],
    ['실제 결제사 키', { PEAKET_PG_ONSITE_SECRET_KEY: 'test_sk_0123456789abcdef' }, /시뮬레이터용/],
    ['포트원', { PEAKET_PG_ONSITE_CHANNEL: 'PORTONE' }, /TOSS나 SIMULATOR/],
    ['주소 모양', { PEAKET_PG_ONSITE_URL: 'ftp://x' }, /http\(s\)/],
  ])('BX-T5 ⑬ %s이면 시작하지 않는다 [ASVS v5.0.0-13.4.2]', (_what, over, message) => {
    expect(() => loadOnsiteTerminalConfig({ ...env, ...over })).toThrow(message);
  });
});
