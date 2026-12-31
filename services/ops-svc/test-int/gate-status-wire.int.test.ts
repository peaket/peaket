// 관제 입장 현황의 서비스 사이 왕복(SCR-029, ADR-0653·0655): 관제 조회 → 실제 ticket-svc·identity-svc의 gRPC 처리기와 PostgreSQL 저장소.
// 경계값은 ticket-svc test-int/partner-gate·identity-svc test-int/scanner-sessions-self가 본다. 여기서는 부르는 쪽과 받는 쪽의 칸 이름·값 모양이 맞는지만 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createDatabase, createService, type Database, fakeClock, startGrpcServer, type StartedGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AuditCheckpointService, MemoryAuditChain, MemoryAuditCheckpointStore } from '../src/modules/audit/index.js';
import { MemoryCommandStore } from '../src/modules/commands/index.js';
import { LiveModule, OpsLiveFeed } from '../src/modules/live/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// ticket-svc·identity-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { migrateIdentity } from '../../identity-svc/scripts/migrate.mjs';
import { DrizzleStaffAssignmentStore } from '../../identity-svc/src/modules/session/adapters/db/drizzle-staff-assignment-store.js';
import { ListSignedInDevices } from '../../identity-svc/src/modules/session/application/list-signed-in-devices.js';
import { scannerSessionQueryHandlers } from '../../identity-svc/src/modules/session/inbound/scanner-session-query.grpc.js';
import { identityPackage } from '../../identity-svc/src/modules/session/index.js';
import { migrateTicket } from '../../ticket-svc/scripts/migrate.mjs';
import {
  DrizzleEntryCloseStore,
  DrizzleScannerDeviceStore,
  DrizzleScannerGateStore,
  DrizzleScannerShiftStore,
  gateStatusHandlers,
  PartnerGate,
  ticketGateStatusPackage,
} from '../../ticket-svc/src/modules/scanner/index.js';

const NOW = Date.parse('2026-12-31T10:00:30.000Z');
const MINUTE = 60_000;
const TOKEN = 'scr029-wire-internal-token-0123456789';
const PROMOTER = randomUUID();
const EVENT = randomUUID();
const STAFF = randomUUID();
const clock = fakeClock({ now: NOW });
const admins = new FakeIdentity();
const grpcErrors: unknown[] = [];

@Module({})
class Root {}

