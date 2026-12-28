// 일일 대사(BUILD_ORDER HOT-153, docs/features/payment.md §8 '대사의 첫 구현', P-T32)를 실제 PostgreSQL 18과 실제 HTTP 시뮬레이터(buildSimulatorApp)로 돈다.
// 실제 저장소(DrizzleReconciliation·DrizzleConfirmJobs)와 실제 어댑터(토스·포트원 모양)를 쓴다. Kafka 모듈을 불러오지 않는다(응용 프로그램 제어로 막힌 PC에서도 돈다).
// 약속:
// - 컨테이너 하나를 파일 전체가 나눠 쓰고 시험마다 표를 비운다. 시계는 가짜(2026-11-10 00:10 KST)다.
// - 결제사 쪽 거래는 시뮬레이터의 씨앗으로, 원장 쪽 행은 SQL로 직접 넣는다(불일치를 정확히 주입하려고).
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, createPlatformLogger, type Database, ensureOutboxPartitions, fakeClock, type FakeClock, PlatformMetrics, systemClock } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { SimulatorPaymentGateway } from '../src/modules/payment/adapters/pg/simulator-gateway.js';
import { ReconRunLostError } from '../src/modules/payment/domain/reconciliation.js';
import {
  deleteExpiredDepositHashes,
  deleteFinishedReconSeen,
  DEPOSIT_SECRET_HASH_RETENTION_MS,
  DrizzleConfirmJobs,
  DrizzleReconciliation,
  PaymentReconciliation,
  paymentReconciliationLog,
  PaymentUnknownResolver,
  paymentUnknownLog,
  PgCallGuards,
  pgCallGuardLog,
  PortoneGateway,
  PromPaymentReconciliationSignals,
  PromPaymentUnknownSignals,
  PromPgCallGuardSignals,
  SimulatorOnsiteGateway,
  StaticPaymentGateways,
  TossPaymentGateway,
  TRADE_PAYMENTS_TOPIC,
  withOnsiteGateway,
} from '../src/modules/payment/server.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { newId } from './support.js';

const KEY = 'sim_sk_test_0123456789abcdef';
const KST = (iso: string) => Date.parse(`${iso}+09:00`);
const NOW = KST('2026-11-10T00:10:00');
const AT = KST('2026-11-09T12:00:00');
const DATE = '2026-11-09';

let pgc: PostgresContainer | undefined;
let admin: Database;
let database: Database;
let sim: SimulatorApp;
let simUrl: string;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 2, applicationName: 'recon-it-admin' });
  database = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'recon-it' });
  // 이 파일은 대사·조회 시각을 가짜 시계(NOW)로 돌린다. Outbox 파티션도 그 시계 기준으로 만들어야 UUIDv7 id가 들어간다(실제 오늘 기준이면 날짜가 어긋나 23514)
  await ensureOutboxPartitions(admin, fakeClock({ now: NOW }), { daysAhead: 40 });
  sim = buildSimulatorApp({ secretKey: KEY, clock: { now: () => NOW }, seed: 11, confirmLatency: { kind: 'none' } });
  simUrl = await sim.listen({ port: 0, host: '127.0.0.1' });
}, 180_000);

afterAll(async () => {
  await sim?.close();
  await Promise.allSettled([admin?.close(), database?.close()]);
  pgc?.stop();
});

