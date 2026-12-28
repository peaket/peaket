// F-05-11-merge-purchase 실제 서버 연결 시험: 시작 파일 start()로 purchase-svc를 띄우고(실제 PostgreSQL 18·Valkey 8.1, 내부 gRPC 토큰 설정, PEAKET_GRPC_PORT)
// 그 업무 gRPC 포트의 AccountMergeCheckService.CheckAccountMerge를 두 클라이언트로 부른다:
//   ⓐ identity-svc와 같은 방법(플랫폼 createGrpcClient, 내부 토큰만, caller 머리 없음)의 날 응답
//   ⓑ identity-svc의 실제 클라이언트 GrpcMergeChecker('purchase', 주소)와 실제 mapBlocks(상대 경로 가져오기, withdrawal-participant.int.test.ts와 같은 꼴)
// 2026-12-04 F-06-1 kind 2차 창에서 identity가 purchase의 UNIMPLEMENTED로 병합 제안을 못 만든 결함을 시작 파일 경계에서 잡는다.
// 계획 docs/review/plans/F-05-11-merge-purchase.md §3·§4·§5 T10, 감독 결정 D-1 (가)·D-3 (가)·D-4 (가), '감독에게' 6(internal.services에 넣어 토큰만 본다).
// 정본: 계약 account.proto 11~51행, identity.md 129~134행, POL-034, ADR-0148 결정 4(모르면 막는 쪽). 본보기 test-int/f021-sale-pause-control.int.test.ts(start() 환경),
// services/ticket-svc/test-int/account-merge-start.int.test.ts(F-05-11-merge T8).
// - start()는 실제 시계(systemClock)를 쓰므로 원장 시각·세션 최대 체류는 실제 지금에서 넉넉히(분 단위) 잰다. 경계값은 단위 시험 T1·T2가 가짜 시계로 본다.
// - 실행마다 계정·회차·주문·세션 ID를 새로 만든다(TA-V09). 장애 주입(⑤⑥)은 끊김과 되돌림을 둘 다 단언한다.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import * as grpc from '@grpc/grpc-js';
import { createDatabase, createGrpcClient, createHotRedis, type Database, type HotRedis, systemClock, uuidv7 } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { GrpcMergeChecker } from '../../identity-svc/src/modules/session/adapters/grpc-merge-checkers.js';
import { mapBlocks } from '../../identity-svc/src/modules/session/domain/merge.js';
import { MergeCheckUnavailable } from '../../identity-svc/src/modules/session/domain/ports.js';
import { ensurePurchaseOutboxPartitions, ensureSeatHoldPartitions, migratePurchase } from '../scripts/migrate.mjs';
import { RedisPurchaseSessionStore, sessionKeys } from '../src/modules/inventory/index.js';
import { start, type StartedService } from '../src/start.js';
import { newKey } from '../test/admission-fixtures.js';
import { block, callCheckAccountMerge, mergeClientConstructor, type MergeOutcome, okResponse, PAYMENT_PENDING_ORDER, PURCHASE_SESSION, SEAT_HOLD } from '../test/account-merge-grpc.js';
import { clientKeyOf } from '../test/session-fixtures.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const MINUTE = 60_000;
const TOKEN = 'f0511-merge-purchase-internal-grpc-token';
/** purchase-svc 생산자 스키마 ID(시작할 때 PEAKET_SCHEMA_IDS_FILE이 필요하다, f021 본보기와 같음) */
const SCHEMA_IDS = { 'trade.orders-peaket.trade.OrderEvent': 23, 'telemetry.behavior-peaket.telemetry.BehaviorSignal': 29, 'trade.seats-peaket.trade.SeatEvent': 31, 'trade.seats-peaket.trade.EventSaleChanged': 32 };
const ADMISSION = newKey('it-f0511-merge-adm');
const ecdhJwk = (() => {
  const j = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' }) as Record<string, string>;
  return { kty: 'EC', crv: 'P-256', x: j.x!, y: j.y!, d: j.d!, kid: 'it-f0511-merge-ecdh' };
})();
const CLIENT_KEY = clientKeyOf().text;

