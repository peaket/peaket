// 현장 관리 기기 탭의 서버 몫(O-T54 SW-11): 배치 없는 같은 파트너 기기를 더한다. 파트너 콘솔도 배치를 바꾸므로 같은 기기를 받는다(ADR-0536).
// 정본: docs/review/plans/FIX-scanner-web-2026-12-23.md §2, openapi GateStatus. PostgreSQL은 test-int/scanner-web-fix.int.test.ts.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryEntryCloseStore } from '../src/modules/scanner/adapters/memory-entry-close-store.js';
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
  const queueReports = new MemoryEntryCloseStore({ shifts });
  return { devices, gate, shifts, queueReports, booth: new MemoryBoothStore({ deviceKeys: new MemoryDeviceKeyStore(), devices, shift: shifts, gate, queueReports }) };
}

const shared = memoryWorld();
gateDevicesContract('메모리', () => shared);

test('O-T54 SW-11 ④ 파트너 콘솔의 현장 현황(gate-status)에도 배치 없는 기기가 placement 없이 뒤에 온다. 다른 파트너와 폐기한 기기는 오지 않는다', async () => {
  const w = memoryWorld();
  const [eventId, partner, placed] = [randomUUID(), randomUUID(), randomUUID()];
  const NOW = Date.parse('2026-12-23T10:00:00.000Z');
  await w.devices.register({ deviceId: placed, name: '동문-01', promoterId: partner, enrolledBy: partner, atMs: NOW });
  await w.devices.register({ deviceId: randomUUID(), name: '예비-01', promoterId: partner, enrolledBy: partner, atMs: NOW });
  await w.devices.register({ deviceId: randomUUID(), name: '남의-01', promoterId: randomUUID(), enrolledBy: partner, atMs: NOW });
  const revoked = randomUUID();
  await w.devices.register({ deviceId: revoked, name: '폐기-01', promoterId: partner, enrolledBy: partner, atMs: NOW });
  await w.devices.revoke({ deviceId: revoked, reason: '분실', atMs: NOW });
  await w.shifts.putPlacement({ eventId, deviceId: placed, gateZone: '동문', mode: 'IN', setBy: partner, atMs: NOW, expectedVersion: 0 });
  const partnerGate = new PartnerGate({
    gate: w.gate,
    shifts: w.shifts,
    devices: w.devices,
    clock: fakeClock({ now: NOW }),
    policy: { get: async () => ({ promoterId: partner, reentryAllowed: false }) },
  });
  const { devices } = await partnerGate.status({ eventIdRaw: eventId, tenantId: partner });
  expect(devices.map((d) => [d.name, d.placement?.gateZone])).toEqual([
    ['동문-01', '동문'],
    ['예비-01', undefined],
  ]);
});
