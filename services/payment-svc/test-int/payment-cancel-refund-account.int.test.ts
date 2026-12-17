// 결제 후 일반 취소의 가상계좌 갈래(P-T71 ①~⑥, BUILD_ORDER GAT-090, BAT-420-rest, 시험 담당 l3-b420-test)를 실제 PostgreSQL 18·실제 gRPC 서버·
// 실제 결제사 어댑터(시뮬레이터 토스 모양 SimulatorPaymentGateway, PortoneGateway)·실제 HTTP 시뮬레이터로 돈다. 결제사 HTTP는 받은 본문을 기록하는 fetch로 감싼다.
// 정본: docs/features/payment.md §6 '가상계좌 환불 계좌 전달의 첫 구현'(가상계좌였는지·계약·결제 후 일반 취소의 가상계좌 갈래·'구현에서 정한 것' ①~⑤), §11 P-T71.
// 원장 행은 시험이 넣는다(입금 확정까지 간 가상계좌 = 수출 사건 AWAITING_DEPOSIT·APPROVED가 있는 APPROVED 행, 입금 흐름 자체는 payment-deposit.int.test.ts).
// 시뮬레이터 쪽 결제는 인증·승인·입금 HTTP로 실제로 만든다(가상계좌는 입금까지 해 DONE).
// P-T76의 '새 시도'는 같은 취소 ID의 다음 시도 번호다. 다른 취소 ID가 앞 진행 중 행을 만나는 것은 맨 아래 P-T79가 본다(2026-12-17 ADR-0474).
// 계좌 글 누설: 시험 계좌번호(110987654321)·예금주(김환불)를 결제 DB의 모든 표 모든 행과 로그에서 찾는다.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import * as grpc from '@grpc/grpc-js';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, createPlatformLogger, type Database, fakeClock, PlatformMetrics } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { SimulatorPaymentGateway } from '../src/modules/payment/adapters/pg/simulator-gateway.js';
import {
  CancelConfirmedPayment,
  CancelPayment,
  DrizzleConfirmJobs,
  DrizzlePaymentStore,
  GetPaymentDetail,
  NoKeyVirtualAccountCipher,
  paymentPackage,
  paymentServiceHandlers,
  PortoneGateway,
  PromPaymentDepositSignals,
  StaticPaymentGateways,
} from '../src/modules/payment/server.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { failure, type PaymentClient, paymentClient, putPayment, unary } from './support.js';

const NOW = Date.parse('2026-11-19T01:00:00.000Z');
const KEY = `sim_sk_${randomBytes(16).toString('hex')}`;
const WEBHOOK_SECRET = `whsec_${randomBytes(32).toString('base64')}`;
const AMOUNT = 60_000;
/** 시험 계좌(다른 값과 겹치지 않는 글, 계획 §5). 요청에는 하이픈을 넣어 보내고 결제사 본문에는 숫자만 가야 한다(정본 ②) */
const ACCOUNT_NO = '110-987-654321';
const ACCOUNT_DIGITS = '110987654321';
const HOLDER = '김환불';
const REFUND_ACCOUNT = { bank_code: '88', account_number: ACCOUNT_NO, holder_name: HOLDER };

let pgc: PostgresContainer | undefined;
let admin: Database;
let hot: Database;
let app: SimulatorApp;
let simUrl: string;
let client: PaymentClient | undefined;
let server: { port: number; close(): Promise<void> } | undefined;
let metrics: PlatformMetrics;
const logs: string[] = [];
const clock = fakeClock({ now: NOW });

/**
 * 어댑터가 보낸 HTTP 한 번
 */
interface Sent {
  call: string;
  body: unknown;
  status: number | 'dropped';
}
const sent: Sent[] = [];
/** 취소 호출이 실어 보낸 멱등키(시도별 키를 확인한다. `sent`의 정확 일치 단언은 그대로 둔다) */
const sentIdem: { call: string; idempotencyKey: string | null }[] = [];
/** 결제사 단건 조회를 부르기 직전의 끼어들 자리(P-T79 ⑨) */
let beforeQuery: (() => Promise<void>) | undefined;
/** 결제사가 취소에 답한 뒤 우리가 받기 직전의 자리(P-T79 ⑨). 멱등키를 받는다 */
let afterCancelSent: ((idempotencyKey: string | null) => Promise<void>) | undefined;
/** 멱등키마다 결제사 취소 요청을 가로채는 자리(P-T79 ⑨ 세부 8). send를 부르면 실제로 보낸다. 부르지 않고 만든 답을 주면 결제사는 처리하지 않은 것이다 */
const intercepts = new Map<string, (send: () => Promise<Response>) => Promise<Response>>();
/** 흉내 서버의 delay 장애에 이 값을 주면 처리하기 직전에 멈추고, 문을 열 때까지 기다린다(받을 때의 잔액 검사는 이미 지났다) */
const HELD_MS = 4_321;
const heldInPg: (() => void)[] = [];
/**
 * 잔액이 원장과 어긋난 SEV1. CancelConfirmedPayment의 새 의존 log.balanceMismatch로 받는다(이름은 이 시험이 정했다. 계획 '실패 확인' 참고).
 * 실제 줄의 kind는 payment-cancel-balance-mismatch다(docs/observability.md)
 */
const mismatches: Record<string, unknown>[] = [];
const balanceLog = { log: { balanceMismatch: (e: Record<string, unknown>) => void mismatches.push(e) } };

const basic = `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`;
const control = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: basic }): Promise<{ status: number; body: Record<string, unknown> }> => {
  const r = await fetch(`${simUrl}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown> };
};

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'refund-account-it-admin' });
  hot = createDatabase({ url: pgc.url, profile: 'general', max: 8, applicationName: 'refund-account-it-hot' });
  app = buildSimulatorApp({ secretKey: KEY, clock: { now: () => clock.now() }, confirmLatency: { kind: 'none' }, portoneWebhookSecret: WEBHOOK_SECRET, sleep: (ms) => new Promise((done) => void (ms === HELD_MS ? heldInPg.push(() => done()) : setTimeout(done, ms))) });
  simUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  const recording: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`;
    const raw = init?.body === undefined || init.body === null ? undefined : String(init.body);
    const body: unknown = raw === undefined ? undefined : JSON.parse(raw);
    sentIdem.push({ call, idempotencyKey: new Headers(init?.headers).get('idempotency-key') });
    if (call.startsWith('GET ')) await beforeQuery?.();
    try {
      const intercept = call.endsWith('/cancel') ? intercepts.get((new Headers(init?.headers).get('idempotency-key') ?? '').replaceAll('"', '')) : undefined;
      const res = intercept === undefined ? await fetch(input, init) : await intercept(() => fetch(input, init));
      sent.push({ call, body, status: res.status });
      if (call.endsWith('/cancel')) await afterCancelSent?.((new Headers(init?.headers).get('idempotency-key') ?? '').replaceAll('"', ''));
      return res;
    } catch (err) {
      sent.push({ call, body, status: 'dropped' });
      throw err;
    }
  };
  const gateways = new StaticPaymentGateways([
    new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: KEY, clientKey: 'sim_ck_test_client', fetch: recording }),
    new PortoneGateway({ baseUrl: simUrl, secret: KEY, storeId: 'store-sim', channelKey: 'channel-sim', webhookSecrets: [WEBHOOK_SECRET], isTest: true, fetch: recording }),
  ]);
  metrics = new PlatformMetrics('payment-svc');
  const depositSignals = new PromPaymentDepositSignals().register(metrics.registry);
  const jobs = new DrizzleConfirmJobs({ database: hot, clock });
  const store = new DrizzlePaymentStore({ database: hot, batchDatabase: hot });
  const confirmed = new CancelConfirmedPayment({ store: jobs, gateways, guards: { of: () => ({ circuitClosed: () => true, tryTakeToken: () => true }) as never }, clock, refundAccountSignals: depositSignals, ...balanceLog });
  const cancelPayment = new CancelPayment({ execute: async () => Promise.reject(new Error('입금 전 취소 갈래가 아니다')) } as never, confirmed, jobs);
  const getPayment = new GetPaymentDetail({ reader: store, signals: depositSignals, cipher: new NoKeyVirtualAccountCipher(), depositLog: { infoMissing: () => {}, accountUnsaved: () => {}, accountUnopened: () => {} }, depositSignals, clock });
  const logger = createPlatformLogger({
    service: 'payment-svc',
    env: 'local',
    version: 'test',
    clock,
    level: 'debug',
    destination: new Writable({
      write: (chunk, _e, cb) => {
        for (const l of String(chunk).split('\n')) if (l.trim()) logs.push(l);
        cb();
      },
    }),
  });
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [
      {
        definition: paymentPackage().PaymentService.service,
        handlers: paymentServiceHandlers(
          {
            accept: { execute: async () => Promise.reject(new Error('이 시험은 승인 명령을 부르지 않는다')) } as never,
            batchGet: { execute: async () => Promise.reject(new Error('이 시험은 결과 당기기를 부르지 않는다')) } as never,
            getPayment,
            cancelPayment,
          },
          (method, err) => logger.error({ method, err }, 'payment-grpc-failed'),
        ),
      },
    ],
  });
  client = paymentClient(`127.0.0.1:${server.port}`);
}, 180_000);

afterAll(async () => {
  client?.close();
  await server?.close();
  await app?.close();
  await Promise.allSettled([admin?.close(), hot?.close()]);
  pgc?.stop();
});

beforeEach(async () => {
  await admin.pool.query('truncate payment, payment_cancel, payment_event, payment_confirm_job');
  expect((await control('DELETE', '/sim/faults')).status).toBe(204);
  sent.length = 0;
  sentIdem.length = 0;
  logs.length = 0;
  mismatches.length = 0;
  beforeQuery = undefined;
  afterCancelSent = undefined;
  intercepts.clear();
  for (const go of heldInPg.splice(0)) go();
});

const DEPOSITED = [
  { seq: 1, type: 'AWAITING_DEPOSIT', exported: true },
  { seq: 2, type: 'APPROVED', exported: true },
] as const;

/** 시뮬레이터 토스 모양 결제(가상계좌면 입금까지)와 그에 맞춘 원장 행 */
async function tossPaid(o: { virtual: boolean }): Promise<{ paymentId: string; paymentKey: string; orderId: string }> {
  const orderId = randomUUID();
  const a = await control('POST', '/sim/authenticate', { orderId, amount: AMOUNT, orderName: '공연 티켓', ...(o.virtual ? { method: '가상계좌' } : {}) });
  const paymentKey = a.body.paymentKey as string;
  const confirmed = await control('POST', '/v1/payments/confirm', { paymentKey, orderId, amount: AMOUNT });
  expect(confirmed.body.status).toBe(o.virtual ? 'WAITING_FOR_DEPOSIT' : 'DONE');
  if (o.virtual) expect((await control('POST', `/sim/deposits/${paymentKey}`)).body.status).toBe('DONE');
  const seeded = await putPayment(admin, { status: 'APPROVED', pg: 'SIMULATOR', amount: AMOUNT, approvedAtMs: NOW - 60_000, events: o.virtual ? DEPOSITED : [{ seq: 1, type: 'APPROVED', exported: true }] });
  await admin.pool.query('update payment set pg_payment_ref = $2, order_id = $3 where id = $1', [seeded.paymentId, paymentKey, orderId]);
  return { paymentId: seeded.paymentId, paymentKey, orderId };
}

/** 시뮬레이터 포트원 모양 가상계좌 결제(입금까지)와 원장 행 */
async function portoneVirtualPaid(): Promise<{ paymentId: string; portonePaymentId: string }> {
  const orderId = randomUUID();
  const auth = await control('POST', '/sim/portone/authenticate', { orderId, amount: AMOUNT, orderName: '공연 티켓', method: '가상계좌' });
  expect(auth.status).toBe(200);
  const { paymentId: portonePaymentId, paymentToken, txId } = auth.body as { paymentId: string; paymentToken: string; txId: string };
  const c = await control('POST', `/payments/${portonePaymentId}/confirm`, { paymentToken, totalAmount: AMOUNT, currency: 'KRW', isTest: true }, { authorization: `PortOne ${KEY}`, 'idempotency-key': `"confirm-${orderId}"` });
  expect(c.status).toBe(200);
  expect((await control('POST', `/sim/deposits/${portonePaymentId}`)).body.status).toBe('DONE');
  const seeded = await putPayment(admin, { status: 'APPROVED', pg: 'PORTONE', amount: AMOUNT, approvedAtMs: NOW - 60_000, events: DEPOSITED });
  await admin.pool.query('update payment set pg_payment_ref = $2, pg_tx_id = $3 where id = $1', [seeded.paymentId, portonePaymentId, txId]);
  return { paymentId: seeded.paymentId, portonePaymentId };
}

/** CancelPayment 답의 결과·누적 취소액(remaining_cancellable은 시뮬레이터 토스 모양에서 비어 견주지 않는다) */
const cancel = async (paymentId: string, cancellationId: string, o: { amount?: number; account?: Record<string, string>; attempt?: number; distinct?: boolean } = {}) => {
  const r = await unary(client!, 'CancelPayment', {
    payment_id: paymentId,
    cancellation_id: cancellationId,
    reason: '관객 취소',
    amount: { krw: o.amount ?? 25_000 },
    ...(o.attempt === undefined ? {} : { refund_attempt: o.attempt }),
    ...(o.account ? { refund_account: o.account } : {}),
    ...(o.distinct === undefined ? {} : { distinct_refund: o.distinct }),
  });
  return { result: r.result, cancelled_amount: r.cancelled_amount };
};
const ledger = async (paymentId: string) => (await admin.pool.query('select status, cancelled_amount from payment where id = $1', [paymentId])).rows[0] as { status: string; cancelled_amount: number };
const cancelRows = async (paymentId: string) =>
  (await admin.pool.query('select idempotency_key, amount, expected_balance, status from payment_cancel where payment_id = $1 order by created_at', [paymentId])).rows as { idempotency_key: string; amount: number; expected_balance: number; status: string }[];
