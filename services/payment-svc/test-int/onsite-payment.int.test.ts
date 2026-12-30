// 매표소 단말기 결제(ADR-0648)를 실제 PostgreSQL 18·실제 HTTP 흉내 서버·실제 저장소로 돈다. 정본: docs/features/payment.md §2.1 '매표소 단말기', docs/features/box-office.md §5·§11 BX-T5·BX-T6·BX-T11.
// 메모리 원장으로 도는 갈래(답 유실, 금액 어긋남 등)는 test/onsite-payment.test.ts에 있다. 여기서는 원장·사건·Outbox의 실제 행, 두 조회 실행기가 서로의 행을 잡지 않는 것, 동시 시작, 정산 원천의 상점 나누기를 본다.
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, type Database, ensureOutboxPartitions, type FakeClock, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { CancelConfirmedPayment, DrizzleConfirmJobs, DrizzleOnsitePayments, DrizzlePaymentToolsStore, OnsitePaymentConflictError, OnsitePayments, PaymentTools, type PaymentUnknownLog, type PaymentUnknownSignals, SimulatorOnsiteGateway } from '../src/modules/payment/server.js';
import { DrizzleSettlementPaymentSource } from '../src/modules/settlement/index.js';
import { onsiteResolver } from '../src/onsite-assembly.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { newId } from './support.js';

const NOW = Date.parse('2027-01-09T08:00:00.000Z');
const AMOUNT = 88_000;
const quiet = () => undefined;
const LOG: PaymentUnknownLog = { amountMismatch: quiet, orderMismatch: quiet, cancelledAtPg: quiet, lateDeposit: quiet, overdue: quiet, noAdapter: quiet, writeFailed: quiet, staleAnswer: quiet, depositReversed: quiet, reversalUnconfirmed: quiet, reversalOverdue: quiet, reversalNoTime: quiet, runError: quiet };
const SIGNALS: PaymentUnknownSignals = { outcome: quiet, overdue: quiet, inFlight: quiet, writeFailure: quiet };

let pgc: PostgresContainer | undefined;
let db: Database;
/** 앱 역할은 Outbox를 읽지 못한다. 사건은 관리 연결로 본다 */
let admin: Database;
let app: SimulatorApp | undefined;
let url: string;
const key = `sim_sk_${randomBytes(16).toString('hex')}`;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 12, applicationName: 'payment-onsite-it' });
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 2, applicationName: 'payment-onsite-it-admin' });
  // 사건은 시험의 시각(NOW)으로 적힌다. 오늘 기준으로 만들면 그날의 파티션이 없다
  await ensureOutboxPartitions(admin, fakeClock({ now: NOW }));
  app = buildSimulatorApp({ secretKey: key, clock: { now: () => NOW }, confirmLatency: { kind: 'none' } });
  url = await app.listen({ host: '127.0.0.1', port: 0 });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.close();
  await admin?.close();
  pgc?.stop();
});

beforeEach(async () => {
  await db.pool.query('truncate payment, payment_cancel, payment_event, payment_confirm_job');
});

