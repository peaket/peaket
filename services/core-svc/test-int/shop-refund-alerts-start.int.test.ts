// 굿즈 환급의 새 SEV2 줄이 운영 조립에서 실제로 나오는지 본다(P-T79 ⑧ 세부 15, 시험 리뷰 RV-10, ADR-0474 결정 6·7).
// 쓰임새(MerchCancel·MerchRefundAccount·MerchUnclaimed)의 로그는 넣지 않으면 조용한 대역이라, 쓰임새에 받는 쪽을 꽂는 시험만으로는 시작 조립이 빠뜨려도 통과한다.
// 그래서 팬의 두 길은 빌드한 dist/main.js(운영 실행 명령 그대로)를 띄워 HTTP로 부르고, 미수령 자동 취소는 릴레이가 쓰는 정비 일 공장(coreMaintenanceTasks)을 아이 프로세스에서 돌려
// 표준 출력에 나온 로그 줄을 읽는다. 결제 gRPC와 팬 공개키 묶음은 이 파일이 띄운 서버다.
// 정본: docs/observability.md §3 굿즈 줄(merch-refund-unresolved: 주문 ID와 까닭, merch-refund-account-attempts-exhausted: 주문 ID만, 둘 다 SEV2).
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Payment } from '@peaket/contracts/proto';
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { fanKey, ISS, reauthClaims, signReauth } from '../test/shop-reauth-fixtures.js';
import { buildDist, freePort, logLines, SERVICE_DIR, waitReady } from './media-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureNotifyLogin, ensureSearchLogin, loginFor } from './roles.js';

const SELLER = randomUUID();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 2027-03-05는 금요일이고 그날 21:00 KST에 끝난 수령 시간대의 미수령 취소는 다음 영업일 월요일 10:00 KST에 돈다
const FRI_2100 = Date.parse('2027-03-05T21:00:00.000+09:00');
const MON_1000 = Date.parse('2027-03-08T10:00:00.000+09:00');

