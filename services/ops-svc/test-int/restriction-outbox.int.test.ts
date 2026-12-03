// 예매 제한 영속 보낼 사본·소명 계정 병합 막기 왕복 통합 시험(F-06-4 잔여 2026-12-03, GAT-310, ADR-0415, ops 0057·0058).
// 가짜로 끝내지 않는다. 띄우는 것:
// - ops-svc: 실제 PostgreSQL 18(migrateOps, 0058까지)의 DrizzleFraudRestrictions(booking_restriction + booking_restriction_dispatch)와
//   DrizzleCsCaseStore(cs_case + cs_case_dispatch + appeal_account), 실제 RestrictionDispatch·CsCaseDispatch·GrpcFraudRestrictions·GrpcAccountHolds.
// - queue-svc·purchase-svc: 원본 SetBookingRestriction 처리기(bookingRestrictionHandlers, 판이 클 때만 쓰는 메모리 사본)를 실제 gRPC 서버로 띄운다.
//   장애는 purchase 서버를 닫고(연결 실패) 같은 포트로 다시 띄워 낸다. '프로세스 재시작'은 저장소·작업 워커·gRPC 클라이언트를 새로 만들어 흉내 낸다.
// - identity-svc: 같은 PostgreSQL 컨테이너의 다른 DB에 migrateIdentity, 원본 SetAccountHold + accountHoldHandlers(실제 gRPC 서버). 계정 행을 먼저 넣는다.
// 정본: docs/features/queue-admission.md §6 '예매 제한 확인'·Q-T59 ②⑤, docs/features/transfer-refund.md §7.1 '소명이 들어오는 길'·R-T30 ①·R-T34 ①⑤,
// identity.proto AccountHoldService, docs/data.md booking_restriction_dispatch·appeal_account·cs_case_dispatch·account_hold.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, startGrpcServer, systemClock, type Database, type StartedGrpcServer } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { CsCases, DrizzleCsCaseStore, GrpcAccountHolds, csCaseKit, type CsCaseKit } from '../src/modules/cases/index.js';
import { DrizzleFraudRestrictions, GrpcFraudRestrictions, RestrictionDispatch } from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// queue-svc·purchase-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { bookingRestrictionHandlers, MemoryBookingRestrictions as QueueRestrictions } from '../../queue-svc/src/modules/admission/index.js';
import { queuePackage } from '../../queue-svc/src/grpc-package.js';
import { bookingRestrictionHandlers as purchaseRestrictionHandlers, bookingRestrictionPackage, MemoryBookingRestrictions as PurchaseRestrictions } from '../../purchase-svc/src/modules/booking/index.js';
// identity-svc 원본
import { migrateIdentity } from '../../identity-svc/scripts/migrate.mjs';
import { DrizzleSessionStore } from '../../identity-svc/src/modules/session/adapters/db/drizzle-session-store.js';
import { SetAccountHold } from '../../identity-svc/src/modules/session/application/set-account-hold.js';
import { accountHoldHandlers, identityPackage } from '../../identity-svc/src/modules/session/inbound/session.grpc.js';

const TOKEN = 'gat310-outbox-internal-token';
const DAY = 86_400_000;
const SEC = 1_000;
const NOW = Date.now();

let container: PostgresContainer | undefined;
let admin: pg.Client;
let opsDb: Database;
let idDb: Database;
let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
let queueServer: StartedGrpcServer | undefined;
let purchaseServer: StartedGrpcServer | undefined;
let identityServer: StartedGrpcServer | undefined;
let purchasePort = 0;
const clients: { close(): void }[] = [];