let pgc: PostgresContainer;
let valkey: ValkeyContainer;
let database: Database;
let redis: HotRedis;
let sessions: RedisPurchaseSessionStore;
let seatDir: string;
let svc: StartedService;
let grpcPort = 0;
const logs: string[] = [];
const clients: grpc.Client[] = [];
const checkers: GrpcMergeChecker[] = [];

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  [pgc, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migratePurchase(pgc.url);
  await ensurePurchaseOutboxPartitions(pgc.url);
  await ensureSeatHoldPartitions(pgc.url);
  database = createDatabase({ url: pgc.url, applicationName: 'purchase-svc-merge-start-int', max: 2 });
  redis = await createHotRedis({ url: valkey.url });
  sessions = new RedisPurchaseSessionStore(redis);
  seatDir = await mkdtemp(join(tmpdir(), 'peaket-f0511-merge-'));
  await writeFile(join(seatDir, 'schema-ids.json'), JSON.stringify(SCHEMA_IDS));
  grpcPort = await freePort();
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_POD: 'purchase-f0511-merge',
      HOSTNAME: 'purchase-f0511-merge',
      PEAKET_SEAT_REDIS_URL: valkey.url,
      PEAKET_DATABASE_URL: pgc.url,
      PEAKET_INTERNAL_GRPC_TOKEN: TOKEN,
      PEAKET_ORDER_CONSENT_VERSION: 'f0511-merge-v1',
      PEAKET_ADMISSION_JWKS: JSON.stringify({ keys: [{ ...ADMISSION.publicJwk, alg: 'ES256', use: 'sig' }] }),
      PEAKET_ADMISSION_ISSUER: 'https://queue.peaket.example',
      PEAKET_PURCHASE_ECDH_KEY: JSON.stringify(ecdhJwk),
      PEAKET_SEATMAP_DIR: seatDir,
      PEAKET_SCHEMA_IDS_FILE: join(seatDir, 'schema-ids.json'),
      PEAKET_PAYMENT_GRPC_ADDR: '127.0.0.1:1',
      PEAKET_TICKET_GRPC_ADDR: '127.0.0.1:1',
      PEAKET_PURCHASE_CONTROL_GRPC_PORT: String(await freePort()),
      PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
      PORT: String(await freePort()),
      PEAKET_MANAGEMENT_PORT: String(await freePort()),
      PEAKET_GRPC_PORT: String(grpcPort),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 13).toString('base64'),
      PEAKET_LOG_LEVEL: 'info',
      PEAKET_LOG_SAMPLE_ONE_IN: '1',
    },
    logDestination: new Writable({
      write: (chunk: Buffer | string, _enc, cb) => {
        logs.push(String(chunk));
        cb();
      },
    }),
  });
}, 240_000);

afterEach(() => {
  vi.unstubAllEnvs();
  for (const c of clients.splice(0)) c.close();
  for (const c of checkers.splice(0)) c.close();
});

afterAll(async () => {
  await svc?.close().catch(() => {});
  await redis?.close().catch(() => {});
  await database?.close().catch(() => {});
  valkey?.stop();
  pgc?.stop();
  if (seatDir) await rm(seatDir, { recursive: true, force: true });
});

/** ⓐ identity-svc grpc-merge-checkers.ts와 같은 방법: createGrpcClient + 내부 토큰(없으면 머리 없음), caller 없음 */
function identityLikeClient(internalToken: string | undefined): grpc.Client {
  // createGrpcClient는 토큰을 안 주면 process.env.PEAKET_INTERNAL_GRPC_TOKEN을 읽는다. '토큰 없음'을 확실히 하려고 비운다
  vi.stubEnv('PEAKET_INTERNAL_GRPC_TOKEN', '');
  const client = createGrpcClient(mergeClientConstructor(), {
    host: '127.0.0.1',
    port: grpcPort,
    profile: 'service',
    dependency: 'purchase-svc',
    // 기한 자체는 이 시험의 판정이 아니다(identity의 1초 [가정]은 ⓑ가 실제 클라이언트로 본다). 첫 연결이 흔들리지 않게 넉넉히 둔다
    timeoutCapMs: 5_000,
    ...(internalToken !== undefined ? { internalToken } : {}),
  });
  clients.push(client);
  return client;
}

