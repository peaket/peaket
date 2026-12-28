// gRPC GateStatusService의 받는 층(SCR-029 입장 탭, gate_status.proto 머리 주석).
// 진짜: 처리기, PartnerGate, 메모리 저장소(각 저장소 포트의 짝), proto 직렬화. 포트는 열지 않는다. 집계 SQL은 test-int가 본다.
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { beforeEach, expect, test } from 'vitest';
import { gateStatusHandlers, MemoryScannerDeviceStore, MemoryScannerGateStore, MemoryScannerShiftStore, PartnerGate, ticketGateStatusPackage } from '../src/modules/scanner/index.js';

const TOKEN = 'scr029-ticket-token';
const NOW = Date.parse('2026-12-29T01:00:00.000Z');
const id = (n: number) => `0194f329-0000-7000-8000-${String(n).padStart(12, '0')}`;
const EVENT = id(1);
const PROMOTER = id(2);
const STAFF = id(3);
const PLACED = id(4);
const SPARE = id(5);

type Message = Record<string, unknown>;
type Unary = (call: { request: Message; metadata: grpc.Metadata }, cb: (e: grpc.ServiceError | null, v?: Message) => void) => void;

let gate: PartnerGate;
beforeEach(async () => {
  const devices = new MemoryScannerDeviceStore();
  const store = new MemoryScannerGateStore();
  const shifts = new MemoryScannerShiftStore(store);
  await devices.register({ deviceId: PLACED, name: '동문-01', promoterId: PROMOTER, enrolledBy: STAFF, atMs: NOW - 86_400_000 });
  await devices.register({ deviceId: SPARE, name: '예비-01', promoterId: PROMOTER, enrolledBy: STAFF, atMs: NOW - 86_400_000 });
  await shifts.putPlacement({ eventId: EVENT, deviceId: PLACED, gateZone: '동문', mode: 'IN', setBy: STAFF, atMs: NOW - 86_400_000, expectedVersion: 0 });
  await shifts.reportReadiness({ eventId: EVENT, deviceId: PLACED, packageSeq: 12, clockOffsetMs: 0, pendingUploads: 3, reportedBy: STAFF, atMs: NOW - 60_000 });
  store.seedTicket({ ticketId: id(6), eventId: EVENT, accountId: STAFF, seatId: 'S-1', seatLabel: 'A-1', gateZone: '동문', status: 'ACTIVE' });
  store.seedEntryClose(EVENT, NOW - 1_000);
  gate = new PartnerGate({ gate: store, shifts, devices, clock: fakeClock({ now: NOW }) });
});

function read(eventId: string, o: { token?: string; caller?: string }): Promise<{ code?: number; body?: Message }> {
  const metadata = new grpc.Metadata();
  if (o.token) metadata.set('x-peaket-internal-grpc-token', o.token);
  if (o.caller) metadata.set('x-peaket-internal-grpc-caller', o.caller);
  const handler = gateStatusHandlers({ gate }, () => {}, { internalToken: TOKEN }).GetGateStatus as Unary;
  const method = ticketGateStatusPackage().GateStatusService.service.GetGateStatus!;
  return new Promise((resolve) =>
    handler({ request: { event_id: eventId }, metadata }, (e, v) => resolve(e ? { code: e.code } : { body: method.responseDeserialize(method.responseSerialize(v)) as Message })),
  );
}

test('SCR-029 입장 현황은 토큰을 가진 ops-svc만 읽고, 회차 ID가 UUID가 아니면 받지 않는다', async () => {
  expect(await read(EVENT, { caller: 'ops-svc' })).toEqual({ code: grpc.status.UNAUTHENTICATED });
  expect(await read(EVENT, { token: TOKEN, caller: 'core-svc' })).toEqual({ code: grpc.status.PERMISSION_DENIED });
  expect(await read(EVENT, { token: TOKEN })).toEqual({ code: grpc.status.PERMISSION_DENIED });
  expect(await read('x', { token: TOKEN, caller: 'ops-svc' })).toEqual({ code: grpc.status.INVALID_ARGUMENT });
});

test('SCR-029 판매자를 묻지 않고 배치한 기기와 집계를 계약 칸대로 주며, 배치하지 않은 기기와 스태프 계정은 싣지 않는다', async () => {
  const { body } = await read(EVENT, { token: TOKEN, caller: 'ops-svc' });
  expect(body).toEqual({
    devices: [{ device_id: PLACED, name: '동문-01', gate_zone: '동문', mode: 'IN', placement_version: 1, ready: true, package_seq: 12, last_sync_at_ms: NOW - 60_000, pending_uploads: 3 }],
    entries_by_zone: {},
    tickets_by_zone: { 동문: 1 },
    rejects_by_reason: {},
    checks_by_reason: {},
    open_flags: 0,
    booth_count: 0,
    override_count: 0,
    entry_closed_at_ms: NOW - 1_000,
  });
  expect(JSON.stringify(body)).not.toContain(STAFF);
});

test('SCR-029 배치도 기록도 없는 회차는 빈 현황이다', async () => {
  const { body } = await read(id(99), { token: TOKEN, caller: 'ops-svc' });
  expect(body).toMatchObject({ devices: [], entries_by_zone: {}, open_flags: 0, entry_closed_at_ms: 0 });
});
