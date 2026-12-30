// FR-066·FR-067 파트너 현장 운영 조회 HTTP 시험(SCR-037, openapi getPartnerEventGateStatus·listPartnerEventFlags).
// ① 현장 현황 200(기기·배치·준비, 구역별 입장, 거부 사유, 이상 표시 수, 마감) ② 다른 테넌트·없는 회차 404 ③ 커서·쪽 나누기
// ④ 빈 목록 200 ⑤ 권한(partner_admin·partner_member만, 세션 테넌트 필요) ⑥ 응답에 개인정보·원문 IP 없음.
// 정본: docs/api/openapi.yaml GateStatus·GateFlagPage, docs/features/offline-gate.md §7, docs/design/d5 §6.11.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, MemoryDpopReplayStore, type AdminAuthz, type AdminAuthzPort, type ScannerSessionAnswer, type ScannerSessionCheck } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryEnrollmentCodeStore } from '../src/modules/scanner/adapters/memory-enrollment-code-store.js';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { MemoryScannerShiftStore } from '../src/modules/scanner/adapters/memory-scanner-shift-store.js';
import type { ScannerEventPolicy } from '../src/modules/scanner/domain/ports.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const PROMOTER = '0190f3a1-7c2e-7a00-8000-00000000a001';
const OTHER_PROMOTER = '0190f3a1-7c2e-7a00-8000-00000000a002';
const ADMIN = '0190f3a1-7c2e-7a00-8000-00000000a003';
const MEMBER = '0190f3a1-7c2e-7a00-8000-00000000a004';
const SESSION = '0190f3a1-7c2e-7a00-8000-00000000a005';
const SCAN_SESSION = '0190f3a1-7c2e-7a00-8000-00000000a006';
const EVENT = '0190f3a1-7c2e-7a00-8000-00000000a010';
const EMPTY_EVENT = '0190f3a1-7c2e-7a00-8000-00000000a011';
const OTHER_EVENT = '0190f3a1-7c2e-7a00-8000-00000000a012';
const UNKNOWN_EVENT = '0190f3a1-7c2e-7a00-8000-00000000a013';
const D1 = '0190f3a1-7c2e-7a00-8000-00000000a021';
const D2 = '0190f3a1-7c2e-7a00-8000-00000000a022';
const D_OTHER = '0190f3a1-7c2e-7a00-8000-00000000a023';
const T_ENTRY_1 = '0190f3a1-7c2e-7a00-8000-00000000a031';
const T_ENTRY_2 = '0190f3a1-7c2e-7a00-8000-00000000a032';
const T_DUPLICATE = '0190f3a1-7c2e-7a00-8000-00000000a033';
const T_OVERRIDE = '0190f3a1-7c2e-7a00-8000-00000000a034';
const T_VERIFY = '0190f3a1-7c2e-7a00-8000-00000000a035';
const T_AFTER_CLOSE = '0190f3a1-7c2e-7a00-8000-00000000a036';
const T_OTHER = '0190f3a1-7c2e-7a00-8000-00000000a037';
const CLOSED_AT = NOW - 2_500;

class FakeIdentity implements AdminAuthzPort {
  readonly answers = new Map<string, AdminAuthz>();
  async getAdminAuthz(q: { adminAccountId: string; sessionId: string }): Promise<AdminAuthz> {
    return this.answers.get(`${q.adminAccountId}/${q.sessionId}`) ?? { valid: false, role: '' };
  }
}

/** 이 시험은 스캐너 경로를 부르지 않는다. 가드 조립 확인용으로 늘 거절하는 세션 포트를 준다 */
class NoScannerSessions implements ScannerSessionCheck {
  async check(): Promise<ScannerSessionAnswer> {
    return { valid: false };
  }
}

const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();
let isIdentityDown = false;
let svc: Awaited<ReturnType<typeof createService>>;
let gate: MemoryScannerGateStore;
let shift: MemoryScannerShiftStore;
const policy = new Map<string, ScannerEventPolicy>();

let deviceSeq = 0;
const scanOf = (ticketId: string, eventId: string, gateZone: string, atMs: number, over: Partial<ScanEventInput> = {}): ScanEventInput => ({
  id: randomUUID(),
  eventId,
  ticketId,
  scannerSessionId: SCAN_SESSION,
  direction: 'IN',
  method: 'QR',
  result: 'PASS',
  gateZone,
  scannedAtDevice: new Date(atMs).toISOString(),
  knownSeq: 0,
  deviceSeq: ++deviceSeq,
  ...over,
});

