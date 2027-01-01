// 취소의 결제사 잔액이 원장과 어긋난 SEV1이 운영 조립에서 실제로 나오는지 본다(P-T79 ⑨ 세부 9, 시험 리뷰 RV-10, ADR-0474 결정 10).
// 다른 P-T79 시험은 CancelConfirmedPayment에 시험의 받는 쪽을 꽂아 자리를 본다. 그것만으로는 시작 파일이 로그를 꽂지 않아도 통과하므로,
// 여기서는 운영 시작 함수 start()를 실제 PostgreSQL 18과 HTTP 흉내 서버로 띄우고 gRPC CancelPayment를 불러 서비스 로그에 나온 줄을 읽는다.
// 정본: docs/observability.md §3 '취소의 결제사 잔액이 원장과 어긋난다'(kind payment-cancel-balance-mismatch, SEV1, 주문 ID·결제사·자리만).
// 포트원의 취소 답에는 잔액이 없어 자리 after-send는 토스 모양만이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { start, type StartedService } from '../src/start.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { type PaymentClient, paymentClient, putPayment, unary } from './support.js';

const SIM_KEY = 'sim_sk_va_start';
const WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
const AMOUNT = 60_000;
const MINUTE = 60_000;
const HELD_MS = 4_321;
const ACCOUNT = { bank_code: '88', account_number: '110-987-654321', holder_name: '김환불' };
const SHAPES = ['토스 모양', '포트원 모양'] as const;
type Shape = (typeof SHAPES)[number];
const PG: Record<Shape, 'SIMULATOR' | 'PORTONE'> = { '토스 모양': 'SIMULATOR', '포트원 모양': 'PORTONE' };

let pgc: PostgresContainer | undefined;
let admin: Database;
let sim: SimulatorApp;
let svc: StartedService | undefined;
let client: PaymentClient | undefined;
const held: (() => void)[] = [];
const lines: Record<string, unknown>[] = [];

const basic = `Basic ${Buffer.from(`${SIM_KEY}:`).toString('base64')}`;
async function simCall<T>(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = { authorization: basic }): Promise<T> {
  const r = await sim.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  if (r.statusCode >= 300) throw new Error(`시뮬레이터 ${method} ${url}: ${r.statusCode} ${r.payload}`);
  return (r.payload === '' ? {} : JSON.parse(r.payload)) as T;
}

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'va-start-admin' });
  await ensureOutboxPartitions(admin, systemClock);
  sim = buildSimulatorApp({
    secretKey: SIM_KEY,
    confirmLatency: { kind: 'none' },
    portoneWebhookSecret: WEBHOOK_SECRET,
    sleep: (ms) => new Promise((done) => void (ms === HELD_MS ? held.push(() => done()) : setTimeout(done, ms))),
  });
  const simUrl = await sim.listen({ host: '127.0.0.1', port: 0 });
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_DATABASE_URL: pgc.url,
      PORT: '0',
      PEAKET_MANAGEMENT_PORT: '0',
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: '0',
      PEAKET_LOG_LEVEL: 'info',
      PEAKET_PG_SIM_URL: simUrl,
      PEAKET_PG_SIM_SECRET_KEY: SIM_KEY,
      PEAKET_PG_SIM_CLIENT_KEY: 'sim_ck_va_start',
      PEAKET_PG_PORTONE_URL: simUrl,
      PEAKET_PG_PORTONE_SECRET: SIM_KEY,
      PEAKET_PG_PORTONE_STORE_ID: 'store-sim',
      PEAKET_PG_PORTONE_CHANNEL_KEY: 'channel-sim',
      PEAKET_PG_PORTONE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      PEAKET_PG_DEFAULT: 'SIMULATOR',
      PEAKET_PG_FALLBACK: 'PORTONE',
    },
    logDestination: new Writable({
      write: (chunk, _e, cb) => {
        for (const l of String(chunk).split('\n')) if (l.trim().startsWith('{')) lines.push(JSON.parse(l) as Record<string, unknown>);
        cb();
      },
    }),
  });
  client = paymentClient(`127.0.0.1:${svc.ports.grpcPort}`);
}, 240_000);

afterAll(async () => {
  for (const go of held.splice(0)) go();
  client?.close();
  await svc?.close();
  await sim?.close();
  await admin?.close();
  pgc?.stop();
}, 60_000);

