// O-T54 서버 몫(FIX-scanner-web-2026-12-23 SW-09·SW-10·SW-11·SW-18)의 실제 PostgreSQL 18·Valkey 통합 시험.
// - 저장소 판정·기기 목록·받기 한도는 단위 시험과 같은 계약 묶음을 운영 어댑터에 돌린다(짝 가짜의 행동 짝).
// - 조립은 시작 파일 start()로 띄운 ticket-svc에 HTTP로 붙어 본다. identity-svc 자리는 계약(identity.proto ScannerSessionCheckService)
//   모양의 gRPC 대역이고, gw-scanner가 싣는 전달 머리·신원 머리는 시험이 단다(scanner-f054.int.test.ts와 같다).
// 정본: docs/features/offline-gate.md §6.3·§6.5·§7.1, ADR-0521 결정 2·3·8, 계획 §2 '서버(S)'.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { athOf, createDatabase, createHotRedis, REDIS_GENERAL_DEADLINE_MS, type Database, type HotRedis } from '@peaket/platform';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerDeviceStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-device-store.js';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleScannerShiftStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-shift-store.js';
import { DrizzleEntryCloseStore } from '../src/modules/scanner/adapters/db/drizzle-entry-close-store.js';
import { DrizzleBoothStore } from '../src/modules/ticket/adapters/db/drizzle-booth-store.js';
import { start, type StartedService } from '../src/start.js';
import { packageRateLimiterContract, scannerExport, type PackageRateLimiterShape } from '../test/package-rate-limiter-contract.js';
import { gateDevicesContract } from '../test/scanner-gate-devices-contract.js';
import { offlinePolicyContract, overrideStoreContract, type OverrideStoreWorld } from '../test/scanner-override-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const PROMOTER = randomUUID();
const OPERATOR = randomUUID();
const LEAD = randomUUID();
const STAFF = randomUUID();
const HOUR = 3_600_000;
const API_HOST = 'scanner-api.peaket.example';
const PWA = 'https://scanner.ot54.test';

let pg: PostgresContainer;
let valkey: ValkeyContainer;
let database: Database;
let redis: HotRedis;
let svc: StartedService;
let appPort = 0;
let contractDevice = '';
const logLines: Record<string, unknown>[] = [];

// ---- identity-svc 자리 ----
interface SessionRow {
  valid: boolean;
  role: 'STAFF_ROLE_GATE_STAFF' | 'STAFF_ROLE_GATE_LEAD';
  event_id: string;
  device_id: string;
  account_id: string;
}
const identity = { rows: new Map<string, SessionRow>(), down: new Set<string>(), server: undefined as grpc.Server | undefined, port: 0 };
async function startIdentityStandIn(): Promise<void> {
  const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: proto-loader의 동적 패키지 정의는 형식이 없다(scanner-f054.int.test.ts와 같다) O-T54
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.identity.v1;
  const server = new grpc.Server();
  server.addService(pkg.ScannerSessionCheckService!.service, {
    CheckScannerSession: (call: grpc.ServerUnaryCall<{ scanner_session_id: string; device_id: string }, unknown>, cb: grpc.sendUnaryData<unknown>) => {
      const id = call.request.scanner_session_id;
      if (identity.down.has(id)) return cb({ code: grpc.status.UNAVAILABLE, details: '저장소가 답하지 않는다' });
      const row = identity.rows.get(id);
      // 실제 CheckScannerSession처럼 기기가 다르면 역할·계정을 주지 않는다
      if (!row || row.device_id !== call.request.device_id) return cb(null, { valid: false });
      cb(null, { ...row, assignment_id: randomUUID(), proxy: false, valid_from_ms: Date.now() - 2 * HOUR, valid_until_ms: Date.now() + HOUR });
    },
    TerminateScannerSessions: (_c: unknown, cb: grpc.sendUnaryData<unknown>) => cb(null, { terminated: 0 }),
  });
  identity.port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
  identity.server = server;
}
function session(eventId: string, d: Device, o: { role: 'lead' | 'staff'; ended?: boolean }): { sessionId: string; accountId: string } {
  const sessionId = randomUUID();
  const accountId = o.role === 'lead' ? LEAD : STAFF;
  identity.rows.set(sessionId, { valid: o.ended !== true, role: o.role === 'lead' ? 'STAFF_ROLE_GATE_LEAD' : 'STAFF_ROLE_GATE_STAFF', event_id: eventId, device_id: d.deviceId, account_id: accountId });
  return { sessionId, accountId };
}

