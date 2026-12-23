// 예외 통과·확인 스캔의 권한은 요청이 아니라 기록을 만든 세션으로 본다(O-T54 SW-09), 예외 통과의 저장소 판정(O-T54 SW-10, 메모리).
// 정본: docs/features/offline-gate.md §6.5 '회차마다 나눠 올리기'·§7.1, ADR-0521 결정 2·3, 계획 docs/review/plans/FIX-scanner-web-2026-12-23.md §2.
// PostgreSQL과 실제 gRPC 세션 확인은 test-int/scanner-web-fix.int.test.ts.
import { randomUUID } from 'node:crypto';
import type { ScannerSessionAnswer } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { scannerHttpWorld, type ScannerHttpWorld, type Staff } from './scanner-http-world.js';
import { offlinePolicyContract, overrideStoreContract, type OverrideStoreWorld } from './scanner-override-store-contract.js';

const NOW = Date.parse('2026-12-23T10:00:00.000Z');
const HOUR = 3_600_000;
const LEAD = randomUUID();
const STAFF = randomUUID();
const PATH = '/v1/scanner/scans';

let w: ScannerHttpWorld;
let deviceSeq = 0;
beforeAll(async () => {
  w = await scannerHttpWorld({ nowMs: NOW });
});
afterAll(async () => {
  await w?.close();
});

/** 시험마다 새 회차·기기·티켓을 써서 저장소에 남은 것이 섞이지 않게 한다 */
async function scene() {
  const eventId = randomUUID();
  const deviceId = await w.device('동문-01');
  await w.place(eventId, deviceId);
  const ticketId = randomUUID();
  w.gate.seedTicket({ ticketId, eventId, seatId: 'A-1', gateZone: '동문', status: 'ACTIVE' });
  const session = (over: Partial<ScannerSessionAnswer> = {}, forDevice = deviceId): string => {
    const id = randomUUID();
    w.sessions.put(id, forDevice, { valid: true, role: 'gate_lead', proxy: false, eventId, accountId: LEAD, validFromMs: NOW - 2 * HOUR, validUntilMs: NOW + HOUR, ...over });
    return id;
  };
  const scan = (scannerSessionId: string, over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    eventId,
    ticketId,
    scannerSessionId,
    direction: 'IN',
    method: 'OVERRIDE',
    result: 'PASS',
    reason: 'OVERRIDE_CAMERA',
    gateZone: '동문',
    scannedAtDevice: new Date(NOW - HOUR).toISOString(),
    knownSeq: 0,
    deviceSeq: ++deviceSeq,
    ...over,
  });
  const seqBefore = w.gate.lastSeq(eventId);
  const outboxBefore = w.gate.events.length;
  return {
    eventId,
    deviceId,
    ticketId,
    session,
    scan,
    upload: (body: unknown[], staff?: Staff) => w.send('POST', PATH, deviceId, { body, ...(staff ? { staff } : {}) }),
    /** 이 회차에 새로 저장된 것: 스캔·이상 표시·변경 기록·Outbox */
    traces: () => ({
      scans: [...w.gate.scans.values()].filter((s) => s.eventId === eventId).length,
      flags: [...w.gate.flags.values()].filter((f) => f.eventId === eventId).length,
      changes: w.gate.lastSeq(eventId) - seqBefore,
      outbox: w.gate.events.length - outboxBefore,
    }),
  };
}
const NOTHING = { scans: 0, flags: 0, changes: 0, outbox: 0 };
const typeOf = (r: { payload: string }) => (JSON.parse(r.payload) as { type?: string }).type;
const flagKinds = (r: { payload: string }) => (JSON.parse(r.payload) as { flags: { kind: string }[] }).flags.map((f) => f.kind).sort();
const FORBIDDEN = 'https://peaket.example/problems/scanner-override-forbidden';

