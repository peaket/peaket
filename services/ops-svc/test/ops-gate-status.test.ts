// 관제 입장 탭의 현장 입장 현황(SCR-029, openapi getOpsEventGateStatus, gate_status.proto).
// 진짜: LiveModule 조립과 권한 가드, gRPC 어댑터, 계약 설명자로 만든 proto 직렬화. 가짜는 ticket-svc 자리의 gRPC 서버 하나다(그 처리기는 ticket-svc test/gate-status-grpc.test.ts가 본다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { Module } from '@nestjs/common';
import { identityV1Identity, ticketV1Gatestatus } from '@peaket/contracts/proto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AuditCheckpointService, MemoryAuditChain, MemoryAuditCheckpointStore } from '../src/modules/audit/index.js';
import { MemoryCommandStore } from '../src/modules/commands/index.js';
import { LiveModule, OpsLiveFeed } from '../src/modules/live/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-29T01:00:00.000Z');
const TOKEN = 'scr029-ops-internal-token-0123456789';
const EVENT = randomUUID();
const DEVICE = randomUUID();
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();

@Module({})
class Root {}

const seen: { eventId: unknown; caller: unknown; token: unknown }[] = [];
let isDown = false;
/** 관제 집계를 모르는 옛 ticket-svc가 답하는가 */
let hasInsights = false;
let isIdentityDown = false;
let identityServer: grpc.Server;
let ticket: grpc.Server;
let svc: Awaited<ReturnType<typeof createService>>;
let bare: Awaited<ReturnType<typeof createService>>;
let withIdentity: Awaited<ReturnType<typeof createService>>;

const start = (env: Record<string, string>) =>
  createService({
    name: 'ops-svc-gate-status',
    module: {
      module: Root,
      imports: [
        LiveModule.register(
          new OpsLiveFeed({ commands: new MemoryCommandStore(new MemoryAuditChain()), checkpoints: new AuditCheckpointService(new MemoryAuditCheckpointStore(), new MemoryAuditChain(), () => NOW) }),
          { env: { PEAKET_ENV: 'ci', ...env }, retention: false },
        ),
      ],
    },
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });

