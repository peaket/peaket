// 현장 관리 기기 목록의 계약(O-T54 SW-11, 계획 FIX-scanner-web-2026-12-23 §2 'GateStatus.devices').
// 메모리(단위, scanner-gate-devices.test.ts)와 PostgreSQL(통합, scanner-web-fix.int.test.ts)에 같은 묶음을 돌린다. 시험 파일이 아니다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ScannerDeviceStore, ScannerShiftStore } from '../src/modules/scanner/domain/ports.js';
import type { BoothStore } from '../src/modules/ticket/domain/ports.js';

export interface GateDevicesWorld {
  devices: ScannerDeviceStore;
  shifts: ScannerShiftStore;
  booth: Pick<BoothStore, 'gateStatus'>;
}

const AT = Date.parse('2026-12-23T10:00:00.000Z');

export function gateDevicesContract(name: string, world: () => GateDevicesWorld): void {
  describe(`O-T54 SW-11 현장 관리 기기 목록(${name})`, () => {
    const setBy = randomUUID();

    async function register(promoterId: string, deviceName: string, deviceId: string = randomUUID()): Promise<string> {
      await world().devices.register({ deviceId, name: deviceName, promoterId, enrolledBy: setBy, atMs: AT });
      return deviceId;
    }
    const place = (eventId: string, deviceId: string, gateZone: string) =>
      world().shifts.putPlacement({ eventId, deviceId, gateZone, mode: 'IN', setBy, atMs: AT, expectedVersion: 0 });

    test(`O-T54 SW-11 ① 그 회차에 배치가 없는 같은 파트너의 ACTIVE 기기를 placement 없이 더한다(${name})`, async () => {
      const [eventId, partner] = [randomUUID(), randomUUID()];
      const mine = await register(partner, '동문-01');
      await place(eventId, mine, '동문');
      const spare = await register(partner, '예비-01');
      const elsewhere = await register(partner, '예비-02');
      await place(randomUUID(), elsewhere, '서문');
      const { devices } = await world().booth.gateStatus({ eventId, deviceId: mine });
      expect(devices.map((d) => d.deviceId)).toEqual([mine, spare, elsewhere]);
      // 판은 앱이 배치를 바꿀 때 If-Match에 쓴다
      expect(devices[0]).toMatchObject({ name: '동문-01', placement: { gateZone: '동문', mode: 'IN', version: 1 } });
      // toStrictEqual이라 placement 칸이 undefined로 남아도 떨어진다
      expect(devices.slice(1)).toStrictEqual([
        { deviceId: spare, name: '예비-01', ready: false, pendingUploads: 0 },
        { deviceId: elsewhere, name: '예비-02', ready: false, pendingUploads: 0 },
      ]);
    });

    test(`O-T54 SW-11 ② 다른 파트너의 기기와 폐기한 기기는 더하지 않는다(${name})`, async () => {
      const [eventId, partner] = [randomUUID(), randomUUID()];
      const mine = await register(partner, '동문-01');
      await place(eventId, mine, '동문');
      const spare = await register(partner, '예비-01');
      const revoked = await register(partner, '예비-02');
      await world().devices.revoke({ deviceId: revoked, reason: '분실', atMs: AT });
      await register(randomUUID(), '예비-03');
      const { devices } = await world().booth.gateStatus({ eventId, deviceId: mine });
      expect(devices.map((d) => d.deviceId)).toEqual([mine, spare]);
    });

    test(`O-T54 SW-11 ③ 배치한 기기가 앞이고 그 안에서 이름 차례다(${name})`, async () => {
      const [eventId, partner] = [randomUUID(), randomUUID()];
      // 기기 ID·등록·배치 차례를 모두 이름 차례와 거꾸로 두어, 그 차례로 늘어놓은 구현이 통과하지 않게 한다
      const ids = Array.from({ length: 4 }, () => randomUUID()).sort() as [string, string, string, string];
      await register(partner, 'GATE-12', ids[0]);
      await register(partner, 'GATE-11', ids[1]);
      await register(partner, 'GATE-02', ids[2]);
      await register(partner, 'GATE-01', ids[3]);
      await place(eventId, ids[0], '동문');
      await place(eventId, ids[1], '서문');
      const { devices } = await world().booth.gateStatus({ eventId, deviceId: ids[0] });
      expect(devices.map((d) => [d.name, d.placement !== undefined])).toEqual([
        ['GATE-11', true],
        ['GATE-12', true],
        ['GATE-01', false],
        ['GATE-02', false],
      ]);
    });
  });
}