/** BAT-425: 실패 까닭(SUPERSEDED)과 시도 번호까지 읽는다. 새 시험만 쓴다(기존 정확 일치 단언은 cancelRows 그대로) */
const cancelRowsFull = async (paymentId: string) =>
  (
    await admin.pool.query(
      'select idempotency_key, attempt, amount, expected_balance, status, fail_reason from payment_cancel where payment_id = $1 order by idempotency_key',
      [paymentId],
    )
  ).rows as { idempotency_key: string; attempt: number; amount: number; expected_balance: number; status: string; fail_reason: string | null }[];
/** 앞 진행 중 행을 10분 창 밖(11분 전)으로 옮긴다. 새 계좌 시도는 창을 기다리지 않고 조회로 닫는다 */
const ageCancelRow = async (paymentId: string, idempotencyKey: string) => {
  await admin.pool.query('update payment_cancel set created_at = $3 where payment_id = $1 and idempotency_key = $2', [paymentId, idempotencyKey, new Date(NOW - 11 * 60_000)]);
};
const eventTypes = async (paymentId: string) => (await admin.pool.query('select type from payment_event where payment_id = $1 order by seq', [paymentId])).rows.map((r) => (r as { type: string }).type);
const simBalance = async (key: string) => Number((await control('GET', `/v1/payments/${key}`)).body.balanceAmount);
const calls = (prefix: string) => sent.filter((s) => s.call.startsWith(prefix));

/** 결제 DB의 모든 공개 표·모든 행을 글로 읽어 계좌 글이 있는지 본다 */
async function leakIn(): Promise<string[]> {
  const tables = (await admin.pool.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).rows.map((r) => (r as { table_name: string }).table_name);
  const found: string[] = [];
  for (const t of tables) {
    const rows = (await admin.pool.query(`select t::text as line from "${t}" t`)).rows as { line: string }[];
    for (const r of rows) for (const needle of [ACCOUNT_NO, ACCOUNT_DIGITS, HOLDER]) if (r.line.includes(needle)) found.push(`${t}:${needle}`);
  }
  for (const l of logs) for (const needle of [ACCOUNT_NO, ACCOUNT_DIGITS, HOLDER]) if (l.includes(needle)) found.push(`log:${needle}`);
  return found;
}

const metric = async (pg: string): Promise<number> => {
  const line = (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith(`payment_cancel_refund_account_ignored_total{pg="${pg}"}`));
  return Number(line?.split(' ').at(-1) ?? Number.NaN);
};

describe('P-T71 결제 후 일반 취소의 가상계좌 갈래 [실제 PostgreSQL·gRPC·어댑터·시뮬레이터]', () => {
  test('P-T71 ① 토스 모양: 계좌를 실은 가상계좌 취소는 결제사 본문 refundReceiveAccount에 그 계좌(숫자만)가 정확히 실리고 25,000원이 한 번 나가며, DB 모든 행·로그에 계좌 글이 없다 [ASVS v5.0.0-14.2.4]', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const r = await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT });
    expect(r).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`)).toEqual([
      { call: `POST /v1/payments/${p.paymentKey}/cancel`, body: { cancelReason: '관객 취소', cancelAmount: 25_000, refundReceiveAccount: { bank: '88', accountNumber: ACCOUNT_DIGITS, holderName: HOLDER } }, status: 200 },
    ]);
    expect(await simBalance(p.paymentKey)).toBe(35_000);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'CANCELED' }]);
    expect(await leakIn()).toEqual([]);
  });

  test('P-T71 ① 포트원: 계좌를 실은 가상계좌 취소는 refundAccount에 bank SHINHAN·number·holderName이 실리고 currentCancellableAmount 60,000과 함께 한 번 나가며 계좌 글이 남지 않는다 [ASVS v5.0.0-14.2.4]', async () => {
    const p = await portoneVirtualPaid();
    const cancellationId = randomUUID();
    const r = await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT });
    expect(r).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls(`POST /payments/${p.portonePaymentId}/cancel`)).toEqual([
      {
        call: `POST /payments/${p.portonePaymentId}/cancel`,
        body: { storeId: 'store-sim', reason: '관객 취소', amount: 25_000, currentCancellableAmount: 60_000, refundAccount: { bank: 'SHINHAN', number: ACCOUNT_DIGITS, holderName: HOLDER } },
        status: 200,
      },
    ]);
    expect(await simBalance(p.portonePaymentId)).toBe(35_000);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    expect(await leakIn()).toEqual([]);
  });

  test('P-T71 ② 계좌 없는 가상계좌 취소는 결제사 호출 0·payment_cancel 0행·사건 그대로이고 CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED다(시뮬레이터 잔액 60,000 그대로)', async () => {
    const p = await tossPaid({ virtual: true });
    const before = await eventTypes(p.paymentId);
    const r = await cancel(p.paymentId, randomUUID());
    expect(r).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(sent).toEqual([]);
    expect(await cancelRows(p.paymentId)).toEqual([]);
    expect(await eventTypes(p.paymentId)).toEqual(before);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
    // 모양이 틀린 계좌(21자리)도 계좌 없음과 같다(정본 ②)
    const bad = await cancel(p.paymentId, randomUUID(), { account: { ...REFUND_ACCOUNT, account_number: '1'.repeat(21) } });
    expect(bad).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(sent.filter((s) => s.call.endsWith('/cancel'))).toEqual([]);
    expect(await cancelRows(p.paymentId)).toEqual([]);
  });

  test('P-T71 ③ 계좌를 실어 보낸 취소가 결제사 커밋 뒤 끊긴 행을 계좌 없이 다시 부르면 결제사 취소 0·조회 1이고, 반영이라 CANCELLED·행 CANCELED·돈은 한 번이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: true })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    // 끊김이 실제로 있었고 끊긴 자리는 결제사 커밋 뒤였다
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual(['dropped']);
    expect(await simBalance(p.paymentKey)).toBe(35_000);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED' }]);
    sent.length = 0;

    expect(await cancel(p.paymentId, cancellationId)).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'CANCELED' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    expect(await simBalance(p.paymentKey)).toBe(35_000);
  });

  test('P-T71 ③ 결제사가 반영하기 전에 끊긴 행을 계좌 없이 다시 부르면 결제사 취소 0·조회 1이고 REFUND_ACCOUNT_REQUIRED이며 행은 진행 중(REQUESTED) 그대로다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: false })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual(['dropped']);
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
    sent.length = 0;

    expect(await cancel(p.paymentId, cancellationId)).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  // BAT-420-rest 리뷰 반영 RV-03(정본 변경 반영, 시험 담당 l3-b420-test): 정본 §6 '구현에서 정한 것' ④가 '같은 취소 ID = 같은 답'으로 바뀌어 다시 부름의 답을 REJECTED에서 REFUND_ACCOUNT_REQUIRED로 고쳤다
  test('P-T71 ④ 결제사가 계좌를 거절하면(000으로 시작하는 계좌번호, INVALID_REFUND_ACCOUNT_NUMBER) 행 FAILED·REFUND_ACCOUNT_REQUIRED이고 돈은 나가지 않으며, 같은 취소 ID를 맞는 계좌로 다시 불러도 결제사 0·같은 답 REFUND_ACCOUNT_REQUIRED다(새 멱등키는 GAT-130)', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const r = await cancel(p.paymentId, cancellationId, { account: { ...REFUND_ACCOUNT, account_number: '000-987-654321' } });
    expect(r).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`)).toEqual([
      { call: `POST /v1/payments/${p.paymentKey}/cancel`, body: { cancelReason: '관객 취소', cancelAmount: 25_000, refundReceiveAccount: { bank: '88', accountNumber: '000987654321', holderName: HOLDER } }, status: 400 },
    ]);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'FAILED' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
    sent.length = 0;
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(calls('POST ')).toEqual([]);
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  test('P-T71 ⑤ 카드 결제에 온 계좌는 결제사 본문에 없고 payment_cancel_refund_account_ignored_total{pg="SIMULATOR"}이 1 오르며 취소는 그대로 된다. 계좌 없는 카드 취소는 지표를 올리지 않는다', async () => {
    const p = await tossPaid({ virtual: false });
    const before = await metric('SIMULATOR');
    expect(await cancel(p.paymentId, randomUUID(), { account: REFUND_ACCOUNT, amount: 10_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 10_000 } });
    const http = calls(`POST /v1/payments/${p.paymentKey}/cancel`);
    expect(http).toHaveLength(1);
    expect(http[0]!.body).toEqual({ cancelReason: '관객 취소', cancelAmount: 10_000 });
    expect(await metric('SIMULATOR')).toBe(before + 1);
    expect(await cancel(p.paymentId, randomUUID(), { amount: 10_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } });
    expect(await metric('SIMULATOR')).toBe(before + 1);
    expect(await simBalance(p.paymentKey)).toBe(40_000);
    expect(await leakIn()).toEqual([]);
  });

  test('P-T71 ⑥ GetPayment virtual_account_paid: 입금 확정 뒤 참, 부분 취소 뒤에도 참, 카드·입금 기한이 지나 끝난 결제(FAILED)·입금 대기는 거짓이다', async () => {
    const va = await tossPaid({ virtual: true });
    const card = await tossPaid({ virtual: false });
    const get = async (orderId: string) => unary(client!, 'GetPayment', { order_id: orderId });
    expect(await get(va.orderId)).toMatchObject({ virtual_account_paid: true, status: 'PAYMENT_STATUS_APPROVED' });
    expect(await get(card.orderId)).toMatchObject({ virtual_account_paid: false });
    await cancel(va.paymentId, randomUUID(), { account: REFUND_ACCOUNT });
    expect(await get(va.orderId)).toMatchObject({ virtual_account_paid: true, status: 'PAYMENT_STATUS_PARTIAL_CANCELED' });
    const expired = await putPayment(admin, {
      status: 'FAILED',
      pg: 'SIMULATOR',
      amount: AMOUNT,
      events: [
        { seq: 1, type: 'AWAITING_DEPOSIT', exported: true },
        { seq: 2, type: 'FAILED', exported: true },
      ],
    });
    expect(await get(expired.orderId)).toMatchObject({ virtual_account_paid: false });
    const awaiting = await putPayment(admin, { status: 'AWAITING_DEPOSIT', pg: 'SIMULATOR', amount: AMOUNT, events: [{ seq: 1, type: 'AWAITING_DEPOSIT', exported: true }] });
    expect(await get(awaiting.orderId)).toMatchObject({ virtual_account_paid: false });
  });
});