function stage(clock: FakeClock = fakeClock({ now: NOW })) {
  const gateway = new SimulatorOnsiteGateway('TOSS', { baseUrl: url, secretKey: key });
  const jobs = (queryLane: 'ONLINE' | 'ONSITE') => new DrizzleConfirmJobs({ database: db, clock, queryLane });
  const onsiteJobs = jobs('ONSITE');
  const resolver = onsiteResolver({ gateway, close: async () => undefined }, { queries: onsiteJobs, log: LOG, signals: SIGNALS, clock, podCount: 1 });
  const payments = new OnsitePayments({ store: new DrizzleOnsitePayments(db), terminal: { port: gateway, pg: 'TOSS' }, clock, log: { rejected: quiet } });
  return {
    clock,
    payments,
    onsiteJobs,
    onlineJobs: jobs('ONLINE'),
    async queryAfter(ms: number) {
      clock.advance(ms);
      await resolver.tick();
      await resolver.whenIdle();
    },
  };
}
const sale = (over: Partial<{ orderId: string; eventId: string; amount: number }> = {}) => ({ orderId: newId(), eventId: newId(), amount: AMOUNT, orderName: '햄릿 2매', terminalId: 'device-1', ...over });
const tap = async (orderId: string, body: object) => {
  const r = await fetch(`${url}/sim/onsite/payments/onsite_${orderId}/tap`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(r.status).toBe(200);
};
/** 그 주문의 다음 요청 한 번은 답을 주지 않고 실제 연결을 끊는다. applied면 단말기는 요청을 받았다 */
const dropNext = async (op: 'onsite-start' | 'onsite-stop', orderId: string, applied: boolean) => {
  const r = await fetch(`${url}/sim/faults`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify({ op, kind: 'drop', applied, orderId, times: 1 }) });
  expect(r.ok).toBe(true);
};
const rowOf = async (orderId: string) => (await db.pool.query('select * from payment where order_id = $1', [orderId])).rows;
const typesOf = async (orderId: string) => (await db.pool.query<{ type: string }>('select e.type from payment_event e join payment p on p.id = e.payment_id where p.order_id = $1 order by e.seq', [orderId])).rows.map((r) => r.type);

describe('원장', () => {
  test('BX-T5 ⑲ 상점 ONSITE·결과 모름으로 한 행을 적고 승인 명령은 만들지 않으며, 승인되면 결과 사건과 RESOLVED를 낸다', async () => {
    const s = stage();
    const input = sale();
    const { paymentId } = await s.payments.start(input, { remainingMs: 3_000 });
    expect(await rowOf(input.orderId)).toEqual([
      expect.objectContaining({ id: paymentId, event_id: input.eventId, order_kind: 'TICKET', pg: 'TOSS', pg_store: 'ONSITE', pg_payment_ref: `onsite_${input.orderId}`, amount: AMOUNT, status: 'UNKNOWN', next_query_at: new Date(NOW + 1_000), query_attempts: 0, approved_at: null }),
    ]);
    expect((await db.pool.query('select 1 from payment_confirm_job')).rowCount).toBe(0);
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(1_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'APPROVED', approved_at: new Date(NOW), next_query_at: null, payment_method_ref: null, card_bin: null })]);
    expect(await typesOf(input.orderId)).toEqual(['ACCEPTED', 'APPROVED', 'RESOLVED']);
    const outbox = await admin.pool.query<{ topic: string }>('select topic from outbox where msg_key = $1', [input.eventId]);
    expect(outbox.rows.map((r) => r.topic)).toEqual(['trade.payments', 'trade.payments']);
  });

  test('BX-T6 ⑬ 동시에 다섯 번 시작해도 행은 하나고 모두 같은 결제 ID를 받는다', async () => {
    const s = stage();
    const input = sale();
    const answers = await Promise.all(Array.from({ length: 5 }, () => s.payments.start(input)));
    expect(new Set(answers.map((a) => a.paymentId)).size).toBe(1);
    expect(await rowOf(input.orderId)).toHaveLength(1);
    await expect(s.payments.start({ ...input, amount: AMOUNT + 1 })).rejects.toBeInstanceOf(OnsitePaymentConflictError);
  });

  test('BX-T6 ⑳ 카드가 거절되면 결과 모름인 채 거절 시각만 적고, 다른 카드로 승인되면 승인이다', async () => {
    const s = stage();
    const input = sale();
    await s.payments.start(input);
    await s.queryAfter(1_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'UNKNOWN', card_declined_at: null })]);
    await tap(input.orderId, { result: 'DECLINE' });
    await s.queryAfter(2_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'UNKNOWN', card_declined_at: new Date(NOW) })]);
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(2_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'APPROVED' })]);
  });

  test('BX-T5 ⑳ 조회가 도는 사이 그만두면 다음 조회가 바로 잡히고, 늦게 끝난 앞 조회가 그 시각을 되돌리지 못한다', async () => {
    const s = stage();
    const input = sale();
    await s.payments.start(input);
    s.clock.advance(1_000);
    const [job] = await s.onsiteJobs.claimDueQueries('TOSS', 10);
    expect(job).toMatchObject({ orderId: input.orderId, queryAttempts: 1 });
    expect(await s.payments.stop(input.orderId)).toBe('STOPPED');
    expect(await s.onsiteJobs.rescheduleQuery(job!, s.clock.now() + 2_000)).toBe(false);
    await s.queryAfter(0);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'FAILED', failure_category: 'EXPIRED' })]);
  });
});

