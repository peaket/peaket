// 맞는 자리가 없을 때 자동 배정이 이미 본 후보를 되풀이해 묻지 않는지 본다(S-T19, docs/features/seat-hold.md §3 'Lua가 샤드를 오래 막지 않게').
// 물은 쪽 수는 좌석 Valkey가 받는 부하라 바깥에서 보이는 결과다. 한 쪽은 후보 묶음 최대 32개, 요청 하나는 최대 32쪽이다.
import 'reflect-metadata';
import { fakeClock } from '@peaket/platform';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { type AutoCondition, type HoldResponse, MemorySeatStore } from '../src/modules/inventory/index.js';
import { autoNextWorld, expectManual, expectPages, ONE, type Page, seatId } from './auto-next-world.js';

const NOW = Date.parse('2026-11-04T03:00:00.000Z');

/** R석 seats개 가운데 free만 비고 공유 커서가 cursor인 회차 */
async function world(o: { seats: number; cursor: number; free?: readonly number[]; auto?: AutoCondition }) {
  const clock = fakeClock({ now: NOW, monotonic: 50 });
  const store = new MemorySeatStore(clock);
  const w = await autoNextWorld(store, clock, o);
  const ev = store.db.event(w.eventId);
  for (let i = 0; i < o.seats; i++) if (!o.free?.includes(i)) ev.bits.add(i);
  if (o.cursor > 0) ev.autoCur.set(w.cursorField, o.cursor);
  return { ...w, ev };
}