beforeEach(async () => {
  for (const go of held.splice(0)) go();
  await simCall('DELETE', '/sim/faults');
});

interface Paid {
  readonly paymentId: string;
  readonly orderId: string;
  readonly key: string;
  readonly simOrderId: string;
}

/** 입금까지 끝난 60,000원 가상계좌 결제(결제사와 원장)와, 다른 환급이 닫은 10,000원 시도 하나 */
async function paid(shape: Shape): Promise<Paid> {
  const simOrderId = randomUUID();
  let key: string;
  let txId: string | null = null;
  if (shape === '토스 모양') {
    ({ paymentKey: key } = await simCall<{ paymentKey: string }>('POST', '/sim/authenticate', { orderId: simOrderId, amount: AMOUNT, method: '가상계좌' }));
    await simCall('POST', '/v1/payments/confirm', { paymentKey: key, orderId: simOrderId, amount: AMOUNT });
  } else {
    const a = await simCall<{ paymentId: string; paymentToken: string; txId: string }>('POST', '/sim/portone/authenticate', { orderId: simOrderId, amount: AMOUNT, method: '가상계좌' });
    [key, txId] = [a.paymentId, a.txId];
    await simCall('POST', `/payments/${key}/confirm`, { paymentToken: a.paymentToken, totalAmount: AMOUNT, currency: 'KRW', isTest: true }, { authorization: `PortOne ${SIM_KEY}`, 'idempotency-key': `"confirm-${simOrderId}"` });
  }
  expect(await simCall<{ status: string }>('POST', `/sim/deposits/${key}`)).toMatchObject({ status: 'DONE' });
  const seeded = await putPayment(admin, {
    status: 'APPROVED',
    pg: PG[shape],
    amount: AMOUNT,
    approvedAtMs: Date.now() - 60 * MINUTE,
    events: [
      { seq: 1, type: 'AWAITING_DEPOSIT', exported: true },
      { seq: 2, type: 'APPROVED', exported: true },
    ],
  });
  await admin.pool.query('update payment set pg_payment_ref = $2, pg_tx_id = $3 where id = $1', [seeded.paymentId, key, txId]);
  const p = { paymentId: seeded.paymentId, orderId: seeded.orderId, key, simOrderId };
  await putCancel(p, { id: randomUUID(), amount: 10_000, status: 'FAILED', failReason: 'SUPERSEDED', ageMs: 30 * MINUTE });
  return p;
}
const putCancel = (p: Paid, c: { id: string; amount: number; status: string; failReason: string | null; ageMs: number }) =>
  admin.pool.query(
    `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, fail_reason, created_at)
     values ($1, $2, $3, 0, $4, '관객 취소', false, $5, $6, $7, $8)`,
    [randomUUID(), p.paymentId, `cancel-${c.id}`, c.amount, AMOUNT, c.status, c.failReason, new Date(Date.now() - c.ageMs)],
  );
/** 우리 모르게 결제사가 취소 하나를 처리했다 */
const processedLate = (p: Paid, amount: number) =>
  simCall('POST', `/v1/payments/${p.key}/cancel`, { cancelReason: '늦은 처리', cancelAmount: amount, refundReceiveAccount: { bank: '88', accountNumber: '110987654321', holderName: '김환불' } }, { authorization: basic, 'idempotency-key': `late-${randomUUID()}` });
const cancel = async (p: Paid, id: string, amount: number, withAccount = true) =>
  (await unary(client!, 'CancelPayment', { payment_id: p.paymentId, cancellation_id: id, reason: '관객 취소', amount: { krw: amount }, ...(withAccount ? { refund_account: ACCOUNT } : {}) })).result;

/** 플랫폼 로거가 모든 줄에 붙이는 공용 칸(packages/platform/src/log.ts) */
const COMMON = new Set(['ts', 'service', 'env', 'version', 'az', 'pod', 'msg', 'traceId', 'spanId']);
/** 그 주문의 잔액 어긋남 줄(공용 칸은 뺀다) */
const mismatchLines = (p: Paid) =>
  lines.filter((l) => l.kind === 'payment-cancel-balance-mismatch' && l.orderId === p.orderId).map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !COMMON.has(k))));
