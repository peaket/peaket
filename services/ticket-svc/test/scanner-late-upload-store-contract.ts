// 재입장 허용 회차에서 늦게 올라온 기록의 '퇴장 기록 없음' 판정 계약(docs/features/offline-gate.md §7.1 둘째 줄, FIX-late-upload-reentry-2026-12-24).
// 같은 묶음을 메모리 저장소(scanner-late-upload.test.ts)와 실제 PostgreSQL 저장소(test-int/late-upload-reentry.int.test.ts)에 돌린다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { CONTRACT_NOW, type OverrideStoreWorld } from './scanner-override-store-contract.js';

const MIN = 60_000;
type Mode = 'IN' | 'OUT';

/** 배열의 모든 차례 */
const permutations = <T>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));
/** 길이 n의 모든 IN·OUT 나열 */
const directions = (n: number): Mode[][] => (n === 0 ? [[]] : directions(n - 1).flatMap((d) => [[...d, 'IN'], [...d, 'OUT']] as Mode[][]));

/** @param longest 모든 나열 × 모든 올림 차례로 볼 가장 긴 기록 수(실제 DB는 짧게) */
export function lateUploadStoreContract(name: string, longest: number, world: () => OverrideStoreWorld): void {
  describe(`재입장 허용 회차의 늦은 업로드(${name})`, () => {
    let deviceSeq = 0;
    const sessionId = randomUUID();

    async function scene() {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      /** 문 열린 뒤 minute분에 찍은 기록 */
      const at = (minute: number, direction: Mode, over: Partial<ScanEventInput> = {}): ScanEventInput => ({
        id: randomUUID(),
        eventId,
        ticketId,
        scannerSessionId: sessionId,
        direction,
        method: 'QR',
        result: 'PASS',
        gateZone: '동문',
        scannedAtDevice: new Date(CONTRACT_NOW + minute * MIN).toISOString(),
        knownSeq: 0,
        deviceSeq: ++deviceSeq,
        ...over,
      });
      const upload = async (...scans: ScanEventInput[]) =>
        (
          await world().store.acceptScans({
            eventId,
            deviceId: world().deviceId,
            placements: [{ gateZone: '동문', mode: scans[0]!.direction }],
            reentryAllowed: true,
            sessionId,
            scans,
            nowMs: CONTRACT_NOW + 60 * MIN,
          })
        ).flags;
      return { at, upload };
    }
    const kinds = (flags: readonly { kind: string }[]) => flags.map((f) => f.kind);

    test(`O-T18 GAT-060 IN(1) → OUT(3) → 늦은 IN(2)에 '퇴장 기록 없음'을 붙인다(${name})`, async () => {
      const s = await scene();
      const middle = s.at(2, 'IN');
      expect(await s.upload(s.at(1, 'IN'))).toEqual([]);
      expect(await s.upload(s.at(3, 'OUT'))).toEqual([]);
      expect(kinds(await s.upload(middle))).toEqual(['NO_EXIT']);
      expect(await world().saved(middle.id)).toEqual({ result: 'CHECK', reason: 'NO_EXIT_RECORD', flag: 'NO_EXIT' });
    });

    test(`O-T18 GAT-060 더 이른 IN이 늦게 올라오면 먼저 통과로 받은 뒤 IN에 표시를 옮겨 붙인다(${name})`, async () => {
      const s = await scene();
      const [first, second] = [s.at(1, 'IN'), s.at(2, 'IN')];
      expect(await s.upload(second)).toEqual([]);
      expect(await s.upload(first)).toMatchObject([{ kind: 'NO_EXIT', awareness: 'CONCURRENT' }]);
      expect(await world().saved(first.id)).toMatchObject({ result: 'PASS', flag: 'NONE' });
      expect(await world().saved(second.id)).toEqual({ result: 'CHECK', reason: 'NO_EXIT_RECORD', flag: 'NO_EXIT' });
    });

    test(`O-T18 GAT-060 같은 기록을 다시 올려도 표시가 늘지 않는다(${name})`, async () => {
      const s = await scene();
      const [first, second, third] = [s.at(1, 'IN'), s.at(2, 'IN'), s.at(3, 'OUT')];
      await s.upload(second);
      await s.upload(third);
      expect(kinds(await s.upload(first))).toEqual(['NO_EXIT']);
      for (const again of [first, second, third]) expect(await s.upload(again)).toEqual([]);
      const flags = await world().store.changes({ eventId: first.eventId, after: 0, limit: 100, nowMs: CONTRACT_NOW });
      expect(flags.changes.filter((c) => c.kind === 'FLAG')).toHaveLength(1);
    });

    test(`O-T18 GAT-060 출구 기록이 입구 기록보다 먼저 올라온 정상 관객에게는 표시가 없다(${name})`, async () => {
      const s = await scene();
      expect(await s.upload(s.at(2, 'OUT'))).toEqual([]);
      expect(await s.upload(s.at(3, 'IN'))).toEqual([]);
      expect(await s.upload(s.at(1, 'IN'))).toEqual([]);
    });

    test(`O-T54 GAT-060 책임자 예외 통과는 '퇴장 기록 없음'으로 바꾸지 않고, 그 바로 뒤의 QR 입장에는 표시를 붙인다(${name})`, async () => {
      const s = await scene();
      const override = s.at(2, 'IN', { method: 'OVERRIDE', reason: 'OVERRIDE_PHONE_DEAD' });
      const qr = s.at(3, 'IN');
      await s.upload(qr);
      expect(kinds(await s.upload(override)).sort()).toEqual(['NO_EXIT', 'OVERRIDE_REVIEW']);
      expect(kinds(await s.upload(s.at(1, 'IN')))).toEqual([]);
      expect(await world().saved(override.id)).toMatchObject({ result: 'PASS', flag: 'OVERRIDE_REVIEW' });
      expect(await world().saved(qr.id)).toMatchObject({ result: 'CHECK', flag: 'NO_EXIT' });
    });

    test(`O-T18 GAT-060 기록 ${longest}개까지 어떤 차례로 올려도, 찍은 순서로 IN 바로 뒤의 IN에는 표시가 꼭 하나 붙는다(${name})`, async () => {
      for (let n = 2; n <= longest; n += 1) {
        for (const dirs of directions(n)) {
          const mustFlag = dirs.flatMap((d, i) => (d === 'IN' && dirs[i - 1] === 'IN' ? [i] : []));
          for (const order of permutations(dirs.map((_, i) => i))) {
            const s = await scene();
            const scans = dirs.map((d, i) => s.at(i + 1, d));
            let flags = 0;
            for (const i of order) flags += (await s.upload(scans[i]!)).length;
            const flagged = [];
            for (const [i, scan] of scans.entries()) if ((await world().saved(scan.id))!.flag === 'NO_EXIT') flagged.push(i);
            const what = `찍은 순서 ${dirs.join('-')}, 올린 차례 ${order.map((i) => i + 1).join('-')}`;
            expect(flagged, what).toEqual(expect.arrayContaining(mustFlag));
            expect(flags, what).toBe(flagged.length);
          }
        }
      }
    }, 120_000);
  });
}