const basic = `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`;
async function control(method: string, path: string, body?: unknown): Promise<void> {
  const r = await fetch(`${simUrl}${path}`, { method, headers: { authorization: basic, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (r.status >= 300) throw new Error(`시뮬레이터 ${method} ${path}: ${r.status} ${await r.text()}`);
}

beforeEach(async () => {
  await admin.pool.query('truncate table payment, payment_event, payment_confirm_job, webhook_receipt, reconciliation_run, reconciliation_seen, reconciliation_diff restart identity cascade');
  await admin.pool.query('truncate table outbox');
  await control('POST', '/sim/reset');
  await markEarlierDaysDone();
});

/** 전날 앞의 엿새를 끝난 날로 둔다(시험마다 전날 하나만 돌게, 리뷰 고침 H4의 시험은 지운다) */
async function markEarlierDaysDone(): Promise<void> {
  await admin.pool.query(
    `insert into reconciliation_run (id, pg, recon_date, status, stage, owner, generation, started_at, finished_at)
     select gen_random_uuid(), p, d::date, 'DONE', 'PULLING', 'seed', 1, $1, $1
     from unnest(array['TOSS', 'PORTONE', 'SIMULATOR']) as p, generate_series('2026-11-03'::date, '2026-11-08'::date, interval '1 day') as d`,
    [new Date(NOW)],
  );
}

interface LedgerSeed {
  ref: string;
  orderId?: string;
  pg?: string;
  store?: 'STANDARD' | 'ONSITE';
  status: string;
  amount?: number;
  approvedAtMs?: number;
  hash?: boolean;
}

async function ledgerRow(o: LedgerSeed): Promise<{ id: string; orderId: string }> {
  const id = newId();
  const orderId = o.orderId ?? newId();
  await admin.pool.query(
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at, next_query_at, deposit_secret_hash, pg_store)
     values ($1, $2, $3, $4, 1, $5, $6, $7, $8::text, $9, $10, $10, $11, $10, case when $8::text in ('UNKNOWN', 'AWAITING_DEPOSIT') then to_timestamp($12 / 1000.0) end, $13, $14)`,
    [id, orderId, newId(), newId(), o.pg ?? 'TOSS', o.ref, o.amount ?? 1000, o.status, `confirm-${orderId}`, new Date(AT - 60_000), o.approvedAtMs === undefined ? null : new Date(o.approvedAtMs), NOW + 3_600_000, o.hash ? Buffer.from('abc') : null, o.store ?? 'STANDARD'],
  );
  return { id, orderId };
}

const statusOf = async (id: string) => (await admin.pool.query<{ status: string; next_query_at: Date | null }>('select status, next_query_at from payment where id = $1', [id])).rows[0]!;
const diffs = async () =>
  (await admin.pool.query<{ kind: string; state: string; payment_ref: string; order_ref: string; ledger_status: string | null; pg_status: string | null; ledger_amount: number | null; pg_amount: number | null }>('select * from reconciliation_diff order by payment_ref, kind')).rows;
const runOf = async (pg: string) => (await admin.pool.query('select * from reconciliation_run where pg = $1 and recon_date = $2', [pg, DATE])).rows[0] as { status: string; stage: string; pg_cursor: string | null; listed_count: number; matched_count: number; mismatch_count: number } | undefined;

interface Stack {
  app: PaymentReconciliation;
  clock: FakeClock;
  logs: () => Record<string, unknown>[];
  metrics: () => Promise<string>;
  resolver: PaymentUnknownResolver;
}

function stack(adapters: { pg: 'TOSS' | 'PORTONE'; fetchHook?: (req: { url: string }, real: typeof fetch) => Promise<Response> }[] = [{ pg: 'TOSS' }], terminalUrl?: string): Stack {
  const clock = fakeClock({ now: NOW });
  const lines: string[] = [];
  const destination = new Writable({
    write: (c, _e, cb) => {
      for (const l of String(c).split('\n')) if (l.trim()) lines.push(l);
      cb();
    },
  });
  const logger = createPlatformLogger({ service: 'payment-svc', env: 'local', version: 'test', clock, level: 'info', destination });
  const metrics = new PlatformMetrics('payment-svc');
  const signals = new PromPaymentReconciliationSignals().register(metrics.registry);
  const made = adapters.map((a) => {
    const f = a.fetchHook === undefined ? undefined : (((input: Parameters<typeof fetch>[0], init?: RequestInit) => a.fetchHook!({ url: String(input) }, (x, y) => fetch(x, y))) as unknown as typeof fetch);
    const shared = f === undefined ? {} : { queryFetch: f, fetch: f };
    if (a.pg === 'PORTONE') return new PortoneGateway({ baseUrl: simUrl, secret: KEY, storeId: 'store-sim', channelKey: 'c', webhookSecrets: [], isTest: true, ...shared });
    return new TossPaymentGateway({ baseUrl: simUrl, secretKey: KEY, clientKey: 'sim_ck_x', callsPerSecond: 300, ...shared });
  });
  const terminal = terminalUrl === undefined ? undefined : new SimulatorOnsiteGateway('TOSS', { baseUrl: terminalUrl, secretKey: KEY });
  const gateways = new StaticPaymentGateways(withOnsiteGateway(made, terminal));
  const jobs = new DrizzleConfirmJobs({ database, clock });
  const store = new DrizzleReconciliation({ database, clock });
  const app = new PaymentReconciliation({ store, closer: jobs, gateways, calendar: { active: async () => false }, log: paymentReconciliationLog(logger), signals, clock, sleep: async () => {} });
  const guards = new PgCallGuards({ gateways, podCount: 1, clock, signals: new PromPgCallGuardSignals(), log: pgCallGuardLog(logger) });
  const resolver = new PaymentUnknownResolver({ queries: jobs, gateways, guards, log: paymentUnknownLog(logger), signals: new PromPaymentUnknownSignals(), clock });
  return { app, clock, logs: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>), metrics: () => metrics.registry.metrics(), resolver };
}

const seed = (items: { paymentKey: string; orderId: string; amount: number; status: 'DONE' | 'CANCELED' | 'PARTIAL_CANCELED'; atMs?: number }[]) => control('POST', '/sim/transactions/seed', { items: items.map((i) => ({ atMs: AT, ...i })) });

describe('P-T32 대사(시뮬레이터 + 실제 DB)', () => {
  test('P-T32_불일치를 주입하면(누락·금액 차이·결제사 혼동·취소·늦은 입금) 모두 찾고 건마다 SEV1 한 번, 원장은 그대로다 [ASVS v5.0.0-2.2.3] [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.2.5]', async () => {
    const okOrder = newId();
    const amountOrder = newId();
    const wrongPgOrder = newId();
    const canceledOrder = newId();
    const lateOrder = newId();
    await seed([
      { paymentKey: 'ok-1', orderId: okOrder, amount: 1000, status: 'DONE' },
      { paymentKey: 'missing-1', orderId: newId(), amount: 1000, status: 'DONE' },
      { paymentKey: 'amount-1', orderId: amountOrder, amount: 2000, status: 'DONE' },
      { paymentKey: 'wrongpg-1', orderId: wrongPgOrder, amount: 1000, status: 'DONE' },
      { paymentKey: 'pg-canceled-1', orderId: canceledOrder, amount: 1000, status: 'CANCELED' },
      { paymentKey: 'late-1', orderId: lateOrder, amount: 1000, status: 'DONE' },
    ]);
    const ok = await ledgerRow({ ref: 'ok-1', orderId: okOrder, status: 'APPROVED', approvedAtMs: AT });
    await ledgerRow({ ref: 'amount-1', orderId: amountOrder, status: 'APPROVED', amount: 1000, approvedAtMs: AT });
    await ledgerRow({ ref: 'wrongpg-1', orderId: wrongPgOrder, pg: 'PORTONE', status: 'APPROVED', approvedAtMs: AT });
    const appr = await ledgerRow({ ref: 'pg-canceled-1', orderId: canceledOrder, status: 'APPROVED', approvedAtMs: AT });
    const late = await ledgerRow({ ref: 'late-1', orderId: lateOrder, status: 'FAILED' });
    const unseen = await ledgerRow({ ref: 'ghost-1', status: 'APPROVED', approvedAtMs: AT });

    const s = stack();
    const report = await s.app.runDaily();

    expect(report).toMatchObject({ runs: [{ pg: 'TOSS', date: DATE, status: 'DONE' }] });
    expect(await runOf('TOSS')).toMatchObject({ status: 'DONE', listed_count: 7, matched_count: 1, mismatch_count: 6 });
    const rows = await diffs();
    expect(rows.map((r) => [r.payment_ref, r.kind, r.state])).toEqual([
      ['amount-1', 'AMOUNT_MISMATCH', 'OPEN'],
      ['ghost-1', 'LEDGER_APPROVED_NO_PG_RECORD', 'OPEN'],
      ['late-1', 'LEDGER_FAILED_PG_APPROVED', 'OPEN'],
      ['missing-1', 'PG_APPROVED_NO_LEDGER', 'OPEN'],
      ['pg-canceled-1', 'LEDGER_APPROVED_PG_NOT_PAID', 'OPEN'],
      ['wrongpg-1', 'PG_MISMATCH', 'OPEN'],
    ]);
    expect(rows.find((r) => r.payment_ref === 'amount-1')).toMatchObject({ ledger_amount: 1000, pg_amount: 2000, ledger_status: 'APPROVED', pg_status: 'APPROVED' });
    // 원장을 임의로 바꾸지 않는다
    for (const id of [ok.id, appr.id, late.id, unseen.id]) expect((await statusOf(id)).status).toBe(id === late.id ? 'FAILED' : 'APPROVED');
    const sev1 = s.logs().filter((l) => l.kind === 'payment-reconciliation-mismatch');
    expect(sev1.map((l) => l.diffKind).sort()).toEqual(['AMOUNT_MISMATCH', 'LEDGER_APPROVED_NO_PG_RECORD', 'LEDGER_APPROVED_PG_NOT_PAID', 'LEDGER_FAILED_PG_APPROVED', 'PG_APPROVED_NO_LEDGER', 'PG_MISMATCH']);
    expect(sev1.every((l) => l.severity === 'SEV1')).toBe(true);
    expect(JSON.stringify(s.logs())).not.toContain('ok-1'); // 결제 키는 로그에 싣지 않는다
    expect(s.logs().find((l) => l.diffKind === 'LEDGER_FAILED_PG_APPROVED')).toMatchObject({ csCase: 'PAYMENT_LATE_DEPOSIT' });
    expect(await s.metrics()).toContain('payment_reconciliation_runs_total{pg="TOSS",result="done"} 1');
    expect((await s.metrics()).split('\n').find((l) => l.startsWith('payment_reconciliation_last_mismatches{pg="TOSS"}'))).toMatch(/ 6$/);
    expect((await admin.pool.query('select count(*)::int as n from reconciliation_seen')).rows[0]).toMatchObject({ n: 0 });
  });

  test('P-T32_다시 돌려도 불일치 기록과 SEV1이 하나다(실행은 DONE이라 부르지 않고, 같은 건이 다음 날 잡혀도 한 번) [ASVS v5.0.0-2.3.4]', async () => {
    await seed([{ paymentKey: 'missing-1', orderId: newId(), amount: 1000, status: 'DONE' }]);
    const s = stack();
    await s.app.runDaily();
    await s.app.runDaily();
    expect(await diffs()).toHaveLength(1);
    expect(s.logs().filter((l) => l.kind === 'payment-reconciliation-mismatch')).toHaveLength(1);
  });

  test('P-T32_결제사 승인 + UNKNOWN은 조회로 넘겨(next_query_at = 지금) 단독 조회가 끝낸다 [ASVS v5.0.0-2.3.3]', async () => {
    const orderId = newId();
    await seed([{ paymentKey: 'unknown-1', orderId, amount: 1000, status: 'DONE' }]);
    const row = await ledgerRow({ ref: 'unknown-1', orderId, status: 'UNKNOWN' });
    const s = stack();
    await s.app.runDaily();
    expect(await statusOf(row.id)).toMatchObject({ status: 'UNKNOWN', next_query_at: new Date(NOW) });
    expect(await diffs()).toMatchObject([{ kind: 'UNKNOWN_HANDED_OFF', state: 'HANDED_OFF' }]);

    await s.resolver.tick();
    await s.resolver.whenIdle();
    expect((await statusOf(row.id)).status).toBe('APPROVED');
  });

  test('P-T32_결제사 전액 취소 + UNKNOWN은 원장을 CANCELED로 닫고 CANCELED·RESOLVED 사건과 Outbox를 쓴다 [ASVS v5.0.0-2.3.3]', async () => {
    const orderId = newId();
    await seed([{ paymentKey: 'unknown-c', orderId, amount: 1000, status: 'CANCELED' }]);
    const row = await ledgerRow({ ref: 'unknown-c', orderId, status: 'UNKNOWN' });
    const s = stack();
    await s.app.runDaily();

    expect(await statusOf(row.id)).toMatchObject({ status: 'CANCELED', next_query_at: null });
    const events = (await admin.pool.query('select type, seq from payment_event where payment_id = $1 order by seq', [row.id])).rows;
    expect(events.map((e) => (e as { type: string }).type)).toEqual(['CANCELED', 'RESOLVED']);
    const outbox = (await admin.pool.query('select payload from outbox where topic = $1 order by seq', [TRADE_PAYMENTS_TOPIC])).rows;
    expect(outbox.map((o) => JSON.parse(Buffer.from((o as { payload: Buffer }).payload).toString()).type)).toEqual(['CANCELED', 'RESOLVED']);
    expect(await diffs()).toMatchObject([{ kind: 'UNKNOWN_CANCELED_CLOSED', state: 'CLOSED' }]);
    // 닫힌 건을 다시 돌려도 사건이 늘지 않는다
    await s.app.runDaily();
    expect((await admin.pool.query('select count(*)::int as n from payment_event where payment_id = $1', [row.id])).rows[0]).toMatchObject({ n: 2 });
  });

  test('P-T32_부분 취소 + UNKNOWN은 CS로 두고 닫지 않는다(기록·SEV1) [ASVS v5.0.0-16.3.3]', async () => {
    const orderId = newId();
    await seed([{ paymentKey: 'unknown-p', orderId, amount: 1000, status: 'PARTIAL_CANCELED' }]);
    const row = await ledgerRow({ ref: 'unknown-p', orderId, status: 'UNKNOWN' });
    const s = stack();
    await s.app.runDaily();
    expect((await statusOf(row.id)).status).toBe('UNKNOWN');
    expect(await diffs()).toMatchObject([{ kind: 'PARTIAL_CANCELED_AT_PG', state: 'OPEN' }]);
    expect(s.logs().find((l) => l.diffKind === 'PARTIAL_CANCELED_AT_PG')).toMatchObject({ severity: 'SEV1', orderId });
  });

  test('P-T32_받기 도중 멈춰도 저장한 커서에서 이어 해 같은 결과다(양쪽 다시 부르지 않는다) [ASVS v5.0.0-2.3.3]', async () => {
    const items = Array.from({ length: 2500 }, (_, i) => ({ paymentKey: `bulk-${String(i).padStart(5, '0')}`, orderId: newId(), amount: 1000, status: 'DONE' as const }));
    await seed(items);
    let calls = 0;
    const stop = new AbortController();
    const s = stack([
      {
        pg: 'TOSS',
        fetchHook: async (req, real) => {
          calls += 1;
          const res = await real(req.url, { headers: { authorization: basic } });
          stop.abort();
          return res;
        },
      },
    ]);
    await s.app.runDaily(stop.signal);
    expect(await runOf('TOSS')).toMatchObject({ status: 'RUNNING', stage: 'LISTING', listed_count: 1000 });
    const firstCursor = (await runOf('TOSS'))!.pg_cursor;
    expect(firstCursor).toBeTruthy();
    expect(calls).toBe(1);

    const s2 = stack();
    await s2.app.runDaily();
    expect(await runOf('TOSS')).toMatchObject({ status: 'DONE', listed_count: 2500, mismatch_count: 2500 });
    expect(await diffs()).toHaveLength(2500);
  }, 60_000);

  // P-T79 ⑨ 세부 5(ADR-0474 결정 10): 닫은 시도(FAILED(SUPERSEDED))가 있는 부분·전액 취소만 단독 조회로 남은 금액을 견준다
  test('P-T79 ⑨ 세부 5 닫은 시도가 있는 취소만 남은 금액을 견주어, 다르면 AMOUNT_MISMATCH 한 건과 SEV1 한 줄이고 원장은 그대로이며, 닫은 시도가 없으면 조회하지 않는다 [ASVS v5.0.0-2.2.3] [ASVS v5.0.0-16.3.3]', async () => {
    /** 결제사는 1,000원 가운데 절반(부분) 또는 전액을 돌려준 것으로 안다 */
    const put = async (ref: string, o: { pg: 'PARTIAL_CANCELED' | 'CANCELED'; cancelled: number; closed: boolean }) => {
      const orderId = newId();
      await seed([{ paymentKey: ref, orderId, amount: 1000, status: o.pg }]);
      const row = await ledgerRow({ ref, orderId, status: o.cancelled === 1000 ? 'CANCELED' : 'PARTIAL_CANCELED', approvedAtMs: AT - 1_000 });
      await admin.pool.query('update payment set cancelled_amount = $2 where id = $1', [row.id, o.cancelled]);
      const cancel = (key: string, status: string, reason: string | null, amount: number) =>
        admin.pool.query(
          `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, fail_reason, created_at, canceled_at)
           values ($1, $2, $3, 0, $4, '관객 취소', false, 1000, $5, $6, $7, $8)`,
          [newId(), row.id, `cancel-${newId()}${key}`, amount, status, reason, new Date(AT), status === 'CANCELED' ? new Date(AT) : null],
        );
      await cancel('', 'CANCELED', null, o.cancelled);
      await cancel('', 'FAILED', o.closed ? 'SUPERSEDED' : null, 300);
      return { ...row, orderId };
    };
    const wrong = await put('late-partial', { pg: 'PARTIAL_CANCELED', cancelled: 300, closed: true });
    const all = await put('late-all', { pg: 'CANCELED', cancelled: 700, closed: true });
    await put('right-partial', { pg: 'PARTIAL_CANCELED', cancelled: 500, closed: true });
    await put('right-all', { pg: 'CANCELED', cancelled: 1000, closed: true });
    await put('not-closed', { pg: 'PARTIAL_CANCELED', cancelled: 300, closed: false });

    const asked: string[] = [];
    const s = stack([
      {
        pg: 'TOSS',
        fetchHook: async (req, real) => {
          const path = new URL(req.url).pathname;
          if (path.startsWith('/v1/payments/')) asked.push(path.split('/').at(-1)!);
          return real(req.url, { headers: { authorization: basic } });
        },
      },
    ]);
    await s.app.runDaily();
    expect((await diffs()).map((r) => [r.payment_ref, r.kind, r.state])).toEqual([
      ['late-all', 'AMOUNT_MISMATCH', 'OPEN'],
      ['late-partial', 'AMOUNT_MISMATCH', 'OPEN'],
    ]);
    const sev1 = () => s.logs().filter((l) => l.kind === 'payment-reconciliation-mismatch');
    expect(sev1().map((l) => [l.orderId, l.severity, l.diffKind]).sort()).toEqual([all.orderId, wrong.orderId].sort().map((id) => [id, 'SEV1', 'AMOUNT_MISMATCH']));
    expect(asked.sort()).toEqual(['late-all', 'late-partial', 'right-all', 'right-partial']);
    for (const [row, cancelled] of [[wrong, 300], [all, 700]] as const) {
      expect((await admin.pool.query('select cancelled_amount::int as n, status from payment where id = $1', [row.id])).rows[0]).toEqual({ n: cancelled, status: 'PARTIAL_CANCELED' });
    }
    await s.app.runDaily();
    expect([(await diffs()).length, sev1().length]).toEqual([2, 2]);
  });

  describe('P-T79 ⑨ 세부 5 진행 중인 취소가 있는 결제', () => {
    const DAY = 86_400_000;
    /** 결제사는 1,000원 가운데 500원을 돌려준 것으로 안다. listed면 그날 거래에 나온다 */
    async function put(o: { ref: string; cancelled: number; closed?: boolean; ageMs: number; status?: 'REQUESTED' | 'CANCEL_PENDING'; listed?: boolean }) {
      const orderId = newId();
      await seed([{ paymentKey: o.ref, orderId, amount: 1000, status: 'PARTIAL_CANCELED', ...(o.listed === false ? { atMs: AT - 3 * DAY } : {}) }]);
      const row = await ledgerRow({ ref: o.ref, orderId, status: o.cancelled === 0 ? 'APPROVED' : 'PARTIAL_CANCELED', approvedAtMs: AT - 4 * DAY });
      await admin.pool.query('update payment set cancelled_amount = $2 where id = $1', [row.id, o.cancelled]);
      const add = (status: string, reason: string | null, amount: number, createdAtMs: number) =>
        admin.pool.query(
          `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, fail_reason, created_at)
           values ($1, $2, $3, 0, $4, '관객 취소', false, 1000, $5, $6, $7)`,
          [newId(), row.id, `cancel-${newId()}`, amount, status, reason, new Date(createdAtMs)],
        );
      if (o.closed !== false) await add('FAILED', 'SUPERSEDED', 300, NOW - 5 * DAY);
      await add(o.status ?? 'REQUESTED', null, 200, NOW - o.ageMs);
      return { ...row, orderId };
    }
    const found = async (s: Stack) => ({ 기록: (await diffs()).map((d) => [d.payment_ref, d.kind]), 경보: s.logs().filter((l) => l.kind === 'payment-reconciliation-mismatch').map((l) => [l.diffKind, l.severity]) });

    test.each(['REQUESTED', 'CANCEL_PENDING'] as const)('P-T79 ⑨ 세부 5 %s 행이 있으면 남은 금액이 달라도 넘긴다(기록 0·SEV1 0)', async (status) => {
      await put({ ref: 'busy', cancelled: 300, ageMs: 3_600_000, status });
      const s = stack();
      await s.app.runDaily();
      expect(await runOf('TOSS')).toMatchObject({ status: 'DONE' });
      expect(await found(s)).toEqual({ 기록: [], 경보: [] });
    });

    test.each([
      { listed: false, what: '그날 거래가 없어도' },
      { listed: true, what: '그날 거래에도 나오면' },
    ])('P-T79 ⑨ 세부 5 진행 중인 행을 만든 지 24시간이 되면 $what AMOUNT_MISMATCH와 SEV1이 한 번이고, 1ms 전이면 없으며, 다시 돌려도 늘지 않고 원장은 그대로다', async ({ listed }) => {
      const old = await put({ ref: 'stuck', cancelled: 300, ageMs: DAY, listed });
      await put({ ref: 'young', cancelled: 300, ageMs: DAY - 1, listed });
      const s = stack();
      await s.app.runDaily();
      const once = { 기록: [['stuck', 'AMOUNT_MISMATCH']], 경보: [['AMOUNT_MISMATCH', 'SEV1']] };
      expect(await found(s)).toEqual(once);
      expect(s.logs().find((l) => l.kind === 'payment-reconciliation-mismatch')).toMatchObject({ orderId: old.orderId });
      await admin.pool.query("update reconciliation_run set status = 'FAILED', finished_at = $1 where pg = 'TOSS' and recon_date = $2", [new Date(NOW - DAY), DATE]);
      await admin.pool.query("update payment_cancel set created_at = created_at + interval '1 millisecond' where payment_id <> $1", [old.id]);
      await s.app.runDaily();
      expect(await runOf('TOSS')).toMatchObject({ status: 'DONE' });
      expect(await found(s)).toEqual(once);
      expect((await admin.pool.query('select cancelled_amount::int as n from payment where id = $1', [old.id])).rows[0]).toEqual({ n: 300 });
    });

    test('P-T79 ⑨ 세부 5 오래된 진행 중 행이 있어도 남은 금액이 맞거나 닫은 시도가 없으면 기록도 SEV1도 없고, 닫은 시도가 없는 결제는 조회하지 않는다', async () => {
      await put({ ref: 'right', cancelled: 500, ageMs: 2 * DAY, listed: false });
      await put({ ref: 'plain', cancelled: 300, ageMs: 2 * DAY, closed: false, listed: false });
      const asked: string[] = [];
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        const path = new URL(req.url).pathname;
        if (path.startsWith('/v1/payments/')) asked.push(path.split('/').at(-1)!);
        return real(req.url, { headers: { authorization: basic } });
      } }]);
      await s.app.runDaily();
      expect({ ...(await found(s)), 조회: asked }).toEqual({ 기록: [], 경보: [], 조회: ['right'] });
    });

    /** 닫은 시도만 있는 결제를 조회할 때마다 결제사 답을 받은 바로 뒤 after를 부른다 */
    const racing = async (cancelled: number, after: (id: string, n: number) => Promise<void>) => {
      const row = await put({ ref: 'moving', cancelled, ageMs: 0 });
      await admin.pool.query("delete from payment_cancel where payment_id = $1 and status = 'REQUESTED'", [row.id]);
      let n = 0;
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        const res = await real(req.url, { headers: { authorization: basic } });
        if (new URL(req.url).pathname.startsWith('/v1/payments/')) await after(row.id, (n += 1));
        return res;
      } }]);
      await s.app.runDaily();
      return { s, asked: () => n };
    };

    test('P-T79 ⑨ 세부 5 조회하는 사이 다른 취소가 끝나 원장이 바뀌면 다시 조회해 견주므로 거짓 SEV1이 없다', async () => {
      const { s, asked } = await racing(500, async (id, n) => {
        if (n > 1) return;
        await control('POST', '/v1/payments/moving/cancel', { cancelReason: '관객 취소', cancelAmount: 200 });
        await admin.pool.query('update payment set cancelled_amount = 700 where id = $1', [id]);
      });
      expect({ ...(await found(s)), 조회: asked() }).toEqual({ 기록: [], 경보: [], 조회: 2 });
      expect(await runOf('TOSS')).toMatchObject({ status: 'DONE' });
    });

    test('P-T79 ⑨ 세부 5 조회할 때마다 원장이 바뀌면 어긋남으로 적지 않고 그 실행을 실패로 끝낸다', async () => {
      const { s } = await racing(500, async (id) => void (await admin.pool.query('update payment set cancelled_amount = cancelled_amount + 1 where id = $1', [id])));
      expect(await found(s)).toEqual({ 기록: [], 경보: [] });
      expect(await runOf('TOSS')).toMatchObject({ status: 'FAILED' });
    });

    // 코드 리뷰 IR-03: 닫은 시도를 찾는 자리가 결제 하나를 여러 줄로 늘리지 않는다
    test('P-T79 ⑨ 세부 5 닫은 시도가 둘인 결제도 조회 한 번·맞추기 한 건이고, 어긋나면 기록과 SEV1이 하나다', async () => {
      for (const [ref, cancelled] of [['two-wrong', 300], ['two-right', 500]] as const) {
        const row = await put({ ref, cancelled, ageMs: 0 });
        await admin.pool.query("update payment_cancel set status = 'FAILED', fail_reason = 'SUPERSEDED' where payment_id = $1", [row.id]);
        expect((await admin.pool.query("select count(*)::int as n from payment_cancel where payment_id = $1 and fail_reason = 'SUPERSEDED'", [row.id])).rows[0]).toEqual({ n: 2 });
      }
      const asked: string[] = [];
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        const path = new URL(req.url).pathname;
        if (path.startsWith('/v1/payments/')) asked.push(path.split('/').at(-1)!);
        return real(req.url, { headers: { authorization: basic } });
      } }]);
      await s.app.runDaily();
      expect({ ...(await found(s)), 조회: asked.sort() }).toEqual({ 기록: [['two-wrong', 'AMOUNT_MISMATCH']], 경보: [['AMOUNT_MISMATCH', 'SEV1']], 조회: ['two-right', 'two-wrong'] });
      expect(await runOf('TOSS')).toMatchObject({ status: 'DONE', matched_count: 1, mismatch_count: 1 });
    });

    // ---- 세부 10: 오래 멈춘 취소의 조회를 끝내 하지 못함(코드 리뷰 IR-01) ----

    type Broken = '계속 500' | '잔액 칸이 없음' | '결제가 없다고 답함' | '조회할 때마다 원장이 바뀜';
    /** 고른 결제의 단독 조회만 망가뜨린다. broken을 비우면 조회가 돌아온다. 쉬는 만큼 시계를 보내 호출 몫이 다시 찬다 */
    const withBroken = (broken: Map<string, Broken>) => {
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        const path = new URL(req.url).pathname;
        const ref = path.startsWith('/v1/payments/') ? path.split('/').at(-1)! : undefined;
        const how = ref === undefined ? undefined : broken.get(ref);
        if (how === '계속 500') return new Response('{}', { status: 500 });
        if (how === '결제가 없다고 답함') return new Response(JSON.stringify({ code: 'NOT_FOUND_PAYMENT', message: '없음' }), { status: 404, headers: { 'content-type': 'application/json' } });
        const res = await real(req.url, { headers: { authorization: basic } });
        if (how === '잔액 칸이 없음') {
          const { balanceAmount: _, ...rest } = (await res.json()) as Record<string, unknown>;
          return new Response(JSON.stringify(rest), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (how === '조회할 때마다 원장이 바뀜') await admin.pool.query('update payment set cancelled_amount = cancelled_amount + 1 where pg_payment_ref = $1', [ref]);
        return res;
      } }]);
      return { ...s, app: new PaymentReconciliation({ ...s.app.deps, sleep: async (ms) => s.clock.advance(ms) }) };
    };
    /** 플랫폼 로거가 모든 줄에 붙이는 공용 칸은 뺀다 */
    const COMMON = new Set(['ts', 'service', 'env', 'version', 'az', 'pod', 'msg', 'traceId', 'spanId']);
    const uncheckedOf = (s: Stack) => s.logs().filter((l) => l.kind === 'payment-reconciliation-cancel-unchecked').map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !COMMON.has(k))));
    const uncheckedLine = (date: string, orderIds: readonly string[], count = orderIds.length) => ({ level: 'error', kind: 'payment-reconciliation-cancel-unchecked', severity: 'SEV2', pg: 'TOSS', date, count, orderIds });
    const sev1Orders = (s: Stack) => s.logs().filter((l) => l.kind === 'payment-reconciliation-mismatch').map((l) => [l.severity, l.diffKind, l.orderId]);
    /** 만든 지 24시간이 된 진행 중 행과 닫은 시도가 있고 잔액이 200원 어긋난, 그날 거래에는 없는 결제들. 결제 ID 차례다 */
    const stuck = async (n: number) => {
      const rows = [];
      for (let i = 0; i < n; i += 1) {
        const ref = `stuck-${String(i).padStart(2, '0')}`;
        rows.push({ ref, ...(await put({ ref, cancelled: 300, ageMs: DAY, listed: false })) });
      }
      return rows.sort((a, b) => (a.id < b.id ? -1 : 1));
    };
    const statuses = (report: Awaited<ReturnType<PaymentReconciliation['runDaily']>>) => ('runs' in report ? report.runs.map((r) => [r.date, r.status]) : report);

    test.each((['계속 500', '잔액 칸이 없음', '결제가 없다고 답함', '조회할 때마다 원장이 바뀜'] as const).flatMap((how) => (['앞', '뒤'] as const).map((where) => ({ how, where }))))(
      'P-T79 ⑨ 세부 10 ㉮·㉰ [ASVS v5.0.0-16.5.2] 결제 ID가 $where 인 오래 멈춘 취소의 조회가 $how 이면 그 결제만 건너뛰고, 실행은 DONE이며 다른 결제의 SEV1과 건너뛴 주문 ID의 SEV2가 한 줄씩이다',
      async ({ how, where }) => {
        const rows = await stuck(2);
        const [bad, wrong] = where === '앞' ? [rows[0]!, rows[1]!] : [rows[1]!, rows[0]!];
        const s = withBroken(new Map([[bad.ref, how]]));
        expect(statuses(await s.app.runDaily())).toEqual([[DATE, 'DONE']]);
        expect((await diffs()).map((d) => [d.payment_ref, d.kind])).toEqual([[wrong.ref, 'AMOUNT_MISMATCH']]);
        expect(sev1Orders(s)).toEqual([['SEV1', 'AMOUNT_MISMATCH', wrong.orderId]]);
        expect(uncheckedOf(s)).toEqual([uncheckedLine(DATE, [bad.orderId])]);
        expect(s.logs().filter((l) => l.kind === 'payment-reconciliation-failed')).toEqual([]);
        expect(JSON.stringify(s.logs())).not.toContain('stuck-');
      },
    );

    test('P-T79 ⑨ 세부 10 ㉯ 풀릴 때까지 날마다 DONE이고 SEV2가 날마다 한 줄이며 불일치는 늘지 않고, 조회가 돌아온 날에는 줄 없이 그 결제의 불일치를 적는다', async () => {
      const [bad, wrong] = (await stuck(2)) as [Awaited<ReturnType<typeof stuck>>[number], Awaited<ReturnType<typeof stuck>>[number]];
      const broken = new Map<string, Broken>([[bad.ref, '계속 500']]);
      const s = withBroken(broken);
      const days = [DATE, '2026-11-10', '2026-11-11'];
      for (const [i, date] of days.slice(0, 2).entries()) {
        expect(statuses(await s.app.runDaily())).toEqual([[date, 'DONE']]);
        expect(uncheckedOf(s)).toEqual(days.slice(0, i + 1).map((d) => uncheckedLine(d, [bad.orderId])));
        expect((await diffs()).map((d) => d.payment_ref)).toEqual([wrong.ref]);
        s.clock.advance(DAY);
      }
      broken.clear();
      expect(statuses(await s.app.runDaily())).toEqual([[days[2], 'DONE']]);
      expect(uncheckedOf(s)).toHaveLength(2);
      expect((await diffs()).map((d) => d.payment_ref).sort()).toEqual([bad.ref, wrong.ref].sort());
      expect(sev1Orders(s).map((l) => l[2])).toEqual([wrong.orderId, bad.orderId]);
    });

    test('P-T79 ⑨ 세부 10 ㉱ 스물한 건을 견주지 못하면 줄은 하나이고, count는 21이며 주문 ID는 결제 ID 차례로 앞 스무 개다', async () => {
      const rows = await stuck(21);
      const s = withBroken(new Map(rows.map((r) => [r.ref, '계속 500' as const])));
      expect(statuses(await s.app.runDaily())).toEqual([[DATE, 'DONE']]);
      expect(uncheckedOf(s)).toEqual([uncheckedLine(DATE, rows.slice(0, 20).map((r) => r.orderId), 21)]);
      expect(await diffs()).toEqual([]);
    });

    test('P-T79 ⑨ 세부 10 ㉲ 조회가 세 번 실패했다가 네 번째에 돌아오면 건너뛴 줄이 없고 불일치를 적는다', async () => {
      const [row] = await stuck(1);
      let n = 0;
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        if (new URL(req.url).pathname.startsWith('/v1/payments/') && (n += 1) <= 3) return new Response('{}', { status: 500 });
        return real(req.url, { headers: { authorization: basic } });
      } }]);
      expect(statuses(await s.app.runDaily())).toEqual([[DATE, 'DONE']]);
      expect([n, uncheckedOf(s), sev1Orders(s)]).toEqual([4, [], [['SEV1', 'AMOUNT_MISMATCH', row!.orderId]]]);
    });

    test.each(['거래 조회', '그날 거래에 나온 결제의 단독 조회'] as const)('P-T79 ⑨ 세부 10 ㉳ %s 부터 실패하면 지금처럼 실행이 FAILED이고 SEV2는 payment-reconciliation-failed 한 줄뿐이다', async (what) => {
      await stuck(1);
      await put({ ref: 'listed', cancelled: 300, ageMs: 0 });
      await admin.pool.query("delete from payment_cancel c using payment p where p.id = c.payment_id and p.pg_payment_ref = 'listed' and c.status = 'REQUESTED'");
      const s = stack([{ pg: 'TOSS', fetchHook: async (req, real) => {
        const path = new URL(req.url).pathname;
        if (what === '거래 조회' ? !path.startsWith('/v1/payments/') : path.endsWith('/listed')) return new Response('{}', { status: 500 });
        return real(req.url, { headers: { authorization: basic } });
      } }]);
      expect(statuses(await s.app.runDaily())).toEqual([[DATE, 'FAILED']]);
      expect(s.logs().filter((l) => l.severity === 'SEV2').map((l) => l.kind)).toEqual(['payment-reconciliation-failed']);
      expect(await diffs()).toEqual([]);
    });
  });

  test('P-T32_양쪽 어댑터 모양: 포트원 경로로도 같은 비교를 한다(결제 한 건 한 줄)', async () => {
    const orderId = newId();
    await seed([
      { paymentKey: `pay-${orderId}`, orderId, amount: 1000, status: 'DONE' },
      { paymentKey: 'pay-missing', orderId: 'order-missing-1', amount: 1000, status: 'DONE' },
    ]);
    await ledgerRow({ ref: `pay-${orderId}`, orderId, pg: 'PORTONE', status: 'APPROVED', approvedAtMs: AT });
    const s = stack([{ pg: 'PORTONE' }]);
    const report = await s.app.runDaily();
    expect(report).toMatchObject({ runs: [{ pg: 'PORTONE', status: 'DONE', matched: 1, mismatched: 1 }] });
    expect(await diffs()).toMatchObject([{ kind: 'PG_APPROVED_NO_LEDGER', payment_ref: 'pay-missing', order_ref: 'missing' }]);
    expect(await runOf('PORTONE')).toMatchObject({ status: 'DONE' });
  });

  test('P-T32_결제사 조회가 계속 실패하면 FAILED로 끝내고 원장은 그대로다(SEV2, 지표) [ASVS v5.0.0-16.5.2] [ASVS v5.0.0-16.3.4]', async () => {
    const row = await ledgerRow({ ref: 'ok-1', status: 'APPROVED', approvedAtMs: AT });
    const s = stack([{ pg: 'TOSS', fetchHook: async () => new Response('{}', { status: 500 }) }]);
    const report = await s.app.runDaily();
    expect(report).toMatchObject({ runs: [{ status: 'FAILED' }] });
    expect(await runOf('TOSS')).toMatchObject({ status: 'FAILED' });
    expect((await statusOf(row.id)).status).toBe('APPROVED');
    expect(s.logs().find((l) => l.kind === 'payment-reconciliation-failed')).toMatchObject({ severity: 'SEV2', pg: 'TOSS', date: DATE });
    expect(await s.metrics()).toContain('payment_reconciliation_runs_total{pg="TOSS",result="failed"} 1');
  });

  test('P-T32_해시 지우기: 입금 확정 90일 지난 행의 해시만 비운다 [ASVS v5.0.0-14.2.7]', async () => {
    const windowNow = KST('2026-11-10T04:30:00');
    const old = await ledgerRow({ ref: 'old', status: 'APPROVED', approvedAtMs: windowNow - DEPOSIT_SECRET_HASH_RETENTION_MS - 1000, hash: true });
    const fresh = await ledgerRow({ ref: 'fresh', status: 'APPROVED', approvedAtMs: windowNow - DEPOSIT_SECRET_HASH_RETENTION_MS + 60_000, hash: true });
    const clock = fakeClock({ now: windowNow });
    const r = await deleteExpiredDepositHashes(database, { clock });
    expect(r.deleted).toBe(1);
    const hashOf = async (id: string) => (await admin.pool.query<{ h: Buffer | null }>('select deposit_secret_hash as h from payment where id = $1', [id])).rows[0]!.h;
    expect(await hashOf(old.id)).toBeNull();
    expect(await hashOf(fresh.id)).not.toBeNull();
  });
});

describe('P-T32 대사 리뷰 고침(실제 DB)', () => {
  const store = () => new DrizzleReconciliation({ database, clock: fakeClock({ now: NOW }) });
  const seen = (ref: string, atMs: number, status: 'APPROVED' | 'CANCELED' = 'APPROVED') => ({ paymentRef: ref, orderRef: newId(), pgStatus: status, amount: 1000, atMs });

  test('P-T32_리뷰 고침 H1: 다시 시작하면 세대가 올라 옛 실행의 쓰기는 거절되고 작업 표를 읽어도 빈 답이다(오탐 없음) [ASVS v5.0.0-2.3.3]', async () => {
    const s = store();
    const old = (await s.beginRun('TOSS', DATE, NOW, 'pod-a'))!;
    await s.saveListedPage(old, [seen('r1', AT)], undefined, 1);
    const fresh = (await s.beginRun('TOSS', DATE, NOW, 'pod-b'))!;
    expect(fresh.generation).toBe(old.generation + 1);
    expect((await admin.pool.query('select owner, generation from reconciliation_run where id = $1', [old.id])).rows[0]).toMatchObject({ owner: 'pod-b', generation: fresh.generation });
    await expect(s.saveListedPage(old, [seen('r2', AT)], undefined, 1)).rejects.toBeInstanceOf(ReconRunLostError);
    await expect(s.finishCompareBatch(old, undefined, 0, 0)).rejects.toBeInstanceOf(ReconRunLostError);
    await expect(s.finishLedgerBatch(old, undefined, 0)).rejects.toBeInstanceOf(ReconRunLostError);
    await expect(s.finishRun(old, 'DONE', NOW)).rejects.toBeInstanceOf(ReconRunLostError);
    await expect(s.readCompareBatch(old, 10)).resolves.toEqual([]);
    await expect(s.readLedgerBatch(old, 10)).resolves.toEqual([]);
    // 옛 실행의 쓰기는 작업 표를 바꾸지 않았고 지금 실행은 그대로 읽는다
    expect((await s.readCompareBatch(fresh, 10)).map((r) => r.paymentRef)).toEqual(['r1']);
  });

  test('P-T32_리뷰 고침 H4: 기간 앞의 끝내지 못한 날과 빠진 날을 찾는다 [ASVS v5.0.0-16.3.4]', async () => {
    await admin.pool.query(
      `insert into reconciliation_run (id, pg, recon_date, status, stage, owner, generation, started_at) values
       (gen_random_uuid(), 'TOSS', '2026-10-28', 'DONE', 'PULLING', 'x', 1, $1),
       (gen_random_uuid(), 'TOSS', '2026-10-30', 'FAILED', 'LISTING', 'x', 1, $1)`,
      [new Date(NOW)],
    );
    await expect(store().overdueDates('TOSS', '2026-11-03')).resolves.toEqual(['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
    await expect(store().overdueDates('SIMULATOR', '2026-11-03')).resolves.toEqual([]);
  });

  test('P-T32_리뷰 고침 M8: 끝난 실행과 기간을 넘긴 실행의 작업 행만 지운다. 이어 할 실행의 행은 남긴다 [ASVS v5.0.0-14.2.7]', async () => {
    const insertRun = async (date: string, status: string) => {
      const id = newId();
      await admin.pool.query(`insert into reconciliation_run (id, pg, recon_date, status, stage, owner, generation, started_at) values ($1, 'TOSS', $2, $3, 'COMPARING', 'x', 1, $4) on conflict (pg, recon_date) do update set id = excluded.id, status = excluded.status`, [id, date, status, new Date(NOW)]);
      await admin.pool.query(`insert into reconciliation_seen (run_id, payment_ref, order_ref, pg_status, amount, seen_at) values ($1, 'r', 'o', 'APPROVED', 1, $2)`, [id, new Date(AT)]);
      return id;
    };
    const done = await insertRun('2026-11-08', 'DONE');
    const expired = await insertRun('2026-10-20', 'FAILED');
    const resumable = await insertRun('2026-11-07', 'FAILED');
    const running = await insertRun('2026-11-09', 'RUNNING');
    const windowNow = KST('2026-11-10T04:30:00');
    const r = await deleteFinishedReconSeen(database, { clock: fakeClock({ now: windowNow }) });
    expect(r.deleted).toBe(2);
    const left = (await admin.pool.query<{ run_id: string }>('select run_id from reconciliation_seen')).rows.map((x) => x.run_id).sort();
    expect(left).toEqual([resumable, running].sort());
    expect(left).not.toContain(done);
    expect(left).not.toContain(expired);
  });

  test('P-T32_리뷰 고침 M9: 대상 날짜 안의 줄이 여백의 줄보다 앞선다(받는 차례와 상관없이). 여백 줄만 있으면 맞추기에 나오지 않고 존재 확인에만 쓰인다', async () => {
    const s = store();
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    const inDay = KST('2026-11-09T23:59:00');
    const margin = KST('2026-11-10T00:05:00');
    await s.saveListedPage(run, [seen('later-margin', inDay), seen('margin-first', margin, 'CANCELED'), seen('only-margin', margin, 'CANCELED')], 'c', 3);
    await s.saveListedPage(run, [seen('later-margin', margin, 'CANCELED'), seen('margin-first', inDay)], undefined, 2);
    const rows = await s.readCompareBatch(run, 10);
    expect(rows.map((r) => [r.paymentRef, r.pgStatus])).toEqual([['later-margin', 'APPROVED'], ['margin-first', 'APPROVED']]);
    expect(rows.map((r) => r.paymentRef)).not.toContain('only-margin');
  });

  test('P-T32_리뷰 고침 H2: 원장의 상태 바뀐 시각을 맞추기 줄에 싣는다', async () => {
    const s = store();
    const orderId = newId();
    await ledgerRow({ ref: 'r1', orderId, status: 'APPROVED', approvedAtMs: AT });
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    await s.saveListedPage(run, [{ ...seen('r1', AT), orderRef: orderId }], undefined, 1);
    const [row] = await s.readCompareBatch(run, 10);
    expect(row!.ledger!.statusChangedAtMs).toBe(AT - 60_000);
    await expect(s.ledgerStatus(row!.ledger!.paymentId)).resolves.toBe('APPROVED');
  });

  test('P-T32_리뷰 고침 M12: 저장소는 문장 시간 한도가 걸린 트랜잭션으로만 DB를 쓴다', async () => {
    const options: unknown[] = [];
    const guarded = {
      ...database,
      get db(): never {
        throw new Error('한도 없는 db.execute를 썼다');
      },
      transaction: (fn: never, o: unknown) => {
        options.push(o);
        return database.transaction(fn, o as never);
      },
    } as unknown as Database;
    const s = new DrizzleReconciliation({ database: guarded, clock: fakeClock({ now: NOW }) });
    await s.pendingDates('TOSS', '2026-11-03');
    await s.overdueDates('TOSS', '2026-11-03');
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    await s.saveListedPage(run, [seen('r1', AT)], undefined, 1);
    const fresh = { ...run, stage: 'COMPARING' as const };
    await s.readCompareBatch(fresh, 10);
    await s.insertDiffs(fresh, [{ pg: 'TOSS', orderRef: 'o', paymentRef: 'r1', kind: 'UNREADABLE', state: 'OPEN' }]);
    await s.handOff([newId()], NOW);
    await s.markClosed('TOSS', 'r1', 'UNREADABLE');
    await s.ledgerStatus(newId());
    await s.finishCompareBatch(fresh, undefined, 1, 0);
    await s.readLedgerBatch(fresh, 10);
    await s.finishLedgerBatch(fresh, undefined, 0);
    await s.pullUnknowns('TOSS', NOW, NOW, 10);
    await s.finishRun(fresh, 'DONE', NOW);
    await s.clearSeen(fresh);
    expect(options.length).toBeGreaterThanOrEqual(13);
    for (const o of options) expect(o).toMatchObject({ statementTimeoutMs: 5_000 });
  });

  test('P-T32_리뷰 고침 M12: 원장 쪽은 승인 행을 먼저 잘라 읽는다(작업 표에 있는 행도 묶음 크기를 쓰고 표시가 붙는다)', async () => {
    const s = store();
    await ledgerRow({ ref: 'a', status: 'APPROVED', approvedAtMs: AT });
    await ledgerRow({ ref: 'b', status: 'APPROVED', approvedAtMs: AT + 1 });
    await ledgerRow({ ref: 'c', status: 'APPROVED', approvedAtMs: AT + 2 });
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    await s.saveListedPage(run, [seen('a', AT), seen('b', AT)], undefined, 2);
    const rows = await s.readLedgerBatch(run, 2);
    expect(rows.map((r) => [r.paymentRef, r.seen])).toEqual([['a', true], ['b', true]]);
  });

  test('P-T32_리뷰 고침 M10: 결과 모름 당기기는 한 번에 상한까지만 쓰고, 이미 당긴 행은 다시 쓰지 않는다 [ASVS v5.0.0-2.4.1]', async () => {
    const s = store();
    const ids = [] as string[];
    for (let i = 0; i < 3; i += 1) ids.push((await ledgerRow({ ref: `u${i}`, status: 'UNKNOWN' })).id);
    await expect(s.pullUnknowns('TOSS', NOW, NOW, 2)).resolves.toBe(2);
    await expect(s.pullUnknowns('TOSS', NOW, NOW, 2)).resolves.toBe(1);
    await expect(s.pullUnknowns('TOSS', NOW, NOW, 2)).resolves.toBe(0);
    for (const id of ids) expect(await statusOf(id)).toMatchObject({ status: 'UNKNOWN', next_query_at: new Date(NOW) });
  });

  test('P-T32_리뷰 고침 M13: 못 읽는 줄의 종류는 표 제약을 지난다', async () => {
    const s = store();
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    await expect(s.insertDiffs(run, [{ pg: 'TOSS', orderRef: '', paymentRef: 'unreadable-1', kind: 'UNREADABLE', state: 'OPEN' }])).resolves.toHaveLength(1);
  });

  test('P-T32_리뷰 고침 낮음: 원장 쪽을 끝내면 단계가 PULLING이 된다(이어 해도 원장 쪽을 다시 돌지 않는다)', async () => {
    const s = store();
    const run = (await s.beginRun('TOSS', DATE, NOW, 'a'))!;
    await s.finishLedgerBatch(run, undefined, 1);
    expect((await s.beginRun('TOSS', DATE, NOW, 'b'))!.stage).toBe('PULLING');
  });
});

// 처리량 측정(설계 §4): 다른 시험이 돌지 않을 때 PEAKET_RECON_MEASURE=1로 한 번 돌리고 결과를 정본에 적는다. 평소에는 건너뛴다.
const measure = process.env.PEAKET_RECON_MEASURE === '1';
describe.skipIf(!measure)('P-T32 대사 처리량 측정', () => {
  test(
    'P-T32_시뮬레이터 거래 10만 건을 끝까지 맞춘다(측정)',
    async () => {
      const count = 100_000;
      const uuidOf = (i: number) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`;
      const items = Array.from({ length: count }, (_, i) => ({ paymentKey: `bulk-${i}`, orderId: uuidOf(i), amount: 1000, status: 'DONE' as const, atMs: AT + (i % 3_600_000) }));
      await control('POST', '/sim/transactions/seed', { items });
      await admin.pool.query(
        `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
         select gen_random_uuid(), ('00000000-0000-7000-8000-' || lpad(g::text, 12, '0'))::uuid, gen_random_uuid(), gen_random_uuid(), 1, 'SIMULATOR', 'bulk-' || g, 1000, 'APPROVED', 'confirm-' || g, $1, $1, $2, $2
         from generate_series(0, $3::int - 1) as g`,
        [new Date(AT - 60_000), new Date(AT), count],
      );
      await admin.pool.query('analyze payment');
      // 측정은 실제 시뮬레이터 어댑터로, 시계·쉬기도 실제로 돈다(토큰 몫이 걸리게)
      const clock = systemClock;
      const lines: string[] = [];
      const destination = new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) });
      const logger = createPlatformLogger({ service: 'payment-svc', env: 'local', version: 'test', clock, level: 'info', destination });
      const metrics = new PlatformMetrics('payment-svc');
      const gateways = new StaticPaymentGateways([new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: KEY, clientKey: 'sim_ck_x', callsPerSecond: 300 })]);
      const app = new PaymentReconciliation({
        store: new DrizzleReconciliation({ database, clock: fakeClock({ now: NOW }) }),
        closer: new DrizzleConfirmJobs({ database, clock: systemClock }),
        gateways,
        calendar: { active: async () => false },
        log: paymentReconciliationLog(logger),
        signals: new PromPaymentReconciliationSignals().register(metrics.registry),
        clock: { now: () => NOW, monotonicMs: () => performance.now() } as never,
      });
      const started = performance.now();
      const report = await app.runDaily();
      const seconds = (performance.now() - started) / 1000;
      expect(report).toMatchObject({ runs: [{ pg: 'SIMULATOR', status: 'DONE', listed: count, matched: count }] });
      // 통과한 시험의 console 출력은 Vitest가 숨긴다(결과를 정본에 옮겨 적으려고 표준 오류로 쓴다)
      process.stderr.write(`[대사 처리량] 거래 ${count}건, ${seconds.toFixed(1)}초, 초당 ${Math.round(count / seconds)}건\n`);
      expect(seconds).toBeGreaterThan(0);
    },
    600_000,
  );
});