/** 로그는 답보다 조금 늦게 나올 수 있어 기다린다 */
const expectMismatchLines = (p: Paid, expected: readonly Record<string, unknown>[]) => expect.poll(() => mismatchLines(p), { timeout: 5_000 }).toEqual(expected);
/**
 * 취소를 불러 새 어긋남 줄이 하나 나오게 한다. 호출 보호나 시간 제한으로 결제사에 묻지 못한 부름은 답은 같고 줄이 없으므로(견줄 잔액이 없다) 부르는 쪽처럼 다시 부른다.
 * 묻지 못한 부름은 원장과 결제사를 바꾸지 않아, 줄이 나온 부름은 늘 하나다
 */
async function cancelUntilLine(p: Paid, call: () => Promise<unknown>, answer: string): Promise<void> {
  const before = mismatchLines(p).length;
  for (let tries = 0; tries < 5; tries += 1) {
    expect(await call()).toBe(answer);
    const hasLine = await vi.waitFor(() => expect(mismatchLines(p).length).toBeGreaterThan(before), { timeout: 1_500 }).then(() => true, () => false);
    if (hasLine) return;
  }
}
/** 새 취소가 결제사에 닿아 멈춰 있게 한다. 보내기 전에 결제사에 묻지 못한 부름은 보내지 않고 답하므로 cancelUntilLine처럼 다시 부른다 */
async function cancelUntilHeld(p: Paid, id: string, amount: number): Promise<{ readonly result: Promise<unknown> }> {
  for (let tries = 0; tries < 5; tries += 1) {
    const result = cancel(p, id, amount);
    const answered = result.then(() => 'answered' as const);
    const arrived = vi.waitFor(() => expect(held).toHaveLength(1), { timeout: 4_000 }).then(() => 'held' as const);
    if ((await Promise.race([arrived, answered])) === 'held') return { result };
    await arrived.catch(() => undefined);
  }
  throw new Error('취소가 결제사에 닿지 않았다');
}
const line = (p: Paid, shape: Shape, place: string) => ({ level: 'error', kind: 'payment-cancel-balance-mismatch', severity: 'SEV1', orderId: p.orderId, pg: PG[shape], place });

describe('P-T79 ⑨ 세부 9 잔액 어긋남 SEV1의 운영 조립 [start()·실제 PostgreSQL·HTTP 흉내 서버]', () => {
  test.each(SHAPES)('P-T79 ⑨ 세부 9 ㉮ [ASVS v5.0.0-16.2.5] %s: 닫은 시도로 설명되지 않는 잔액이면 보내지 않고, 서비스 로그에 SEV1 한 줄(자리 before-send, 주문 ID·결제사·자리만)이 나온다', async (shape) => {
    const p = await paid(shape);
    await processedLate(p, 3_000);
    const id = randomUUID();
    await cancelUntilLine(p, () => cancel(p, id, 5_000), 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED');
    await expectMismatchLines(p, [line(p, shape, 'before-send')]);
  });

  test.each(SHAPES)('P-T79 ⑨ 세부 9 ㉯ %s: 만든 지 10분이 지난 진행 중인 취소를 가를 수 없으면 부를 때마다 SEV1 한 줄(자리 in-progress)이 나온다', async (shape) => {
    const p = await paid(shape);
    const id = randomUUID();
    await putCancel(p, { id, amount: 20_000, status: 'REQUESTED', failReason: null, ageMs: 11 * MINUTE });
    await processedLate(p, 10_000);
    await cancelUntilLine(p, () => cancel(p, id, 20_000, false), 'CANCEL_RESULT_UNKNOWN');
    await expectMismatchLines(p, [line(p, shape, 'in-progress')]);
    const next = randomUUID();
    await cancelUntilLine(p, () => cancel(p, next, 5_000), 'CANCEL_RESULT_REFUND_ACCOUNT_REQUIRED');
    await expectMismatchLines(p, [line(p, shape, 'in-progress'), line(p, shape, 'in-progress')]);
  });

  test('P-T79 ⑨ 세부 9 ㉰ 토스 모양: 새 취소를 보내는 사이 닫은 시도가 나갔으면 그 취소는 끝나고 SEV1 한 줄(자리 after-send)이 나온다', async () => {
    const p = await paid('토스 모양');
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: p.simOrderId, kind: 'delay', ms: HELD_MS });
    const answer = await cancelUntilHeld(p, randomUUID(), 5_000);
    await processedLate(p, 10_000);
    held.shift()!();
    expect(await answer.result).toBe('CANCEL_RESULT_CANCELLED');
    await expectMismatchLines(p, [line(p, '토스 모양', 'after-send')]);
  });
});