let pg: PostgresContainer;
let ticketDb: Database;
let identityDb: Database;
let ticketServer: StartedGrpcServer;
let identityServer: StartedGrpcServer;
let ops: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  const urlOf = (db: string) => pg.url.replace(/\/peaket$/, `/${db}`);
  const admin = createDatabase({ url: pg.url, applicationName: 'gate-status-wire-admin', max: 1 });
  await admin.pool.query('create database ticket');
  await admin.pool.query('create database identity');
  await admin.close();
  await migrateTicket(urlOf('ticket'));
  await migrateIdentity(urlOf('identity'));
  ticketDb = createDatabase({ url: urlOf('ticket'), applicationName: 'gate-status-wire-ticket', max: 8 });
  identityDb = createDatabase({ url: urlOf('identity'), applicationName: 'gate-status-wire-identity', max: 4 });

  const gate = new PartnerGate({
    gate: new DrizzleScannerGateStore(ticketDb),
    shifts: new DrizzleScannerShiftStore(ticketDb),
    devices: new DrizzleScannerDeviceStore(ticketDb),
    queueReports: new DrizzleEntryCloseStore(ticketDb),
    policy: { get: async () => ({ promoterId: PROMOTER, reentryAllowed: false, entryOpensAtMs: NOW - 60 * MINUTE }) },
    clock,
  });
  const onError = (_method: string, err: unknown) => void grpcErrors.push(err);
  const serve = (definition: Parameters<typeof startGrpcServer>[0]['services'][number]) => startGrpcServer({ host: '127.0.0.1', port: 0, profile: 'service', drainMs: 0, services: [definition] });
  ticketServer = await serve({ definition: ticketGateStatusPackage().GateStatusService.service, handlers: gateStatusHandlers({ gate }, onError, { internalToken: TOKEN }) });
  identityServer = await serve({
    definition: identityPackage().ScannerSessionQueryService.service,
    handlers: scannerSessionQueryHandlers(new ListSignedInDevices(new DrizzleStaffAssignmentStore(identityDb, clock), clock), onError),
  });

  const feed = new OpsLiveFeed({ commands: new MemoryCommandStore(new MemoryAuditChain()), checkpoints: new AuditCheckpointService(new MemoryAuditCheckpointStore(), new MemoryAuditChain(), () => NOW) });
  const env = { PEAKET_ENV: 'ci', PEAKET_TICKET_GRPC_URL: `127.0.0.1:${ticketServer.port}`, PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${identityServer.port}`, PEAKET_INTERNAL_GRPC_TOKEN: TOKEN };
  ops = await createService({
    name: 'ops-svc-gate-status-wire',
    module: { module: Root, imports: [LiveModule.register(feed, { env, retention: false })] },
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: admins,
  });
}, 300_000);

afterAll(async () => {
  await ops?.close();
  await ticketServer?.close();
  await identityServer?.close();
  await ticketDb?.close();
  await identityDb?.close();
  pg?.stop();
});

async function device(name: string, gateZone: string): Promise<string> {
  const deviceId = randomUUID();
  await new DrizzleScannerDeviceStore(ticketDb).register({ deviceId, name, promoterId: PROMOTER, enrolledBy: STAFF, atMs: NOW - 60 * MINUTE });
  await new DrizzleScannerShiftStore(ticketDb).putPlacement({ eventId: EVENT, deviceId, gateZone, mode: 'IN', setBy: STAFF, atMs: NOW - 50 * MINUTE, expectedVersion: 0 });
  return deviceId;
}

async function staffSession(deviceId: string): Promise<void> {
  const [account, assignment] = [randomUUID(), randomUUID()];
  await identityDb.pool.query("insert into account (id, kind, status, created_at) values ($1, 'staff', 'ACTIVE', $2)", [account, new Date(NOW)]);
  await identityDb.pool.query(
    `insert into staff_assignment (id, account_id, event_id, role, invite_expires_at, invited_by, valid_from, valid_until, status, promoter_id, accepted_at, consent_version)
     values ($1, $2, $3, 'gate_staff', $4, $5, $4, $6, 'ASSIGNED', $7, $4, 'staff-2026-11-23')`,
    [assignment, account, EVENT, new Date(NOW - 60 * MINUTE), randomUUID(), new Date(NOW + 60 * MINUTE), PROMOTER],
  );
  await new DrizzleStaffAssignmentStore(identityDb, clock).createScannerSession({
    scannerSessionId: randomUUID(),
    assignmentId: assignment,
    deviceId,
    accountId: account,
    approvedBySession: randomUUID(),
    role: 'gate_staff',
    proxy: false,
    approvedAtMs: NOW - MINUTE,
    expiresAtMs: NOW + 60 * MINUTE,
  });
}

async function enteredTicket(deviceId: string, gateZone: string, atMs: number): Promise<void> {
  const ticketId = randomUUID();
  await ticketDb.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, $6, 'ACTIVE', 1, 'qr', 'hash', now())`,
    [ticketId, randomUUID(), randomUUID(), EVENT, randomUUID(), gateZone],
  );
  await new DrizzleScannerGateStore(ticketDb).acceptScans({
    eventId: EVENT,
    deviceId,
    sessionId: STAFF,
    scans: [{ id: randomUUID(), eventId: EVENT, ticketId, scannerSessionId: STAFF, direction: 'IN', method: 'QR', result: 'PASS', gateZone, scannedAtDevice: new Date(atMs).toISOString(), knownSeq: 0, deviceSeq: 1 }],
    nowMs: atMs,
  });
}