describe('단말기와의 연결이 끊길 때(실제 HTTP)', () => {
  test('BX-T5 ㉒ 시작의 답만 잃으면 결과 모름으로 두고, 카드가 승인되면 조회가 승인으로 끝낸다', async () => {
    const s = stage();
    const input = sale();
    await dropNext('onsite-start', input.orderId, true);
    expect(await s.payments.start(input)).toMatchObject({ result: 'UNKNOWN' });
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'UNKNOWN', failure_category: null })]);
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(1_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'APPROVED' })]);
    expect(await typesOf(input.orderId)).toEqual(['ACCEPTED', 'APPROVED', 'RESOLVED']);
  });

  test('BX-T5 ㉓ 요청이 단말기에 닿지 않았으면 다시 시작해 같은 결제로 이어지고 행은 하나다', async () => {
    const s = stage();
    const input = sale();
    await dropNext('onsite-start', input.orderId, false);
    const lost = await s.payments.start(input);
    expect(lost.result).toBe('UNKNOWN');
    expect(await s.payments.start(input)).toEqual({ paymentId: lost.paymentId, result: 'SENT' });
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(1_000);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ id: lost.paymentId, status: 'APPROVED' })]);
  });

  test('BX-T5 ㉔ 그만두기의 답만 잃으면 모른다고 답하고, 바로 이어진 조회가 실패로 닫는다', async () => {
    const s = stage();
    const input = sale();
    await s.payments.start(input);
    await dropNext('onsite-stop', input.orderId, true);
    expect(await s.payments.stop(input.orderId)).toBe('UNKNOWN');
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'UNKNOWN', next_query_at: new Date(NOW) })]);
    await s.queryAfter(0);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'FAILED', failure_category: 'EXPIRED' })]);
  });

  test('BX-T6 ㉑ 그만두기가 닿지 않은 사이 카드가 승인되면 실패로 닫지 않고 승인으로 끝낸다', async () => {
    const s = stage();
    const input = sale();
    await s.payments.start(input);
    await dropNext('onsite-stop', input.orderId, false);
    expect(await s.payments.stop(input.orderId)).toBe('UNKNOWN');
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(0);
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'APPROVED', amount: AMOUNT })]);
  });
});

describe('조회 실행기 나누기', () => {
  test('BX-T5 ㉑ 온라인 실행기는 단말기 결제를, 단말기 실행기는 온라인 결제를 잡지 않는다', async () => {
    const s = stage();
    const input = sale();
    await s.payments.start(input);
    const online = newId();
    await db.pool.query(
      `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, status_changed_at, next_query_at)
       values ($1, $2, $3, $4, 1, 'TOSS', 'pk-online', 1000, 'UNKNOWN', $5, $6, $6, $6)`,
      [newId(), online, newId(), newId(), `confirm-${online}`, new Date(NOW)],
    );
    s.clock.advance(1_000);
    expect(await s.onlineJobs.hasDueQueries('TOSS')).toBe(true);
    expect((await s.onlineJobs.claimDueQueries('TOSS', 10)).map((j) => j.orderId)).toEqual([online]);
    expect((await s.onsiteJobs.claimDueQueries('TOSS', 10)).map((j) => j.orderId)).toEqual([input.orderId]);
    expect(await s.onlineJobs.hasDueQueries('TOSS')).toBe(false);
  });
});