/** ⓑ identity-svc의 실제 클라이언트(내부 토큰은 identity 운영과 같이 환경값으로 읽는다) */
function identityChecker(): GrpcMergeChecker {
  vi.stubEnv('PEAKET_INTERNAL_GRPC_TOKEN', TOKEN);
  const c = new GrpcMergeChecker('purchase', `127.0.0.1:${grpcPort}`);
  checkers.push(c);
  return c;
}

/** 원장 행 하나(SQL로 실제 seat_hold에) */
let fencing = 5_000;
async function putHold(h: { accountId: string; eventId: string; status: 'HELD' | 'RELEASED'; heldAtMs: number; expiresAtMs: number; sessionId: string }): Promise<void> {
  await database.pool.query(
    `insert into seat_hold (event_id, seat_id, account_id, fencing_token, status, kind, held_at, expires_at, hold_id, purchase_session_id)
     values ($1, $2, $3, $4, $5, 'FAN', $6, $7, $8, $9)`,
    [h.eventId, randomUUID(), h.accountId, String(++fencing), h.status, new Date(h.heldAtMs), new Date(h.expiresAtMs), randomUUID(), h.sessionId],
  );
}

/** 주문과 첫 이력 행을 한 트랜잭션에 넣는다(지연 제약 order_status_has_event) */
async function putOrder(accountId: string, status: string): Promise<string> {
  const orderId = randomUUID();
  const c = await database.pool.connect();
  try {
    await c.query('begin');
    await c.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, $4, 88000, 1, $5, 'f0511-merge-v1', 'PICK', now(), $6, 'ps-f0511-merge-start')`,
      [orderId, accountId, randomUUID(), status, randomUUID(), randomUUID()],
    );
    await c.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, $2, 'T1', 'test', now())`, [orderId, status]);
    await c.query('commit');
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
  return orderId;
}

/** 좌석 Redis에 실제 구매 세션을 연다(운영 저장소의 열기 Lua) */
async function openSession(jti: string, accountId: string, eventId: string): Promise<void> {
  // real-time: start()와 좌석 Redis는 실제 시계다. 최대 체류를 지금 + 30분으로 넉넉히 둔다(경계는 단위 시험 T2) F-05-11-merge-purchase
  const now = Date.now();
  const r = await sessions.open({
    jti,
    accountId,
    loginSessionId: `login-${randomUUID().slice(0, 8)}`,
    eventId,
    journeyId: randomUUID(),
    clientKey: CLIENT_KEY,
    expiresAtMs: now + 30 * MINUTE,
    firstUseDeadlineMs: now + 5 * MINUTE,
    reissueUntilMs: now + 30 * MINUTE,
  });
  expect(r.kind, '시험 준비: 세션을 열었다').toBe('CREATED');
}

/**
 * 세 사유가 다 걸린 한 쌍:
 * - 대표 계정: 회차 E1에 HELD 원장 행(원장 만료 지금 + 5분, 그 행의 세션은 좌석 Redis에 없음), 회차 E2에 좌석을 놓은 RELEASED 행 + 살아 있는 구매 세션, CREATED 주문
 * - 흡수 계정: REFUNDED 주문, 앞서 흡수 계정에 합쳐진 계정 X(merged_account)의 CONFIRMED 주문 → absorbed_orders 2
 */
