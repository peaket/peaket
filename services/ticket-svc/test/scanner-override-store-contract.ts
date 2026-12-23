// 예외 통과의 저장소 판정 계약(O-T54 SW-10, docs/features/offline-gate.md §7.1 '책임자 예외 통과', ADR-0521 결정 3).
// 같은 묶음을 메모리 저장소(단위, scanner-override-authority.test.ts)와 실제 PostgreSQL 저장소(통합, scanner-web-fix.int.test.ts)에 돌린다.
// 시험 파일이 아니라 두 시험 파일이 부르는 모듈이다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ScannerGateStore } from '../src/modules/scanner/domain/ports.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';

export const CONTRACT_NOW = Date.parse('2026-12-23T10:00:00.000Z');
const MIN = 60_000;

export interface OverrideStoreWorld {
  store: ScannerGateStore;
  /** 원장에 있는 기기 */
  deviceId: string;
  /** 티켓 하나. cancelledAtMs를 주면 취소 접수된(REFUNDED) 티켓이다 */
  ticket(i: { eventId: string; gateZone: string; cancelledAtMs?: number }): Promise<string>;
  /** 저장된 판정 */
  saved(scanId: string): Promise<{ result: string; reason: string | null; flag: string } | undefined>;
}

type Mode = 'IN' | 'OUT';

