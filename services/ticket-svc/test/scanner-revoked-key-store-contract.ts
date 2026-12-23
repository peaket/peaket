// 폐기된 키로 찍은 기록의 판정(offline-gate §5·§7.1, O-T7, GAT-060). 메모리와 PostgreSQL 저장소가 같은 시험을 통과한다.
// 양도가 끝났는데 그 사실을 아직 받지 못한 오프라인 스캐너가 옛 QR을 들여보내면, 그 사람은 실제로 안에 있다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ScannerGateStore } from '../src/modules/scanner/domain/ports.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';

export interface RevokedKeyStage {
  readonly store: Pick<ScannerGateStore, 'acceptScans'>;
  readonly eventId: string;
  readonly ticketId: string;
  /** revokedAtMs에 폐기된 옛 키와 지금 유효한 새 키 */
  readonly oldKey: string;
  readonly newKey: string;
  readonly revokedAtMs: number;
  /** 찍은 차례의 [result, reason] */
  verdicts(): Promise<(readonly [string, string | null])[]>;
}

export function revokedKeyStoreContract(name: string, stage: () => Promise<RevokedKeyStage>): void {
  const MIN = 60_000;
  const session = randomUUID();
  const upload = async (s: RevokedKeyStage, keyId: string, atMs: number, over: Partial<ScanEventInput> = {}, reentryAllowed = false) => {
    const scan: ScanEventInput = {
      id: randomUUID(),
      eventId: s.eventId,
      ticketId: s.ticketId,
      scannerSessionId: session,
      direction: 'IN',
      method: 'QR',
      result: 'PASS',
      gateZone: '',
      scannedAtDevice: new Date(atMs).toISOString(),
      knownSeq: 0,
      deviceSeq: 1,
      keyId,
      ...over,
    };
    const r = await s.store.acceptScans({ eventId: s.eventId, deviceId: randomUUID(), sessionId: session, scans: [scan], nowMs: s.revokedAtMs + 60 * MIN, reentryAllowed });
    return r.flags.map((f) => f.kind);
  };

  describe(`폐기된 키의 기록(${name})`, () => {
    test('O-T7 폐기 뒤 통과한 옛 QR은 입장으로 세고 표시하며, 새 보유자까지 들어오면 중복 입장이 드러난다', async () => {
      const s = await stage();
      expect(await upload(s, s.oldKey, s.revokedAtMs + MIN)).toEqual(['STALE_VERSION']);
      expect(await upload(s, s.newKey, s.revokedAtMs + 2 * MIN)).toEqual(['DUPLICATE']);
      expect(await s.verdicts()).toEqual([['PASS', null], ['REJECT', 'ALREADY_IN']]);
    });

    test('O-T7 새 보유자의 기록이 먼저 올라와도 두 사람이 들어간 것이 드러난다', async () => {
      const s = await stage();
      expect(await upload(s, s.newKey, s.revokedAtMs + 2 * MIN)).toEqual([]);
      expect(await upload(s, s.oldKey, s.revokedAtMs + MIN)).toEqual(['STALE_VERSION', 'DUPLICATE']);
      expect(await s.verdicts()).toEqual([['PASS', null], ['REJECT', 'ALREADY_IN']]);
    });

    test('O-T7 재입장 허용 회차에서도 두 사람의 입장이 이어지면 퇴장 기록 없음이 드러난다', async () => {
      const s = await stage();
      expect(await upload(s, s.oldKey, s.revokedAtMs + MIN, {}, true)).toEqual(['STALE_VERSION']);
      expect(await upload(s, s.newKey, s.revokedAtMs + 2 * MIN, {}, true)).toEqual(['NO_EXIT']);
    });

    test('O-T7 폐기되기 전에 찍은 기록은 늦게 올라와도 정상 입장이고, 폐기된 그 순간부터 표시한다', async () => {
      const before = await stage();
      expect(await upload(before, before.oldKey, before.revokedAtMs - 1)).toEqual([]);
      expect(await before.verdicts()).toEqual([['PASS', null]]);
      const at = await stage();
      expect(await upload(at, at.oldKey, at.revokedAtMs)).toEqual(['STALE_VERSION']);
    });

    test('O-T7 스캐너가 이미 거절한 옛 QR은 들어가지 않은 것이라 거절로 남고 표시하지 않는다', async () => {
      const s = await stage();
      expect(await upload(s, s.oldKey, s.revokedAtMs + MIN, { result: 'REJECT', reason: 'KEY_REVOKED' })).toEqual([]);
      expect(await s.verdicts()).toEqual([['REJECT', 'KEY_REVOKED']]);
    });
  });
}