async function blockedPair(): Promise<{ primary: string; absorbed: string; e1: string; e2: string; order: string }> {
  const primary = randomUUID();
  const absorbed = randomUUID();
  const x = randomUUID();
  const e1 = uuidv7(systemClock);
  const e2 = uuidv7(systemClock);
  const live = `ps-${randomUUID()}`;
  // real-time: start()는 systemClock을 쓴다. 원장 시각은 지금에서 분 단위로 떨어뜨렸다 F-05-11-merge-purchase
  const now = Date.now();
  await putHold({ accountId: primary, eventId: e1, status: 'HELD', heldAtMs: now - MINUTE, expiresAtMs: now + 5 * MINUTE, sessionId: `ps-${randomUUID()}` });
  await putHold({ accountId: primary, eventId: e2, status: 'RELEASED', heldAtMs: now - 2 * MINUTE, expiresAtMs: now - MINUTE, sessionId: live });
  await openSession(live, primary, e2);
  const order = await putOrder(primary, 'CREATED');
  await putOrder(absorbed, 'REFUNDED');
  await database.pool.query(`insert into merged_account (absorbed_account_id, representative_account_id, merge_id, merged_at) values ($1, $2, $3, now())`, [x, absorbed, randomUUID()]);
  await putOrder(x, 'CONFIRMED');
  return { primary, absorbed, e1, e2, order };
}

const expectedFor = (p: { primary: string; e1: string; e2: string; order: string }) =>
  okResponse([block(SEAT_HOLD, p.primary, p.e1), block(PURCHASE_SESSION, p.primary, p.e2), block(PAYMENT_PENDING_ORDER, p.primary, p.order)], 2);