export function overrideStoreContract(name: string, world: () => OverrideStoreWorld): void {
  describe(`O-T54 SW-10 예외 통과 저장소 판정(${name})`, () => {
    let deviceSeq = 0;
    const sessionId = randomUUID();
    const accountId = randomUUID();

    const scanOf = (eventId: string, ticketId: string, over: Partial<ScanEventInput> = {}): ScanEventInput => ({
      id: randomUUID(),
      eventId,
      ticketId,
      scannerSessionId: sessionId,
      direction: 'IN',
      method: 'QR',
      result: 'PASS',
      gateZone: '동문',
      scannedAtDevice: new Date(CONTRACT_NOW).toISOString(),
      knownSeq: 0,
      deviceSeq: ++deviceSeq,
      ...over,
    });
    const overrideOf = (eventId: string, ticketId: string, over: Partial<ScanEventInput> = {}): ScanEventInput =>
      scanOf(eventId, ticketId, { method: 'OVERRIDE', reason: 'OVERRIDE_PHONE_DEAD', ...over });

    /** 동문에 배치한 기기가 올린다. 기록 시각은 모두 세션 유효 창 안이다 */
    const accept = (eventId: string, scans: ScanEventInput[], o: { mode?: Mode; reentryAllowed?: boolean } = {}) =>
      world().store.acceptScans({
        eventId,
        deviceId: world().deviceId,
        placement: { gateZone: '동문', mode: o.mode ?? 'IN' },
        reentryAllowed: o.reentryAllowed ?? false,
        sessions: { [sessionId]: { accountId, validFromMs: CONTRACT_NOW - 60 * MIN, validUntilMs: CONTRACT_NOW + 60 * MIN } },
        scans,
        nowMs: CONTRACT_NOW,
      });
    const passed = { result: 'PASS', reason: 'OVERRIDE_PHONE_DEAD', flag: 'OVERRIDE_REVIEW' };
    const kindsOf = (r: { flags: { kind: string }[] }) => r.flags.map((f) => f.kind).sort();

    test(`O-T54 SW-10 ① 다른 구역 티켓의 예외 통과도 PASS와 보낸 사유로 남고 표시는 OVERRIDE_REVIEW뿐이며 입장 상태가 바뀐다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '서문' });
      const s = overrideOf(eventId, ticketId);
      const r = await accept(eventId, [s]);
      expect(r.acceptedIds).toEqual([s.id]);
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
      const page = await world().store.changes({ eventId, after: 0, limit: 100, nowMs: CONTRACT_NOW });
      expect(page.changes.filter((c) => c.kind === 'SCAN_STATE').map((c) => c.payload.ticketId)).toEqual([ticketId]);
    });

    test(`O-T54 SW-10 ② 퇴장 모드로 배치한 기기의 입장 예외 통과도 PASS다(${name})`, async () => {
      const eventId = randomUUID();
      const s = overrideOf(eventId, await world().ticket({ eventId, gateZone: '동문' }));
      const r = await accept(eventId, [s], { mode: 'OUT' });
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
    });

    test(`O-T54 SW-10 ③ 재입장 불허 회차에서 이미 입장한 티켓의 예외 통과도 PASS이고 DUPLICATE가 없다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      const first = scanOf(eventId, ticketId, { scannedAtDevice: new Date(CONTRACT_NOW - 10 * MIN).toISOString() });
      expect((await accept(eventId, [first])).flags).toEqual([]);
      const s = overrideOf(eventId, ticketId);
      const r = await accept(eventId, [s]);
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
      expect(await world().saved(first.id)).toMatchObject({ result: 'PASS', flag: 'NONE' });
    });

    test(`O-T54 SW-10 ④ 재입장 허용 회차에서 퇴장 기록이 없어도 예외 통과는 PASS이고 NO_EXIT가 없다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      const first = scanOf(eventId, ticketId, { scannedAtDevice: new Date(CONTRACT_NOW - 10 * MIN).toISOString() });
      expect((await accept(eventId, [first], { reentryAllowed: true })).flags).toEqual([]);
      const s = overrideOf(eventId, ticketId);
      const r = await accept(eventId, [s], { reentryAllowed: true });
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
    });

    test(`O-T54 SW-10 ⑤ 모르는 기기 키를 적은 예외 통과도 거부로 바뀌지 않는다(${name})`, async () => {
      const eventId = randomUUID();
      const s = overrideOf(eventId, await world().ticket({ eventId, gateZone: '동문' }), { reason: 'OVERRIDE_KEY_UNKNOWN', keyId: Buffer.alloc(8, 7).toString('base64url') });
      const r = await accept(eventId, [s]);
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual({ result: 'PASS', reason: 'OVERRIDE_KEY_UNKNOWN', flag: 'OVERRIDE_REVIEW' });
    });

    test(`O-T54 SW-10 ⑥ 취소된 티켓의 예외 통과는 REJECT이고 AFTER_CANCEL과 OVERRIDE_REVIEW를 단다(${name})`, async () => {
      const eventId = randomUUID();
      const s = overrideOf(eventId, await world().ticket({ eventId, gateZone: '동문', cancelledAtMs: CONTRACT_NOW - MIN }));
      const r = await accept(eventId, [s]);
      expect(r.acceptedIds).toEqual([s.id]);
      expect(kindsOf(r)).toEqual(['AFTER_CANCEL', 'OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toMatchObject({ result: 'REJECT', reason: 'TICKET_CANCELLED' });
    });

    test(`O-T54 SW-10 ⑦ 취소 접수보다 이른 예외 통과는 다른 구역이어도 PASS다(${name})`, async () => {
      const eventId = randomUUID();
      const s = overrideOf(eventId, await world().ticket({ eventId, gateZone: '서문', cancelledAtMs: CONTRACT_NOW + MIN }));
      const r = await accept(eventId, [s]);
      expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
    });

    test(`O-T54 SW-10 ⑧ 더 이른 QR 입장이 늦게 올라와도 저장한 예외 통과를 거부로 내리지 않는다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      const s = overrideOf(eventId, ticketId);
      await accept(eventId, [s]);
      const late = scanOf(eventId, ticketId, { scannedAtDevice: new Date(CONTRACT_NOW - 10 * MIN).toISOString() });
      expect((await accept(eventId, [late])).flags).toEqual([]);
      expect(await world().saved(late.id)).toMatchObject({ result: 'PASS' });
      expect(await world().saved(s.id)).toEqual(passed);
    });

    test(`O-T54 SW-10 ⑨ 예외 통과 뒤의 보통 QR 입장은 지금처럼 ALREADY_IN·DUPLICATE다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      await accept(eventId, [overrideOf(eventId, ticketId, { scannedAtDevice: new Date(CONTRACT_NOW - 10 * MIN).toISOString() })]);
      const qr = scanOf(eventId, ticketId);
      expect(kindsOf(await accept(eventId, [qr]))).toEqual(['DUPLICATE']);
      expect(await world().saved(qr.id)).toMatchObject({ result: 'REJECT', reason: 'ALREADY_IN' });
    });

    test(`O-T54 SW-10 ⑩ 다른 회차 티켓의 예외 통과는 UNKNOWN_TICKET으로 거부한다(${name})`, async () => {
      const eventId = randomUUID();
      const s = overrideOf(eventId, await world().ticket({ eventId: randomUUID(), gateZone: '동문' }));
      await accept(eventId, [s]);
      expect(await world().saved(s.id)).toMatchObject({ result: 'REJECT', reason: 'UNKNOWN_TICKET' });
    });

    for (const [n, mode, what] of [
      ['⑪', 'OUT', '퇴장 모드 기기에서'],
      ['⑫', 'IN', '입장 모드 기기에서'],
    ] as const) {
      test(`O-T54 SW-10 ${n} ${what} 입장 기록이 없는 티켓의 퇴장 예외 통과도 PASS와 보낸 사유로 남는다(${name})`, async () => {
        const eventId = randomUUID();
        const s = overrideOf(eventId, await world().ticket({ eventId, gateZone: '동문' }), { direction: 'OUT' });
        const r = await accept(eventId, [s], { mode, reentryAllowed: true });
        expect(kindsOf(r)).toEqual(['OVERRIDE_REVIEW']);
        expect(await world().saved(s.id)).toEqual(passed);
        const page = await world().store.changes({ eventId, after: 0, limit: 100, nowMs: CONTRACT_NOW });
        expect(page.changes.filter((c) => c.kind === 'SCAN_STATE').map((c) => [c.payload.ticketId, c.payload.direction])).toEqual([[s.ticketId, 'OUT']]);
      });
    }

    test(`O-T54 SW-10 ⑬ 늦게 올라온 더 이른 예외 통과는 먼저 저장된 늦은 QR 입장을 중복으로 내린다(${name})`, async () => {
      const eventId = randomUUID();
      const ticketId = await world().ticket({ eventId, gateZone: '동문' });
      const qr = scanOf(eventId, ticketId);
      expect((await accept(eventId, [qr])).flags).toEqual([]);
      const s = overrideOf(eventId, ticketId, { scannedAtDevice: new Date(CONTRACT_NOW - 10 * MIN).toISOString() });
      expect(kindsOf(await accept(eventId, [s]))).toEqual(['DUPLICATE', 'OVERRIDE_REVIEW']);
      expect(await world().saved(s.id)).toEqual(passed);
      expect(await world().saved(qr.id)).toEqual({ result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' });
    });
  });
}