let pg: PostgresContainer;
let admin: Database;
const logins: Database[] = [];
let paymentServer: grpc.Server;
let jwks: Server;
let dir: string;
let child: ChildProcess | undefined;
let exited: Promise<unknown> = Promise.resolve();
let text = '';
let port = 0;
let baseEnv: Record<string, string> = {};
const key = fanKey('fan-start');
/** core-svc가 부른 CancelPayment 수(멈춘 환급은 결제를 부르지 않는다) */
let cancelCalls = 0;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-shop-refund-alerts-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  for (const role of ['core_app', 'core_partner', 'core_ops'] as const) logins.push(await loginFor(admin, pg, `${role}_login`, role, 1));
  await admin.pool.query('insert into promoter (id, legal_name) values ($1, $2)', [SELLER, '(주)시험굿즈']);

  const def = protoLoader.fromJSON(paymentV1Payment as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  const service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: { PaymentService: grpc.ServiceClientConstructor } } } }).peaket.payment.v1.PaymentService.service;
  paymentServer = new grpc.Server();
  paymentServer.addService(service, {
    // 빈 입금 안내를 싣는다: 지금 어댑터는 그 칸이 없는 답을 읽다가 던진다(계획 §9 라, 이 묶음 밖)
    GetPayment: (call: grpc.ServerUnaryCall<{ order_id: string }, object>, done: grpc.sendUnaryData<object>) => done(null, { order_id: call.request.order_id, status: 'PAYMENT_STATUS_APPROVED', virtual_account: {}, virtual_account_paid: false }),
    CancelPayment: (_call: unknown, done: grpc.sendUnaryData<object>) => {
      cancelCalls += 1;
      done(null, { result: 'CANCEL_RESULT_CANCELLED' });
    },
  });
  const paymentPort = await new Promise<number>((ok, no) => paymentServer.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, n) => (e ? no(e) : ok(n))));
  jwks = createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [key.publicJwk] })));
  await new Promise<void>((ok) => jwks.listen(0, '127.0.0.1', ok));

  buildDist();
  dir = await mkdtemp(join(tmpdir(), 'peaket-refund-alerts-'));
  for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) baseEnv[k] = process.env[k]!;
  baseEnv = { ...baseEnv, PEAKET_ENV: 'local', PEAKET_LOG_LEVEL: 'info', PEAKET_DATABASE_URL: pg.urlFor('core_app_login', 'peaket-test') };
  const mgmt = await freePort();
  port = await freePort();
  child = spawn(process.execPath, ['dist/main.js'], {
    cwd: SERVICE_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...baseEnv,
      PORT: String(port),
      PEAKET_MANAGEMENT_PORT: String(mgmt),
      PEAKET_GRPC_PORT: '0',
      PEAKET_PARTNER_DATABASE_URL: pg.urlFor('core_partner_login', 'peaket-test'),
      PEAKET_OPS_DATABASE_URL: pg.urlFor('core_ops_login', 'peaket-test'),
      PEAKET_SEARCH_DATABASE_URL: await ensureSearchLogin(admin, pg),
      PEAKET_NOTIFY_DATABASE_URL: await ensureNotifyLogin(admin, pg),
      PEAKET_PAYMENT_GRPC_ADDR: `127.0.0.1:${paymentPort}`,
      PEAKET_IDENTITY_FAN_JWKS_URL: `http://127.0.0.1:${(jwks.address() as AddressInfo).port}/jwks.json`,
      PEAKET_IDENTITY_ISSUER: ISS,
      PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
      PEAKET_IMAGE_GRPC_URL: '127.0.0.1:1',
      PEAKET_SEATMAP_GRPC_URL: '127.0.0.1:1',
      PEAKET_IMAGE_BASE_URL: 'http://127.0.0.1:1',
      PEAKET_IMAGE_STORE_DIR: dir,
      PEAKET_PUBLIC_FILE_DIR: join(dir, 'public-files'),
    },
  });
  child.stdout!.on('data', (d) => (text += String(d)));
  child.stderr!.on('data', (d) => (text += String(d)));
  exited = new Promise((r) => child!.once('exit', r));
  await waitReady(`http://127.0.0.1:${mgmt}/ready`, child, () => text, 'core-svc 준비', 60_000, 200);
}, 300_000);

afterAll(async () => {
  child?.kill();
  await exited;
  paymentServer?.forceShutdown();
  jwks?.close();
  for (const l of logins) await l.close();
  await admin?.close();
  pg?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
}, 60_000);

interface Order {
  readonly orderId: string;
  readonly accountId: string;
  readonly items: readonly string[];
}

