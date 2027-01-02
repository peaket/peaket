// 자동 배정의 연석과 회차의 배정 방식(FIX-auto-assign-2026-12-27, S-T19, FR-050, POL-035).
// 판 파일 해석과 후보 만들기, 홀드 쓰임새(HoldSeats)는 진짜이고 저장소는 메모리다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { fakeClock, PROBLEM_TYPES } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  type AutoCondition,
  autoCandidatesOf,
  HOLD_PROBLEMS,
  HoldError,
  HoldSeats,
  KEEP_AFTER_SALE_END_MS,
  MemoryPurchaseSessions,
  MemorySeatMap,
  MemorySeatStore,
  noSeatSignals,
  parseEventSeatMapFile,
  RecordingHoldAttempts,
} from '../src/modules/inventory/index.js';

const NOW = Date.parse('2026-12-27T03:00:00.000Z');
const DAY = 86_400_000;
const EVENT = 'ev-mode';
const TWO: AutoCondition = { firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false };

interface Place {
  row?: string;
  x?: number;
  y?: number;
  unavailable?: boolean;
}
/** 좌석을 적은 차례대로 한 구역에 넣은 판에서 두 장 연석 후보를 'a+b'로 적는다. 좌석 ID는 차례(1부터)다 */
function pairs(places: Place[]): string[] {
  const seats = places.map((p, i) => ({ seatId: `s${i + 1}`, index: i, number: i + 1, ...p }));
  const parsed = parseEventSeatMapFile(EVENT, {
    perAccountLimit: 4,
    saleEndsAt: '2027-01-10T00:00:00.000Z',
    layout: { layoutVersion: 1, sections: [{ sectionId: 'A', tierId: 'R', seatIndexRange: { from: 0, to: seats.length - 1 }, seats }] },
  });
  return autoCandidatesOf([...parsed.byId.values()], TWO, new Set(['R'])).groups.map((g) => g.seats.map((s) => s.seatId.slice(1)).join('+'));
}
const line = (row: string, y: number, xs: number[]): Place[] => xs.map((x) => ({ row, x, y }));

describe('자동 배정의 연석 [S-T19]', () => {
  test('S-T19 AM-01 줄 끝 좌석과 다음 줄 첫 좌석은 연석이 아니다', () => {
    expect(pairs([...line('1', 0, [0, 50, 100]), ...line('2', 90, [0, 50, 100])])).toEqual(['1+2', '2+3', '4+5', '5+6']);
  });

  test('S-T19 AM-02 줄마다 번호를 반대로 이어도 다음 줄로 넘어가지 않는다', () => {
    expect(pairs([...line('1', 0, [0, 50]), ...line('2', 90, [50, 0])])).toEqual(['1+2', '3+4']);
  });

  test('S-T19 AM-03 통로를 사이에 둔 두 좌석은 연석이 아니다. 두 자리마다 통로가 있어도 가른다', () => {
    expect(pairs(line('1', 0, [0, 50, 220, 270, 440, 490]))).toEqual(['1+2', '3+4', '5+6']);
  });

  test('S-T19 AM-04 좌석 하나를 빼낸 자리(기둥)의 양쪽은 연석이 아니다', () => {
    expect(pairs(line('1', 0, [0, 50, 150, 200]))).toEqual(['1+2', '3+4']);
  });

  test('S-T19 AM-05 간격이 조금씩 다른 줄과 휜 줄은 끊지 않는다', () => {
    expect(pairs(line('1', 0, [0, 50, 112, 163]))).toEqual(['1+2', '2+3', '3+4']);
    expect(pairs([0, 50, 98, 142].map((x, i) => ({ row: '1', x, y: [0, 5, 20, 44][i]! })))).toEqual(['1+2', '2+3', '3+4']);
  });

  test('S-T19 AM-06 줄 이름과 좌표가 없는 판은 전처럼 자리 차례만 본다. 판매 제외석은 건너 잇지 않는다', () => {
    expect(pairs([{}, {}, {}])).toEqual(['1+2', '2+3']);
    expect(pairs([{}, { unavailable: true }, {}, {}])).toEqual(['3+4']);
  });
});