// BAT-420-rest 리뷰 반영 RV-02·RV-03·RV-04 재현(P-T73 ①②③, P-T74 ③, 시험 담당 l3-b420-test, 2026-11-19).
// 정본: docs/features/payment.md §6 '구현에서 정한 것' ②(포트원 대응표 밖 코드는 행을 만들기 전에 모양이 틀린 계좌와 같다)·④(같은 취소 ID = 같은 답, fail_reason)·⑥(같은 멱등키에는 첫 본문만, 멱등키 재사용 답은 UNKNOWN), §11 P-T73·P-T74.
describe('P-T73·P-T74 같은 취소 ID의 다시 부름과 계좌 [실제 PostgreSQL·gRPC·어댑터·시뮬레이터]', () => {
  const failReason = async (paymentId: string) => (await admin.pool.query('select status, fail_reason from payment_cancel where payment_id = $1', [paymentId])).rows as { status: string; fail_reason: string | null }[];

  test('P-T73 ① 계좌를 실어 보낸 취소가 결과 모름(결제사 반영 전에 끊김)으로 진행 중일 때 다른 계좌(예금주 김결제·김 결제)로 다시 부르면 결제사 취소 0·조회 1이고 결제사 기록의 본문은 첫 본문 하나뿐이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: false })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    const first = calls(`POST /v1/payments/${p.paymentKey}/cancel`);
    expect(first.map((s) => s.status)).toEqual(['dropped']);
    for (const holder_name of ['김결제', '김 결제']) {
      sent.length = 0;
      const r = await cancel(p.paymentId, cancellationId, { account: { bank_code: '88', account_number: '220-111-222333', holder_name } });
      expect(r, holder_name).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
      expect(calls('POST '), holder_name).toEqual([]);
      expect(calls(`GET /v1/payments/${p.paymentKey}`), holder_name).toHaveLength(1);
    }
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED' }]);
    // 결제사(시뮬레이터) 쪽에는 첫 본문만 닿았다: 다른 계좌 본문이 멱등키 재사용으로 걸린 적이 없고 잔액도 그대로다
    expect(first[0]!.body).toMatchObject({ refundReceiveAccount: { bank: '88', accountNumber: ACCOUNT_DIGITS, holderName: HOLDER } });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  test('P-T76 ② 계좌를 실은 시도(1)가 결과 모름으로 남은 뒤 계좌 없이 같은 시도를 다시 부르면 새 전송 0·조회 1로 정산하고 이중 환급이 없다 [ASVS v5.0.0-2.3.3]', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    // 결제사 커밋 뒤 끊김: 돈은 나갔고 payment_cancel은 REQUESTED(시도 1)로 남는다
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: true })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual(['dropped']);
    expect(await simBalance(p.paymentKey)).toBe(35_000);
    const before = await admin.pool.query<{ idempotency_key: string; amount: number; expected_balance: number; status: string; attempt: number }>(
      'select idempotency_key, amount, expected_balance, status, attempt from payment_cancel where payment_id = $1',
      [p.paymentId],
    );
    expect(before.rows).toEqual([{ idempotency_key: `cancel-${cancellationId}-a1`, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED', attempt: 1 }]);
    sent.length = 0;

    // RV-01(높음): purchase의 재시도는 계좌를 저장하지 않아 계좌 없이 온다. 같은 시도의 행이 있으면 거절이 아니라 조회로 정산해야 한다
    expect(await cancel(p.paymentId, cancellationId, { attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    const after = await admin.pool.query<{ status: string; attempt: number }>('select status, attempt from payment_cancel where payment_id = $1', [p.paymentId]);
    expect(after.rows).toEqual([{ status: 'CANCELED', attempt: 1 }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    // 새 전송이 없었으므로 돈은 첫 시도 한 번만 나갔다(이중 환급 0)
    expect(await simBalance(p.paymentKey)).toBe(35_000);
  });

  // RV-21(높음): a1이 CANCEL_PENDING으로 남은 뒤 같은 시도(a1)를 계좌 없이 다시 부르고 조회가 아직 '반영 아님'이면,
  // 지금은 REFUND_ACCOUNT_REQUIRED(422)라 purchase가 계좌 대기로 멈춘다. 같은 시도의 재시도는 202 대기(CANCEL_PENDING·UNKNOWN)여야
  // 재시도 루프가 a1을 계속 조회한다(ADR-0316 결정 4, B9). 새 전송 0·조회 1·행 CANCEL_PENDING 그대로다.
  test('P-T76 ②_RV21_CANCEL_PENDING인_같은_시도의_재시도_조회가_반영_아니면_계좌_요구가_아니라_대기이고_새_전송_0이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const idemKey = `cancel-${cancellationId}-a1`;
    await admin.pool.query(
      `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at)
       values ($1, $2, $3, 1, 25000, '관객 취소', false, 60000, 'CANCEL_PENDING', $4)`,
      [randomUUID(), p.paymentId, idemKey, new Date(NOW)],
    );
    sent.length = 0;
    const answer = await cancel(p.paymentId, cancellationId, { attempt: 1 });
    expect(answer.result).not.toBe('CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED');
    expect(['CANCEL_RESULT_CANCEL_PENDING', 'CANCEL_RESULT_UNKNOWN']).toContain(answer.result);
    // 새 전송 0, 조회 1
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: idemKey, amount: 25_000, expected_balance: 60_000, status: 'CANCEL_PENDING' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  // RV-30(낮음): 같은 키로 계좌를 실은 두 요청이 겹치거나 답을 저장하기 전에 끊기면, 두 번째 부름도 계좌를 실은 채
  // 같은 시도(a1)에 닿는다. 그 시도는 이미 계좌를 받았으므로 조회가 '반영 아님'이어도 계좌를 다시 요구하지 않고
  // CANCEL_PENDING(202 대기)을 줘야 purchase가 같은 202를 재생한다(ADR-0316 결정 4, B9).
  test('P-T76 ②_RV30_계좌를_실은_같은_시도의_재시도가_반영_아니면_계좌_요구가_아니라_대기다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const idemKey = `cancel-${cancellationId}-a1`;
    await admin.pool.query(
      `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at)
       values ($1, $2, $3, 1, 25000, '관객 취소', false, 60000, 'CANCEL_PENDING', $4)`,
      [randomUUID(), p.paymentId, idemKey, new Date(NOW)],
    );
    sent.length = 0;
    const answer = await cancel(p.paymentId, cancellationId, { attempt: 1, account: REFUND_ACCOUNT });
    expect(answer).toEqual({ result: 'CANCEL_RESULT_CANCEL_PENDING', cancelled_amount: { krw: 0 } });
    // 새 전송 0, 조회 1이고 행·원장·잔액은 그대로다
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: idemKey, amount: 25_000, expected_balance: 60_000, status: 'CANCEL_PENDING' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  test('P-T73 ② 결제사가 멱등키 재사용(IDEMPOTENCY_KEY_REUSED)으로 답하면 UNKNOWN이고 행은 진행 중(REQUESTED) 그대로다(FAILED 아님)', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    // 같은 멱등키(cancel-{취소 ID})에 다른 본문을 먼저 남긴다(계좌 없는 가상계좌 취소라 돈은 나가지 않고 400이 저장된다)
    const earlier = await control('POST', `/v1/payments/${p.paymentKey}/cancel`, { cancelReason: '다른 본문', cancelAmount: 1_000 }, { authorization: basic, 'idempotency-key': `cancel-${cancellationId}` });
    expect(earlier.status).toBe(400);
    const r = await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT });
    expect(r).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    // 장애 주입이 끼어들었다: 결제사가 멱등키 재사용으로 답했다
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual([422]);
    expect(await cancelRows(p.paymentId)).toEqual([{ idempotency_key: `cancel-${cancellationId}`, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED' }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  test('P-T73 ③ 계좌 거절로 끝난 행은 fail_reason REFUND_ACCOUNT_INVALID이고, 같은 취소 ID를 맞는 계좌로 다시 부르면 결제사 0·REFUND_ACCOUNT_REQUIRED다(같은 취소 ID = 같은 답)', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    expect(await cancel(p.paymentId, cancellationId, { account: { ...REFUND_ACCOUNT, account_number: '000-987-654321' } })).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(await failReason(p.paymentId)).toEqual([{ status: 'FAILED', fail_reason: 'REFUND_ACCOUNT_INVALID' }]);
    sent.length = 0;
    for (const account of [REFUND_ACCOUNT, undefined]) {
      const again = await cancel(p.paymentId, cancellationId, account ? { account } : {});
      expect(again, account ? '계좌 있음' : '계좌 없음').toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    }
    expect(calls('POST ')).toEqual([]);
    expect(await simBalance(p.paymentKey)).toBe(AMOUNT);
  });

  test('P-T73 ③ 대조: 다른 업무 거절(NOT_CANCELABLE_PAYMENT)로 끝난 행은 REJECTED·fail_reason 빔이고 다시 불러도 REJECTED·결제사 0이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'decline', code: 'NOT_CANCELABLE_PAYMENT' })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_REJECTED' });
    expect(await failReason(p.paymentId)).toEqual([{ status: 'FAILED', fail_reason: null }]);
    sent.length = 0;
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_REJECTED' });
    expect(calls('POST ')).toEqual([]);
  });

  test('P-T74 ③ 포트원 대응표에 없는 은행 코드(04)는 payment_cancel 0행·결제사 0·REFUND_ACCOUNT_REQUIRED이고, 같은 취소 ID를 대응표에 있는 코드(88)로 다시 부르면 결제사로 간다', async () => {
    const p = await portoneVirtualPaid();
    const cancellationId = randomUUID();
    expect(await cancel(p.paymentId, cancellationId, { account: { ...REFUND_ACCOUNT, bank_code: '04' } })).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 0 } });
    expect(await cancelRows(p.paymentId)).toEqual([]);
    expect(calls(`POST /payments/${p.portonePaymentId}/cancel`)).toEqual([]);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls(`POST /payments/${p.portonePaymentId}/cancel`)).toHaveLength(1);
    expect(await simBalance(p.portonePaymentId)).toBe(35_000);
  });
});

// BAT-425 검증 보강(2026-11-20, 732d2437): 계획 §9 M1~M5·M9a의 실제 PostgreSQL 경로.
// 지금까지 P-T76 ①③④는 단위 대역(`listInProgressCancels`·`settlePriorConfirmedCancel` 호출 차례)만 봤다.
// 여기서는 새 SQL(조건부 UPDATE·부분 유일·시도별 멱등키)을 실제 payment_cancel 행과 결제사 조회로 지나가게 한다.
describe('P-T76 이중 환불 가드와 시도별 멱등키 [실제 PostgreSQL·gRPC·어댑터·시뮬레이터]', () => {
  const OTHER_ACCOUNT = { bank_code: '88', account_number: '220-111-222333', holder_name: '김결제' };

  /** 앞 진행 중 행을 심는다(11분 전). 실제 흐름으로는 첫 계좌 시도가 결과 모름으로 남긴 행이다 */
  const seedInProgress = async (paymentId: string, idempotencyKey: string, status: 'REQUESTED' | 'CANCEL_PENDING', attempt = 0) => {
    await admin.pool.query(
      `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at)
       values ($1, $2, $3, $4, 25000, '관객 취소', false, 60000, $5, $6)`,
      [randomUUID(), paymentId, idempotencyKey, attempt, status, new Date(NOW - 11 * 60_000)],
    );
  };

  test('P-T76 ①_같은_취소_ID의_새_계좌_시도는_앞_진행중_행을_조회로_닫고_새_전송_0·이중_환급_0이다', async () => {
    const p = await tossPaid({ virtual: true });
    const firstCancel = randomUUID();
    // 결제사는 취소를 반영했지만 응답이 끊겨 payment_cancel은 REQUESTED로 남는다
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: true })).status).toBe(204);
    expect(await cancel(p.paymentId, firstCancel, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual(['dropped']);
    expect(await simBalance(p.paymentKey)).toBe(35_000);
    expect(await cancelRowsFull(p.paymentId)).toEqual([
      { idempotency_key: `cancel-${firstCancel}`, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED', fail_reason: null },
    ]);
    await ageCancelRow(p.paymentId, `cancel-${firstCancel}`);
    sent.length = 0;
    sentIdem.length = 0;

    // 다른 계좌·같은 취소 ID의 시도 1. 결제사에 새 전송을 보내기 전에 앞 행을 조회로 닫아야 한다
    expect(await cancel(p.paymentId, firstCancel, { account: OTHER_ACCOUNT, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    const rows = await cancelRowsFull(p.paymentId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.idempotency_key === `cancel-${firstCancel}`)).toEqual({
      idempotency_key: `cancel-${firstCancel}`,
      attempt: 0,
      amount: 25_000,
      expected_balance: 60_000,
      status: 'CANCELED',
      fail_reason: null,
    });
    // 새 시도는 앞 행의 반영으로 끝났음을 CANCELED 행으로 남긴다(원장은 더하지 않는다)
    expect(rows.find((r) => r.idempotency_key === `cancel-${firstCancel}-a1`)).toEqual({
      idempotency_key: `cancel-${firstCancel}-a1`,
      attempt: 1,
      amount: 25_000,
      expected_balance: 60_000,
      status: 'CANCELED',
      fail_reason: null,
    });
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    expect(await simBalance(p.paymentKey)).toBe(35_000);
    expect(await leakIn()).toEqual([]);
  });

  test('P-T76 ①_M9a_앞_행이_반영_아니면_FAILED(SUPERSEDED)로_닫고_새_시도는_새_멱등키로_한_번만_보낸다', async () => {
    const p = await tossPaid({ virtual: true });
    const firstCancel = randomUUID();
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'drop', applied: false })).status).toBe(204);
    expect(await cancel(p.paymentId, firstCancel, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual(['dropped']);
    expect(await simBalance(p.paymentKey)).toBe(60_000);
    await ageCancelRow(p.paymentId, `cancel-${firstCancel}`);
    sent.length = 0;
    sentIdem.length = 0;

    expect(await cancel(p.paymentId, firstCancel, { account: REFUND_ACCOUNT, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    // 결제사 1회 조회 + 1회 새 전송. 조회가 '반영 아님'이라 옛 행을 닫은 뒤 새 본문을 보낸다
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`)).toHaveLength(1);
    expect(sentIdem.filter((s) => s.call.startsWith('POST /v1/payments/')).map((s) => s.idempotencyKey)).toEqual([`cancel-${firstCancel}-a1`]);
    const rows = await cancelRowsFull(p.paymentId);
    expect(rows.find((r) => r.idempotency_key === `cancel-${firstCancel}`)).toEqual({
      idempotency_key: `cancel-${firstCancel}`,
      attempt: 0,
      amount: 25_000,
      expected_balance: 60_000,
      status: 'FAILED',
      fail_reason: 'SUPERSEDED',
    });
    expect(rows.find((r) => r.idempotency_key === `cancel-${firstCancel}-a1`)).toMatchObject({ attempt: 1, status: 'CANCELED' });
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    expect(await simBalance(p.paymentKey)).toBe(35_000);

    // 옛 시도(0)를 다시 부르면 결제사 0·REJECTED다(ADR-0316 B4)
    sent.length = 0;
    expect(await cancel(p.paymentId, firstCancel)).toEqual({ result: 'CANCEL_RESULT_REJECTED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);
  });

  test('P-T76 ②_같은_취소_ID의_새_시도는_-a2_키로_나가고_같은_시도의_재시도·옛_시도는_결제사_0이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    // 시도 1은 결제사 업무 거절로 FAILED가 된다
    expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'decline', code: 'NOT_CANCELABLE_PAYMENT' })).status).toBe(204);
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_REJECTED' });
    expect((await cancelRowsFull(p.paymentId)).find((r) => r.idempotency_key === `cancel-${cancellationId}-a1`)).toMatchObject({ attempt: 1, status: 'FAILED' });
    sent.length = 0;
    sentIdem.length = 0;

    // 시도 2는 새 멱등키로 결제사에 한 번 나간다
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT, attempt: 2 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(sentIdem.filter((s) => s.call.startsWith('POST /v1/payments/')).map((s) => s.idempotencyKey)).toEqual([`cancel-${cancellationId}-a2`]);
    expect((await cancelRowsFull(p.paymentId)).find((r) => r.idempotency_key === `cancel-${cancellationId}-a2`)).toMatchObject({ attempt: 2, status: 'CANCELED' });

    // 같은 시도(2)의 재시도는 자기 행이 CANCELED라 결제사 0이다
    sent.length = 0;
    expect(await cancel(p.paymentId, cancellationId, { attempt: 2 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);

    // 옛 시도(1)를 다시 부르면 결제사 0·REJECTED다
    expect(await cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_REJECTED', cancelled_amount: { krw: 25_000 } });
    expect(calls('POST ')).toEqual([]);
    expect(await simBalance(p.paymentKey)).toBe(35_000);
  });

  test('P-T76 ③_앞_행이_CANCEL_PENDING이면_새_계좌_시도는_새_전송_0·결과_모름이고_행은_그대로다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const prior = `cancel-${cancellationId}`;
    await seedInProgress(p.paymentId, prior, 'CANCEL_PENDING');
    sent.length = 0;
    sentIdem.length = 0;

    const answer = await cancel(p.paymentId, cancellationId, { account: OTHER_ACCOUNT, attempt: 1 });
    expect(answer.result).toBe('CANCEL_RESULT_UNKNOWN');
    expect(calls('POST ')).toEqual([]);
    expect(calls('GET ')).toEqual([]);
    expect(await cancelRowsFull(p.paymentId)).toEqual([{ idempotency_key: prior, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'CANCEL_PENDING', fail_reason: null }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(60_000);
  });

  test('P-T76 ③_앞_진행중_행이_둘이면_잔액으로_가르지_않고_새_전송_0·결과_모름이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const first = `cancel-${cancellationId}`;
    const second = `cancel-${cancellationId}-a1`;
    await seedInProgress(p.paymentId, first, 'REQUESTED');
    await seedInProgress(p.paymentId, second, 'REQUESTED', 1);
    sent.length = 0;
    sentIdem.length = 0;

    expect((await cancel(p.paymentId, cancellationId, { account: OTHER_ACCOUNT, attempt: 2 })).result).toBe('CANCEL_RESULT_UNKNOWN');
    expect(calls('POST ')).toEqual([]);
    expect(calls('GET ')).toEqual([]);
    expect((await cancelRowsFull(p.paymentId)).map((r) => [r.idempotency_key, r.status]).sort()).toEqual(
      [
        [first, 'REQUESTED'],
        [second, 'REQUESTED'],
      ].sort(),
    );
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
  });

  test('P-T76 ③_앞_행_조회가_실패하면_닫지_않고_새_전송_0·결과_모름이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const prior = `cancel-${cancellationId}`;
    await seedInProgress(p.paymentId, prior, 'REQUESTED');
    expect((await control('POST', '/sim/faults', { op: 'query', times: 1, orderId: p.orderId, kind: 'pg-error', applied: false })).status).toBe(204);
    sent.length = 0;
    sentIdem.length = 0;

    expect((await cancel(p.paymentId, cancellationId, { account: OTHER_ACCOUNT, attempt: 1 })).result).toBe('CANCEL_RESULT_UNKNOWN');
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect((await cancelRowsFull(p.paymentId)).find((r) => r.idempotency_key === prior)).toMatchObject({ status: 'REQUESTED', fail_reason: null });
    expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    expect(await simBalance(p.paymentKey)).toBe(60_000);
  });

  test('P-T76 ④_조회가_반영이어도_다른_취소가_원장에_반영됐으면_새_전송_0·원장_그대로·결과_모름이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const prior = `cancel-${cancellationId}`;
    await seedInProgress(p.paymentId, prior, 'REQUESTED');
    // 결제사 잔액은 25,000원이 나간 35,000원이지만, 원장에는 다른 취소 10,000원이 먼저 반영돼 잔액으로 어느 행인지 가를 수 없다
    expect(
      (
        await control(
          'POST',
          `/v1/payments/${p.paymentKey}/cancel`,
          { cancelReason: '다른 취소', cancelAmount: 25_000, refundReceiveAccount: { bank: '88', accountNumber: ACCOUNT_DIGITS, holderName: HOLDER } },
          { authorization: basic, 'idempotency-key': `other-${randomUUID()}` },
        )
      ).status,
    ).toBe(200);
    await admin.pool.query("update payment set cancelled_amount = 10000, status = 'PARTIAL_CANCELED' where id = $1", [p.paymentId]);
    sent.length = 0;
    sentIdem.length = 0;

    expect((await cancel(p.paymentId, cancellationId, { account: OTHER_ACCOUNT, attempt: 1 })).result).toBe('CANCEL_RESULT_UNKNOWN');
    expect(calls('POST ')).toEqual([]);
    expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
    expect(await cancelRowsFull(p.paymentId)).toEqual([{ idempotency_key: prior, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED', fail_reason: null }]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 10_000 });
    expect(await simBalance(p.paymentKey)).toBe(35_000);
  });

  test('P-T76 ④_옛_행을_조건부로_닫지_못하면(0행)_새_전송_0·결과_모름이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    const prior = `cancel-${cancellationId}`;
    await seedInProgress(p.paymentId, prior, 'REQUESTED');
    // 조건부 UPDATE가 0행이 되는 경합을 DB에서 만든다(REQUESTED→FAILED만 건너뛴다)
    await admin.pool.query(`
      create or replace function p_t76_keep_requested() returns trigger language plpgsql as $$
      begin
        if old.status = 'REQUESTED' and new.status = 'FAILED' then return null; end if;
        return new;
      end $$;
      create trigger p_t76_keep_requested before update on payment_cancel for each row execute function p_t76_keep_requested();
    `);
    try {
      sent.length = 0;
      sentIdem.length = 0;
      expect((await cancel(p.paymentId, cancellationId, { account: OTHER_ACCOUNT, attempt: 1 })).result).toBe('CANCEL_RESULT_UNKNOWN');
      expect(calls('POST ')).toEqual([]);
      expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
      expect(await cancelRowsFull(p.paymentId)).toEqual([{ idempotency_key: prior, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED', fail_reason: null }]);
      expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
    } finally {
      await admin.pool.query('drop trigger if exists p_t76_keep_requested on payment_cancel; drop function if exists p_t76_keep_requested();');
    }
  });
});

// BAT-425 계획 §9 M47: 결제사 취소는 성공했는데 그 결과를 DB에 쓰는 트랜잭션이 실패하는 장면.
// 결제사에 돈은 나갔고 payment_cancel은 REQUESTED로 남는다. 재시도는 같은 취소 ID로 조회만 해 끝내야 하고(새 전송 0),
// 원장은 한 번만 줄어야 한다(이중 환급 0). DB 쓰기 실패는 payment UPDATE 트리거가 첫 한 번만 던져 끼어든다.
describe('M47 결제사 성공 뒤 DB 쓰기 실패 [실제 PostgreSQL·gRPC·시뮬레이터]', () => {
  test('M47_취소_성공_뒤_원장_쓰기가_실패해도_같은_취소_ID_재시도가_조회로_끝내고_이중_환급_0이다', async () => {
    const p = await tossPaid({ virtual: true });
    const cancellationId = randomUUID();
    // nextval은 롤백돼도 남으므로 첫 UPDATE만 실패하고 재시도는 지나간다
    await admin.pool.query(`
      create sequence m47_payment_finish_seq start 1;
      create or replace function m47_fail_payment_finish() returns trigger language plpgsql as $$
      begin
        if old.cancelled_amount = 0 and new.cancelled_amount > 0 and nextval('m47_payment_finish_seq') = 1 then
          raise exception 'M47 injected DB write failure';
        end if;
        return new;
      end $$;
      create trigger m47_fail_payment_finish before update on payment for each row execute function m47_fail_payment_finish();
    `);
    try {
      const err = await failure(cancel(p.paymentId, cancellationId, { account: REFUND_ACCOUNT }));
      // 트리거 예외는 결제사 호출 실패가 아니라 서버 결함(INTERNAL) 또는 재시도 가능(UNAVAILABLE)로 답한다.
      // purchase 어댑터는 둘 다 UNKNOWN으로 읽어 202 REFUND_PENDING을 답한다(M47 purchase 통합 시험)
      expect([grpc.status.INTERNAL, grpc.status.UNAVAILABLE]).toContain(err.code);
      // 장애 주입이 실제로 끼어들었다: 결제사 취소 200, 원장 쓰기는 실패, 행은 진행 중 그대로
      expect(calls(`POST /v1/payments/${p.paymentKey}/cancel`).map((s) => s.status)).toEqual([200]);
      expect(await simBalance(p.paymentKey)).toBe(35_000);
      expect(await ledger(p.paymentId)).toEqual({ status: 'APPROVED', cancelled_amount: 0 });
      expect(await cancelRowsFull(p.paymentId)).toEqual([
        { idempotency_key: `cancel-${cancellationId}`, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'REQUESTED', fail_reason: null },
      ]);
      expect(Number((await admin.pool.query("select last_value from m47_payment_finish_seq")).rows[0]!.last_value)).toBe(1);

      // 같은 취소 ID 재시도: 새 전송 0·조회 1로 정산하고 돈은 한 번만 나간다
      sent.length = 0;
      sentIdem.length = 0;
      expect(await cancel(p.paymentId, cancellationId)).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
      expect(calls('POST ')).toEqual([]);
      expect(calls(`GET /v1/payments/${p.paymentKey}`)).toHaveLength(1);
      expect(await cancelRowsFull(p.paymentId)).toEqual([
        { idempotency_key: `cancel-${cancellationId}`, attempt: 0, amount: 25_000, expected_balance: 60_000, status: 'CANCELED', fail_reason: null },
      ]);
      expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
      expect(await simBalance(p.paymentKey)).toBe(35_000);
      // 재시도는 두 번째 finish 시도(nextval=2)라 트리거를 지나갔다. 첫 시도만 실패했다
      expect(Number((await admin.pool.query("select last_value from m47_payment_finish_seq")).rows[0]!.last_value)).toBe(2);
    } finally {
      await admin.pool.query('drop trigger if exists m47_fail_payment_finish on payment; drop function if exists m47_fail_payment_finish(); drop sequence if exists m47_payment_finish_seq;');
    }
  });
});

// FIX-va-refund-settle-2026-12-17(시험 담당 va-refund-1217-test), ADR-0474, payment §4.1 '앞 행이 다른 환급일 때'.
// 굿즈는 값이 같은 항목 둘을 따로 취소한다. 돈의 정답은 시뮬레이터가 실제로 처리한 취소의 목록이다(simCancels).
// core-svc가 사슬 첫 행의 ID를 싣는 것까지 이은 시험은 merch-va-refund-settle.int.test.ts다.
describe('P-T79 다른 환급의 앞 행 [실제 PostgreSQL·gRPC·어댑터·시뮬레이터]', () => {
  const PAID = {
    '토스 모양': async () => {
      const p = await tossPaid({ virtual: true });
      return { paymentId: p.paymentId, key: p.paymentKey, orderId: p.orderId };
    },
    '포트원 모양': async () => {
      const p = await portoneVirtualPaid();
      return { paymentId: p.paymentId, key: p.portonePaymentId, orderId: p.portonePaymentId.slice('pay-'.length) };
    },
  } as const;
  const SHAPES = ['토스 모양', '포트원 모양'] as const;
  const simCancels = async (key: string) => ((await control('GET', `/v1/payments/${key}`)).body.cancels as { cancelAmount: number }[] | null ?? []).map((c) => c.cancelAmount);
  const drop = async (orderId: string, applied: boolean) => expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId, kind: 'drop', applied })).status).toBe(204);
  const states = async (paymentId: string) => Object.fromEntries((await cancelRowsFull(paymentId)).map((r) => [r.idempotency_key, r.fail_reason === null ? r.status : `${r.status}(${r.fail_reason})`]));
  /** 앞 행을 만든 시각을 정한다(지금으로부터 ms 전) */
  const setAge = (paymentId: string, key: string, ageMs: number) => admin.pool.query('update payment_cancel set created_at = $3 where payment_id = $1 and idempotency_key = $2', [paymentId, key, new Date(NOW - ageMs)]);

  test.each(SHAPES.flatMap((shape) => [0, 1].map((attempt) => ({ shape, attempt }))))(
    'P-T79 ⑥ 세부 2 $shape: 결제사가 처리하고 답만 끊긴 25,000원 뒤에 다른 환급(새 취소 ID, 시도 $attempt)의 25,000원이 오면 두 번이 나가고 원장은 50,000원이다 [ASVS v5.0.0-2.3.4]',
    async ({ shape, attempt }) => {
      const p = await PAID[shape]();
      const [first, second] = [randomUUID(), randomUUID()];
      await drop(p.orderId, true);
      expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      const answer = await cancel(p.paymentId, second, { account: REFUND_ACCOUNT, attempt });
      expect(await simCancels(p.key)).toEqual([25_000, 25_000]);
      expect(answer).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 50_000 } });
      expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 50_000 });
      expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'CANCELED', [attempt === 0 ? `cancel-${second}` : `cancel-${second}-a1`]: 'CANCELED' });
      expect(await leakIn()).toEqual([]);
    },
  );

  test.each(SHAPES)('P-T79 ⑥ 세부 3 %s: 같은 상황에서 같은 환급(같은 취소 ID, 시도 1)이 오면 새로 보내지 않고 25,000원 한 번이며 원장도 25,000원이다', async (shape) => {
    const p = await PAID[shape]();
    const id = randomUUID();
    await drop(p.orderId, true);
    expect(await cancel(p.paymentId, id, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(await cancel(p.paymentId, id, { account: REFUND_ACCOUNT, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
    expect(await simCancels(p.key)).toEqual([25_000]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
  });

  test.each(SHAPES)('P-T79 ① 세부 7 %s: 결제사가 비동기로 받아 둔(CANCEL_PENDING) 앞 환급이 반영됐으면 그 행을 끝내고 새 환급을 보내고, 11분이 지나도 반영이 아니면 닫지도 보내지도 않는다', async (shape) => {
    for (const applied of [true, false]) {
      const p = await PAID[shape]();
      const [first, second] = [randomUUID(), randomUUID()];
      await drop(p.orderId, applied);
      expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      await admin.pool.query("update payment_cancel set status = 'CANCEL_PENDING', created_at = $2 where payment_id = $1", [p.paymentId, new Date(NOW - 11 * 60_000)]);
      const answer = await cancel(p.paymentId, second, { account: REFUND_ACCOUNT });
      expect({ 결제사: await simCancels(p.key), 행: await states(p.paymentId), 답: answer.result }, `반영 ${applied}`).toEqual(
        applied
          ? { 결제사: [25_000, 25_000], 행: { [`cancel-${first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED' }, 답: 'CANCEL_RESULT_CANCELLED' }
          : { 결제사: [], 행: { [`cancel-${first}`]: 'CANCEL_PENDING' }, 답: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED' },
      );
    }
  });

  test('P-T79 ③ 세부 5 다른 환급이 닫은 시도를 다시 부르면 계좌가 있어도 없어도 결제사 0·REFUND_ACCOUNT_REQUIRED이고, 더 뒤 시도가 나간 다음에는 REJECTED다', async () => {
    const p = await tossPaid({ virtual: true });
    const [first, second] = [randomUUID(), randomUUID()];
    await drop(p.orderId, false);
    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    await setAge(p.paymentId, `cancel-${first}`, 600_000);
    expect(await cancel(p.paymentId, second, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
    expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${second}`]: 'CANCELED' });
    for (const account of [undefined, REFUND_ACCOUNT]) {
      expect(await cancel(p.paymentId, first, account === undefined ? {} : { account })).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 25_000 } });
    }
    expect(await simCancels(p.paymentKey)).toEqual([25_000]);

    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
    expect(await cancel(p.paymentId, first)).toEqual({ result: 'CANCEL_RESULT_REJECTED', cancelled_amount: { krw: 50_000 } });
    expect(await simCancels(p.paymentKey)).toEqual([25_000, 25_000]);
  });

  test('P-T79 ③ 세부 6 앞 시도(0)가 계좌 거절로 끝나고 시도 1을 다른 환급이 닫았으면, 시도 1의 다시 부름은 REFUND_ACCOUNT_REQUIRED이고 시도 2가 나간 다음에는 REJECTED다', async () => {
    const p = await tossPaid({ virtual: true });
    const [first, second] = [randomUUID(), randomUUID()];
    expect(await cancel(p.paymentId, first, { account: { ...REFUND_ACCOUNT, account_number: '000-987-654321' } })).toMatchObject({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED' });
    await drop(p.orderId, false);
    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    await setAge(p.paymentId, `cancel-${first}-a1`, 600_000);
    expect(await cancel(p.paymentId, second, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
    expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'FAILED(REFUND_ACCOUNT_INVALID)', [`cancel-${first}-a1`]: 'FAILED(SUPERSEDED)', [`cancel-${second}`]: 'CANCELED' });
    expect(await cancel(p.paymentId, first, { attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED', cancelled_amount: { krw: 25_000 } });

    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT, attempt: 2 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
    expect(await cancel(p.paymentId, first, { attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_REJECTED' });
    expect(await simCancels(p.paymentKey)).toEqual([25_000, 25_000]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 50_000 });
  });

  // ADR-0474 결정 8: 굿즈는 부르는 쪽이 '같은 환급에는 늘 같은 ID'라고 밝힐 때만(distinct_refund) 다른 ID를 다른 환급으로 본다.
  // 옛 core-svc는 계좌를 다시 받을 때 새 ID를 쓰면서 이 값을 싣지 않는다. 티켓은 처음부터 같은 ID를 써 값을 보지 않는다(⑥ 세부 2가 값 없이 부른다)
  const asMerch = (paymentId: string) => admin.pool.query("update payment set order_kind = 'MERCH', event_id = null where id = $1", [paymentId]);

  test.each(SHAPES.flatMap((shape) => [{ shape, attempt: 0, distinct: undefined }, { shape, attempt: 1, distinct: undefined }, { shape, attempt: 1, distinct: false }]))(
    'P-T79 ⑧ 세부 10 $shape 굿즈: distinct_refund가 $distinct 인 새 ID(시도 $attempt)는 앞 행의 반영으로 끝내 새로 보내지 않고 25,000원 한 번이다(옛 core-svc)',
    async ({ shape, attempt, distinct }) => {
      const p = await PAID[shape]();
      await asMerch(p.paymentId);
      await drop(p.orderId, true);
      const o = { account: REFUND_ACCOUNT, ...(distinct === undefined ? {} : { distinct }) };
      expect(await cancel(p.paymentId, randomUUID(), o)).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      expect(await cancel(p.paymentId, randomUUID(), { ...o, attempt })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 25_000 } });
      expect(await simCancels(p.key)).toEqual([25_000]);
      expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 25_000 });
    },
  );

  test.each(SHAPES)('P-T79 ⑧ 세부 10 %s 굿즈: 값 없이 온 새 ID가 10분 안의 반영 아닌 앞 행을 만나면 지금처럼 닫고 한 번 보낸다(옛 core-svc의 계좌 다시 받기가 막히지 않는다)', async (shape) => {
    const p = await PAID[shape]();
    await asMerch(p.paymentId);
    const [first, second] = [randomUUID(), randomUUID()];
    await drop(p.orderId, false);
    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(await cancel(p.paymentId, second, { account: REFUND_ACCOUNT, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
    expect(await simCancels(p.key)).toEqual([25_000]);
    expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${second}-a1`]: 'CANCELED' });
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 10 %s 굿즈: distinct_refund가 참이면 다른 ID는 다른 환급이라 따로 나가고(25,000원 두 번), 같은 ID의 다음 시도는 새로 보내지 않는다', async (shape) => {
    const p = await PAID[shape]();
    await asMerch(p.paymentId);
    const [first, second] = [randomUUID(), randomUUID()];
    await drop(p.orderId, true);
    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT, distinct: true })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
    expect(await cancel(p.paymentId, second, { account: REFUND_ACCOUNT, distinct: true })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 50_000 } });
    expect(await cancel(p.paymentId, first, { account: REFUND_ACCOUNT, attempt: 1, distinct: true })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 50_000 } });
    expect(await simCancels(p.key)).toEqual([25_000, 25_000]);
    expect(await ledger(p.paymentId)).toEqual({ status: 'PARTIAL_CANCELED', cancelled_amount: 50_000 });
  });

  // ADR-0474 결정 10: 닫은 시도(FAILED(SUPERSEDED))를 결제사가 늦게 처리했을 수 있으므로, 그런 행이 있는 결제는 새 시도의 행을 만들기 전에 결제사 잔액과 원장을 맞춘다.
  // 늦은 처리는 결제사에 같은 금액의 취소를 바로 넣어 만든다(우리 쪽에는 답이 오지 않는 것과 같다). 끝에서 끝까지의 늦은 처리는 purchase-svc va-refund-settle ⑨가 본다
  describe('P-T79 ⑨ 닫은 시도의 늦은 처리', () => {
    const OLD = 11 * 60_000;
    const REQUIRED = 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED';
    type Paid = { paymentId: string; key: string; orderId: string };
    const A = { account: REFUND_ACCOUNT } as const;
    const queries = () => calls('GET ').length;
    const posts = () => calls('POST ').length;
    const forget = () => {
      sent.length = 0;
    };
    /** 결제사가 우리 모르게 취소 하나를 처리했다 */
    const processedLate = async (p: Paid, amount: number) => expect((await control('POST', `/v1/payments/${p.key}/cancel`, { cancelReason: '늦은 처리', cancelAmount: amount, refundReceiveAccount: { bank: '88', accountNumber: ACCOUNT_DIGITS, holderName: HOLDER } }, { authorization: basic, 'idempotency-key': `late-${randomUUID()}` })).status).toBe(200);
    /** 처리 전에 끊긴 시도 하나를 남긴다(결제사 0, 행은 11분 된 REQUESTED) */
    const lost = async (p: Paid, id: string, amount: number) => {
      await drop(p.orderId, false);
      expect(await cancel(p.paymentId, id, { ...A, amount })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      await setAge(p.paymentId, `cancel-${id}`, OLD);
    };
    /** first를 잃고 second가 그것을 닫고 나간 결제 */
    const closedBy = async (shape: (typeof SHAPES)[number], amounts: readonly [number, number] = [10_000, 10_000]) => {
      const p = await PAID[shape]();
      const [first, second] = [randomUUID(), randomUUID()];
      await lost(p, first, amounts[0]);
      expect(await cancel(p.paymentId, second, { ...A, amount: amounts[1] })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
      expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${second}`]: 'CANCELED' });
      forget();
      return { p, first, second };
    };
    const cancelled = async (p: Paid) => Number((await ledger(p.paymentId)).cancelled_amount);
    const once = (run: () => Promise<unknown>) => async () => {
      beforeQuery = undefined;
      await run();
    };

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s: 닫은 시도가 없는 결제의 새 취소는 조회하지 않고, 있으면 한 번만 조회해 잔액이 원장과 같을 때 보낸다', async (shape) => {
      const plain = await PAID[shape]();
      expect(await cancel(plain.paymentId, randomUUID(), { ...A, amount: 10_000 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
      expect([queries(), posts()]).toEqual([0, 1]);
      const { p, first } = await closedBy(shape);
      expect(await cancel(p.paymentId, randomUUID(), { ...A, amount: 10_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } });
      expect([queries(), posts()]).toEqual([1, 1]);
      expect(await simCancels(p.key)).toEqual([10_000, 10_000]);
      expect((await states(p.paymentId))[`cancel-${first}`]).toBe('FAILED(SUPERSEDED)');
      expect(mismatches).toEqual([]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s: 앞 행을 정리하며 이미 조회했으면 그 값으로 맞추고 더 조회하지 않는다', async (shape) => {
      const { p } = await closedBy(shape);
      const third = randomUUID();
      await drop(p.orderId, true);
      expect(await cancel(p.paymentId, third, { ...A, amount: 10_000 })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      forget();
      expect(await cancel(p.paymentId, randomUUID(), { ...A, amount: 10_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 30_000 } });
      expect([queries(), posts()]).toEqual([1, 1]);
      expect(await simCancels(p.key)).toEqual([10_000, 10_000, 10_000]);
      expect(mismatches).toEqual([]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s [ASVS v5.0.0-2.3.4]: 모자란 금액이 닫은 시도와 같으면 그 행을 CANCELED로 고쳐 원장에 한 번 더한다. 같은 환급이면 보내지 않고 CANCELLED, 다른 환급이면 이어서 보낸다', async (shape) => {
      const same = await closedBy(shape);
      await processedLate(same.p, 10_000);
      expect(await cancel(same.p.paymentId, same.first, { ...A, amount: 10_000, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } });
      expect([posts(), await simCancels(same.p.key), await cancelled(same.p)]).toEqual([0, [10_000, 10_000], 20_000]);
      expect(await states(same.p.paymentId)).toEqual({ [`cancel-${same.first}`]: 'CANCELED', [`cancel-${same.second}`]: 'CANCELED' });

      const other = await closedBy(shape, [10_000, 20_000]);
      await processedLate(other.p, 10_000);
      const third = randomUUID();
      expect(await cancel(other.p.paymentId, third, { ...A, amount: 5_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 35_000 } });
      expect([posts(), await simCancels(other.p.key), await cancelled(other.p)]).toEqual([1, [20_000, 10_000, 5_000], 35_000]);
      expect(await states(other.p.paymentId)).toEqual({ [`cancel-${other.first}`]: 'CANCELED', [`cancel-${other.second}`]: 'CANCELED', [`cancel-${third}`]: 'CANCELED' });
      expect(mismatches).toEqual([]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s: 같은 금액의 닫은 시도가 둘이면 이번 환급의 것을, 이번 환급의 것이 없으면 먼저 만든 것을 고친다', async (shape) => {
      for (const own of [true, false]) {
        const p = await PAID[shape]();
        const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
        await lost(p, a, 10_000);
        await setAge(p.paymentId, `cancel-${a}`, 2 * OLD);
        await lost(p, b, 10_000);
        expect(await cancel(p.paymentId, c, { ...A, amount: 10_000 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
        await processedLate(p, 10_000);
        forget();
        const answer = own ? await cancel(p.paymentId, b, { ...A, amount: 10_000, attempt: 1 }) : await cancel(p.paymentId, randomUUID(), { ...A, amount: 10_000 });
        expect(answer).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: own ? 20_000 : 30_000 } });
        const rows = await states(p.paymentId);
        expect([posts(), rows[`cancel-${a}`], rows[`cancel-${b}`]], `자기 것 ${own}`).toEqual(own ? [0, 'FAILED(SUPERSEDED)', 'CANCELED'] : [1, 'CANCELED', 'FAILED(SUPERSEDED)']);
      }
      expect(mismatches).toEqual([]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s: 어긋난 금액을 닫은 시도 하나로 설명할 수 없으면 행을 만들지도 보내지도 않고 계좌 필요로 답하며, 주문 ID와 자리만 담은 SEV1을 한 줄 남긴다', async (shape) => {
      const cases: { what: string; set: (c: Awaited<ReturnType<typeof closedBy>>) => Promise<unknown> }[] = [
        { what: '맞는 금액이 없음', set: (c) => processedLate(c.p, 3_000) },
        { what: '원장이 결제사보다 많이 돌려준 것으로 적힘', set: (c) => admin.pool.query('update payment set cancelled_amount = cancelled_amount + 3000 where id = $1', [c.p.paymentId]) },
        {
          what: '그 환급은 다음 시도로 이미 끝남',
          set: async (c) => {
            expect(await cancel(c.p.paymentId, c.first, { ...A, amount: 10_000, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_CANCELLED' });
            await processedLate(c.p, 10_000);
          },
        },
      ];
      for (const { what, set } of cases) {
        const c = await closedBy(shape);
        await set(c);
        mismatches.length = 0;
        forget();
        const before = [await states(c.p.paymentId), await cancelled(c.p), await simCancels(c.p.key)];
        expect((await cancel(c.p.paymentId, randomUUID(), { ...A, amount: 10_000 })).result, what).toBe(REQUIRED);
        expect([await states(c.p.paymentId), await cancelled(c.p), await simCancels(c.p.key)], what).toEqual(before);
        expect([posts(), mismatches], what).toEqual([0, [{ orderId: expect.any(String), pg: shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE', place: 'before-send' }]]);
        const orderId = (await admin.pool.query('select order_id::text as id from payment where id = $1', [c.p.paymentId])).rows[0] as { id: string };
        expect(mismatches[0]!.orderId, what).toBe(orderId.id);
      }
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s: 조회하지 못하면 보내지 않고 계좌 필요로 답하며 경보는 없고, 다시 부르면 맞춘다', async (shape) => {
      const { p, first } = await closedBy(shape);
      await processedLate(p, 10_000);
      expect((await control('POST', '/sim/faults', { op: 'query', times: 1, orderId: p.orderId, kind: 'pg-error', applied: false })).status).toBe(204);
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe(REQUIRED);
      expect([posts(), mismatches, await cancelled(p), (await states(p.paymentId))[`cancel-${first}`]]).toEqual([0, [], 10_000, 'FAILED(SUPERSEDED)']);
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([posts(), await cancelled(p)]).toEqual([0, 20_000]);
    });

    test.each(SHAPES.flatMap((shape) => [{ shape, applied: true, what: '끝나 원장이 바뀌면' }, { shape, applied: false, what: '결제사에서 처리되고 진행 중으로 남으면' }]))('P-T79 ⑨ 세부 4 $shape: 원장을 읽고 조회하는 사이 다른 취소가 $what 거짓 경보 없이 계좌 필요로 답하고, 다시 부르면 나간다', async ({ shape, applied }) => {
      const { p } = await closedBy(shape);
      const [racer, mine] = [randomUUID(), randomUUID()];
      beforeQuery = once(async () => {
        if (!applied) await drop(p.orderId, true);
        expect((await cancel(p.paymentId, racer, { ...A, amount: 20_000 })).result).toBe(applied ? 'CANCEL_RESULT_CANCELLED' : 'CANCEL_RESULT_UNKNOWN');
      });
      expect((await cancel(p.paymentId, mine, { ...A, amount: 10_000 })).result).toBe(REQUIRED);
      expect(mismatches).toEqual([]);
      expect(await simCancels(p.key)).toEqual([10_000, 20_000]);
      expect((await cancel(p.paymentId, mine, { ...A, amount: 10_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([await simCancels(p.key), await cancelled(p), mismatches]).toEqual([[10_000, 20_000, 10_000], 40_000, []]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s [ASVS v5.0.0-2.3.4]: 닫은 시도의 늦은 처리를 두 취소가 함께 알아내도 원장에는 한 번만 더해지고 경보는 없다', async (shape) => {
      const { p, first } = await closedBy(shape);
      await processedLate(p, 10_000);
      let arrived = 0;
      let open: () => void = () => undefined;
      const both = new Promise<void>((r) => {
        open = r;
      });
      beforeQuery = async () => {
        arrived += 1;
        if (arrived === 2) open();
        await both;
      };
      const third = randomUUID();
      const answers = await Promise.all([cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 }), cancel(p.paymentId, third, { ...A, amount: 20_000 })]);
      beforeQuery = undefined;
      expect(arrived).toBe(2);
      for (const a of answers) expect(['CANCEL_RESULT_CANCELLED', REQUIRED]).toContain(a.result);
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
      if (answers[1].result === REQUIRED) expect((await cancel(p.paymentId, third, { ...A, amount: 20_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([await simCancels(p.key), await cancelled(p), mismatches]).toEqual([[10_000, 10_000, 20_000], 40_000, []]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 4 %s 굿즈: distinct_refund가 없으면 닫은 시도가 있어도 조회하지 않고 지금 그대로이며, 참이면 티켓처럼 맞춘다', async (shape) => {
      for (const distinct of [undefined, true]) {
        const { p, first } = await closedBy(shape);
        await asMerch(p.paymentId);
        await processedLate(p, 10_000);
        await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1, ...(distinct === undefined ? {} : { distinct }) });
        expect([queries(), posts()], `distinct_refund ${distinct}`).toEqual(distinct === true ? [1, 0] : [0, 1]);
        if (distinct === true) expect(await cancelled(p)).toBe(20_000);
        expect(mismatches).toEqual([]);
      }
    });

    test('P-T79 ⑨ 세부 4 토스 모양: 보낸 취소의 답을 받기 전에 다른 취소가 그것을 원장에 적고 뒤이어 나갔어도, 먼저 보낸 쪽은 답의 잔액을 이유로 거짓 경보를 내지 않는다', async () => {
      const { p } = await closedBy('토스 모양');
      const [slow, fast] = [randomUUID(), randomUUID()];
      afterCancelSent = async (key) => {
        if (key !== `cancel-${slow}`) return;
        afterCancelSent = undefined;
        expect((await cancel(p.paymentId, fast, { ...A, amount: 5_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      };
      expect((await cancel(p.paymentId, slow, { ...A, amount: 10_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([await simCancels(p.key), await cancelled(p), mismatches]).toEqual([[10_000, 10_000, 5_000], 25_000, []]);
    });

    /** 첫째를 닫고 나간 둘째의 결과를 모른다(행은 REQUESTED). sent면 결제사가 둘째를 처리했다. ageMs는 둘째를 만든 지 지난 시간이다 */
    const mixed = async (shape: (typeof SHAPES)[number], o: { amounts?: readonly [number, number]; sent: boolean; ageMs: number; merch?: boolean }) => {
      const p = await PAID[shape]();
      const [first, second] = [randomUUID(), randomUUID()];
      const [a, b] = o.amounts ?? [10_000, 20_000];
      await lost(p, first, a);
      await drop(p.orderId, o.sent);
      expect(await cancel(p.paymentId, second, { ...A, amount: b })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${second}`]: 'REQUESTED' });
      await setAge(p.paymentId, `cancel-${second}`, o.ageMs);
      if (o.merch === true) await asMerch(p.paymentId);
      forget();
      return { p, first, second, a, b };
    };
    const pgNameOf = (shape: (typeof SHAPES)[number]) => (shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE');
    const orderOf = async (p: Paid) => ((await admin.pool.query('select order_id::text as id from payment where id = $1', [p.paymentId])).rows[0] as { id: string }).id;
    const WINDOW = 600_000;

    // 닫은 첫째와 답을 잃은 둘째가 모두 나갔다: 조회로 가르는 자리 넷에서 똑같이 맞춘다(계획 §5.1의 6 '진행 중인 취소와 섞였을 때')
    test.each(SHAPES.flatMap((shape) => ([[10_000, 10_000], [10_000, 20_000]] as const).flatMap((amounts) => (['둘째의 다시 부름', '둘째의 새 시도', '첫째의 새 시도', '셋째'] as const).map((who) => ({ shape, amounts, who })))))(
      'P-T79 ⑨ 세부 6 [ASVS v5.0.0-2.3.4] $shape $amounts: 둘 다 나간 것을 $who 이(가) 알아내면 둘을 원장에 한 번씩 더하고 경보는 없으며, 셋째만 새로 나간다',
      async ({ shape, amounts, who }) => {
        const { p, first, second, a, b } = await mixed(shape, { amounts, sent: true, ageMs: 0 });
        await processedLate(p, a);
        const third = randomUUID();
        const answer =
          who === '둘째의 다시 부름'
            ? await cancel(p.paymentId, second, { amount: b })
            : who === '둘째의 새 시도'
              ? await cancel(p.paymentId, second, { ...A, amount: b, attempt: 1 })
              : who === '첫째의 새 시도'
                ? await cancel(p.paymentId, first, { ...A, amount: a, attempt: 1 })
                : await cancel(p.paymentId, third, { ...A, amount: 5_000 });
        const extra = who === '셋째' ? 5_000 : 0;
        expect(answer).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: a + b + extra } });
        expect({ 새요청: posts(), 조회: queries(), 원장: await cancelled(p), 결제사: (await simCancels(p.key)).reduce((x, y) => x + y, 0), 경보: mismatches }).toEqual({ 새요청: who === '셋째' ? 1 : 0, 조회: 1, 원장: a + b + extra, 결제사: a + b + extra, 경보: [] });
        expect(await states(p.paymentId)).toMatchObject({ [`cancel-${first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED' });
      },
    );

    test.each(SHAPES)('P-T79 ⑨ 세부 6 %s: 나가지 않은 닫은 시도가 하나 더 남아 있어도, 둘을 맞춘 그 호출에서 셋째가 바로 나간다(방금 더한 것을 남의 변경으로 보지 않는다)', async (shape) => {
      const p = await PAID[shape]();
      const [never, first, second, third] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await lost(p, never, 3_000);
      await lost(p, first, 10_000);
      await drop(p.orderId, true);
      expect(await cancel(p.paymentId, second, { ...A, amount: 20_000 })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
      expect(await states(p.paymentId)).toEqual({ [`cancel-${never}`]: 'FAILED(SUPERSEDED)', [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${second}`]: 'REQUESTED' });
      await processedLate(p, 10_000);
      forget();
      expect(await cancel(p.paymentId, third, { ...A, amount: 5_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 35_000 } });
      expect([posts(), queries(), mismatches]).toEqual([1, 1, []]);
      expect(await states(p.paymentId)).toEqual({ [`cancel-${never}`]: 'FAILED(SUPERSEDED)', [`cancel-${first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED', [`cancel-${third}`]: 'CANCELED' });
    });

    test.each(SHAPES.flatMap((shape) => [{ shape, ageMs: WINDOW, alarms: 1 }, { shape, ageMs: WINDOW - 1, alarms: 0 }]))(
      'P-T79 ⑨ 세부 7 ㉮ $shape: 닫은 첫째만 나가고 금액이 다른 둘째는 처리되지 않았으면, 둘째를 만든 지 $ageMs ms에 누가 불러도 보내지도 고치지도 않고 SEV1은 부를 때마다 $alarms 줄이다',
      async ({ shape, ageMs, alarms }) => {
        const { p, first, second, a, b } = await mixed(shape, { sent: false, ageMs });
        await processedLate(p, a);
        const before = await states(p.paymentId);
        const line = { orderId: await orderOf(p), pg: pgNameOf(shape), place: 'in-progress' };
        const callers: { what: string; run: () => Promise<{ result: unknown }>; answer: string }[] = [
          { what: '둘째의 다시 부름', run: () => cancel(p.paymentId, second, { amount: b }), answer: 'CANCEL_RESULT_UNKNOWN' },
          { what: '셋째', run: () => cancel(p.paymentId, randomUUID(), { ...A, amount: 5_000 }), answer: REQUIRED },
          { what: '첫째의 새 시도', run: () => cancel(p.paymentId, first, { ...A, amount: a, attempt: 1 }), answer: REQUIRED },
        ];
        for (const { what, run, answer } of callers) {
          mismatches.length = 0;
          expect((await run()).result, what).toBe(answer);
          expect({ 새요청: posts(), 행: await states(p.paymentId), 원장: await cancelled(p), 결제사: await simCancels(p.key), 경보: mismatches }, what).toEqual({ 새요청: 0, 행: before, 원장: 0, 결제사: [a], 경보: Array(alarms).fill(line) });
        }
      },
    );

    test.each(SHAPES.flatMap((shape) => [{ shape, ageMs: WINDOW, alarms: 1 }, { shape, ageMs: WINDOW - 1, alarms: 0 }]))(
      'P-T79 ⑨ 세부 7 ㉯ [ASVS v5.0.0-2.3.4] $shape: 같은 환급의 닫은 첫 시도와 진행 중인 새 시도가 둘 다 나갔으면 정상으로 적지 않고, 새 시도를 만든 지 $ageMs ms에 SEV1은 $alarms 줄이다',
      async ({ shape, ageMs, alarms }) => {
        const p = await PAID[shape]();
        const id = randomUUID();
        await lost(p, id, 10_000);
        await drop(p.orderId, true);
        expect(await cancel(p.paymentId, id, { ...A, amount: 10_000, attempt: 1 })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
        await processedLate(p, 10_000);
        await setAge(p.paymentId, `cancel-${id}-a1`, ageMs);
        const before = await states(p.paymentId);
        expect(before).toEqual({ [`cancel-${id}`]: 'FAILED(SUPERSEDED)', [`cancel-${id}-a1`]: 'REQUESTED' });
        forget();
        const line = { orderId: await orderOf(p), pg: pgNameOf(shape), place: 'in-progress' };
        expect((await cancel(p.paymentId, id, { amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_UNKNOWN');
        expect(mismatches).toEqual(Array(alarms).fill(line));
        expect((await cancel(p.paymentId, randomUUID(), { ...A, amount: 5_000 })).result).toBe(REQUIRED);
        expect({ 새요청: posts(), 행: await states(p.paymentId), 원장: await cancelled(p), 경보: mismatches }).toEqual({ 새요청: 0, 행: before, 원장: 0, 경보: Array(2 * alarms).fill(line) });
      },
    );

    // 시험 리뷰 RV-11: 닫은 첫 시도의 환급은 다음 시도로 이미 끝났다. 그것을 또 원장에 더하면 원장이 결제사와 같아져 대사도 찾지 못한다
    test.each(SHAPES)('P-T79 ⑨ 세부 7 ㉴ [ASVS v5.0.0-2.3.4] %s: 이미 끝난 환급의 닫은 첫 시도가 또 나갔으면, 답을 잃은 20,000원과 합이 맞아도 정상으로 적지 않고 전송 0·SEV1이다', async (shape) => {
      const p = await PAID[shape]();
      const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
      await lost(p, first, 10_000);
      expect((await cancel(p.paymentId, second, { ...A, amount: 5_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
      await drop(p.orderId, true);
      expect((await cancel(p.paymentId, third, { ...A, amount: 20_000 })).result).toBe('CANCEL_RESULT_UNKNOWN');
      const before = { [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${first}-a1`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED', [`cancel-${third}`]: 'REQUESTED' };
      expect(await states(p.paymentId)).toEqual(before);
      await processedLate(p, 10_000);
      await setAge(p.paymentId, `cancel-${third}`, WINDOW);
      forget();
      const line = { orderId: await orderOf(p), pg: pgNameOf(shape), place: 'in-progress' };
      for (const { what, run, answer } of [
        { what: '답을 잃은 취소의 다시 부름', run: () => cancel(p.paymentId, third, { amount: 20_000 }), answer: 'CANCEL_RESULT_UNKNOWN' },
        { what: '새 환급', run: () => cancel(p.paymentId, randomUUID(), { ...A, amount: 5_000 }), answer: REQUIRED },
      ]) {
        mismatches.length = 0;
        expect((await run()).result, what).toBe(answer);
        expect({ 새요청: posts(), 행: await states(p.paymentId), 원장: await cancelled(p), 결제사: await simCancels(p.key), 경보: mismatches }, what).toEqual({ 새요청: 0, 행: before, 원장: 15_000, 결제사: [5_000, 10_000, 20_000, 10_000], 경보: [line] });
      }
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 7 ㉰ [ASVS v5.0.0-2.3.4] %s: 둘 다 나간 것을 두 호출이 함께 알아내도 원장에는 한 번씩만 더해지고 경보는 없다', async (shape) => {
      const { p, second, a, b } = await mixed(shape, { sent: true, ageMs: WINDOW });
      await processedLate(p, a);
      let arrived = 0;
      let open: () => void = () => undefined;
      const both = new Promise<void>((done) => {
        open = done;
      });
      beforeQuery = async () => {
        arrived += 1;
        if (arrived === 2) open();
        await both;
      };
      const third = randomUUID();
      const answers = await Promise.all([cancel(p.paymentId, second, { amount: b }), cancel(p.paymentId, third, { ...A, amount: 5_000 })]);
      beforeQuery = undefined;
      expect(arrived).toBe(2);
      expect(answers[0].result).toBe('CANCEL_RESULT_CANCELLED');
      if (answers[1].result === REQUIRED) expect((await cancel(p.paymentId, third, { ...A, amount: 5_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([(await simCancels(p.key)).reduce((x, y) => x + y, 0), await cancelled(p), mismatches]).toEqual([a + b + 5_000, a + b + 5_000, []]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 7 ㉱ %s: 닫은 시도가 없으면 설명되지 않는 잔액에도 경보가 없고, distinct_refund가 없는 굿즈는 둘 다 나갔어도 지금 그대로 결과 모름이다', async (shape) => {
      const plain = await PAID[shape]();
      const only = randomUUID();
      await lost(plain, only, 10_000);
      await processedLate(plain, 3_000);
      expect((await cancel(plain.paymentId, only, { amount: 10_000 })).result).toBe('CANCEL_RESULT_UNKNOWN');
      expect([await states(plain.paymentId), await cancelled(plain), mismatches]).toEqual([{ [`cancel-${only}`]: 'REQUESTED' }, 0, []]);
      forget();
      expect((await cancel(plain.paymentId, randomUUID(), { ...A, amount: 5_000 })).result).toBe(REQUIRED);
      expect([posts(), await states(plain.paymentId), mismatches]).toEqual([0, { [`cancel-${only}`]: 'REQUESTED' }, []]);

      const { p, second, a, b } = await mixed(shape, { sent: true, ageMs: WINDOW, merch: true });
      await processedLate(p, a);
      const before = await states(p.paymentId);
      expect((await cancel(p.paymentId, second, { amount: b })).result).toBe('CANCEL_RESULT_UNKNOWN');
      expect([await states(p.paymentId), await cancelled(p), mismatches]).toEqual([before, 0, []]);
      expect((await cancel(p.paymentId, second, { amount: b, distinct: true })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([await cancelled(p), mismatches]).toEqual([a + b, []]);
    });

    // 금액이 같으면 잔액만으로는 어느 시도가 나갔는지 알 수 없다. 어느 것을 골라 적든 나간 합, 원장, 끝난 환급의 합은 같아야 한다(받는 사람이 같다)
    test.each(SHAPES)('P-T79 ⑨ 세부 7 %s: 값이 같은 닫은 시도 둘만 나가고 진행 중인 셋째는 처리되지 않아 잘못 짚을 수 있어도, 세 환급을 끝까지 부르면 결제사와 원장은 세 환급의 합 30,000원이다', async (shape) => {
      const p = await PAID[shape]();
      const ids = [randomUUID(), randomUUID(), randomUUID()] as const;
      for (const id of ids) await lost(p, id, 10_000);
      expect(Object.values(await states(p.paymentId)).sort()).toEqual(['FAILED(SUPERSEDED)', 'FAILED(SUPERSEDED)', 'REQUESTED']);
      for (let n = 0; n < 2; n += 1) await processedLate(p, 10_000);
      const open = new Set<string>(ids);
      expect((await cancel(p.paymentId, ids[2], { amount: 10_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      open.delete(ids[2]);
      for (const id of ids.slice(0, 2)) {
        expect((await cancel(p.paymentId, id, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
        open.delete(id);
      }
      expect([open.size, (await simCancels(p.key)).reduce((x, y) => x + y, 0), await cancelled(p), mismatches]).toEqual([0, 30_000, 30_000, []]);
    });

    test.each(SHAPES.flatMap((shape) => ([[10_000, 10_000, 10_000], [10_000, 5_000, 20_000]] as const).flatMap((amounts) => [{ shape, amounts, ageMs: WINDOW, alarms: 1 }, { shape, amounts, ageMs: WINDOW - 1, alarms: 0 }])))(
      'P-T79 ⑨ 세부 7 ㉳ $shape $amounts: 닫은 시도 둘과 진행 중인 셋째가 모두 나갔으면 누가 불러도 보내지도 일부만 적지도 않고, 셋째를 만든 지 $ageMs ms에 SEV1은 부를 때마다 $alarms 줄이다',
      async ({ shape, amounts, ageMs, alarms }) => {
        const p = await PAID[shape]();
        const [a, c, b] = [randomUUID(), randomUUID(), randomUUID()];
        await lost(p, a, amounts[0]);
        await lost(p, c, amounts[1]);
        await drop(p.orderId, true);
        expect(await cancel(p.paymentId, b, { ...A, amount: amounts[2] })).toMatchObject({ result: 'CANCEL_RESULT_UNKNOWN' });
        const before = { [`cancel-${a}`]: 'FAILED(SUPERSEDED)', [`cancel-${c}`]: 'FAILED(SUPERSEDED)', [`cancel-${b}`]: 'REQUESTED' };
        expect(await states(p.paymentId)).toEqual(before);
        await processedLate(p, amounts[0]);
        await processedLate(p, amounts[1]);
        await setAge(p.paymentId, `cancel-${b}`, ageMs);
        forget();
        const line = { orderId: await orderOf(p), pg: pgNameOf(shape), place: 'in-progress' };
        const callers: { what: string; run: () => Promise<{ result: unknown }>; answer: string }[] = [
          { what: '진행 중인 셋째의 다시 부름', run: () => cancel(p.paymentId, b, { amount: amounts[2] }), answer: 'CANCEL_RESULT_UNKNOWN' },
          { what: '닫은 첫째의 계좌', run: () => cancel(p.paymentId, a, { ...A, amount: amounts[0], attempt: 1 }), answer: REQUIRED },
          { what: '닫은 둘째의 계좌', run: () => cancel(p.paymentId, c, { ...A, amount: amounts[1], attempt: 1 }), answer: REQUIRED },
          { what: '새 환급', run: () => cancel(p.paymentId, randomUUID(), { ...A, amount: 5_000 }), answer: REQUIRED },
        ];
        for (const { what, run, answer } of callers) {
          mismatches.length = 0;
          expect((await run()).result, what).toBe(answer);
          expect({ 새요청: posts(), 행: await states(p.paymentId), 원장: await cancelled(p), 결제사: (await simCancels(p.key)).length, 경보: mismatches }, what).toEqual({ 새요청: 0, 행: before, 원장: 0, 결제사: 3, 경보: Array(alarms).fill(line) });
        }
      },
    );

    // ---- 세부 8: 10분 넘게 멈췄다 깨어난 첫 호출 ----

    const gate = () => {
      let open: () => void = () => undefined;
      const wait = new Promise<void>((done) => {
        open = done;
      });
      return { wait, open };
    };
    /** 결제사가 첫 호출의 취소를 받아 두고 처리하지 않은 채 10분이 지났다. process는 결제사가 처리하게 하고, answerTo는 처리한 답을 첫 호출에 준다 */
    const heldFirst = async (p: Paid, amount: number) => {
      const first = randomUUID();
      const reply = gate();
      const processed = gate();
      intercepts.set(`cancel-${first}`, async (send) => {
        const res = await send();
        processed.open();
        await reply.wait;
        return res;
      });
      expect((await control('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.orderId, kind: 'delay', ms: HELD_MS })).status).toBe(204);
      const answer = cancel(p.paymentId, first, { ...A, amount });
      await vi.waitFor(() => expect(heldInPg).toHaveLength(1));
      await setAge(p.paymentId, `cancel-${first}`, WINDOW);
      return {
        first,
        process: async () => {
          heldInPg.shift()!();
          await processed.wait;
        },
        answered: async () => {
          reply.open();
          return (await answer).result;
        },
      };
    };
    const total = async (p: Paid) => (await simCancels(p.key)).reduce((x, y) => x + y, 0);
    const CLOSED = 'FAILED(SUPERSEDED)';

    test.each(
      SHAPES.flatMap((shape) => ([[10_000, 10_000], [10_000, 20_000]] as const).flatMap((amounts) => (['이미 끝남', '답을 잃고 진행 중'] as const).map((second) => ({ shape, amounts, second })))),
    )('P-T79 ⑨ 세부 8 ㉮ [ASVS v5.0.0-2.3.4] $shape $amounts, 둘째는 $second: 닫힌 첫 호출이 늦게 성공을 받아도 행과 원장을 쓰지 않고 UNKNOWN으로 답하며, 맞추기가 첫째를 한 번 적어 SEV1 없이 모두 끝난다', async ({ shape, amounts: [a, b], second: how }) => {
      const p = await PAID[shape]();
      const held = await heldFirst(p, a);
      const second = randomUUID();
      if (how === '답을 잃고 진행 중') await drop(p.orderId, true);
      expect((await cancel(p.paymentId, second, { ...A, amount: b })).result).toBe(how === '이미 끝남' ? 'CANCEL_RESULT_CANCELLED' : 'CANCEL_RESULT_UNKNOWN');
      await held.process();
      const before = { [`cancel-${held.first}`]: CLOSED, [`cancel-${second}`]: how === '이미 끝남' ? 'CANCELED' : 'REQUESTED' };
      const written = how === '이미 끝남' ? b : 0;
      expect({ 답: await held.answered(), 행: await states(p.paymentId), 원장: await cancelled(p), 결제사: await total(p) }).toEqual({ 답: 'CANCEL_RESULT_UNKNOWN', 행: before, 원장: written, 결제사: a + b });

      forget();
      if (how === '이미 끝남') expect(await cancel(p.paymentId, held.first, { ...A, amount: a, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: a + b } });
      else expect(await cancel(p.paymentId, second, { amount: b })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: a + b } });
      expect([posts(), await cancelled(p), await total(p)]).toEqual([0, a + b, a + b]);
      expect(await cancel(p.paymentId, randomUUID(), { ...A, amount: 5_000 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: a + b + 5_000 } });
      expect([posts(), await cancelled(p), await total(p), mismatches]).toEqual([1, a + b + 5_000, a + b + 5_000, []]);
      expect(await states(p.paymentId)).toMatchObject({ [`cancel-${held.first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED' });
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 8 ㉯ [ASVS v5.0.0-2.3.4] %s: 값이 같은 둘째가 첫째의 전송을 이미 자기 것으로 적은 뒤 첫 호출이 성공을 받아도 적지 않고, 첫째의 계좌를 다시 넣으면 한 번 나가 결제자가 두 환급의 합을 받는다', async (shape) => {
      const p = await PAID[shape]();
      const held = await heldFirst(p, 10_000);
      const second = randomUUID();
      await drop(p.orderId, false);
      expect((await cancel(p.paymentId, second, { ...A, amount: 10_000 })).result).toBe('CANCEL_RESULT_UNKNOWN');
      await held.process();
      expect((await cancel(p.paymentId, second, { amount: 10_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      const before = { [`cancel-${held.first}`]: CLOSED, [`cancel-${second}`]: 'CANCELED' };
      expect({ 답: await held.answered(), 행: await states(p.paymentId), 원장: await cancelled(p), 결제사: await simCancels(p.key) }).toEqual({ 답: 'CANCEL_RESULT_UNKNOWN', 행: before, 원장: 10_000, 결제사: [10_000] });
      forget();
      expect(await cancel(p.paymentId, held.first, { ...A, amount: 10_000, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } });
      expect([posts(), await simCancels(p.key), await cancelled(p), mismatches]).toEqual([1, [10_000, 10_000], 20_000, []]);
    });

    /** 결제사가 처리하지 않고 준 답. 포트원은 계좌 거절을 따로 알리지 않는다(어댑터가 업무 거절로 읽는다) */
    const REFUSAL = {
      '토스 모양': { '업무 거절': [400, { code: 'NOT_CANCELABLE_PAYMENT', message: '취소할 수 없습니다' }], '계좌 거절': [400, { code: 'INVALID_REFUND_ACCOUNT_NUMBER', message: '계좌가 틀립니다' }], '비동기 처리 중': [409, { code: 'IDEMPOTENT_REQUEST_PROCESSING', message: '처리 중입니다' }] },
      '포트원 모양': { '업무 거절': [403, { type: 'FORBIDDEN', message: '거절' }], '계좌 거절': undefined, '비동기 처리 중': [200, { cancellation: { status: 'REQUESTED', id: 'c1' } }] },
    } as const;
    type Refusal = keyof (typeof REFUSAL)['토스 모양'];
    const REFUSALS = SHAPES.flatMap((shape) => (Object.keys(REFUSAL[shape]) as Refusal[]).filter((kind) => REFUSAL[shape][kind] !== undefined).map((kind) => ({ shape, kind })));
    const refusal = (shape: (typeof SHAPES)[number], kind: Refusal): Response => {
      const [status, body] = REFUSAL[shape][kind]!;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    };
    /** 결제사에 닿기 전에 멈춘 호출. release를 부르면 결제사가 처리하지 않고 그 답을 준다 */
    const refusedLater = async (p: Paid, id: string, amount: number, shape: (typeof SHAPES)[number], kind: Refusal) => {
      const arrived = gate();
      const reply = gate();
      intercepts.set(`cancel-${id}`, async () => {
        arrived.open();
        await reply.wait;
        return refusal(shape, kind);
      });
      const answer = cancel(p.paymentId, id, { ...A, amount });
      await arrived.wait;
      return async () => {
        reply.open();
        return answer;
      };
    };

    test.each(REFUSALS.flatMap((x) => (['이미 끝남', '답을 잃고 진행 중'] as const).map((second) => ({ ...x, second }))))(
      'P-T79 ⑨ 세부 8 ㉰ [ASVS v5.0.0-2.3.4] $shape, 둘째는 $second: 닫힌 첫 호출이 늦게 $kind 을(를) 받아도 닫힌 채 UNKNOWN이고, 다시 부르면 계좌 필요, 계좌를 다시 넣으면 한 번 나간다',
      async ({ shape, kind, second: how }) => {
        const p = await PAID[shape]();
        const [first, second] = [randomUUID(), randomUUID()];
        const release = await refusedLater(p, first, 10_000, shape, kind);
        await setAge(p.paymentId, `cancel-${first}`, WINDOW);
        if (how === '답을 잃고 진행 중') await drop(p.orderId, true);
        expect((await cancel(p.paymentId, second, { ...A, amount: 20_000 })).result).toBe(how === '이미 끝남' ? 'CANCEL_RESULT_CANCELLED' : 'CANCEL_RESULT_UNKNOWN');
        const before = [await states(p.paymentId), await cancelled(p)];
        expect((await release()).result).toBe('CANCEL_RESULT_UNKNOWN');
        expect([await states(p.paymentId), await cancelled(p)]).toEqual(before);
        expect((before[0] as Record<string, string>)[`cancel-${first}`]).toBe(CLOSED);

        forget();
        expect((await cancel(p.paymentId, first, { amount: 10_000 })).result).toBe(REQUIRED);
        expect((await cancel(p.paymentId, first, { ...A, amount: 10_000 })).result).toBe(REQUIRED);
        expect([posts(), await simCancels(p.key)]).toEqual([0, [20_000]]);
        if (how === '답을 잃고 진행 중') expect((await cancel(p.paymentId, second, { amount: 20_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
        expect(await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 30_000 } });
        expect([posts(), await simCancels(p.key), await cancelled(p), mismatches]).toEqual([1, [20_000, 10_000], 30_000, []]);
      },
    );

    test.each(REFUSALS)('P-T79 ⑨ 세부 8 ㉱ [ASVS v5.0.0-2.3.4] $shape: 첫째의 전송이 잘못 짚여 이미 CANCELED가 된 둘째의 호출이 늦게 $kind 을(를) 받으면 행대로 CANCELLED로 답하고 행과 원장은 그대로다', async ({ shape, kind }) => {
      const p = await PAID[shape]();
      const [first, second] = [randomUUID(), randomUUID()];
      await lost(p, first, 10_000);
      const release = await refusedLater(p, second, 10_000, shape, kind);
      await processedLate(p, 10_000);
      expect((await cancel(p.paymentId, second, { amount: 10_000 })).result).toBe('CANCEL_RESULT_CANCELLED');
      const before = { [`cancel-${first}`]: CLOSED, [`cancel-${second}`]: 'CANCELED' };
      expect(await release()).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 10_000 } });
      expect([await states(p.paymentId), await cancelled(p)]).toEqual([before, 10_000]);
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
      expect([await simCancels(p.key), await cancelled(p), mismatches]).toEqual([[10_000, 10_000], 20_000, []]);
    });

    test.each(REFUSALS)('P-T79 ⑨ 세부 8 ㉱ $shape: 진행 중인 행이 받은 $kind 은(는) 지금 그대로 적고 답한다', async ({ shape, kind }) => {
      const p = await PAID[shape]();
      const id = randomUUID();
      const release = await refusedLater(p, id, 10_000, shape, kind);
      const want = { '업무 거절': ['CANCEL_RESULT_REJECTED', 'FAILED'], '계좌 거절': [REQUIRED, 'FAILED(REFUND_ACCOUNT_INVALID)'], '비동기 처리 중': ['CANCEL_RESULT_CANCEL_PENDING', 'CANCEL_PENDING'] }[kind];
      expect([(await release()).result, await states(p.paymentId), await cancelled(p)]).toEqual([want[0], { [`cancel-${id}`]: want[1] }, 0]);
    });

    test('P-T79 ⑨ 세부 8 ㉱ 카드: 업무 거절로 끝난 같은 시도에 성공이 늦게 오면 지금처럼 원장에 한 번 더하고 CANCELLED로 답한다(나간 돈을 놓치지 않는다)', async () => {
      const paid = await tossPaid({ virtual: false });
      const id = randomUUID();
      const arrived = gate();
      const go = gate();
      let n = 0;
      intercepts.set(`cancel-${id}`, async (send) => {
        n += 1;
        if (n > 1) return refusal('토스 모양', '업무 거절');
        arrived.open();
        await go.wait;
        return send();
      });
      const slow = cancel(paid.paymentId, id, { amount: 10_000 });
      await arrived.wait;
      expect((await cancel(paid.paymentId, id, { amount: 10_000 })).result).toBe('CANCEL_RESULT_REJECTED');
      expect(await states(paid.paymentId)).toEqual({ [`cancel-${id}`]: 'FAILED' });
      go.open();
      expect(await slow).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 10_000 } });
      expect([await states(paid.paymentId), await simCancels(paid.paymentKey), Number((await ledger(paid.paymentId)).cancelled_amount)]).toEqual([{ [`cancel-${id}`]: 'CANCELED' }, [10_000], 10_000]);
    });

    // ---- 세부 11: 이미 끝난 환급의 새 시도(코드 리뷰 IR-02) ----

    /** 닫은 첫 시도를 결제사가 늦게 처리했고, 시도 1을 부르자 맞추기가 첫 시도를 원장에 적어 끝냈다(시도 1의 행은 없다) */
    const healed = async (shape: (typeof SHAPES)[number]) => {
      const { p, first, second } = await closedBy(shape);
      await processedLate(p, 10_000);
      expect(await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } });
      expect(await states(p.paymentId)).toEqual({ [`cancel-${first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED' });
      forget();
      return { p, first, second };
    };
    const answerOf = (run: Promise<{ result: unknown; cancelled_amount: unknown }>) => run.catch((e: unknown) => ({ 오류: (e as { code?: number }).code }));
    const DONE = { result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 20_000 } };

    test.each(SHAPES.flatMap((shape) => [{ shape, kind: '티켓' as const }, { shape, kind: '굿즈(distinct_refund 없음)' as const }]))(
      'P-T79 ⑨ 세부 11 ㉮ $shape $kind: 첫 시도를 맞추기로 끝낸 답을 잃고 같은 시도를 계좌 없이 다시 부르면, 결제사에 묻지도 보내지도 않고 CANCELLED다',
      async ({ shape, kind }) => {
        const { p, first } = await healed(shape);
        if (kind !== '티켓') await asMerch(p.paymentId);
        const before = await states(p.paymentId);
        expect(await answerOf(cancel(p.paymentId, first, { amount: 10_000, attempt: 1 }))).toEqual(DONE);
        expect([queries(), posts(), await states(p.paymentId), await cancelled(p), await simCancels(p.key)]).toEqual([0, 0, before, 20_000, [10_000, 10_000]]);
      },
    );

    test.each(SHAPES)('P-T79 ⑨ 세부 11 ㉯ %s: 다른 환급이 10분 안에 진행 중이어도 끝난 환급의 새 시도 1·2·3은 계좌가 있든 없든 CANCELLED이고, 진행 중인 행을 건드리지 않는다', async (shape) => {
      const { p, first } = await healed(shape);
      const busy = randomUUID();
      await drop(p.orderId, false);
      expect((await cancel(p.paymentId, busy, { ...A, amount: 5_000 })).result).toBe('CANCEL_RESULT_UNKNOWN');
      const before = await states(p.paymentId);
      expect(before[`cancel-${busy}`]).toBe('REQUESTED');
      forget();
      for (const attempt of [1, 2, 3]) {
        for (const account of [A, {}]) expect(await answerOf(cancel(p.paymentId, first, { ...account, amount: 10_000, attempt })), `시도 ${attempt} ${account === A ? '계좌 있음' : '계좌 없음'}`).toEqual(DONE);
      }
      expect([queries(), posts(), await states(p.paymentId), await cancelled(p), mismatches]).toEqual([0, 0, before, 20_000, []]);
    });

    test.each(SHAPES)('P-T79 ⑨ 세부 11 ㉱ %s: 행이 있는 닫힌 첫 시도는 시도 1이 끝났어도 지금처럼 REJECTED이고, 다른 환급만 끝났으면 새 시도는 INVALID_ARGUMENT, 첫 시도는 계좌 필요다', async (shape) => {
      const { p, first } = await closedBy(shape);
      expect((await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt: 1 })).result).toBe('CANCEL_RESULT_CANCELLED');
      const before = await states(p.paymentId);
      expect([before[`cancel-${first}`], before[`cancel-${first}-a1`]]).toEqual([CLOSED, 'CANCELED']);
      forget();
      for (const account of [A, {}]) expect((await cancel(p.paymentId, first, { ...account, amount: 10_000 })).result).toBe('CANCEL_RESULT_REJECTED');
      const other = randomUUID();
      expect(await failure(cancel(p.paymentId, other, { amount: 10_000, attempt: 1 }))).toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
      expect((await cancel(p.paymentId, other, { amount: 10_000 })).result).toBe(REQUIRED);
      expect([queries(), posts(), await states(p.paymentId), await cancelled(p)]).toEqual([0, 0, before, 20_000]);
    });

    // 시험 리뷰 RV-12: 취소 ID는 결제마다 따로다. 팬의 티켓 취소 ID는 팬이 보낸 멱등키 그대로라 다른 결제의 끝난 환급과 같을 수 있다
    test.each(SHAPES)('P-T79 ⑨ 세부 11 ㉱ [ASVS v5.0.0-2.3.4] %s: 다른 결제에서 끝난 취소 ID와 같아도 CANCELLED로 답하지 않고, 계좌가 없으면 보내지 않으며 있으면 이 결제에서 10,000원이 한 번 나가 이 결제의 원장에 적힌다', async (shape) => {
      const { p: ended, first } = await healed(shape);
      const before = [await states(ended.paymentId), await cancelled(ended), await simCancels(ended.key)];
      for (const attempt of [0, 1]) {
        const p = await PAID[shape]();
        const what = `시도 ${attempt}`;
        forget();
        if (attempt === 0) expect((await cancel(p.paymentId, first, { amount: 10_000, attempt })).result, what).toBe(REQUIRED);
        else expect(await answerOf(cancel(p.paymentId, first, { amount: 10_000, attempt })), what).toEqual({ 오류: grpc.status.INVALID_ARGUMENT });
        expect([posts(), await states(p.paymentId), await cancelled(p)], what).toEqual([0, {}, 0]);
        expect(await cancel(p.paymentId, first, { ...A, amount: 10_000, attempt }), what).toEqual({ result: 'CANCEL_RESULT_CANCELLED', cancelled_amount: { krw: 10_000 } });
        expect([posts(), await states(p.paymentId), await cancelled(p), await simCancels(p.key)], what).toEqual([1, { [attempt === 0 ? `cancel-${first}` : `cancel-${first}-a1`]: 'CANCELED' }, 10_000, [10_000]]);
      }
      expect([await states(ended.paymentId), await cancelled(ended), await simCancels(ended.key)]).toEqual(before);
    });
  });
});