describe('매표소 단말기 거래가 섞인 날(ADR-0648)', () => {
  let terminalSim: SimulatorApp;
  let terminalUrl: string;
  beforeEach(async () => {
    terminalSim = buildSimulatorApp({ secretKey: KEY, clock: { now: () => AT }, confirmLatency: { kind: 'none' } });
    terminalUrl = await terminalSim.listen({ port: 0, host: '127.0.0.1' });
  });
  afterEach(() => terminalSim.close());

  /** 단말기에서 카드로 승인된 결제 하나를 만들고 참조를 준다 */
  async function payAtTerminal(orderId: string, amount: number): Promise<string> {
    const paymentKey = `onsite_${orderId}`;
    const post = async (path: string, body: object) => {
      const r = await fetch(`${terminalUrl}${path}`, { method: 'POST', headers: { authorization: basic, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.status).toBe(200);
    };
    await post('/v1/onsite/payments', { paymentKey, orderId, amount, orderName: '햄릿', terminalId: 'device-1' });
    await post(`/sim/onsite/payments/${paymentKey}/tap`, { result: 'APPROVE' });
    return paymentKey;
  }

  test('BX-T11 ⑰ 온라인과 단말기 결제가 섞인 날을 대사하면 모두 맞고 불일치가 없다', async () => {
    const online = newId();
    await seed([{ paymentKey: 'online-1', orderId: online, amount: 1000, status: 'DONE' }]);
    await ledgerRow({ ref: 'online-1', orderId: online, status: 'APPROVED', approvedAtMs: AT });
    for (const amount of [88_000, 176_000]) {
      const orderId = newId();
      await ledgerRow({ ref: await payAtTerminal(orderId, amount), orderId, store: 'ONSITE', status: 'APPROVED', amount, approvedAtMs: AT });
    }
    await stack(undefined, terminalUrl).app.runDaily();
    expect(await diffs()).toEqual([]);
    expect(await runOf('TOSS')).toMatchObject({ status: 'DONE', listed_count: 3, matched_count: 3, mismatch_count: 0 });
  });

  test('BX-T11 ⑱ 단말기에는 승인됐는데 원장에 없는 거래와, 원장에만 있는 단말기 결제를 찾는다', async () => {
    const missing = await payAtTerminal(newId(), 88_000);
    const ghostOrder = newId();
    await ledgerRow({ ref: `onsite_${ghostOrder}`, orderId: ghostOrder, store: 'ONSITE', status: 'APPROVED', amount: 5_000, approvedAtMs: AT });
    await stack(undefined, terminalUrl).app.runDaily();
    expect((await diffs()).map((d) => [d.payment_ref, d.kind]).sort()).toEqual([[missing, 'PG_APPROVED_NO_LEDGER'], [`onsite_${ghostOrder}`, 'LEDGER_APPROVED_NO_PG_RECORD']].sort());
  });
});