const startPurchase = async () => {
  purchaseServer = await startGrpcServer({
    host: '127.0.0.1',
    port: purchasePort,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: (i) => purchaseStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  purchasePort = purchaseServer.port;
};

/** '프로세스' 한 벌: 저장소·gRPC 클라이언트·작업 워커를 새로 만든다(재시작 흉내) */
const process_ = () => {
  const rows = new DrizzleFraudRestrictions(opsDb);
  const grpcCopies = new GrpcFraudRestrictions({
    identityAddress: `127.0.0.1:${identityServer!.port}`,
    queueAddress: `127.0.0.1:${queueServer!.port}`,
    purchaseAddress: `127.0.0.1:${purchasePort}`,
    token: TOKEN,
  });
  clients.push(grpcCopies);
  const dispatch = new RestrictionDispatch({ store: rows, copies: { queue: grpcCopies.queue, purchase: grpcCopies.purchase } });
  return { rows, dispatch };
};

const dispatchRows = async (accountId: string) =>
  (
    await admin.query<{ target: string; restriction_id: string; restriction_state: string; version: string; state: string; attempts: number; last_error: string | null }>(
      'select target, restriction_id, restriction_state, version::text as version, state, attempts, last_error from booking_restriction_dispatch where account_id = $1 order by target desc',
      [accountId],
    )
  ).rows;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-gat310-outbox-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query('create database identity_gat310');
  const idUrl = container.url.replace(/\/peaket$/, '/identity_gat310');
  await migrateIdentity(idUrl);
  idDb = createDatabase({ url: idUrl, applicationName: 'identity-gat310-it', max: 4 });
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-gat310-it', max: 6 });

  queueStore = new QueueRestrictions();
  purchaseStore = new PurchaseRestrictions();
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: queuePackage().BookingRestrictionService.service, handlers: bookingRestrictionHandlers({ apply: (i) => queueStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  await startPurchase();
  const sessions = new DrizzleSessionStore(idDb, systemClock);
  identityServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: identityPackage().AccountHoldService.service, handlers: accountHoldHandlers({ hold: new SetAccountHold(sessions, systemClock) }, () => undefined) }],
  });
}, 180_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await Promise.all([queueServer?.close(), purchaseServer?.close(), identityServer?.close()]);
  await admin?.end().catch(() => undefined);
  await opsDb?.close();
  await idDb?.close();
  container?.stop();
});