test('SCR-029 ADR-0653 ADR-0655 관제의 입장 현황이 ticket-svc의 집계와 identity-svc의 로그인 여부를 실제 gRPC로 받아 한 장으로 보인다', async () => {
  const [signedIn, idle] = [await device('동문-01', '동문'), await device('서문-01', '서문')];
  await new DrizzleScannerShiftStore(ticketDb).reportReadiness({ eventId: EVENT, deviceId: signedIn, packageSeq: 7, clockOffsetMs: 0, pendingUploads: 2, reportedBy: STAFF, atMs: NOW - 10 * MINUTE });
  await staffSession(signedIn);
  await enteredTicket(signedIn, '동문', NOW - 2 * MINUTE);
  await enteredTicket(signedIn, '동문', NOW - MINUTE);
  // 변경 기록의 시각은 진짜 시계로 적힌다. 시험의 시각으로 옮긴다
  await ticketDb.pool.query("update scanner_change set created_at = $1 where kind = 'SCAN_STATE'", [new Date(NOW - MINUTE)]);

  const r = await ops.http.inject({ method: 'GET', url: `/v1/ops/events/${EVENT}/gate-status`, headers: admins.ops('viewer') });

  expect(grpcErrors).toEqual([]);
  expect(r.statusCode, r.payload).toBe(200);
  const body = JSON.parse(r.payload);
  const line = Array.from({ length: 30 }, () => 0);
  line[27] = 1;
  line[28] = 1;
  expect(body.devices).toHaveLength(2);
  expect(body.devices).toEqual(
    expect.arrayContaining([
      { deviceId: signedIn, name: '동문-01', placement: { gateZone: '동문', mode: 'IN', version: 1 }, ready: true, packageSeq: 7, lastSyncAt: new Date(NOW - 10 * MINUTE).toISOString(), pendingUploads: 2, staffLoggedIn: true },
      { deviceId: idle, name: '서문-01', placement: { gateZone: '서문', mode: 'IN', version: 1 }, ready: false, pendingUploads: 0, staffLoggedIn: false },
    ]),
  );
  expect(body).toMatchObject({ entriesByZone: { 동문: 2 }, ticketsByZone: { 동문: 2 }, openFlags: 0 });
  expect(body.insights).toMatchObject({
    recentEntriesByZone: { 동문: 2 },
    falseRejectCandidates: 0,
    lateFirstKeys: { count: 0, tickets: 2 },
    unreportedDevices: 0,
    entryTrend: { from: new Date(NOW - 30_000 - 29 * MINUTE).toISOString(), stepSeconds: 60, zones: { 동문: line } },
  });
  // 근무 준비를 보고한 기기만 받지 못한 변경 수가 있다. 그 뒤 두 표의 입장 상태가 바뀌었다
  expect(body.insights.missedChangesByDevice).toEqual({ [signedIn]: 2 });
});

test('SCR-029 다른 서비스의 토큰이면 ticket-svc가 거절하고 관제는 503으로 답한다', async () => {
  const feed = new OpsLiveFeed({ commands: new MemoryCommandStore(new MemoryAuditChain()), checkpoints: new AuditCheckpointService(new MemoryAuditCheckpointStore(), new MemoryAuditChain(), () => NOW) });
  const wrong = await createService({
    name: 'ops-svc-gate-status-wrong-token',
    module: { module: Root, imports: [LiveModule.register(feed, { env: { PEAKET_ENV: 'ci', PEAKET_TICKET_GRPC_URL: `127.0.0.1:${ticketServer.port}`, PEAKET_INTERNAL_GRPC_TOKEN: `${TOKEN}-other` }, retention: false })] },
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: admins,
  });
  try {
    const r = await wrong.http.inject({ method: 'GET', url: `/v1/ops/events/${EVENT}/gate-status`, headers: admins.ops('viewer') });
    expect(r.statusCode, r.payload).toBe(503);
  } finally {
    await wrong.close();
  }
});
