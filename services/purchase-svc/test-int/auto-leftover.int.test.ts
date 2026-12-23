// 실제 Valkey에서 자동 배정이 지나간 빈자리를 찾는지, 겹친 요청에도 같은 좌석이 두 번 나가지 않는지 본다
// (S-T19, docs/features/seat-hold.md §3 'Lua가 샤드를 오래 막지 않게', ADR-0522). 규칙의 자세한 사례는 test/auto-leftover.test.ts에 있다.
import 'reflect-metadata';
import { createHotRedis, fakeClock, type HotRedis, isRedisTimeout } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type AutoCondition, type HoldResponse, KEEP_AFTER_SALE_END_MS, RedisHoldLifecycle, RedisSeatStore, seatKeys } from '../src/modules/inventory/index.js';
import { autoNextWorld, type AutoNextWorld, expectManual, expectPages, expectSameBits, ONE, type Page, seatId, takenIndexes } from '../test/auto-next-world.js';
import { patient } from './patient-redis.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;
let store: RedisSeatStore;

beforeAll(async () => {
  valkey = await startValkey();
  redis = patient(await createHotRedis({ url: valkey.url }));
  store = new RedisSeatStore(redis);
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const TWO_SPLIT: AutoCondition = { ...ONE, count: 2, allowSplit: true };
const world = (o: Parameters<typeof autoNextWorld>[2]) => autoNextWorld(store, fakeClock({ now: Date.now(), monotonic: 0 }), o);
const range = (from: number, to: number, step = 1): number[] => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

/** 비트맵에 바로 쓴다. 한꺼번에 보내면 바쁜 PC에서 뒤의 명령이 시간 초과에 걸려 100개씩 나눈다 */
async function take(eventId: string, indexes: readonly number[]): Promise<void> {
  const key = seatKeys.bitmap(eventId);
  for (let from = 0; from < indexes.length; from += 100) {
    await Promise.all(indexes.slice(from, from + 100).map((i) => redis.command(['SETBIT', key, String(i), '1'], { key })));
  }
}
const soldSeats = async (w: AutoNextWorld): Promise<number> => {
  const key = seatKeys.bitmap(w.eventId);
  return Number(await redis.command(['BITCOUNT', key], { key }));
};
/** 공유 커서를 둔다 */
async function setCursor(w: AutoNextWorld, cursor: number): Promise<void> {
  const key = seatKeys.autoCur(w.eventId);
  await redis.command(['HSET', key, w.cursorField, String(cursor)], { key });
}
/**
 * 연결 라이브러리의 명령 시간 초과(100ms, patient가 늘리지 않는다)면 같은 멱등 키로 다시 보내는 요청. 바쁜 PC에서 명령이 소켓에 쓰이기 전에 밀린 것이라
 * 그 명령은 좌석을 바꾸지 않았다. 503을 비롯한 다른 거절은 제품의 답이므로 그대로 던진다
 */
async function askAgain(w: AutoNextWorld): Promise<HoldResponse> {
  const who = w.person();
  for (let tries = 1; ; tries++) {
    try {
      return await w.ask(who);
    } catch (e) {
      if (!isRedisTimeout(e) || tries === 20) throw e;
    }
  }
}
/** total건을 늘 width건씩 겹쳐 돌린다 */
const WIDTH = 4;
async function overlapped<T>(total: number, run: () => Promise<T>, width = WIDTH): Promise<PromiseSettledResult<T>[]> {
  const settled: PromiseSettledResult<T>[] = [];
  let started = 0;
  const worker = async (): Promise<void> => {
    while (started < total) {
      started++;
      settled.push(...(await Promise.allSettled([run()])));
    }
  };
  await Promise.all(range(0, width).map(worker));
  return settled;
}
const WALK_1024: Page[] = range(0, 1_024, 32).map((start) => [start, 32]);

describe('자동 배정의 남은 자리 찾기(실제 Valkey) [S-T19]', () => {
  test('S-T19 AL-12 ③ takenSeats는 0x80 이상의 바이트를 깨지 않고 읽고, 키가 없는 회차는 모두 빈 것으로 읽는다', async () => {
    const w = await world({ seats: 100 });
    // 메모리 저장소의 AL-12 ①과 같은 좌석·같은 답이다
    for (const i of [0, 7, 9, 64, 99]) await w.pick(seatId('R', i));
    expectSameBits(await store.takenSeats(w.eventId), [0x81, 0x40, 0, 0, 0, 0, 0, 0, 0x80, 0, 0, 0, 0x10]);

    const every = await world({ seats: 2_048 });
    // 바이트 값 0~255가 하나씩 든 비트맵
    const indexes = range(0, 2_048).filter((i) => Math.floor(Math.floor(i / 8) / 2 ** (7 - (i % 8))) % 2 === 1);
    await take(every.eventId, indexes);
    const taken = await store.takenSeats(every.eventId);
    expectSameBits(taken, range(0, 256));
    expect(takenIndexes(taken, 2_048)).toEqual(indexes);

    expect(takenIndexes(await store.takenSeats('ev-no-such-bitmap'), 200)).toEqual([]);
  });

  test('S-T19 AL-09 ③ 띄엄띄엄 고른 묶음(1,050·1,090) 가운데 둘째를 잡아도 공유 커서는 첫 묶음의 차례 + 2다', async () => {
    const w = await world({ seats: 1_100 });
    await take(w.eventId, range(0, 1_100).filter((i) => i !== 1_050 && i !== 1_090));
    w.recorder.afterRead = async () => {
      await w.pick(seatId('R', 1_050));
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 1_090)]);
    expect(w.recorder.groupSeats[32]).toEqual([1_050, 1_090]);
    expect(await store.autoCursor(w.eventId, w.cursorField)).toBe(1_052);
  });

  test('S-T19 AL-13 ① 600석이 한 칸 걸러 찼을 때 분리 허용 두 장 요청 150건을 4건씩 겹쳐 보내도 빈자리 300개가 겹침 없이 모두 나가고, 그다음 요청은 409다', async () => {
    const w = await world({ seats: 600, auto: TWO_SPLIT });
    await take(w.eventId, range(0, 600, 2));
    const settled = await overlapped(150, () => askAgain(w));
    const results = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    expect(settled.filter((s) => s.status === 'rejected')).toEqual([]);
    expect(results.map((r) => r.assignResult)).toEqual(results.map(() => 'FIRST_SPLIT'));
    expect(results.flatMap((r) => r.seatIds).sort()).toEqual(range(1, 600, 2).map((i) => seatId('R', i)));
    expect(await soldSeats(w)).toBe(600);
    await expectManual(w.ask());
    expect(await soldSeats(w)).toBe(600);
  });

  test('S-T19 AL-13 ② 320석이 자동 배정으로 매진된 뒤 100번을 놓으면, 놓은 계정은 30초 동안 한 번만 묻고 409고 다른 계정은 그 자리를 잡는다', async () => {
    const w = await world({ seats: 320 });
    const buyers = range(0, 320).map(() => w.person());
    const holds = [];
    for (const who of buyers) holds.push(await w.other(who));
    expect(holds.map((h) => h.seatIds)).toEqual(range(0, 320).map((i) => [seatId('R', i)]));
    const { idempotencyKey: _first, ...seller } = buyers[100]!;
    const released = await new RedisHoldLifecycle(redis).release({ ...seller, holdId: holds[100]!.holdId, seats: [w.defs[100]!] }, w.saleEndsAtMs + KEEP_AFTER_SALE_END_MS);
    expect(released).toEqual({ kind: 'OK', released: 1 });

    await expectManual(w.ask({ ...seller, idempotencyKey: w.person().idempotencyKey }));
    expectPages(w, [[0, 32], [100, 1]]);
    expect(await soldSeats(w)).toBe(319);

    expect(await w.ask()).toMatchObject({ seatIds: [seatId('R', 100)], assignResult: 'FIRST' });
    expect(await soldSeats(w)).toBe(320);
    expect(await store.autoCursor(w.eventId, w.cursorField)).toBe(320);
  });

  test('S-T19 AL-13 ③ 1,100석에서 1,024번만 비면 32쪽 뒤에 한 쪽만 더 물어 그 자리를 잡는다', async () => {
    const w = await world({ seats: 1_100 });
    await take(w.eventId, range(0, 1_100).filter((i) => i !== 1_024));
    expect((await w.ask()).seatIds).toEqual([seatId('R', 1_024)]);
    expectPages(w, [...WALK_1024, [1_024, 1]]);
    expect(await soldSeats(w)).toBe(1_100);
  });

  test('S-T19 AL-15 ⑮ 흩어진 자리는 빈 좌석 128석(16자리씩 빈 분리 묶음 8개)만 묻고, 그사이 다른 64건이 그 묶음들을 다 사면 다음 묶음으로 넘어가 잡는다', async () => {
    // 320석: 연석 묶음 319개 뒤에 32석짜리 분리 묶음 10개. 커서는 끝이다
    const w = await world({ seats: 320, auto: TWO_SPLIT });
    await take(w.eventId, range(0, 320, 2));
    await setCursor(w, 329);
    const others: string[] = [];
    w.recorder.afterRead = async (n) => {
      if (n === 0) for (let i = 0; i < 64; i++) others.push(...(await w.other()).seatIds);
    };
    expect((await w.ask()).seatIds).toEqual(['R0258', 'R0260']);
    expect(others).toEqual(range(1, 256, 2).map((i) => seatId('R', i)));
    expect(w.recorder.pages).toEqual([[0, 32], [319, 8], [327, 2]]);
    expect(w.recorder.groupIndexes.slice(1).map((page) => page.flat())).toEqual([range(1, 256, 2), range(257, 320, 2)]);
    expect(await soldSeats(w)).toBe(160 + 130);
  });

  test('S-T19 AL-15 ⑯ 두 자리씩만 빈 분리 묶음 160개에 두 장 요청 160건을 8건씩 겹쳐 보내도 409 없이 320자리가 겹침 없이 모두 나간다', async () => {
    // 5,120석: 연석 묶음 5,119개 뒤에 분리 묶음 160개. 커서는 끝이다
    const w = await world({ seats: 5_120, auto: TWO_SPLIT });
    const free = range(0, 160).flatMap((k) => [k * 32 + 1, k * 32 + 3]);
    const open = new Set(free);
    await take(w.eventId, range(0, 5_120).filter((i) => !open.has(i)));
    await setCursor(w, 5_279);
    const settled = await overlapped(160, () => askAgain(w), 8);
    expect(settled.filter((s) => s.status === 'rejected')).toEqual([]);
    expect(settled.flatMap((s) => (s.status === 'fulfilled' ? s.value.seatIds : [])).sort()).toEqual(free.map((i) => seatId('R', i)));
    expect(await soldSeats(w)).toBe(5_120);
  });

  test('S-T19 AL-13 ④ 지나간 빈자리 40개에 60건을 4건씩 겹쳐 보내면(처음 4건은 같은 비트맵을 본다) 40건만 서로 다른 자리를 잡고 20건은 409다', async () => {
    const w = await world({ seats: 320 });
    const free = range(100, 140);
    await take(w.eventId, range(0, 320).filter((i) => !free.includes(i)));
    const cur = seatKeys.autoCur(w.eventId);
    await redis.command(['HSET', cur, w.cursorField, '320'], { key: cur });
    // 처음 4건이 모두 비트맵을 읽을 때까지 기다려, 같은 자리들을 두고 다투게 한다
    let read = 0;
    let allRead = (): void => {};
    const gate = new Promise<void>((resolve) => (allRead = resolve));
    w.recorder.afterRead = async () => {
      if (++read === WIDTH) allRead();
      await gate;
    };
    const settled = await overlapped(60, () => askAgain(w));
    const got = settled.flatMap((s) => (s.status === 'fulfilled' ? s.value.seatIds : []));
    const refused = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as unknown] : []));
    expect(got.sort()).toEqual(free.map((i) => seatId('R', i)));
    expect(refused).toHaveLength(20);
    for (const e of refused) expect(e).toMatchObject({ code: 'MANUAL_SELECTION_REQUIRED' });
    expect(await soldSeats(w)).toBe(320);
  });
});
