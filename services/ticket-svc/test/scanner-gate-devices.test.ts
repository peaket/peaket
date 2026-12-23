// 현장 관리 기기 탭의 서버 몫(O-T54 SW-11): 배치 없는 같은 파트너 기기를 더하되 파트너 콘솔 경로는 그대로다.
// 정본: docs/review/plans/FIX-scanner-web-2026-12-23.md §2, openapi GateStatus. PostgreSQL은 test-int/scanner-web-fix.int.test.ts.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { MemoryScannerShiftStore } from '../src/modules/scanner/adapters/memory-scanner-shift-store.js';
import { PartnerGate } from '../src/modules/scanner/application/partner-gate.js';
import { MemoryBoothStore } from '../src/modules/ticket/adapters/memory-booth-store.js';
import { MemoryDeviceKeyStore } from '../src/modules/ticket/adapters/memory-device-key-store.js';
import { gateDevicesContract } from './scanner-gate-devices-contract.js';

function memoryWorld() {
  const devices = new MemoryScannerDeviceStore();
  const gate = new MemoryScannerGateStore();
  const shifts = new MemoryScannerShiftStore(gate);
  return { devices, gate, shifts, booth: new MemoryBoothStore({ deviceKeys: new MemoryDeviceKeyStore(), devices, shift: shifts, gate }) };
}

const shared = memoryWorld();
gateDevicesContract('메모리', () => shared);

test('O-T54 SW-11 ④ 파트너 콘솔의 현장 현황(gate-status)에는 배치 없는 기기를 더하지 않는다', async () => {
  const w = memoryWorld();
  const [eventId, partner, placed] = [randomUUID(), randomUUID(), randomUUID()];
  const NOW = Date.parse('2026-12-23T10:00:00.000Z');
  await w.devices.register({ deviceId: placed, name: '동문-01', promoterId: partner, enrolledBy: partner, atMs: NOW });
  await w.devices.register({ deviceId: randomUUID(), name: '예비-01', promoterId: partner, enrolledBy: partner, atMs: NOW });
  await w.shifts.putPlacement({ eventId, deviceId: placed, gateZone: '동문', mode: 'IN', setBy: partner, atMs: NOW, expectedVersion: 0 });
  const partnerGate = new PartnerGate({
    gate: w.gate,
    shifts: w.shifts,
    devices: w.devices,
    clock: fakeClock({ now: NOW }),
    policy: { get: async () => ({ promoterId: partner, reentryAllowed: false }) },
  });
  expect((await partnerGate.status({ eventIdRaw: eventId, tenantId: partner })).devices.map((d) => d.name)).toEqual(['동문-01']);
});