/** 12,000원짜리 현장 수령 굿즈 둘을 산 PAID 주문. 수령 시간대는 slotEndsAt에 끝난다 */
async function paidOrder(slotEndsAt: number): Promise<Order> {
  const [orderId, accountId, productId, slotId, eventId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const items = [randomUUID(), randomUUID()];
  const orderedAt = new Date(Math.min(Date.now(), slotEndsAt) - DAY);
  await admin.pool.query(
    `insert into product (id, promoter_id, type, schema_version, name, status, price, limited_qty, fulfillments, commission_rate_bp, attributes, published_at, updated_at)
     values ($1, $2, 'MERCH', 1, '시험 굿즈', 'PUBLISHED', 12000, null, '{PICKUP}', 1000, '{}'::jsonb, $3, $3)`,
    [productId, SELLER, orderedAt],
  );
  await admin.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [slotId, productId, eventId, new Date(slotEndsAt - HOUR), new Date(slotEndsAt)]);
  await admin.pool.query(
    `insert into merch_order (id, promoter_id, event_id, status, pg, pg_store, shipping_fee, ordered_at, account_id, fulfillment, amount, stock_reserved_until, payment_id, pickup_slot_id, paid_at, escrow)
     values ($1, $2, $3, 'PAID', 'SIMULATOR', 'STANDARD', 0, $4, $5, 'PICKUP', 24000, $4, $6, $7, $4, false)`,
    [orderId, SELLER, eventId, orderedAt, accountId, randomUUID(), slotId],
  );
  for (const id of items) {
    await admin.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, event_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked, option_snapshot)
       values ($1, $2, $3, $4, $5, '시험 굿즈', 1, 12000, 1000, 'READY', 'PICKUP', false, '{"options":{},"name":"시험 굿즈","type":"MERCH","schemaVersion":1}'::jsonb)`,
      [id, orderId, SELLER, eventId, productId],
    );
  }
  return { orderId, accountId, items };
}

/** 거절로 끝나 항목이 READY로 돌아온 첫 항목의 환급. attempts가 1 이상이면 결과를 모른 적이 있다 */
async function rejectedRefund(o: Order, r: { failReason: 'REFUND_ACCOUNT_REQUIRED' | 'RETRY_EXHAUSTED'; attempts: number; replaces?: string; minutesAgo: number }): Promise<string> {
  const id = randomUUID();
  const at = new Date(Date.now() - r.minutesAgo * 60_000);
  await admin.pool.query(
    `insert into merch_refund (id, order_id, item_ids, amount, reason, status, kind, attempts, fail_reason, account_required_at, replaces_refund_id, next_at, alerted, created_at, updated_at)
     values ($1, $2, $3::uuid[], 12000, 'USER_CANCEL', 'REJECTED', 'USER_CANCEL', $4, $5, $6, $7, null, false, $8, $8)`,
    [id, o.orderId, [o.items[0]], r.attempts, r.failReason, r.failReason === 'REFUND_ACCOUNT_REQUIRED' ? at : null, r.replaces ?? null, at],
  );
  await admin.pool.query('insert into merch_refund_item (refund_id, item_id, resolved_at) values ($1, $2, $3)', [id, o.items[0], at]);
  return id;
}

/** 플랫폼 로거가 모든 줄에 붙이는 공용 칸(packages/platform/src/log.ts) */
const COMMON = new Set(['ts', 'service', 'env', 'version', 'az', 'pod', 'msg', 'traceId', 'spanId']);
const alertsOf = (out: string, o: Order) =>
  logLines(out)
    .filter((l) => l.severity === 'SEV2' && l.orderId === o.orderId)
    .map(({ level, kind, severity, orderId, ...rest }) => ({ level, kind, severity, orderId, 그밖: Object.entries(rest).filter(([k]) => !COMMON.has(k)).map(([, v]) => v) }));
const alert = (kind: string, o: Order, rest: readonly string[]) => ({ level: 'error', kind, severity: 'SEV2', orderId: o.orderId, 그밖: rest });

const post = async (o: Order, path: string, body: object, reauth?: string, sessionId: string = randomUUID()) =>
  (
    await fetch(`http://127.0.0.1:${port}/v1/shop/orders/${o.orderId}/cancellations${path}`, {
      method: 'POST',
      headers: {
        'x-user-id': o.accountId,
        'x-session-id': sessionId,
        'x-user-aud': 'fan',
        'x-user-scope': 'openid',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
        ...(reauth === undefined ? {} : { 'x-reauth-token': reauth }),
      },
      body: JSON.stringify(body),
    })
  ).status;