async function world(seatAssignment?: 'PICK' | 'AUTO') {
  const clock = fakeClock({ now: NOW });
  const store = new MemorySeatStore(clock);
  const map = new MemorySeatMap();
  const seats = [0, 1, 2, 3].map((i) => ({ seatId: `A0${i + 1}`, index: i, sectionId: 'A', sectionIndex: 0, seatOffset: i, tierId: 'R', ...(i === 1 ? { gapBefore: true as const } : {}) }));
  map.put({ eventId: EVENT, layoutVersion: '1', seatCount: 4, perAccountLimit: 4, saleEndsAtMs: NOW + DAY, ...(seatAssignment ? { seatAssignment } : {}) }, seats);
  await store.openSale({ eventId: EVENT, seatCount: 4, keepUntilMs: NOW + DAY + KEEP_AFTER_SALE_END_MS });
  const sessions = new MemoryPurchaseSessions();
  sessions.open({ sessionId: 'ps', accountId: 'me', eventId: EVENT, journeyId: 'jny', loginSessionId: 'ls', key: Buffer.alloc(32, 7) });
  const uc = new HoldSeats(store, map, sessions, new RecordingHoldAttempts(), clock, noSeatSignals, undefined, undefined, map);
  const run = (body: { seatIds?: string[]; auto?: AutoCondition }) =>
    uc.execute({ eventId: EVENT, accountId: 'me', purchaseSessionId: 'ps', idempotencyKey: randomUUID(), body }).then(
      (r) => r.seatIds,
      (e: unknown) => {
        if (e instanceof HoldError) return e.code;
        throw e;
      },
    );
  return { run, bits: () => [...store.db.event(EVENT).bits] };
}

describe('회차의 배정 방식 [POL-035]', () => {
  test('S-T19 AM-07 자동 배정 회차는 고른 좌석을 받지 않고 아무 좌석도 잡지 않는다. 희망 조건은 받는다', async () => {
    const w = await world('AUTO');
    expect(await w.run({ seatIds: ['A01'] })).toBe('PICK_NOT_FOR_EVENT');
    expect(w.bits()).toEqual([]);
    // A01과 A02 사이가 끊겨 첫 연석은 A02·A03이다(메모리 판도 끊김을 옮긴다)
    expect(await w.run({ auto: TWO })).toEqual(['A02', 'A03']);
  });

  test('S-T19 AM-08 직접 고르는 회차는 희망 조건을 받지 않고 아무 좌석도 잡지 않는다. 고른 좌석은 받는다', async () => {
    const w = await world('PICK');
    expect(await w.run({ auto: TWO })).toBe('AUTO_NOT_FOR_EVENT');
    expect(w.bits()).toEqual([]);
    expect(await w.run({ seatIds: ['A01'] })).toEqual(['A01']);
  });

  test('S-T19 AM-09 배정 방식을 모르는 회차(옛 사본·로컬 판 파일)는 둘 다 받는다', async () => {
    expect(await (await world()).run({ seatIds: ['A01'] })).toEqual(['A01']);
    expect(await (await world()).run({ auto: TWO })).toEqual(['A02', 'A03']);
  });

  test('S-T19 AM-10 두 거절은 이미 있는 오류 이름의 400이다', () => {
    expect([PROBLEM_TYPES['auto-condition-invalid'].status, PROBLEM_TYPES['auto-assign-not-supported'].status]).toEqual([400, 400]);
    expect(HOLD_PROBLEMS.PICK_NOT_FOR_EVENT).toMatchObject({ type: 'auto-condition-invalid' });
    expect(HOLD_PROBLEMS.AUTO_NOT_FOR_EVENT).toMatchObject({ type: 'auto-assign-not-supported' });
  });
});