beforeAll(async () => {
  const def = protoLoader.fromJSON(ticketV1Gatestatus as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-029
  const service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { GateStatusService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.GateStatusService.service;
  ticket = new grpc.Server();
  ticket.addService(service, {
    GetGateStatus: (call: grpc.ServerUnaryCall<{ event_id: string }, object>, cb: grpc.sendUnaryData<object>) => {
      seen.push({ eventId: call.request.event_id, caller: call.metadata.get('x-peaket-internal-grpc-caller')[0], token: call.metadata.get('x-peaket-internal-grpc-token')[0] });
      if (isDown) {
        cb({ code: grpc.status.INTERNAL });
        return;
      }
      cb(null, {
        devices: [
          { device_id: DEVICE, name: '동문-01', gate_zone: '동문', mode: 'IN', placement_version: 2, ready: true, package_seq: 12, last_sync_at_ms: NOW - 60_000, pending_uploads: 3 },
          { device_id: DEVICE, name: '서문-01', gate_zone: '서문', mode: 'OUT', placement_version: 1, ready: false },
        ],
        entries_by_zone: { 동문: 40 },
        tickets_by_zone: { 동문: 100, 서문: 50 },
        rejects_by_reason: { ALREADY_IN: 2 },
        open_flags: 1,
        override_count: 4,
        ...(hasInsights ? { insights: { recent_entries_by_zone: { 동문: 12 }, false_reject_candidates: 1, open_flags_by_kind: { DUPLICATE: 1 }, overrides_by_lead: [3, 1], unreported_devices: 0, missed_changes_by_device: { [DEVICE]: 2 } } } : {}),
      });
    },
  });
  const port = await new Promise<number>((resolve, reject) => ticket.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const identityDef = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-029
  const sessions = (grpc.loadPackageDefinition(identityDef) as unknown as { peaket: { identity: { v1: { ScannerSessionQueryService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.ScannerSessionQueryService.service;
  identityServer = new grpc.Server();
  identityServer.addService(sessions, {
    ListActiveScannerSessions: (call: grpc.ServerUnaryCall<{ device_ids: string[] }, object>, cb: grpc.sendUnaryData<object>) => {
      if (isIdentityDown) cb({ code: grpc.status.INTERNAL });
      else cb(null, { sessions: call.request.device_ids.map((device_id) => ({ device_id, nickname: '별명', signed_in: true })) });
    },
  });
  const identityPort = await new Promise<number>((resolve, reject) => identityServer.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  withIdentity = await start({ PEAKET_TICKET_GRPC_URL: `127.0.0.1:${port}`, PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${identityPort}`, PEAKET_INTERNAL_GRPC_TOKEN: TOKEN });
  svc = await start({ PEAKET_TICKET_GRPC_URL: `127.0.0.1:${port}`, PEAKET_INTERNAL_GRPC_TOKEN: TOKEN });
  bare = await start({});
});
afterAll(async () => {
  await svc?.close();
  await bare?.close();
  await withIdentity?.close();
  identityServer?.forceShutdown();
  ticket?.forceShutdown();
});

const get = (service: typeof svc, eventId: string, headers: Record<string, string>) => service.http.inject({ method: 'GET', url: `/v1/ops/events/${eventId}/gate-status`, headers });

test('SCR-029 입장 현황은 모든 관제 역할이 읽고, 모르는 칸(준비 전 기기의 동기화, 마감 전 시각)은 싣지 않는다', async () => {
  for (const role of ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const) expect((await get(svc, EVENT, identity.ops(role))).statusCode, role).toBe(200);
  const r = await get(svc, EVENT, identity.ops('viewer'));
  expect(r.headers['cache-control']).toBe('no-store');
  expect(JSON.parse(r.payload)).toEqual({
    devices: [
      { deviceId: DEVICE, name: '동문-01', placement: { gateZone: '동문', mode: 'IN', version: 2 }, ready: true, packageSeq: 12, lastSyncAt: new Date(NOW - 60_000).toISOString(), pendingUploads: 3 },
      { deviceId: DEVICE, name: '서문-01', placement: { gateZone: '서문', mode: 'OUT', version: 1 }, ready: false, pendingUploads: 0 },
    ],
    entriesByZone: { 동문: 40 },
    ticketsByZone: { 동문: 100, 서문: 50 },
    rejectsByReason: { ALREADY_IN: 2 },
    checksByReason: {},
    openFlags: 1,
    boothCount: 0,
    overrideCount: 4,
  });
  expect(seen.at(-1)).toEqual({ eventId: EVENT, caller: 'ops-svc', token: TOKEN });
});

test('SCR-029 관제 집계와 기기의 로그인 여부를 더하되, 로그인 여부를 읽지 못하면 그 칸만 비우고 별명은 싣지 않는다', async () => {
  hasInsights = true;
  const full = await get(withIdentity, EVENT, identity.ops('viewer'));
  isIdentityDown = true;
  const partial = await get(withIdentity, EVENT, identity.ops('viewer'));
  hasInsights = false;
  isIdentityDown = false;
  expect(full.payload).not.toContain('별명');
  const body = JSON.parse(full.payload);
  expect(body.insights).toEqual({ recentEntriesByZone: { 동문: 12 }, recentMinutes: 5, falseRejectCandidates: 1, openFlagsByKind: { DUPLICATE: 1 }, overridesByLead: [3, 1], unreportedDevices: 0, missedChangesByDevice: { [DEVICE]: 2 } });
  expect(body.devices.map((d: { staffLoggedIn?: boolean }) => d.staffLoggedIn)).toEqual([true, true]);
  expect(partial.statusCode).toBe(200);
  expect(JSON.parse(partial.payload).devices[0]).not.toHaveProperty('staffLoggedIn');
  expect(JSON.parse(partial.payload).entriesByZone).toEqual({ 동문: 40 });
});

test('SCR-029 원천이 실패하거나 주소가 없으면 빈 현황이 아니라 503이고, 회차 ID가 아니면 원천을 부르지 않고 404다', async () => {
  isDown = true;
  const failed = await get(svc, EVENT, identity.ops('viewer'));
  isDown = false;
  for (const r of [failed, await get(bare, EVENT, identity.ops('viewer'))]) {
    expect(r.statusCode).toBe(503);
    expect(JSON.parse(r.payload).type).toMatch(/gate-status-unavailable$/);
  }
  const before = seen.length;
  expect((await get(svc, 'not-a-uuid', identity.ops('viewer'))).statusCode).toBe(404);
  expect(seen.length).toBe(before);
});
