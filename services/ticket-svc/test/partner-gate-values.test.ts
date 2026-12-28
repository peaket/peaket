// SCR-037 현장 운영 값이 근무 중에 살아 있는가(FR-066, offline-gate §7.2·§7.3, d5 §6.11).
// 준비 보고는 근무를 시작할 때 한 번뿐이라, 그 값만 보이면 멀쩡히 도는 스캐너가 2분 뒤부터 '동기화 지연'이 된다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryEntryCloseStore } from '../src/modules/scanner/adapters/memory-entry-close-store.js';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { MemoryScannerShiftStore } from '../src/modules/scanner/adapters/memory-scanner-shift-store.js';
import { PartnerGate } from '../src/modules/scanner/application/partner-gate.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';

const NOW = Date.parse('2026-12-31T10:00:00.000Z');
const PROMOTER = '0190f3a1-7c2e-7a00-8000-00000000c001';
const STAFF = '0190f3a1-7c2e-7a00-8000-00000000c002';
const SESSION = '0190f3a1-7c2e-7a00-8000-00000000c003';
const EVENT = '0190f3a1-7c2e-7a00-8000-00000000c010';
const DEVICE = '0190f3a1-7c2e-7a00-8000-00000000c020';
const TICKET = '0190f3a1-7c2e-7a00-8000-00000000c030';
const MIN = 60_000;

let devices: MemoryScannerDeviceStore;
let gate: MemoryScannerGateStore;
let shifts: MemoryScannerShiftStore;
let entryClose: MemoryEntryCloseStore;
let partnerGate: PartnerGate;

beforeEach(async () => {
  devices = new MemoryScannerDeviceStore();
  gate = new MemoryScannerGateStore();
  shifts = new MemoryScannerShiftStore(gate);
  entryClose = new MemoryEntryCloseStore({ shifts });
  partnerGate = new PartnerGate({ devices, gate, shifts, queueReports: entryClose, clock: fakeClock({ now: NOW }), policy: { get: async () => ({ promoterId: PROMOTER, reentryAllowed: true }) } });
  await devices.register({ deviceId: DEVICE, name: '동문-01', promoterId: PROMOTER, enrolledBy: STAFF, atMs: NOW - 600 * MIN });
  await shifts.putPlacement({ eventId: EVENT, deviceId: DEVICE, gateZone: '동문', mode: 'IN', setBy: STAFF, atMs: NOW - 500 * MIN, expectedVersion: 0 });
});

const ready = (atMs: number, pendingUploads: number) => shifts.reportReadiness({ eventId: EVENT, deviceId: DEVICE, packageSeq: 3, clockOffsetMs: 0, pendingUploads, reportedBy: STAFF, atMs });
const status = () => partnerGate.status({ eventIdRaw: EVENT, tenantId: PROMOTER });

describe('현장 운영 현황의 기기 값 [SCR-037]', () => {
  test('마지막 동기화는 준비 보고 뒤에 받은 변경분의 시각이다', async () => {
    await ready(NOW - 60 * MIN, 0);
    await devices.touchChanges(DEVICE, NOW - 20_000);
    expect((await status()).devices[0]).toMatchObject({ ready: true, lastSyncAt: '2026-12-31T09:59:40.000Z' });
  });

  test('준비를 보고하지 않은 기기에는 다른 회차에서 받은 변경분의 시각을 싣지 않는다', async () => {
    await devices.touchChanges(DEVICE, NOW - 20_000);
    expect((await status()).devices).toEqual([{ deviceId: DEVICE, name: '동문-01', placement: { gateZone: '동문', mode: 'IN', version: 1 }, ready: false, pendingUploads: 0 }]);
  });

  test('업로드 대기는 준비 보고와 큐 비움 보고 가운데 나중 것이다', async () => {
    await entryClose.putQueueReport({ eventId: EVENT, deviceId: DEVICE, pendingUploads: 0, nowMs: NOW - 90 * MIN });
    await ready(NOW - 60 * MIN, 3);
    expect((await status()).devices[0]?.pendingUploads).toBe(3);
    await entryClose.putQueueReport({ eventId: EVENT, deviceId: DEVICE, pendingUploads: 0, nowMs: NOW - 5 * MIN });
    expect((await status()).devices[0]?.pendingUploads).toBe(0);
  });
});

describe('현장 운영 현황의 건수 [SCR-037]', () => {
  let deviceSeq = 0;
  const scan = async (direction: 'IN' | 'OUT', atMs: number) => {
    const input: ScanEventInput = { id: randomUUID(), eventId: EVENT, ticketId: TICKET, scannerSessionId: SESSION, direction, method: 'QR', result: 'PASS', gateZone: '동문', scannedAtDevice: new Date(atMs).toISOString(), knownSeq: 0, deviceSeq: ++deviceSeq };
    await gate.acceptScans({ eventId: EVENT, deviceId: DEVICE, sessionId: SESSION, reentryAllowed: true, scans: [input], nowMs: atMs });
  };

  test('나갔다 다시 들어온 사람은 한 번만 세고, 퇴장 기록 없이 또 들어오면 확인 필요로 센다', async () => {
    gate.seedTicket({ ticketId: TICKET, eventId: EVENT, seatId: 'A-1', seatLabel: 'A구역 1번', gateZone: '동문', status: 'ACTIVE' });
    await scan('IN', NOW - 30 * MIN);
    await scan('OUT', NOW - 20 * MIN);
    await scan('IN', NOW - 10 * MIN);
    await scan('IN', NOW - 5 * MIN);
    const s = await status();
    expect(s.entriesByZone).toEqual({ 동문: 1 });
    expect(s.checksByReason).toEqual({ NO_EXIT_RECORD: 1 });
    expect(s.rejectsByReason).toEqual({});
    expect(s.openFlags).toBe(1);
  });
});