describe('거절된 환불 다시 보내기(ADR-0690)', () => {
  test('BX-T16 ⑪ 결제사가 거절한 환불을 새 시도로 다시 보내면 한 번만 나가고, 거절되지 않은 취소에는 새 시도를 열지 않는다', async () => {
    const s = stage();
    const input = sale();
    const { paymentId } = await s.payments.start(input);
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(1_000);

    const gateway = new SimulatorOnsiteGateway('TOSS', { baseUrl: url, secretKey: key });
    const guard = { circuitClosed: () => true, admitsQuery: () => true, tryTakeToken: () => true, run: <T>(action: () => Promise<T>) => action() };
    const cancels = new CancelConfirmedPayment({ store: new DrizzleConfirmJobs({ database: db, clock: s.clock }), gateways: { of: () => gateway }, guards: { of: () => guard as never }, clock: s.clock });
    const tools = new PaymentTools({ store: new DrizzlePaymentToolsStore({ database: db }), gateways: { of: () => gateway }, guards: { of: () => guard as never }, clock: s.clock });
    const cancellationId = newId();
    const cancel = (refundAttempt: number) => cancels.execute({ paymentId, cancellationId, amount: AMOUNT, reason: '매표소 MISTAKE', refundAttempt });
    const check = () => tools.refundResendCheck({ action: 'REFUND_RESEND', domain: 'WALKUP', targetId: cancellationId, orderId: input.orderId, cancellationId, attempt: 0, amount: AMOUNT });

    // 앞 시도가 거절된 적이 없으면 새 시도 번호를 받지 않는다
    await expect(cancel(1)).rejects.toMatchObject({ field: 'refund_account' });
    const fault = await fetch(`${url}/sim/faults`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify({ op: 'cancel', kind: 'decline', code: 'NOT_CANCELABLE_PAYMENT', orderId: input.orderId, times: 1 }) });
    expect(fault.ok).toBe(true);
    expect(await cancel(0)).toMatchObject({ result: 'REJECTED' });
    // 같은 시도는 결제사를 다시 부르지 않고 처음 답을 준다
    expect(await cancel(0)).toMatchObject({ result: 'REJECTED' });
    expect(await check()).toMatchObject({ eligible: true, attempt: 0 });

    expect(await cancel(1)).toEqual({ result: 'CANCELLED', cancelledAmount: AMOUNT });
    expect(await cancel(1)).toEqual({ result: 'CANCELLED', cancelledAmount: AMOUNT });
    expect(await check()).toMatchObject({ eligible: false, code: 'PAYMENT_STATE' });
    expect(await rowOf(input.orderId)).toEqual([expect.objectContaining({ status: 'CANCELED', cancelled_amount: AMOUNT })]);
    const rows = await db.pool.query<{ idempotency_key: string; status: string }>('select idempotency_key, status from payment_cancel where payment_id = $1 order by attempt', [paymentId]);
    expect(rows.rows).toEqual([
      { idempotency_key: `cancel-${cancellationId}`, status: 'FAILED' },
      { idempotency_key: `cancel-${cancellationId}-a1`, status: 'CANCELED' },
    ]);
  });
});

describe('정산 원천', () => {
  test('BX-T11 ⑭ 회차의 결제를 상점마다 나눠 준다(현장 결제가 일반 상점의 정산서에 섞이지 않는다)', async () => {
    const s = stage();
    const input = sale();
    const { paymentId } = await s.payments.start(input);
    await tap(input.orderId, { result: 'APPROVE' });
    await s.queryAfter(1_000);
    const source = new DrizzleSettlementPaymentSource(db);
    expect((await source.listEventPayments(input.eventId, 'TOSS', 'ONSITE')).map((p) => [p.paymentId, p.amount, p.status])).toEqual([[paymentId, AMOUNT, 'APPROVED']]);
    expect(await source.listEventPayments(input.eventId, 'TOSS', 'STANDARD')).toEqual([]);
  });
});