/** 파트너 콘솔 내부 신원 머리. 역할·테넌트는 FakeIdentity가 정한다 */
const partnerHeaders = (accountId: string, sessionId: string) => ({
  'x-user-id': accountId,
  'x-session-id': sessionId,
  'x-user-aud': 'partner',
  'x-user-scope': '',
});

async function call(accountId: string, sessionId: string, url: string, extra: Record<string, string> = {}) {
  return svc.http.inject({ method: 'GET', url, headers: { ...partnerHeaders(accountId, sessionId), ...extra } });
}

const flagIds: Record<'duplicate' | 'override' | 'afterClose' | 'other', string> = { duplicate: '', override: '', afterClose: '', other: '' };

beforeAll(async () => {
  identity.answers.set(`${ADMIN}/${SESSION}`, { valid: true, role: 'partner_admin', tenantId: PROMOTER });
  identity.answers.set(`${MEMBER}/member-session`, { valid: true, role: 'partner_member', tenantId: PROMOTER });
  identity.answers.set(`${ADMIN}/operator-session`, { valid: true, role: 'operator', tenantId: PROMOTER });
  identity.answers.set(`${ADMIN}/no-tenant-session`, { valid: true, role: 'partner_admin' });
  identity.answers.set(`${ADMIN}/invalid-session`, { valid: false, role: '' });

  policy.set(EVENT, { promoterId: PROMOTER, reentryAllowed: true, entryOpensAtMs: NOW - 3_600_000, endsAtMs: NOW + 3_600_000 });
  policy.set(EMPTY_EVENT, { promoterId: PROMOTER, reentryAllowed: false });
  policy.set(OTHER_EVENT, { promoterId: OTHER_PROMOTER, reentryAllowed: false });

  const devices = new MemoryScannerDeviceStore();
  gate = new MemoryScannerGateStore();
  shift = new MemoryScannerShiftStore(gate);
  await devices.register({ deviceId: D1, name: '동문-01', promoterId: PROMOTER, enrolledBy: ADMIN, atMs: NOW - 86_400_000 });
  await devices.register({ deviceId: D2, name: '서문-01', promoterId: PROMOTER, enrolledBy: ADMIN, atMs: NOW - 86_400_000 });
  await devices.register({ deviceId: D_OTHER, name: '다른 파트너 기기', promoterId: OTHER_PROMOTER, enrolledBy: ADMIN, atMs: NOW - 86_400_000 });
  await shift.putPlacement({ eventId: EVENT, deviceId: D1, gateZone: '동문', mode: 'IN', setBy: ADMIN, atMs: NOW - 86_400_000, expectedVersion: 0 });
  await shift.putPlacement({ eventId: EVENT, deviceId: D2, gateZone: '서문', mode: 'IN', setBy: ADMIN, atMs: NOW - 86_400_000, expectedVersion: 0 });
  await shift.putPlacement({ eventId: OTHER_EVENT, deviceId: D_OTHER, gateZone: '동문', mode: 'IN', setBy: ADMIN, atMs: NOW - 86_400_000, expectedVersion: 0 });
  // 기기 준비 보고는 D1만 한다(SCR-033). D2는 미보고다
  await shift.reportReadiness({ eventId: EVENT, deviceId: D1, packageSeq: 12, clockOffsetMs: -20, pendingUploads: 3, reportedBy: MEMBER, atMs: NOW - 60_000 });

  for (const [ticketId, zone] of [
    [T_ENTRY_1, '동문'],
    [T_ENTRY_2, '서문'],
    [T_DUPLICATE, '동문'],
    [T_OVERRIDE, '동문'],
    [T_VERIFY, '동문'],
    [T_AFTER_CLOSE, '동문'],
  ] as const) {
    gate.seedTicket({ ticketId, eventId: EVENT, seatId: `S-${ticketId.slice(-4)}`, seatLabel: `S구역 ${ticketId.slice(-2)}번`, gateZone: zone, status: 'ACTIVE' });
  }
  gate.seedTicket({ ticketId: T_OTHER, eventId: OTHER_EVENT, seatId: 'O-1', seatLabel: 'O구역 1번', gateZone: '동문', status: 'ACTIVE' });

  // 입장 2건(동문·서문)
  await gate.acceptScans({
    eventId: EVENT,
    deviceId: D1,
    sessionId: SCAN_SESSION,
    scans: [scanOf(T_ENTRY_1, EVENT, '동문', NOW - 7_000), scanOf(T_ENTRY_2, EVENT, '서문', NOW - 6_900)],
    nowMs: NOW - 6_800,
  });
  // 같은 티켓을 두 번 통과 → 두 번째는 ALREADY_IN 거부와 DUPLICATE 이상 표시
  const dup = await gate.acceptScans({
    eventId: EVENT,
    deviceId: D1,
    sessionId: SCAN_SESSION,
    scans: [scanOf(T_DUPLICATE, EVENT, '동문', NOW - 6_000), scanOf(T_DUPLICATE, EVENT, '동문', NOW - 5_900)],
    nowMs: NOW - 5_000,
  });
  flagIds.duplicate = dup.flags.find((f) => f.kind === 'DUPLICATE')!.flagId;
  // 예외 통과(OVERRIDE) → OVERRIDE_REVIEW 표시와 overrideCount
  const over = await gate.acceptScans({
    eventId: EVENT,
    deviceId: D1,
    sessionId: SCAN_SESSION,
    staffAccountId: MEMBER,
    scans: [scanOf(T_OVERRIDE, EVENT, '동문', NOW - 4_200, { method: 'OVERRIDE', overrideNote: '액정 파손' })],
    nowMs: NOW - 4_000,
  });
  flagIds.override = over.flags.find((f) => f.kind === 'OVERRIDE_REVIEW')!.flagId;
  // 확인만(VERIFY)은 입장 수에 세지 않는다
  await gate.acceptScans({
    eventId: EVENT,
    deviceId: D1,
    sessionId: SCAN_SESSION,
    scans: [scanOf(T_VERIFY, EVENT, '동문', NOW - 3_100, { method: 'VERIFY' })],
    nowMs: NOW - 3_000,
  });
  // 입장 기록 마감 뒤 도착 → AFTER_CLOSE
  gate.seedEntryClose(EVENT, CLOSED_AT);
  const late = await gate.acceptScans({
    eventId: EVENT,
    deviceId: D1,
    sessionId: SCAN_SESSION,
    scans: [scanOf(T_AFTER_CLOSE, EVENT, '동문', NOW - 1_100)],
    nowMs: NOW - 1_000,
  });
  flagIds.afterClose = late.flags.find((f) => f.kind === 'AFTER_CLOSE')!.flagId;
  // 처리한 표시는 목록에 남되 openFlags에서는 빠진다
  await gate.resolveFlag({ eventId: EVENT, flagId: flagIds.duplicate, status: 'OK', note: '정상 확인', resolvedBy: MEMBER, nowMs: NOW - 500 });
  gate.seedBoothAuthorizations(EVENT, 2);

  // 다른 파트너 회차의 표시는 이 회차 목록에 섞이지 않는다
  const other = await gate.acceptScans({
    eventId: OTHER_EVENT,
    deviceId: D_OTHER,
    sessionId: SCAN_SESSION,
    scans: [scanOf(T_OTHER, OTHER_EVENT, '동문', NOW - 2_000), scanOf(T_OTHER, OTHER_EVENT, '동문', NOW - 1_900)],
    nowMs: NOW - 1_800,
  });
  flagIds.other = other.flags.find((f) => f.kind === 'DUPLICATE')!.flagId;

  svc = await createService({
    name: 'ticket-svc-partner-gate-http',
    module: AppModule.register({
      scanner: {
        store: devices,
        codes: new MemoryEnrollmentCodeStore(clock),
        replay: new MemoryDpopReplayStore(clock),
        gate,
        shift,
        policy: { get: async (eventId) => policy.get(eventId) },
        signedInDevices: {
          signedIn: async (deviceIds) => {
            if (isIdentityDown) throw new Error('identity-svc UNAVAILABLE');
            return new Set(deviceIds.filter((id) => id === D1));
          },
        },
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
    scanner: { devices, sessions: new NoScannerSessions(), replay: new MemoryDpopReplayStore(clock) },
  });
});

afterAll(async () => {
  await svc?.close().catch(() => {});
});

describe('파트너 현장 운영 현황 [FR-066/FR-067]', () => {
  test('① 200: 기기 준비·배치·동기화, 구역별 입장 수, 거부 사유, 이상 표시 수, 마감 상태를 계약대로 준다', async () => {
    const r = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/gate-status`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const body = JSON.parse(r.payload) as Record<string, unknown>;
    expect(body.devices).toEqual([
      {
        deviceId: D1,
        name: '동문-01',
        placement: { gateZone: '동문', mode: 'IN', version: 1 },
        ready: true,
        packageSeq: 12,
        lastSyncAt: new Date(NOW - 60_000).toISOString(),
        pendingUploads: 3,
        staffLoggedIn: true,
      },
      { deviceId: D2, name: '서문-01', placement: { gateZone: '서문', mode: 'IN', version: 1 }, ready: false, pendingUploads: 0, staffLoggedIn: false },
    ]);
    expect(body.entriesByZone).toEqual({ 동문: 4, 서문: 1 });
    expect(body.ticketsByZone).toEqual({ 동문: 5, 서문: 1 });
    expect(body.rejectsByReason).toEqual({ ALREADY_IN: 1 });
    expect(body.openFlags).toBe(2);
    expect(body.overrideCount).toBe(1);
    expect(body.boothCount).toBe(2);
    expect(body.entryClosedAt).toBe(new Date(CLOSED_AT).toISOString());
  });

  test('O-T61 로그인 여부를 identity-svc가 답하지 않으면 그 칸 없이 현황을 준다', async () => {
    isIdentityDown = true;
    const r = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/gate-status`);
    isIdentityDown = false;
    expect(r.statusCode).toBe(200);
    const { devices } = JSON.parse(r.payload) as { devices: Record<string, unknown>[] };
    expect(devices.map((d) => [d.name, 'staffLoggedIn' in d])).toEqual([['동문-01', false], ['서문-01', false]]);
  });

  test('AZ-T2 [ASVS v5.0.0-8.4.1] ② 다른 파트너 회차·없는 회차는 같은 404이고, 잘못된 회차 ID는 400이다', async () => {
    const other = await call(ADMIN, SESSION, `/v1/partner/events/${OTHER_EVENT}/gate-status`);
    expect(other.statusCode).toBe(404);
    expect(JSON.parse(other.payload)).toMatchObject({ type: 'https://peaket.example/problems/not-found' });
    const unknown = await call(ADMIN, SESSION, `/v1/partner/events/${UNKNOWN_EVENT}/gate-status`);
    expect(unknown.statusCode).toBe(404);
    // 다른 회차의 기기·집계가 새지 않는다
    expect(JSON.parse(unknown.payload)).not.toHaveProperty('devices');
    const otherFlags = await call(ADMIN, SESSION, `/v1/partner/events/${OTHER_EVENT}/flags`);
    expect(otherFlags.statusCode).toBe(404);
    const unknownFlags = await call(ADMIN, SESSION, `/v1/partner/events/${UNKNOWN_EVENT}/flags`);
    expect(unknownFlags.statusCode).toBe(404);
    const bad = await call(ADMIN, SESSION, '/v1/partner/events/not-a-uuid/gate-status');
    expect(bad.statusCode).toBe(400);
  });

  test('③ 이상 표시 목록: 최근 순·커서로 나누고 회차 밖 표시는 넣지 않는다', async () => {
    const first = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?limit=2`);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    const p1 = JSON.parse(first.payload) as { items: { flagId: string; kind: string; status: string; createdAt: string }[]; nextCursor: string | null };
    expect(p1.items.map((f) => f.flagId)).toEqual([flagIds.afterClose, flagIds.override]);
    expect(p1.items.map((f) => f.kind)).toEqual(['AFTER_CLOSE', 'OVERRIDE_REVIEW']);
    expect(p1.items.map((f) => f.createdAt)).toEqual([new Date(NOW - 1_000).toISOString(), new Date(NOW - 4_000).toISOString()]);
    expect(p1.nextCursor).not.toBeNull();

    const second = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`);
    expect(second.statusCode).toBe(200);
    const p2 = JSON.parse(second.payload) as { items: { flagId: string; status: string; seatLabel: string; gateZone: string; awareness: string; ticketId: string }[]; nextCursor: string | null };
    expect(p2.items.map((f) => f.flagId)).toEqual([flagIds.duplicate]);
    expect(p2.items[0]).toMatchObject({ status: 'OK', seatLabel: 'S구역 33번', gateZone: '동문', ticketId: T_DUPLICATE, awareness: 'CONCURRENT' });
    expect(p2.nextCursor).toBeNull();
    expect(JSON.stringify([...p1.items, ...p2.items])).not.toContain(flagIds.other);

    // limit은 1~100 밖이면 400이고, 모양이 틀린 커서도 400이다(guidelines §3)
    expect((await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?limit=0`)).statusCode).toBe(400);
    expect((await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?limit=101`)).statusCode).toBe(400);
    expect((await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?cursor=not-a-cursor`)).statusCode).toBe(400);
  });

  test('④ 이상 표시가 없으면 200과 빈 items·nextCursor null이다', async () => {
    const flags = await call(ADMIN, SESSION, `/v1/partner/events/${EMPTY_EVENT}/flags`);
    expect(flags.statusCode).toBe(200);
    expect(JSON.parse(flags.payload)).toEqual({ items: [], nextCursor: null });
    const status = await call(ADMIN, SESSION, `/v1/partner/events/${EMPTY_EVENT}/gate-status`);
    expect(status.statusCode).toBe(200);
    expect(JSON.parse(status.payload)).toEqual({
      // 이 회차에 배치하지 않은 이 파트너의 기기만 온다
      devices: [
        { deviceId: D1, name: '동문-01', ready: false, pendingUploads: 0, staffLoggedIn: true },
        { deviceId: D2, name: '서문-01', ready: false, pendingUploads: 0, staffLoggedIn: false },
      ],
      entriesByZone: {}, ticketsByZone: {}, rejectsByReason: {}, checksByReason: {},
      openFlags: 0, boothCount: 0, overrideCount: 0,
    });
  });

  test('⑤ partner_member는 읽고, 다른 역할·세션 테넌트 없음·끝난 세션은 막는다', async () => {
    expect((await call(MEMBER, 'member-session', `/v1/partner/events/${EVENT}/gate-status`)).statusCode).toBe(200);
    expect((await call(MEMBER, 'member-session', `/v1/partner/events/${EVENT}/flags`)).statusCode).toBe(200);
    expect((await call(ADMIN, 'operator-session', `/v1/partner/events/${EVENT}/gate-status`)).statusCode).toBe(403);
    expect((await call(ADMIN, 'no-tenant-session', `/v1/partner/events/${EVENT}/gate-status`)).statusCode).toBe(403);
    expect((await call(ADMIN, 'invalid-session', `/v1/partner/events/${EVENT}/gate-status`)).statusCode).toBe(401);
  });

  test('[ASVS v5.0.0-8.1.2] [ASVS v5.0.0-8.2.3] ⑥ 응답에 개인정보(계정·세션·메모·처리자)와 원문 IP를 싣지 않는다', async () => {
    const rawIp = '203.0.113.9';
    const status = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/gate-status`, { 'x-forwarded-for': rawIp, 'x-real-ip': rawIp });
    const flags = await call(ADMIN, SESSION, `/v1/partner/events/${EVENT}/flags?limit=100`, { 'x-forwarded-for': rawIp, 'x-real-ip': rawIp });
    expect(status.statusCode).toBe(200);
    expect(flags.statusCode).toBe(200);
    const payloads = [status.payload, flags.payload];
    for (const payload of payloads) {
      expect(payload).not.toContain(rawIp);
      for (const forbidden of ['staffAccountId', 'scannerSessionId', 'accountId', 'email', 'overrideNote', 'resolvedBy', 'note', 'ip']) {
        expect(payload, forbidden).not.toContain(forbidden);
      }
    }
    const statusBody = JSON.parse(status.payload) as { devices: Record<string, unknown>[] };
    // 기기 한 줄은 계약의 칸만 가진다
    const allowedDeviceKeys = ['deviceId', 'name', 'placement', 'ready', 'packageSeq', 'lastSyncAt', 'pendingUploads', 'staffLoggedIn'];
    for (const device of statusBody.devices) {
      for (const key of Object.keys(device)) expect(allowedDeviceKeys, key).toContain(key);
    }
    const flagsBody = JSON.parse(flags.payload) as { items: Record<string, unknown>[] };
    for (const flag of flagsBody.items) {
      expect(Object.keys(flag).sort()).toEqual(['awareness', 'createdAt', 'flagId', 'gateZone', 'kind', 'seatLabel', 'status', 'ticketId']);
    }
  });
});