describe('자동 배정의 이어 찾기 끝내기 [S-T19]', () => {
  test.each<{ no: string; how: string; auto: number; pages: Page[] }>([
    { no: '①', how: '모두 직접 선택으로 나가 커서가 처음', auto: 0, pages: [[0, 20]] },
    { no: '②', how: '모두 자동 배정으로 나가 커서가 끝', auto: 20, pages: [[0, 20]] },
    { no: '③', how: '반은 자동 배정, 반은 직접 선택으로 나가 커서가 가운데', auto: 10, pages: [[10, 10], [0, 20]] },
  ])('S-T19 AN-01 $no 20석이 $how (물을 쪽 $pages): 이미 본 후보를 다시 묻지 않고 409이며, 좌석·홀드·공유 커서는 그대로이고 시도 기록은 하나다', async ({ auto, pages }) => {
    const clock = fakeClock({ now: NOW, monotonic: 50 });
    const store = new MemorySeatStore(clock);
    const w = await autoNextWorld(store, clock, { seats: 20 });
    for (let i = 0; i < auto; i++) await w.other();
    for (let i = auto; i < 20; i++) await w.pick(seatId('R', i));
    const ev = store.db.event(w.eventId);
    const state = () => structuredClone({ bits: ev.bits, holds: ev.holds, quota: ev.quota, expiry: ev.expiry, autoCur: ev.autoCur, stream: ev.stream });
    const before = state();
    expect([before.bits.size, before.autoCur.get(w.cursorField) ?? 0]).toEqual([20, auto]);

    await expectManual(w.ask());

    expectPages(w, pages);
    expect(state()).toEqual(before);
    expect(w.attempts.records).toEqual([
      {
        eventId: w.eventId,
        accountId: `acct-${w.eventId}-21`,
        purchaseSessionId: `ps-${w.eventId}-21`,
        journeyId: 'jny-21',
        mode: 'AUTO',
        seatIds: [],
        tierId: 'R',
        result: 'ERROR',
        autoResult: 'MANUAL_REQUIRED',
        occurredAtMs: NOW,
        latencyMs: 0,
      },
    ]);
  });

  test('S-T19 AN-01 ④ 마지막 쪽을 물은 바로 뒤 풀린 자리를 같은 멱등 키의 요청이 먼저 잡으면, 더 묻지 않고도 409가 아니라 그 요청의 처음 응답을 돌려준다', async () => {
    const w = await world({ seats: 20, cursor: 20 });
    const who = w.person();
    const first: HoldResponse[] = [];
    w.recorder.afterAsk = async (n) => {
      if (n !== 0) return;
      w.ev.bits.delete(7);
      first.push(await w.other(who));
    };
    const answer = await w.ask(who);
    expect(answer.seatIds).toEqual([seatId('R', 7)]);
    expect([answer]).toEqual(first);
    expectPages(w, [[0, 20]]);
    // 재생은 새 시도가 아니라 시도 기록을 남기지 않는다
    expect(w.attempts.records).toEqual([]);
  });

  test.each<{ no: string; seats: number; cursor: number; pages: Page[] }>([
    { no: '①', seats: 40, cursor: 40, pages: [[0, 32]] },
    { no: '②', seats: 40, cursor: 0, pages: [[0, 32], [32, 8]] },
    { no: '③', seats: 40, cursor: 20, pages: [[20, 20], [0, 32]] },
    { no: '④', seats: 80, cursor: 5, pages: [[5, 32], [37, 32], [69, 11], [0, 32]] },
    { no: '⑤', seats: 320, cursor: 320, pages: [[0, 32]] },
    { no: '⑥', seats: 320, cursor: 160, pages: [[160, 32], [192, 32], [224, 32], [256, 32], [288, 32], [0, 32]] },
  ])('S-T19 AN-02 $no 모두 참(좌석 수 $seats, 커서 $cursor, 물을 쪽 $pages): 이미 본 후보만 든 쪽은 묻지 않고 409다', async ({ seats, cursor, pages }) => {
    const w = await world({ seats, cursor });
    await expectManual(w.ask());
    expectPages(w, pages);
  });

  test.each<{ no: string; where: string; seats: number; cursor: number; free: number; pages: Page[] }>([
    { no: '①', where: '끝 쪽', seats: 320, cursor: 160, free: 310, pages: [[160, 32], [192, 32], [224, 32], [256, 32], [288, 32]] },
    { no: '②', where: '처음으로 돌아온 쪽', seats: 320, cursor: 160, free: 10, pages: [[160, 32], [192, 32], [224, 32], [256, 32], [288, 32], [0, 32]] },
    { no: '③', where: '일부(20~31)를 이미 본 쪽', seats: 40, cursor: 20, free: 5, pages: [[20, 20], [0, 32]] },
  ])('S-T19 AN-03 $no 빈자리 위치: $where (좌석 수 $seats, 커서 $cursor, 빈자리 $free). 그 자리를 잡는다', async ({ seats, cursor, free, pages }) => {
    const w = await world({ seats, cursor, free: [free] });
    expect((await w.ask()).seatIds).toEqual([seatId('R', free)]);
    expectPages(w, pages);
  });

  test('S-T19 AN-03 ④ 연석이 없고 분리를 허용하면(33석, 두 장, 한 칸 걸러 참), 좌석은 연석 묶음에서 모두 봤어도 아직 묻지 않은 분리 묶음을 물어 앞에서부터 두 자리를 잡는다', async () => {
    const free = Array.from({ length: 16 }, (_, i) => i * 2 + 1);
    const w = await world({ seats: 33, cursor: 0, free, auto: { ...ONE, count: 2, allowSplit: true } });
    expect(await w.ask()).toMatchObject({ seatIds: ['R0002', 'R0004'], assignResult: 'FIRST_SPLIT' });
    // 연석 묶음 32개 뒤에 분리 묶음 둘(좌석 32개와 1개)이 있다
    expect(w.recorder.pages).toEqual([[0, 32], [32, 2]]);
  });

  test('S-T19 AN-04 ① 첫 쪽을 묻기 전에 다른 요청이 공유 커서를 64에서 151로 옮기면, 151부터 이어 물어 남은 자리를 잡는다', async () => {
    const w = await world({ seats: 200, cursor: 64, free: [150, 151] });
    w.recorder.beforeAsk = async (n) => {
      if (n === 0) expect((await w.other()).seatIds).toEqual([seatId('R', 150)]);
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 151)]);
    expectPages(w, [[64, 32], [151, 32]]);
  });

  test('S-T19 AN-04 ② 처음으로 돌아온 뒤 다른 요청이 이미 본 곳으로 커서를 옮기면(160에서 301), 처음 보는 시작이어도 다시 묻지 않고 409다', async () => {
    const w = await world({ seats: 320, cursor: 160 });
    w.recorder.beforeAsk = async (n) => {
      if (n !== 5) return;
      // 이 요청이 이미 지나온 300번 자리가 풀리고, 다른 요청이 바로 잡는다
      w.ev.bits.delete(300);
      expect((await w.other()).seatIds).toEqual([seatId('R', 300)]);
    };
    await expectManual(w.ask());
    expect(w.ev.autoCur.get(w.cursorField)).toBe(301);
    expectPages(w, [[160, 32], [192, 32], [224, 32], [256, 32], [288, 32], [0, 32]]);
  });

  test('S-T19 AN-05 ① 1,100석에서 32번째 쪽의 마지막 자리(1,023)는 이어 찾기로 잡고, 아직 묻지 않은 1,024는 32쪽 뒤에 남은 자리로 잡는다', async () => {
    const pages: Page[] = Array.from({ length: 32 }, (_, i) => [i * 32, 32]);
    const last = await world({ seats: 1_100, cursor: 0, free: [1_023] });
    expect((await last.ask()).seatIds).toEqual([seatId('R', 1_023)]);
    expectPages(last, pages);

    const beyond = await world({ seats: 1_100, cursor: 0, free: [1_024] });
    expect((await beyond.ask()).seatIds).toEqual([seatId('R', 1_024)]);
    expectPages(beyond, [...pages, [1_024, 1]]);
  });

  /** 전의 걸음: 32쪽을 다 돌 때까지 '쪽의 끝과 공유 커서 가운데 뒤쪽'으로 간다. 도는 사이 다른 요청은 없다 */
  function oldWalk(groups: number, shared: number, isFree: (group: number) => boolean): { group: number | undefined; pages: Page[] } {
    const pages: Page[] = [];
    let start = shared % groups;
    while (pages.length < 32) {
      const count = Math.min(32, groups - start);
      pages.push([start, count]);
      for (let g = start; g < start + count; g++) if (isFree(g)) return { group: g, pages };
      start = Math.max(start + count, shared) % groups;
    }
    return { group: undefined, pages };
  }

  test('S-T19 AN-06 ① 무작위 크기·커서·빈자리에서 전의 걸음이 찾으면 그 좌석, 못 찾으면 목록에서 가장 앞의 맞는 묶음, 그것도 없으면 409다. 이어 찾기는 전의 걸음의 앞부분만 물으며, 새 후보가 없는 쪽은 묻지 않는다', async () => {
    const seen = { held: 0, leftover: 0, manual: 0, shorter: 0 };
    const scene = fc
      .record({
        count: fc.constantFrom(1, 2),
        groups: fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 1, max: 200 }) }, { weight: 1, arbitrary: fc.integer({ min: 1_000, max: 1_200 }) }),
      })
      .chain(({ count, groups }) =>
        fc.record({
          count: fc.constant(count),
          groups: fc.constant(groups),
          cursor: fc.integer({ min: 0, max: groups }),
          freeGroups: fc.uniqueArray(fc.nat(groups - 1), { maxLength: 3 }),
        }),
      );
    await fc.assert(
      fc.asyncProperty(scene, async ({ count, groups, cursor, freeGroups }) => {
        const free = [...new Set(freeGroups.flatMap((g) => Array.from({ length: count }, (_, k) => g + k)))];
        const block = (g: number) => Array.from({ length: count }, (_, k) => g + k);
        const fits = (g: number) => block(g).every((i) => free.includes(i));
        const old = oldWalk(groups, cursor, fits);
        const first = Array.from({ length: groups }, (_, g) => g).find(fits);
        const w = await world({ seats: groups + count - 1, cursor, free, auto: { ...ONE, count } });

        const group = old.group ?? first;
        if (group === undefined) {
          await expectManual(w.ask());
          seen.manual++;
        } else {
          expect((await w.ask()).seatIds).toEqual(block(group).map((i) => seatId('R', i)));
          if (old.group === undefined) seen.leftover++;
          else seen.held++;
        }

        // 비트맵을 읽기 전의 쪽이 이어 찾기가 물은 쪽이다
        const pages = w.recorder.pages.slice(0, w.recorder.readAt[0]);
        expect(pages).toEqual(old.pages.slice(0, pages.length));
        expect(w.recorder.firstSeats.slice(0, pages.length)).toEqual(pages.map(([start]) => start));
        if (pages.length < old.pages.length) seen.shorter++;
        const asked = new Set<number>();
        for (const [start, n] of pages) {
          const known = asked.size;
          for (let g = start; g < start + n; g++) asked.add(g);
          expect(asked.size, `[${start}, ${n}]은 새 후보가 없는 쪽이다`).toBeGreaterThan(known);
        }
      }),
      { seed: 20_261_223, numRuns: 300 },
    );
    // 고정한 seed가 네 갈래(이어 찾기로 잡음, 남은 자리로 잡음, 409, 전보다 일찍 끝남)를 모두 지났는지 본다
    expect(Math.min(seen.held, seen.leftover, seen.manual, seen.shorter), JSON.stringify(seen)).toBeGreaterThanOrEqual(30);
  });
});