describe('O-T54 SW-09 예외 통과·확인 스캔의 권한은 기록을 만든 세션으로 본다', () => {
  test('O-T54 SW-09 ① 끝난 책임자 세션의 예외 통과를 기기 인증만으로 올려도 받고, 그 책임자의 기록으로 남는다', async () => {
    const s = await scene();
    const record = s.scan(s.session({ valid: false }));
    const r = await s.upload([record]);
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ acceptedIds: [record.id] });
    expect(flagKinds(r)).toEqual(['OVERRIDE_REVIEW']);
    expect(w.gate.scans.get(record.id)).toMatchObject({ result: 'PASS', reason: 'OVERRIDE_CAMERA', method: 'OVERRIDE', staffAccountId: LEAD });
  });

  test('O-T54 SW-09 ② 끝난 책임자 세션의 예외 통과를 다른 일반 스태프의 토큰으로 올려도 받고, 올린 사람이 아니라 책임자의 기록이다', async () => {
    const s = await scene();
    const staff = { accountId: STAFF, sessionId: s.session({ role: 'gate_staff', accountId: STAFF }) };
    const record = s.scan(s.session({ valid: false }));
    const r = await s.upload([record], staff);
    expect(r.statusCode).toBe(200);
    expect(flagKinds(r)).toEqual(['OVERRIDE_REVIEW']);
    expect(w.gate.scans.get(record.id)).toMatchObject({ result: 'PASS', staffAccountId: LEAD });
  });

  test('O-T54 SW-09 ③ 끝난 책임자 세션의 확인 스캔도 기기 인증만으로 받고 입장 상태를 바꾸지 않는다', async () => {
    const s = await scene();
    const record = s.scan(s.session({ valid: false }), { method: 'VERIFY', reason: undefined });
    const r = await s.upload([record]);
    expect(r.statusCode).toBe(200);
    expect(flagKinds(r)).toEqual([]);
    expect(w.gate.scans.get(record.id)).toMatchObject({ method: 'VERIFY', staffAccountId: LEAD });
    const page = await w.gate.changes({ eventId: s.eventId, after: 0, limit: 100, nowMs: NOW });
    expect(page.changes.map((c) => c.kind)).not.toContain('SCAN_STATE');
  });

  test('O-T54 SW-09 ④ 지금 로그인한 책임자 본인의 예외 통과·확인 스캔은 그대로 받는다', async () => {
    const s = await scene();
    const sessionId = s.session();
    const records = [s.scan(sessionId), s.scan(sessionId, { method: 'VERIFY', reason: undefined })];
    const r = await s.upload(records, { accountId: LEAD, sessionId });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ acceptedIds: records.map((x) => x.id) });
  });

  for (const method of ['OVERRIDE', 'VERIFY'] as const) {
    test(`O-T54 SW-09 ⑤ 책임자 본인 세션이 아닌 ${method} 기록은 기기 인증만으로 올리면 403이고 아무것도 저장하지 않는다`, async () => {
      const s = await scene();
      const otherDevice = await w.device('서문-02');
      const withoutEvent = randomUUID();
      w.sessions.put(withoutEvent, s.deviceId, { valid: false, role: 'gate_lead', proxy: false, accountId: LEAD });
      const cases: [string, string][] = [
        ['끝난 일반 스태프 세션', s.session({ valid: false, role: 'gate_staff', accountId: STAFF })],
        ['대리 승인 세션(역할은 gate_staff)', s.session({ valid: false, role: 'gate_staff', proxy: true })],
        ['대리 표시가 붙은 책임자 답', s.session({ valid: false, proxy: true })],
        ['다른 회차의 책임자 세션', s.session({ valid: false, eventId: randomUUID() })],
        ['회차를 모르는 책임자 답', withoutEvent],
        ['다른 기기의 책임자 세션', s.session({ valid: false }, otherDevice)],
        ['모르는 세션', randomUUID()],
      ];
      for (const [what, sessionId] of cases) {
        const r = await s.upload([s.scan(sessionId, { method })]);
        expect(r.statusCode, what).toBe(403);
        expect(typeOf(r), what).toBe(FORBIDDEN);
        expect(s.traces(), what).toEqual(NOTHING);
      }
    });

    test(`O-T54 SW-09 ⑥ 로그인한 일반 스태프·대리의 ${method}는 403이고 아무것도 저장하지 않는다`, async () => {
      const s = await scene();
      // 마지막은 identity-svc가 주지 않는 답이다. 역할이 낮춰지지 않아도 대리 표시만으로 막는다
      for (const answer of [
        { role: 'gate_staff', proxy: false },
        { role: 'gate_staff', proxy: true },
        { role: 'gate_lead', proxy: true },
      ] as const) {
        const what = `${answer.role} 대리 ${answer.proxy}`;
        const sessionId = s.session({ ...answer, accountId: STAFF });
        const r = await s.upload([s.scan(sessionId, { method })], { accountId: STAFF, sessionId });
        expect(r.statusCode, what).toBe(403);
        expect(typeOf(r), what).toBe(FORBIDDEN);
        expect(s.traces(), what).toEqual(NOTHING);
      }
    });

    test(`O-T54 SW-09 ⑦ 책임자 토큰으로 본인 기록과 함께 올려도 일반 스태프 세션이 만든 ${method} 기록이 있으면 403이고 아무것도 저장하지 않는다`, async () => {
      const s = await scene();
      const lead = { accountId: LEAD, sessionId: s.session() };
      const own = s.scan(lead.sessionId, { method });
      const r = await s.upload([own, s.scan(s.session({ valid: false, role: 'gate_staff', accountId: STAFF }), { method })], lead);
      expect(r.statusCode).toBe(403);
      expect(typeOf(r)).toBe(FORBIDDEN);
      expect(s.traces()).toEqual(NOTHING);
    });

    test(`O-T54 SW-09 ⑧ 세션 확인이 실패하면 ${method} 묶음은 503 scanner-auth-unavailable이고 아무것도 저장하지 않으며, 되살아난 뒤 다시 보내면 받는다`, async () => {
      const s = await scene();
      const sessionId = s.session({ valid: false });
      const record = s.scan(sessionId, { method });
      w.sessions.down.add(sessionId);
      const failed = await s.upload([record]);
      expect(failed.statusCode).toBe(503);
      expect(typeOf(failed)).toBe('https://peaket.example/problems/scanner-auth-unavailable');
      expect(s.traces()).toEqual(NOTHING);
      w.sessions.down.delete(sessionId);
      const again = await s.upload([record]);
      expect(again.statusCode).toBe(200);
      expect(JSON.parse(again.payload)).toMatchObject({ acceptedIds: [record.id] });
    });
  }

  test('O-T54 SW-09 ⑨ 책임자 기록에 일반 스태프의 예외 통과가 하나 섞이면 묶음 전체가 403이고 부분 저장이 없다', async () => {
    const s = await scene();
    const lead = s.session({ valid: false });
    const staff = s.session({ valid: false, role: 'gate_staff', accountId: STAFF });
    const r = await s.upload([s.scan(lead), s.scan(lead, { method: 'QR', reason: undefined }), s.scan(staff)]);
    expect(r.statusCode).toBe(403);
    expect(typeOf(r)).toBe(FORBIDDEN);
    expect(s.traces()).toEqual(NOTHING);
  });

  test('O-T54 SW-09 ⑩ 보통 QR 기록만 있으면 세션 확인이 실패해도 지금처럼 받고 세션 밖 기록으로 표시한다', async () => {
    const s = await scene();
    const sessionId = s.session({ valid: false });
    w.sessions.down.add(sessionId);
    const r = await s.upload([s.scan(sessionId, { method: 'QR', reason: undefined })]);
    expect(r.statusCode).toBe(200);
    expect(flagKinds(r)).toEqual(['OUT_OF_SESSION']);
  });

  test('O-T54 SW-09 ⑪ 책임자 세션의 유효 구간 밖에 남긴 예외 통과는 버리지 않고 세션 밖 기록 표시를 함께 단다', async () => {
    const s = await scene();
    const r = await s.upload([s.scan(s.session({ valid: false, validUntilMs: NOW - HOUR - 1 }))]);
    expect(r.statusCode).toBe(200);
    expect(flagKinds(r)).toEqual(['OUT_OF_SESSION', 'OVERRIDE_REVIEW']);
  });

  test('O-T54 SW-09 IR-01 ① 그 회차에 배치 없는 기기의 묶음은 세션 확인을 한 번도 부르지 않고 403이며 아무것도 저장하지 않는다', async () => {
    const s = await scene();
    const unplaced = await w.device('예비-01');
    const sessions = Array.from({ length: 3 }, () => s.session({ valid: false }, unplaced));
    // 확인이 실패하는 세션이어도 503이 아니다(503이면 앱이 계속 다시 보낸다)
    w.sessions.down.add(sessions[0]!);
    const before = w.sessions.calls.length;
    const body = sessions.map((id, n) => s.scan(id, n === 0 ? {} : { method: 'QR', reason: undefined }));
    const r = await w.send('POST', PATH, unplaced, { body });
    expect(r.statusCode).toBe(403);
    expect(typeOf(r)).toBe('https://peaket.example/problems/scanner-event-mismatch');
    expect(w.sessions.calls.length - before).toBe(0);
    expect(s.traces()).toEqual(NOTHING);
  });

  test('O-T54 SW-09 IR-01 ② 세션이 여럿이면 한 번씩만, 같은 때 여덟까지 나란히 확인하고 답을 제 기록에 붙인다', async () => {
    const s = await scene();
    const made = Array.from({ length: 20 }, () => {
      const accountId = randomUUID();
      return { accountId, sessionId: s.session({ valid: false, accountId }) };
    });
    const down = made[4]!;
    w.sessions.down.add(down.sessionId);
    // 세션마다 기록 둘. 티켓을 모두 다르게 해 중복 입장이 섞이지 않게 한다
    const records = [...made, ...made].map((m) => {
      const ticketId = randomUUID();
      w.gate.seedTicket({ ticketId, eventId: s.eventId, seatId: 'A-1', gateZone: '동문', status: 'ACTIVE' });
      return { ...m, record: s.scan(m.sessionId, { method: 'QR', reason: undefined, ticketId }) };
    });
    const before = w.sessions.calls.length;
    w.sessions.peak = 0;
    const r = await s.upload(records.map((x) => x.record));
    expect(r.statusCode).toBe(200);
    expect(w.sessions.calls.slice(before).sort()).toEqual(made.map((m) => m.sessionId).sort());
    expect(w.sessions.peak).toBe(8);
    for (const { accountId, sessionId, record } of records) {
      const saved = w.gate.scans.get(record.id);
      expect([saved?.staffAccountId, saved?.flag]).toEqual(sessionId === down.sessionId ? [undefined, 'OUT_OF_SESSION'] : [accountId, 'NONE']);
    }
  });

  test('O-T54 SW-09 IR-01 ③ 확인에 실패한 세션이 보통 QR뿐이면 함께 올린 책임자의 예외 통과까지 받고, 그 QR에만 세션 밖 기록 표시를 단다', async () => {
    const s = await scene();
    const down = s.session({ valid: false });
    w.sessions.down.add(down);
    const ticketId = randomUUID();
    w.gate.seedTicket({ ticketId, eventId: s.eventId, seatId: 'A-2', gateZone: '동문', status: 'ACTIVE' });
    const qr = s.scan(down, { method: 'QR', reason: undefined, ticketId });
    const override = s.scan(s.session({ valid: false }));
    const r = await s.upload([qr, override]);
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ acceptedIds: [qr.id, override.id] });
    expect(flagKinds(r)).toEqual(['OUT_OF_SESSION', 'OVERRIDE_REVIEW']);
    expect(w.gate.scans.get(qr.id)).toMatchObject({ result: 'PASS', flag: 'OUT_OF_SESSION' });
    expect(w.gate.scans.get(override.id)).toMatchObject({ result: 'PASS', flag: 'OVERRIDE_REVIEW', staffAccountId: LEAD });
  });

  test('O-T54 SW-09 IR-01 ④ 권한 없는 기록과 확인하지 못한 기록이 섞이면 차례와 상관없이 503이 아니라 403이고 아무것도 저장하지 않는다', async () => {
    const s = await scene();
    const down = s.session({ valid: false });
    w.sessions.down.add(down);
    const staff = s.session({ valid: false, role: 'gate_staff', accountId: STAFF });
    for (const [what, order] of [
      ['확인 실패가 앞', [down, staff]],
      ['권한 없음이 앞', [staff, down]],
    ] as const) {
      const r = await s.upload(order.map((id) => s.scan(id)));
      expect(r.statusCode, what).toBe(403);
      expect(typeOf(r), what).toBe(FORBIDDEN);
      expect(s.traces(), what).toEqual(NOTHING);
    }
  });

  test('O-T54 SW-09 IR-02 ① 모르는 세션·다른 기기 세션의 QR 기록은 받되 세션 밖 기록으로 표시하고 올린 스태프의 계정을 적지 않는다', async () => {
    const s = await scene();
    const staff = { accountId: STAFF, sessionId: s.session({ role: 'gate_staff', accountId: STAFF }) };
    const otherDevice = await w.device('서문-02');
    for (const [what, sessionId] of [
      ['모르는 세션', randomUUID()],
      ['다른 기기의 세션', s.session({ valid: false }, otherDevice)],
    ] as const) {
      for (const by of [staff, undefined]) {
        const ticketId = randomUUID();
        w.gate.seedTicket({ ticketId, eventId: s.eventId, seatId: 'A-1', gateZone: '동문', status: 'ACTIVE' });
        const record = s.scan(sessionId, { method: 'QR', reason: undefined, ticketId });
        const r = await s.upload([record], by);
        const label = `${what}, ${by ? '스태프 토큰' : '기기 인증만'}`;
        expect(r.statusCode, label).toBe(200);
        expect(flagKinds(r), label).toEqual(['OUT_OF_SESSION']);
        expect(w.gate.scans.get(record.id), label).toMatchObject({ result: 'PASS' });
        expect(w.gate.scans.get(record.id)?.staffAccountId, label).toBeUndefined();
      }
    }
  });
});

const memory = new MemoryScannerGateStore();
const memoryWorld = (): OverrideStoreWorld => ({
  store: memory,
  deviceId: randomUUID(),
  ticket: async ({ eventId, gateZone, cancelledAtMs }) => {
    const ticketId = randomUUID();
    memory.seedTicket({ ticketId, eventId, seatId: 'A-1', gateZone, status: cancelledAtMs === undefined ? 'ACTIVE' : 'REFUNDED', ...(cancelledAtMs === undefined ? {} : { cancelledAtMs }) });
    return ticketId;
  },
  saved: async (scanId) => {
    const s = memory.scans.get(scanId);
    return s && { result: s.result, reason: s.reason ?? null, flag: s.flag };
  },
});
overrideStoreContract('메모리', memoryWorld);
offlinePolicyContract('메모리', memoryWorld);
