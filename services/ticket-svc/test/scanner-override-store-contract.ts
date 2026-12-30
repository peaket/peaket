// 예외 통과의 저장소 판정 계약(O-T54 SW-10, docs/features/offline-gate.md §7.1 '책임자 예외 통과', ADR-0521 결정 3).
// 같은 묶음을 메모리 저장소(단위, scanner-override-authority.test.ts)와 실제 PostgreSQL 저장소(통합, scanner-web-fix.int.test.ts)에 돌린다.
// 시험 파일이 아니라 두 시험 파일이 부르는 모듈이다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { ScannerGate } from '../src/modules/scanner/application/scanner-gate.js';
import type { ScannerEventPolicyProvider, ScannerGateStore } from '../src/modules/scanner/domain/ports.js';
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
        placements: [{ gateZone: '동문', mode: o.mode ?? 'IN' }],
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

    /** 시각과 번호가 같을 때 기록 ID로 가르는 구현이 우연히 통과하지 않게, 나중 기록의 ID가 더 작은 짝과 더 큰 짝을 모두 본다 */
    const idPairs = () => {
      const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
      const [low2, high2] = [randomUUID(), randomUUID()].sort() as [string, string];
      return [
        { what: '나중 기록의 ID가 더 큼', first: low, second: high },
        { what: '나중 기록의 ID가 더 작음', first: high2, second: low2 },
      ];
    };

    test(`O-T54 SW-10 IR-06 ① 보정 시각과 기기 번호가 모두 같은 두 QR 입장은 먼저 저장된 쪽이 정상이고 나중 쪽이 중복이다(${name})`, async () => {
      for (const ids of idPairs()) {
        const eventId = randomUUID();
        const ticketId = await world().ticket({ eventId, gateZone: '동문' });
        const first = scanOf(eventId, ticketId, { id: ids.first, deviceSeq: 5 });
        const second = scanOf(eventId, ticketId, { id: ids.second, deviceSeq: 5 });
        expect((await accept(eventId, [first])).flags, ids.what).toEqual([]);
        expect(kindsOf(await accept(eventId, [second])), ids.what).toEqual(['DUPLICATE']);
        expect(await world().saved(first.id), ids.what).toMatchObject({ result: 'PASS', flag: 'NONE' });
        expect(await world().saved(second.id), ids.what).toEqual({ result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' });
      }
    });

    test(`O-T54 SW-10 IR-06 ② 시각과 번호가 같은 예외 통과는 먼저 저장된 QR 입장을 내리지 않는다(${name})`, async () => {
      for (const ids of idPairs()) {
        const eventId = randomUUID();
        const ticketId = await world().ticket({ eventId, gateZone: '동문' });
        const qr = scanOf(eventId, ticketId, { id: ids.first, deviceSeq: 5 });
        const s = overrideOf(eventId, ticketId, { id: ids.second, deviceSeq: 5 });
        await accept(eventId, [qr]);
        expect(kindsOf(await accept(eventId, [s])), ids.what).toEqual(['OVERRIDE_REVIEW']);
        expect(await world().saved(qr.id), ids.what).toMatchObject({ result: 'PASS', flag: 'NONE' });
        expect(await world().saved(s.id), ids.what).toEqual(passed);
      }
    });

    test(`O-T54 SW-10 IR-06 ③ 시각과 번호가 같은 QR 입장이 예외 통과 뒤에 올라오면 QR 쪽이 중복이다(${name})`, async () => {
      for (const ids of idPairs()) {
        const eventId = randomUUID();
        const ticketId = await world().ticket({ eventId, gateZone: '동문' });
        const s = overrideOf(eventId, ticketId, { id: ids.first, deviceSeq: 5 });
        const qr = scanOf(eventId, ticketId, { id: ids.second, deviceSeq: 5 });
        await accept(eventId, [s]);
        expect(kindsOf(await accept(eventId, [qr])), ids.what).toEqual(['DUPLICATE']);
        expect(await world().saved(s.id), ids.what).toEqual(passed);
        expect(await world().saved(qr.id), ids.what).toEqual({ result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' });
      }
    });
  });
}

/**
 * core-svc에 닿지 못할 때의 재입장 정책(계획 §2 '서버 구현 리뷰 뒤 정한 것' IR-05).
 * 정책을 고르는 쓰임새(ScannerGate)와 사본을 가진 저장소를 함께 돌린다. 정책 포트만 장애 대역이다.
 */
export function offlinePolicyContract(name: string, world: () => OverrideStoreWorld): void {
  describe(`O-T54 SW-10 IR-05 core-svc 장애 때의 재입장 정책(${name})`, () => {
    const down: [string, ScannerEventPolicyProvider['get']][] = [
      ['답이 없음', async () => undefined],
      [
        '던짐',
        async () => {
          throw new Error('connect ECONNREFUSED');
        },
      ],
    ];
    const sessionId = randomUUID();
    let deviceSeq = 0;
    const entry = (eventId: string, ticketId: string, agoMin: number, method: 'QR' | 'OVERRIDE' = 'QR'): ScanEventInput => ({
      id: randomUUID(),
      eventId,
      ticketId,
      scannerSessionId: sessionId,
      direction: 'IN',
      method,
      result: 'PASS',
      ...(method === 'OVERRIDE' ? { reason: 'OVERRIDE_OTHER' as const } : {}),
      gateZone: '동문',
      scannedAtDevice: new Date(CONTRACT_NOW - agoMin * MIN).toISOString(),
      knownSeq: 0,
      deviceSeq: ++deviceSeq,
    });
    async function scene(get: ScannerEventPolicyProvider['get'], copy?: boolean) {
      const { store, deviceId } = world();
      const eventId = randomUUID();
      if (copy !== undefined) await store.syncPolicy({ eventId, coreReentryAllowed: copy, atMs: CONTRACT_NOW });
      const gate = new ScannerGate({ store, clock: fakeClock({ now: CONTRACT_NOW }), policy: { get } });
      const upload = async (scan: ScanEventInput) =>
        (
          await gate.scans({
            eventIdRaw: eventId,
            sessionEventId: eventId,
            deviceId,
            staffAccountId: randomUUID(),
            sessionId,
            role: 'gate_lead',
            sessionValidFromMs: CONTRACT_NOW - 60 * MIN,
            sessionValidUntilMs: CONTRACT_NOW + 60 * MIN,
            body: [scan],
          })
        ).flags
          .map((f) => f.kind)
          .sort();
      return { eventId, ticketId: await world().ticket({ eventId, gateZone: '동문' }), upload };
    }

    for (const [how, get] of down) {
      test(`O-T54 SW-10 IR-05 ① 사본이 재입장 허용이면 늦게 온 이른 예외 통과가 뒤의 QR 입장을 중복으로 내리지 않고 '퇴장 기록 없음'만 붙인다(${how}, ${name})`, async () => {
        const s = await scene(get, true);
        const qr = entry(s.eventId, s.ticketId, 10);
        const override = entry(s.eventId, s.ticketId, 30, 'OVERRIDE');
        expect(await s.upload(qr)).toEqual([]);
        // 찍은 차례로 올렸을 때와 같은 표시다(offline-gate §7.1 둘째 줄)
        expect(await s.upload(override)).toEqual(['NO_EXIT', 'OVERRIDE_REVIEW']);
        expect(await world().saved(qr.id)).toMatchObject({ result: 'CHECK', reason: 'NO_EXIT_RECORD', flag: 'NO_EXIT' });
        expect(await world().saved(override.id)).toMatchObject({ result: 'PASS', reason: 'OVERRIDE_OTHER' });
      });

      test(`O-T54 SW-10 IR-05 ② 사본이 재입장 허용이면 두 번째 QR 입장은 중복 거부가 아니라 퇴장 기록 없음이다(${how}, ${name})`, async () => {
        const s = await scene(get, true);
        const second = entry(s.eventId, s.ticketId, 10);
        await s.upload(entry(s.eventId, s.ticketId, 30));
        expect(await s.upload(second)).toEqual(['NO_EXIT']);
        expect(await world().saved(second.id)).toMatchObject({ result: 'CHECK', reason: 'NO_EXIT_RECORD' });
      });
    }

    for (const copy of [false, undefined]) {
      test(`O-T54 SW-10 IR-05 ③ 사본이 ${copy === undefined ? '없으면' : '불허면'} 재입장 불허로 보아 두 번째 QR 입장을 중복으로 거부한다(${name})`, async () => {
        const s = await scene(async () => undefined, copy);
        const second = entry(s.eventId, s.ticketId, 10);
        await s.upload(entry(s.eventId, s.ticketId, 30));
        expect(await s.upload(second)).toEqual(['DUPLICATE']);
        expect(await world().saved(second.id)).toMatchObject({ result: 'REJECT', reason: 'ALREADY_IN' });
      });
    }

    for (const core of [true, false]) {
      test(`O-T54 SW-10 IR-05 ④ core-svc가 ${core ? '허용' : '불허'}로 답하면 사본이 ${core ? '불허' : '허용'}여도 core-svc 값으로 판정한다(${name})`, async () => {
        const s = await scene(async () => ({ promoterId: randomUUID(), reentryAllowed: core }), !core);
        const second = entry(s.eventId, s.ticketId, 10);
        await s.upload(entry(s.eventId, s.ticketId, 30));
        expect(await s.upload(second)).toEqual([core ? 'NO_EXIT' : 'DUPLICATE']);
        expect(await world().saved(second.id)).toMatchObject(core ? { result: 'CHECK', reason: 'NO_EXIT_RECORD' } : { result: 'REJECT', reason: 'ALREADY_IN' });
      });
    }
  });
}