describe('P-T79 ⑧ 세부 15 굿즈 환급 SEV2의 운영 조립 [dist/main.js·정비 일 공장·실제 PostgreSQL]', () => {
  test('P-T79 ⑧ 세부 15 ㉮ [ASVS v5.0.0-16.2.5] 결과를 모른 환급과 묶음이 겹치는 새 취소는 409이고, 서비스 로그에 merch-refund-unresolved SEV2 한 줄(주문 ID와 까닭 overlap만)이 나온다', async () => {
    const o = await paidOrder(Date.now() + 2 * DAY);
    await rejectedRefund(o, { failReason: 'RETRY_EXHAUSTED', attempts: 5, minutesAgo: 60 });
    const before = cancelCalls;
    expect(await post(o, '', { itemIds: o.items })).toBe(409);
    await vi.waitFor(() => expect(alertsOf(text, o)).toEqual([alert('merch-refund-unresolved', o, ['overlap'])]), { timeout: 5_000 });
    expect(cancelCalls - before).toBe(0);
  });

  test('P-T79 ⑧ 세부 15 ㉯ 계좌 다시 받기 횟수를 다 쓴 환급에 계좌를 또 넣으면 409이고, merch-refund-account-attempts-exhausted SEV2 한 줄(주문 ID만)이 나온다', async () => {
    const o = await paidOrder(Date.now() + 2 * DAY);
    const first = await rejectedRefund(o, { failReason: 'REFUND_ACCOUNT_REQUIRED', attempts: 0, minutesAgo: 60 });
    let tip = first;
    for (const minutesAgo of [50, 40, 30]) tip = await rejectedRefund(o, { failReason: 'REFUND_ACCOUNT_REQUIRED', attempts: 0, replaces: tip, minutesAgo });
    const sessionId = randomUUID();
    const token = signReauth(key, reauthClaims({ nowMs: Date.now(), accountId: o.accountId, sessionId }));
    const before = cancelCalls;
    expect(await post(o, `/${first}/account`, { bankCode: '88', accountNumber: '110-987-654321', holderName: '김굿즈' }, token, sessionId)).toBe(409);
    await vi.waitFor(() => expect(alertsOf(text, o)).toEqual([alert('merch-refund-account-attempts-exhausted', o, [])]), { timeout: 5_000 });
    expect(cancelCalls - before).toBe(0);
  });

  test('P-T79 ⑧ 세부 15 ㉰ 릴레이의 정비 일 merch-unclaimed-cancel은 결과를 모른 항목을 빼고 나머지만 환급하며, merch-refund-unresolved SEV2 한 줄(까닭 unclaimed)을 남긴다', async () => {
    const o = await paidOrder(FRI_2100);
    await rejectedRefund(o, { failReason: 'RETRY_EXHAUSTED', attempts: 5, minutesAgo: 60 });
    const script = `
      import 'reflect-metadata';
      import { createDatabase, fakeClock } from '@peaket/platform';
      import { coreMaintenanceTasks } from './dist/maintenance-tasks.js';
      import { ShopSignals } from './dist/modules/shop/index.js';
      const database = createDatabase({ url: process.env.PEAKET_DATABASE_URL, applicationName: 'refund-alerts-maintenance', max: 2 });
      const { tasks } = coreMaintenanceTasks(database, fakeClock({ now: Number(process.env.NOW_MS) }), process.env, { shop: { database, payments: { cancel: async () => 'CANCELLED' }, signals: new ShopSignals() } });
      await tasks.find((t) => t.name === 'merch-unclaimed-cancel').run(new AbortController().signal);
      await database.close();
    `;
    let out = '';
    const job = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: SERVICE_DIR, env: { ...baseEnv, NOW_MS: String(MON_1000) }, stdio: ['ignore', 'pipe', 'pipe'] });
    job.stdout!.on('data', (d) => (out += String(d)));
    job.stderr!.on('data', (d) => (out += String(d)));
    expect(await new Promise((r) => job.once('close', r)), out.slice(-1_500)).toBe(0);
    expect(alertsOf(out, o)).toEqual([alert('merch-refund-unresolved', o, ['unclaimed'])]);
    const states = (await admin.pool.query<{ id: string; status: string }>('select id::text, status from merch_order_item where order_id = $1', [o.orderId])).rows;
    expect(o.items.map((id) => states.find((s) => s.id === id)?.status)).toEqual(['READY', 'REFUNDED']);
  });
});