// ---- 기기·요청 ----
interface Device {
  deviceId: string;
  privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  jwk: JWK;
  jkt: string;
}
async function device(name: string, eventId?: string): Promise<Device> {
  const pair = await generateKeyPair('ES256', { extractable: true });
  const jwk = await exportJWK(pair.publicKey);
  const d = { deviceId: randomUUID(), privateKey: pair.privateKey, jwk, jkt: await calculateJwkThumbprint(jwk, 'sha256') };
  const devices = new DrizzleScannerDeviceStore(database);
  await devices.register({ deviceId: d.deviceId, name, promoterId: PROMOTER, enrolledBy: OPERATOR, atMs: Date.now() });
  await devices.bindCredential({ deviceId: d.deviceId, jkt: d.jkt, atMs: Date.now() });
  if (eventId !== undefined) await new DrizzleScannerShiftStore(database).putPlacement({ eventId, deviceId: d.deviceId, gateZone: '동문', mode: 'IN', setBy: OPERATOR, atMs: Date.now(), expectedVersion: 0 });
  return d;
}
/** staff가 없으면 기기 인증만 한 요청이다 */
async function send(method: 'GET' | 'POST', path: string, d: Device, o: { staff?: { sessionId: string; accountId: string }; body?: unknown } = {}) {
  const token = o.staff ? `ot54-${o.staff.sessionId}` : undefined;
  const dpop = await new SignJWT({ jti: randomUUID(), htm: method, htu: `https://${API_HOST}${path}`, iat: Math.floor(Date.now() / 1000), ...(token === undefined ? {} : { ath: athOf(token) }) })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: d.jwk })
    .sign(d.privateKey);
  const headers: Record<string, string> = { dpop, 'x-forwarded-proto': 'https', 'x-forwarded-host': API_HOST, origin: PWA };
  if (o.staff && token !== undefined)
    Object.assign(headers, { authorization: `DPoP ${token}`, 'x-user-id': o.staff.accountId, 'x-session-id': o.staff.sessionId, 'x-user-aud': 'scanner', 'x-user-jkt': d.jkt, 'x-user-ath': athOf(token) });
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${appPort}${path}`, { method, headers, ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }) });
  return { status: r.status, retryAfter: r.headers.get('retry-after'), body: (await r.json()) as Record<string, unknown> };
}

async function ticket(i: { eventId: string; gateZone: string; cancelledAtMs?: number }): Promise<string> {
  const ticketId = randomUUID();
  const orderId = randomUUID();
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, $6, $7, 0, 'qr', 'hash', now())`,
    [ticketId, randomUUID(), orderId, i.eventId, randomUUID(), i.gateZone, i.cancelledAtMs === undefined ? 'ACTIVE' : 'REFUNDED'],
  );
  if (i.cancelledAtMs !== undefined)
    await database.pool.query(`insert into ticket_cancellation (cancellation_id, ticket_id, order_id, result, cancelled_at) values ($1, $2, $3, 'REFUND_NOW', $4)`, [randomUUID(), ticketId, orderId, new Date(i.cancelledAtMs)]);
  return ticketId;
}
const saved = async (scanId: string) =>
  (await database.pool.query('select result, reason, flag from scan_event where id = $1', [scanId])).rows[0] as { result: string; reason: string | null; flag: string } | undefined;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  [pg, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-ot54-int', max: 6 });
  redis = await createHotRedis({ url: valkey.url, deadlineMs: REDIS_GENERAL_DEADLINE_MS });
  contractDevice = (await device('계약-01')).deviceId;
  await startIdentityStandIn();
  appPort = await freePort();
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_DATABASE_URL: pg.url,
      PEAKET_TICKET_REDIS_URL: valkey.url,
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${identity.port}`,
      PEAKET_SCANNER_PWA_ORIGIN: PWA,
      PORT: String(appPort),
      PEAKET_MANAGEMENT_PORT: String(await freePort()),
      PEAKET_GRPC_PORT: String(await freePort()),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PEAKET_LOG_LEVEL: 'info',
    },
    logDestination: new Writable({
      write: (c: Buffer, _e, cb) => {
        for (const line of c.toString('utf8').split('\n')) if (line.startsWith('{')) logLines.push(JSON.parse(line) as Record<string, unknown>);
        cb();
      },
    }),
  });
}, 180_000);

afterAll(async () => {
  await svc?.close().catch(() => {});
  await redis?.close().catch(() => {});
  identity.server?.forceShutdown();
  await database?.close().catch(() => {});
  valkey?.stop();
  pg?.stop();
});

const postgresWorld = (): OverrideStoreWorld => ({ store: new DrizzleScannerGateStore(database), deviceId: contractDevice, ticket, saved });
overrideStoreContract('PostgreSQL', postgresWorld);
offlinePolicyContract('PostgreSQL', postgresWorld);

gateDevicesContract('PostgreSQL', () => ({ devices: new DrizzleScannerDeviceStore(database), shifts: new DrizzleScannerShiftStore(database), booth: new DrizzleBoothStore({ database }), queueReports: new DrizzleEntryCloseStore(database) }));

type RedisLimiter = new (r: HotRedis) => PackageRateLimiterShape;
packageRateLimiterContract('Valkey', async () => ({ limiter: new (await scannerExport<RedisLimiter>('RedisPackageRateLimiter'))(redis), nowMs: () => Date.now() }));

describe('O-T54 SW-18 Redis 셈의 만료·장애', () => {
  const keyOf = (i: { eventId: string; deviceId: string }) => `scanner:package:${i.eventId}:${i.deviceId}`;
  const ttlOf = async (i: { eventId: string; deviceId: string }) => Number(await redis.command(['PTTL', keyOf(i)]));

  test('O-T54 SW-18 ⑨ 첫 셈이 60초 만료를 함께 걸고, 뒤 요청은 막힌 것까지 만료를 늘리지 않으며, 만료되면 다시 받는다', async () => {
    const limiter = new (await scannerExport<RedisLimiter>('RedisPackageRateLimiter'))(redis);
    const i = { eventId: randomUUID(), deviceId: randomUUID() };
    await limiter.take({ ...i, nowMs: Date.now() });
    const first = await ttlOf(i);
    expect(first).toBeGreaterThan(50_000);
    expect(first).toBeLessThanOrEqual(60_000);
    // 창이 거의 끝난 때를 만든다(실제로 60초를 기다리지 않는다)
    await redis.command(['PEXPIRE', keyOf(i), '2000']);
    const rest = [];
    for (let n = 0; n < 4; n++) rest.push(await limiter.take({ ...i, nowMs: Date.now() }));
    expect(rest.map((r) => r.allowed)).toEqual([true, true, false, false]);
    // 남은 초는 창이 끝날 때까지다. 창 길이(60)를 그대로 주면 떨어진다
    const waits = rest.flatMap((r) => (r.allowed ? [] : [r.retryAfterSec]));
    expect(waits).toHaveLength(2);
    for (const sec of waits) expect([1, 2]).toContain(sec);
    expect(await ttlOf(i)).toBeLessThanOrEqual(2_000);
    await expect.poll(() => ttlOf(i), { timeout: 10_000 }).toBe(-2);
    expect(await limiter.take({ ...i, nowMs: Date.now() })).toEqual({ allowed: true });
  });

  test('O-T54 SW-18 ⑩ 연결이 닫힌 Redis면 네 번 넘게 받아도 막지 않는다', async () => {
    const closed = await createHotRedis({ url: valkey.url, deadlineMs: REDIS_GENERAL_DEADLINE_MS });
    await closed.close();
    const limiter = new (await scannerExport<RedisLimiter>('RedisPackageRateLimiter'))(closed);
    const i = { eventId: randomUUID(), deviceId: randomUUID() };
    for (let n = 1; n <= 4; n++) expect(await limiter.take({ ...i, nowMs: Date.now() }), `${n}번째`).toEqual({ allowed: true });
  });
});

describe('O-T54 start()로 띄운 ticket-svc', () => {
  const scanOf = (eventId: string, ticketId: string, scannerSessionId: string, method: 'OVERRIDE' | 'VERIFY' | 'QR') => ({
    id: randomUUID(),
    eventId,
    ticketId,
    scannerSessionId,
    direction: 'IN',
    method,
    result: 'PASS',
    ...(method === 'OVERRIDE' ? { reason: 'OVERRIDE_CAMERA' } : {}),
    gateZone: '동문',
    scannedAtDevice: new Date(Date.now() - 60_000).toISOString(),
    knownSeq: 0,
    deviceSeq: 1,
  });
  /** 그 회차에 저장된 스캔·이상 표시·입장 상태 변경의 수 */
  const traces = async (eventId: string) =>
    (
      await database.pool.query(
        `select (select count(*)::int from scan_event where event_id = $1) scans, (select count(*)::int from gate_flag where event_id = $1) flags,
                (select count(*)::int from scanner_change where event_id = $1 and kind <> 'PLACEMENT') changes`,
        [eventId],
      )
    ).rows[0] as { scans: number; flags: number; changes: number };
  const NOTHING = { scans: 0, flags: 0, changes: 0 };

  test('O-T54 SW-09 ⑫ 끝난 책임자 세션의 예외 통과를 다른 구역 티켓이어도 기기 인증만으로 받고 책임자 계정으로 적는다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    const s = scanOf(eventId, await ticket({ eventId, gateZone: '서문' }), session(eventId, d, { role: 'lead', ended: true }).sessionId, 'OVERRIDE');
    const r = await send('POST', '/v1/scanner/scans', d, { body: [s] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ acceptedIds: [s.id], flags: [{ kind: 'OVERRIDE_REVIEW' }] });
    expect((await database.pool.query('select result, reason, flag, staff_account_id::text from scan_event where id = $1', [s.id])).rows).toEqual([
      { result: 'PASS', reason: 'OVERRIDE_CAMERA', flag: 'OVERRIDE_REVIEW', staff_account_id: LEAD },
    ]);
  });

  test('O-T54 SW-09 ⑬ 일반 스태프 세션·다른 기기의 책임자 세션·모르는 세션의 예외 통과·확인 스캔은 403이고 행이 하나도 없다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    const other = await device('서문-02', eventId);
    const ticketId = await ticket({ eventId, gateZone: '동문' });
    for (const [what, sessionId] of [
      ['일반 스태프', session(eventId, d, { role: 'staff', ended: true }).sessionId],
      ['다른 기기의 책임자', session(eventId, other, { role: 'lead', ended: true }).sessionId],
      ['모르는 세션', randomUUID()],
    ] as const) {
      for (const method of ['OVERRIDE', 'VERIFY'] as const) {
        const r = await send('POST', '/v1/scanner/scans', d, { body: [scanOf(eventId, ticketId, sessionId, method)] });
        expect(r.status, `${what} ${method}`).toBe(403);
        expect(r.body.type, `${what} ${method}`).toBe('https://peaket.example/problems/scanner-override-forbidden');
      }
    }
    expect(await traces(eventId)).toEqual(NOTHING);
  });

  test('O-T54 SW-09 ⑭ identity-svc가 UNAVAILABLE이면 503 scanner-auth-unavailable이고 행이 없으며, 다시 보내면 받는다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    const { sessionId } = session(eventId, d, { role: 'lead', ended: true });
    const s = scanOf(eventId, await ticket({ eventId, gateZone: '동문' }), sessionId, 'OVERRIDE');
    identity.down.add(sessionId);
    const failed = await send('POST', '/v1/scanner/scans', d, { body: [s] });
    expect(failed.status).toBe(503);
    expect(failed.body.type).toBe('https://peaket.example/problems/scanner-auth-unavailable');
    expect(await traces(eventId)).toEqual(NOTHING);
    identity.down.delete(sessionId);
    const again = await send('POST', '/v1/scanner/scans', d, { body: [s] });
    expect(again.status).toBe(200);
    expect(await saved(s.id)).toEqual({ result: 'PASS', reason: 'OVERRIDE_CAMERA', flag: 'OVERRIDE_REVIEW' });
  });

  test('O-T54 SW-09 IR-02 ② 모르는 세션의 QR 기록은 세션 밖 기록으로 남고, 올린 스태프의 계정이 행에 적히지 않는다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    const s = scanOf(eventId, await ticket({ eventId, gateZone: '동문' }), randomUUID(), 'QR');
    const r = await send('POST', '/v1/scanner/scans', d, { staff: session(eventId, d, { role: 'staff' }), body: [s] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ acceptedIds: [s.id], flags: [{ kind: 'OUT_OF_SESSION' }] });
    expect((await database.pool.query('select result, flag, staff_account_id::text from scan_event where id = $1', [s.id])).rows).toEqual([{ result: 'PASS', flag: 'OUT_OF_SESSION', staff_account_id: null }]);
  });

  test('O-T54 SW-18 IR-08 ② 한도 셈만 고장 나면 목록은 계속 주고 경고 로그 scanner-package-limit.unavailable이 한 줄 남는다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    // 이 기기의 셈 키만 다른 자료형으로 두어 셈 스크립트가 실제 Redis 오류(WRONGTYPE)를 낸다. DPoP jti 저장은 그대로 된다
    await redis.command(['HSET', `scanner:package:${eventId}:${d.deviceId}`, 'x', '1']);
    const staff = session(eventId, d, { role: 'staff' });
    for (let n = 1; n <= 4; n++) expect((await send('GET', `/v1/scanner/events/${eventId}/package`, d, { staff })).status, `${n}번째`).toBe(200);
    expect(logLines.filter((l) => l.msg === 'scanner-package-limit.unavailable').map((l) => l.level)).toEqual(['warn']);
  });

  test('O-T54 SW-18 ⑪ 네 번째 목록 요청은 429와 Retry-After이고 같은 회차의 다른 기기는 받는다', async () => {
    const eventId = randomUUID();
    const path = `/v1/scanner/events/${eventId}/package`;
    const [a, b] = [await device('동문-01', eventId), await device('동문-02', eventId)];
    const staff = session(eventId, a, { role: 'staff' });
    for (let n = 1; n <= 3; n++) expect((await send('GET', path, a, { staff })).status, `${n}번째`).toBe(200);
    const limited = await send('GET', path, a, { staff });
    expect(limited.status).toBe(429);
    expect(limited.body.type).toBe('https://peaket.example/problems/scanner-package-rate-limited');
    expect(limited.retryAfter).toMatch(/^([1-9]|[1-5]\d|60)$/);
    expect((await send('GET', path, b, { staff: session(eventId, b, { role: 'staff' }) })).status).toBe(200);
  });

  test('O-T54 SW-11 ⑤ 책임자의 기기 목록 응답에 배치 없는 같은 파트너 기기가 placement 없이 온다', async () => {
    const eventId = randomUUID();
    const d = await device('동문-01', eventId);
    const spare = await device('예비-77');
    const r = await send('GET', `/v1/scanner/events/${eventId}/devices`, d, { staff: session(eventId, d, { role: 'lead' }) });
    expect(r.status).toBe(200);
    const rows = r.body.devices as { deviceId: string }[];
    expect(rows[0]).toMatchObject({ deviceId: d.deviceId, placement: { gateZone: '동문', mode: 'IN', version: 1 } });
    expect(rows.find((x) => x.deviceId === spare.deviceId)).toStrictEqual({ deviceId: spare.deviceId, name: '예비-77', ready: false, pendingUploads: 0 });
  });
});