describe('R-T34 예매 제한 행과 보낼 사본은 한 트랜잭션이고, 프로세스가 바뀌어도 두 곳에 닿는다', () => {
  test('R-T34 ⑤ ④ purchase가 꺼진 채 제한을 걸면 queue만 반영되고 purchase 사본은 DB에 PENDING으로 남으며, 다시 띄운 새 작업 워커가 같은 판으로 반영한다', async () => {
    const accountId = randomUUID();
    const restrictionId = randomUUID();
    const a = process_();
    await purchaseServer!.close();
    purchaseServer = undefined;
    const state = await a.rows.restrict({ accountId, caseId: randomUUID(), restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: randomUUID(), nowMs: NOW });
    expect(state.version).toBe(1);
    // 제한 행과 보낼 사본 둘이 함께 커밋됐다
    expect((await dispatchRows(accountId)).map((r) => [r.target, r.restriction_id, r.restriction_state, r.version, r.state])).toEqual([
      ['QUEUE', restrictionId, 'ACTIVE', '1', 'PENDING'],
      ['PURCHASE', restrictionId, 'ACTIVE', '1', 'PENDING'],
    ]);
    expect(await a.dispatch.sendAccount(accountId, 1, NOW)).toBe(false);
    expect(await queueStore.read(accountId)).toMatchObject({ st: 'ACTIVE', rid: restrictionId, ver: 1 });
    expect(await purchaseStore.read(accountId)).toBeUndefined();
    expect((await dispatchRows(accountId)).find((r) => r.target === 'PURCHASE')).toMatchObject({ state: 'PENDING', attempts: 1, last_error: 'UNAVAILABLE' });

    // 재시작 흉내: purchase를 같은 포트로 다시 띄우고, 새 저장소·클라이언트·작업 워커가 DB에 남은 행으로 보낸다
    await startPurchase();
    const b = process_();
    expect(await b.dispatch.run(NOW + 10 * SEC)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    expect(purchaseStore.rows.get(accountId)).toMatchObject({ st: 'ACTIVE', rid: restrictionId, ver: 1, untilMs: NOW + 30 * DAY });
    expect((await dispatchRows(accountId)).map((r) => [r.target, r.state])).toEqual([
      ['QUEUE', 'APPLIED'],
      ['PURCHASE', 'APPLIED'],
    ]);
  }, 60_000);

  test('R-T34 ① ② 제한 행 쓰기가 실패하면 보낼 사본도 남지 않는다(함께 되돌려진다)', async () => {
    const accountId = randomUUID();
    const { rows } = process_();
    await expect(rows.restrict({ accountId, caseId: randomUUID(), restrictionId: randomUUID(), version: 1, untilMs: NOW + DAY, actedBy: 'not-a-uuid', nowMs: NOW })).rejects.toThrow();
    expect((await admin.query('select count(*)::int as n from booking_restriction where account_id = $1', [accountId])).rows[0]).toEqual({ n: 0 });
    expect(await dispatchRows(accountId)).toEqual([]);
  });
});

describe('Q-T59 판 비교와 다시 세우기', () => {
  test('Q-T59 ② ② 보내는 사이 풀기(판 2)가 들어오면 옛 판(1)의 결과는 적히지 않고, 다음 바퀴가 LIFTED 판 2를 두 곳에 세우며 다시 세우기는 그 계정을 되돌리지 않는다', async () => {
    const accountId = randomUUID();
    const caseId = randomUUID();
    const restrictionId = randomUUID();
    const { rows, dispatch } = process_();
    await rows.restrict({ accountId, caseId, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: randomUUID(), nowMs: NOW });
    const claimed = await rows.claimAccount(accountId, NOW, 30 * SEC);
    expect(claimed.map((r) => [r.target, r.version])).toEqual([
      ['QUEUE', 1],
      ['PURCHASE', 1],
    ]);
    const lifted = await rows.lift({ accountId, caseId, restrictionId, version: 2, actedBy: randomUUID(), nowMs: NOW + SEC });
    expect(lifted.version).toBe(2);
    expect(await rows.saveDispatch({ ...claimed[0]!, state: 'APPLIED', attempts: 1, nextAttemptAtMs: null, result: 'SENT', updatedAtMs: NOW + 2 * SEC })).toBe(false);
    expect((await dispatchRows(accountId)).map((r) => [r.target, r.restriction_state, r.version, r.state])).toEqual([
      ['QUEUE', 'LIFTED', '2', 'PENDING'],
      ['PURCHASE', 'LIFTED', '2', 'PENDING'],
    ]);
    expect(await dispatch.sendAccount(accountId, 2, NOW + 2 * SEC)).toBe(true);
    expect(await queueStore.read(accountId)).toMatchObject({ st: 'LIFTED', ver: 2 });
    expect(purchaseStore.rows.get(accountId)).toMatchObject({ st: 'LIFTED', ver: 2 });
    await dispatch.rearm(NOW + 600 * SEC);
    expect((await dispatchRows(accountId)).map((r) => [r.restriction_state, r.version, r.state])).toEqual([
      ['LIFTED', '2', 'APPLIED'],
      ['LIFTED', '2', 'APPLIED'],
    ]);
  });

  test('Q-T59 ⑤ ④ 두 곳 사본을 지운 뒤(장애 전환 흉내) 다시 세우기 + 한 바퀴가 같은 제한 ID·판으로 다시 세운다', async () => {
    const accountId = randomUUID();
    const restrictionId = randomUUID();
    const { rows, dispatch } = process_();
    await rows.restrict({ accountId, caseId: randomUUID(), restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: randomUUID(), nowMs: NOW });
    expect(await dispatch.sendAccount(accountId, 1, NOW)).toBe(true);
    queueStore.rows.delete(accountId);
    purchaseStore.rows.delete(accountId);
    expect(await dispatch.rearm(NOW + 600 * SEC)).toBeGreaterThanOrEqual(2);
    await dispatch.run(NOW + 600 * SEC);
    expect(await queueStore.read(accountId)).toMatchObject({ st: 'ACTIVE', rid: restrictionId, ver: 1 });
    expect(purchaseStore.rows.get(accountId)).toMatchObject({ st: 'ACTIVE', rid: restrictionId, ver: 1 });
    expect((await dispatchRows(accountId)).map((r) => [r.version, r.state])).toEqual([
      ['1', 'APPLIED'],
      ['1', 'APPLIED'],
    ]);
  });
});

describe('R-T30 ① 소명 건 → identity account_hold(kind APPEAL)', () => {
  let kit: CsCaseKit;
  let store: DrizzleCsCaseStore;
  beforeAll(() => {
    store = new DrizzleCsCaseStore(opsDb);
    const holds = new GrpcAccountHolds({ address: `127.0.0.1:${identityServer!.port}`, envName: 'PEAKET_IDENTITY_GRPC_ADDR' });
    clients.push(holds);
    kit = csCaseKit({ store, alerts: new MemoryOpsAlertStore(), appeals: { holds } });
  });

  const hold = async (caseId: string) =>
    (await idDb.pool.query<{ state: string; source_version: string; kind: string; account_id: string }>('select state, source_version::text as source_version, kind, account_id from account_hold where source_ref = $1', [caseId])).rows;

  test('R-T30 ① ⑤ 소명 계정 링크 → APPEAL 건 열림이 OPEN(판 1), cs_lead 해결이 CLOSED(판 2)로 실제 account_hold에 닿고, 링크가 늦은 건은 링크 뒤에 간다', async () => {
    const accountId = randomUUID();
    await idDb.pool.query("insert into account (id, status, email, email_verified, created_at) values ($1, 'ACTIVE', $2, true, now())", [accountId, `${accountId}@gat310.test`]);
    const appealId = randomUUID();
    await store.linkAppealAccount({ appealId, accountId, nowMs: NOW });
    const opened = await kit.receive.handle({ eventKey: appealId, kind: 'APPEAL', sourceId: appealId, category: 'RESTRICTION', createdAt: new Date(NOW).toISOString() }, NOW);
    const caseId = opened.case!.caseId;
    await kit.dispatch.run(NOW);
    expect(await hold(caseId)).toEqual([{ state: 'OPEN', source_version: '1', kind: 'APPEAL', account_id: accountId }]);

    const cases = new CsCases({ store, clock: { now: () => NOW + 60 * SEC }, calendar: kit.calendar });
    await cases.update({ accountId: randomUUID(), role: 'cs_lead' }, caseId, '"1"', { status: 'RESOLVED', resultNote: '소명 검토 끝' });
    expect((await admin.query('select call, source_version::text as v, state from cs_case_dispatch where case_id = $1 order by call', [caseId])).rows).toEqual([
      { call: 'ACCOUNT_HOLD_CLOSE', v: '2', state: 'PENDING' },
      { call: 'ACCOUNT_HOLD_OPEN', v: '1', state: 'APPLIED' },
    ]);
    await kit.dispatch.run(NOW + 60 * SEC);
    expect(await hold(caseId)).toEqual([{ state: 'CLOSED', source_version: '2', kind: 'APPEAL', account_id: accountId }]);

    // 링크가 건보다 늦은 소명: 기다렸다가 링크 때 당겨져 다음 바퀴에 간다
    const late = randomUUID();
    const lateCase = (await kit.receive.handle({ eventKey: late, kind: 'APPEAL', sourceId: late, category: 'FRAUD_CASE', createdAt: new Date(NOW).toISOString() }, NOW)).case!.caseId;
    await kit.dispatch.run(NOW + 2 * 60 * SEC);
    expect(await hold(lateCase)).toEqual([]);
    expect((await admin.query('select last_error, attempts from cs_case_dispatch where case_id = $1', [lateCase])).rows).toEqual([{ last_error: 'APPEAL_ACCOUNT_MISSING', attempts: 0 }]);
    await store.linkAppealAccount({ appealId: late, accountId, nowMs: NOW + 3 * 60 * SEC });
    await kit.dispatch.run(NOW + 3 * 60 * SEC);
    expect(await hold(lateCase)).toEqual([{ state: 'OPEN', source_version: '1', kind: 'APPEAL', account_id: accountId }]);
  }, 60_000);
});