describe('F-05-11-merge-purchase 실제 purchase-svc(start) CheckAccountMerge [I-T31]', () => {
  test('F-05-11-merge-purchase T10-① I-T31 identity와 같은 클라이언트(토큰만, caller 없음)로 부르면 심은 대로 세 사유가 그 순서로, absorbed_orders가 정확히 온다', async () => {
    const p = await blockedPair();
    const r = await callCheckAccountMerge(identityLikeClient(TOKEN), { primary_account_id: p.primary, absorbed_account_id: p.absorbed });
    expect(r).toEqual(expectedFor(p));
  });

  test('F-05-11-merge-purchase T10-② I-T31 identity의 실제 GrpcMergeChecker가 세 사유와 주문 수를 읽고, mapBlocks가 ACTIVE_PURCHASE_SESSION·PENDING_PAYMENT로 옮기며 불변식 위반이 아니다', async () => {
    const p = await blockedPair();
    // 같은 상태를 날 응답으로 먼저 확인한다(연결도 데운다)
    expect(await callCheckAccountMerge(identityLikeClient(TOKEN), { primary_account_id: p.primary, absorbed_account_id: p.absorbed })).toEqual(expectedFor(p));
    const result = await identityChecker().check({ primaryAccountId: p.primary, absorbedAccountId: p.absorbed });
    expect(result).toEqual({
      blocks: [
        { service: 'purchase', reason: 'SEAT_HOLD' },
        { service: 'purchase', reason: 'PURCHASE_SESSION' },
        { service: 'purchase', reason: 'PAYMENT_PENDING_ORDER' },
      ],
      counts: { orders: 2 },
    });
    expect(mapBlocks(result.blocks)).toEqual({ blockers: ['ACTIVE_PURCHASE_SESSION', 'PENDING_PAYMENT'], invariantViolated: false });
  });

  test.each([
    ['토큰 없음', undefined],
    ['틀린 토큰', 'f0511-merge-purchase-wrong-token'],
  ])('F-05-11-merge-purchase T10-③ I-T31 %s이면 UNAUTHENTICATED다(서버 가로채기가 내부 토큰을 본다)', async (_name, token) => {
    const p = await blockedPair();
    const r = await callCheckAccountMerge(identityLikeClient(token), { primary_account_id: p.primary, absorbed_account_id: p.absorbed });
    expect(r).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  test('F-05-11-merge-purchase T10-④ I-T31 심은 것이 없으면 { blocks: [], absorbed_orders: 0 }이고 identity 클라이언트가 MergeCheckUnavailable을 던지지 않는다', async () => {
    const primary = randomUUID();
    const absorbed = randomUUID();
    expect(await callCheckAccountMerge(identityLikeClient(TOKEN), { primary_account_id: primary, absorbed_account_id: absorbed })).toEqual(okResponse([], 0));
    const result = await identityChecker()
      .check({ primaryAccountId: primary, absorbedAccountId: absorbed })
      .catch((e: unknown) => e);
    expect(result).not.toBeInstanceOf(MergeCheckUnavailable);
    expect(result).toEqual({ blocks: [], counts: { orders: 0 } });
  });

  test('F-05-11-merge-purchase T10-⑤ I-T31 원장 질의가 깨지면 INTERNAL이고 처리 실패 로그 한 줄에도 전체 로그에도 두 계정 ID가 없으며, 되돌리면 다시 OK다', async () => {
    const p = await blockedPair();
    const client = identityLikeClient(TOKEN);
    const request = { primary_account_id: p.primary, absorbed_account_id: p.absorbed };
    const before = logs.length;
    await database.pool.query('alter table seat_hold rename to seat_hold_t10');
    let broken: MergeOutcome | undefined;
    try {
      broken = await callCheckAccountMerge(client, request);
    } finally {
      await database.pool.query('alter table seat_hold_t10 rename to seat_hold');
    }
    expect(broken).toMatchObject({ code: 'INTERNAL' });
    // 응답(details 포함)에도 계정 ID를 싣지 않는다
    expect(JSON.stringify(broken)).not.toContain(p.primary);
    expect(JSON.stringify(broken)).not.toContain(p.absorbed);
    const failureLines = logs.slice(before).filter((l) => l.includes('AccountMergeCheckService 처리 실패'));
    expect(failureLines).toHaveLength(1);
    const all = logs.join('');
    for (const id of [p.primary, p.absorbed]) expect(all).not.toContain(id);
    // 되돌림: 같은 호출이 다시 OK이고 세 사유가 온다
    expect(await callCheckAccountMerge(client, request)).toEqual(expectedFor(p));
  });

  test('F-05-11-merge-purchase T10-⑥ I-T31 세션 저장소 읽기가 던지면(세션 키가 해시가 아닌 형, WRONGTYPE) INTERNAL이고, 그 키를 지우면 다시 OK(세션 없음이라 막지 않음)다', async () => {
    const primary = randomUUID();
    const absorbed = randomUUID();
    const e = uuidv7(systemClock);
    const jti = `ps-${randomUUID()}`;
    // real-time: start()는 systemClock을 쓴다 F-05-11-merge-purchase
    const now = Date.now();
    await putHold({ accountId: primary, eventId: e, status: 'RELEASED', heldAtMs: now - 2 * MINUTE, expiresAtMs: now - MINUTE, sessionId: jti });
    await openSession(jti, primary, e);
    const client = identityLikeClient(TOKEN);
    const request = { primary_account_id: primary, absorbed_account_id: absorbed };
    // 기준: 세션이 살아 있어 막는다
    expect(await callCheckAccountMerge(client, request)).toEqual(okResponse([block(PURCHASE_SESSION, primary, e)], 0));
    const key = sessionKeys.session(jti);
    const before = logs.length;
    await redis.command(['DEL', key], { key });
    await redis.command(['SET', key, 'not-a-hash'], { key });
    const broken = await callCheckAccountMerge(client, request);
    expect(broken).toMatchObject({ code: 'INTERNAL' });
    expect(JSON.stringify(broken)).not.toContain(primary);
    expect(logs.slice(before).filter((l) => l.includes('AccountMergeCheckService 처리 실패'))).toHaveLength(1);
    // 되돌림: 키를 지우면 세션이 없어 막지 않는다(OK)
    await redis.command(['DEL', key], { key });
    expect(await callCheckAccountMerge(client, request)).toEqual(okResponse([], 0));
  });
});
