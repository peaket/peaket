// 이어 찾기(공유 커서부터 최대 32쪽)가 자리를 못 찾으면, 자동 배정이 좌석 비트맵을 읽어 지나간 빈자리까지 찾는지 본다
// (S-T19, docs/features/seat-hold.md §3 'Lua가 샤드를 오래 막지 않게', ADR-0522). 저장소와 쓰임새는 진짜고, 장애(AL-10)만 끼워 넣는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Deadline, fakeClock, HotPathMetrics, type HotRedis, PlatformMetrics, RedisDeadlineError } from '@peaket/platform';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { type AutoAssignResult, type AutoCondition, type HoldResponse, MemorySeatStore, RedisSeatStore, seatKeys, SeatStoreUnavailable, type SeatSignals } from '../src/modules/inventory/index.js';
import { type AutoNextOptions, autoNextWorld, type AutoNextWorld, expectManual, expectPages, expectSameBits, ONE, type Page, seatId, takenIndexes } from './auto-next-world.js';

const NOW = Date.parse('2026-11-04T03:00:00.000Z');
const TWO: AutoCondition = { ...ONE, count: 2 };
const TWO_SPLIT: AutoCondition = { ...TWO, allowSplit: true };

const range = (from: number, to: number, step = 1): number[] => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

/** R석 다음에 S석이 있고, 좌석 색인은 따로 정하지 않으면 그 차례다 */
interface Scene extends AutoNextOptions {
  /** 공유 커서 */
  cursor: number;
  /** 빈 좌석 색인(나머지는 찼다) */
  free?: readonly number[];
}

async function world(o: Scene) {
  const clock = fakeClock({ now: NOW, monotonic: 50 });
  const store = new MemorySeatStore(clock);
  const w = await autoNextWorld(store, clock, o);
  const ev = store.db.event(w.eventId);
  const free = new Set(o.free);
  for (const d of w.defs) if (!free.has(d.index)) ev.bits.add(d.index);
  if (o.cursor > 0) ev.autoCur.set(w.cursorField, o.cursor);
  return { ...w, ev, clock, sharedCursor: () => ev.autoCur.get(w.cursorField) ?? 0 };
}

/** 320석이 매진되고 공유 커서가 끝에 있는 회차. 이어 찾기는 앞쪽 32묶음만 본다 */
const soldOut = (free: readonly number[], o: Partial<Scene> = {}) => world({ seats: 320, cursor: 320, free, ...o });

describe('자동 배정의 남은 자리 찾기 [S-T19]', () => {
  test.each<{ no: string; where: string; auto: AutoCondition; cursor: number; free: number[]; pages: Page[] }>([
    { no: '①', where: '앞', auto: ONE, cursor: 320, free: [10], pages: [[0, 32]] },
    { no: '②', where: '가운데', auto: ONE, cursor: 320, free: [100], pages: [[0, 32], [100, 1]] },
    { no: '③', where: '끝', auto: ONE, cursor: 320, free: [319], pages: [[0, 32], [319, 1]] },
    { no: '④', where: '가운데 연석', auto: TWO, cursor: 319, free: [100, 101], pages: [[0, 32], [100, 1]] },
    { no: '⑤', where: '끝 연석', auto: TWO, cursor: 319, free: [318, 319], pages: [[0, 32], [318, 1]] },
  ])('S-T19 AL-01 $no 320석 매진(커서 $cursor) 뒤 $where 자리 $free 이 풀리면 그 자리를 잡는다', async ({ auto, cursor, free, pages }) => {
    const w = await soldOut(free, { auto, cursor });
    expect(await w.ask()).toMatchObject({ seatIds: free.map((i) => seatId('R', i)), assignResult: 'FIRST' });
    expectPages(w, pages);
    expect(w.ev.bits.size).toBe(320);
  });

  // 320석의 좌석 차례와 좌석 색인이 다르다. 찬 좌석은 판의 좌석만 적히므로 틈의 비트는 0이다
  test.each<{ no: string; how: string; seatIndex: (i: number) => number; auto: AutoCondition; cursor: number; free: number[]; page: Page; result: AutoAssignResult }>([
    { no: '⑥', how: '거꾸로인 판의 연석', seatIndex: (i) => 319 - i, auto: TWO, cursor: 319, free: [100, 101], page: [100, 1], result: 'FIRST' },
    { no: '⑦', how: '세 칸씩 띄엄띄엄한 판의 연석', seatIndex: (i) => i * 3, auto: TWO, cursor: 319, free: [100, 101], page: [100, 1], result: 'FIRST' },
    // 연석 묶음 319개 뒤의 네 번째 분리 묶음(96~127번째 좌석)이다
    { no: '⑧', how: '거꾸로인 판의 분리', seatIndex: (i) => 319 - i, auto: TWO_SPLIT, cursor: 329, free: [100, 110], page: [322, 1], result: 'FIRST_SPLIT' },
    { no: '⑨', how: '세 칸씩 띄엄띄엄한 판의 분리', seatIndex: (i) => i * 3, auto: TWO_SPLIT, cursor: 329, free: [100, 110], page: [322, 1], result: 'FIRST_SPLIT' },
  ])('S-T19 AL-01 $no 좌석 색인이 $how 에서도 지나간 자리(차례 $free)만 골라 한 번에 잡는다', async ({ seatIndex, auto, cursor, free, page, result }) => {
    const w = await soldOut(free.map(seatIndex), { seatIndex, auto, cursor });
    expect(await w.ask()).toMatchObject({ seatIds: free.map((i) => seatId('R', i)), assignResult: result });
    expect(w.recorder.pages).toEqual([[0, 32], page]);
    expect(w.ev.bits.size).toBe(320);
  });

  test('S-T19 AL-02 ① 600석이 한 칸 걸러 찼을 때 분리 허용 두 장씩 사면 빈자리 300개가 겹침 없이 모두 나가고, 그다음 요청은 409다', async () => {
    const free = range(1, 600, 2);
    const w = await world({ seats: 600, cursor: 0, free, auto: TWO_SPLIT });
    const got: HoldResponse[] = [];
    for (let i = 0; i < 150; i++) got.push(await w.ask());
    expect(got.map((r) => [r.seatIds.length, r.assignResult])).toEqual(got.map(() => [2, 'FIRST_SPLIT']));
    expect(got.flatMap((r) => r.seatIds).sort()).toEqual(free.map((i) => seatId('R', i)));
    await expectManual(w.ask());
    expect(w.ev.bits.size).toBe(600);
  });

  test.each([
    { no: '①', what: '바로 뒤 한 자리', free: [1_024], asked: [1_024] },
    { no: '②', what: '맨 끝 한 자리', free: [1_099], asked: [1_099] },
    { no: '③', what: '뒤쪽 76자리 모두(묻는 것은 앞에서부터 32개까지)', free: range(1_024, 1_100), asked: range(1_024, 1_056) },
  ])('S-T19 AL-03 $no 1,100석에서 이어 찾기가 못 보는 1,024묶음 뒤가 비면($what) 32쪽 뒤에 한 쪽만 더 물어 앞자리를 잡는다', async ({ free, asked }) => {
    const w = await world({ seats: 1_100, cursor: 0, free });
    expect((await w.ask()).seatIds).toEqual([seatId('R', free[0]!)]);
    expect(w.recorder.pages.slice(0, 32)).toEqual(range(0, 1_024, 32).map((start) => [start, 32]));
    expect(w.recorder.pages.slice(32)).toEqual([[asked[0], asked.length]]);
    expect(w.recorder.groupSeats[32]).toEqual(asked);
    expect(w.recorder.readAt).toEqual([32]);
  });

  test.each<{ no: string; why: string; seats: number; auto: AutoCondition; free: number[]; pages: Page[] }>([
    { no: '①', why: '모두 참', seats: 40, auto: ONE, free: [], pages: [[0, 32], [32, 8]] },
    { no: '②', why: '두 장인데 떨어진 자리만 비고 분리를 허용하지 않음', seats: 41, auto: TWO, free: range(1, 41, 2), pages: [[0, 32], [32, 8]] },
    // 연석 묶음 39개 뒤에 분리 묶음 둘(좌석 32개와 8개)이 있다
    { no: '③', why: '두 장이고 분리를 허용하지만 빈자리가 하나뿐', seats: 40, auto: TWO_SPLIT, free: [35], pages: [[0, 32], [32, 9]] },
  ])('S-T19 AL-04 $no $why: 409이고, 비트맵을 한 번만 읽고 남은 자리를 묻지 않으며 좌석은 그대로다', async ({ seats, auto, free, pages }) => {
    const w = await world({ seats, cursor: 0, free, auto });
    await expectManual(w.ask());
    expect(w.recorder.pages).toEqual(pages);
    expect(w.recorder.readAt).toEqual([2]);
    expect(w.ev.bits.size).toBe(seats - free.length);
    expect(w.attempts.records.map((a) => [a.result, a.autoResult])).toEqual([['ERROR', 'MANUAL_REQUIRED']]);
  });

  test('S-T19 AL-04 ④ 매진 뒤 요청 하나에 핫패스 구간 hold.auto_leftover가 한 번 남는다(운영 확인)', async () => {
    const metrics = new PlatformMetrics('purchase-svc');
    const w = await soldOut([], { hotPath: new HotPathMetrics('purchase-svc').register(metrics.registry) });
    await expectManual(w.ask());
    const text = await metrics.registry.metrics();
    expect(text).toContain('hot_path_stage_seconds_count{service="purchase-svc",stage="hold.auto_leftover"} 1\n');
    expect(text).toContain('hot_path_stage_seconds_count{service="purchase-svc",stage="hold.auto"} 1\n');
  });

  // R석 320개(색인 0~319) 뒤에 S석 320개(320~639)가 있다. 커서는 목록의 끝이라 이어 찾기는 앞쪽 32묶음만 본다
  test.each<{ no: string; what: string; auto: AutoCondition; cursor: number; free: number[]; seats: string[]; result: AutoAssignResult }>([
    { no: '①', what: '1순위와 2순위가 함께 비면 1순위', auto: ONE, cursor: 640, free: [100, 400], seats: ['R0101'], result: 'FIRST' },
    { no: '②', what: '2순위만 비면 2순위', auto: ONE, cursor: 640, free: [400], seats: ['S0081'], result: 'SECOND' },
    { no: '③', what: '같은 등급이면 앞자리', auto: ONE, cursor: 640, free: [100, 200, 300], seats: ['R0101'], result: 'FIRST' },
    { no: '④', what: '1순위 연석이 앞쪽의 1순위 분리보다 먼저', auto: TWO_SPLIT, cursor: 658, free: [100, 102, 200, 201], seats: ['R0201', 'R0202'], result: 'FIRST' },
    { no: '⑤', what: '1순위 분리가 2순위 연석보다 먼저', auto: TWO_SPLIT, cursor: 658, free: [100, 102, 400, 401], seats: ['R0101', 'R0103'], result: 'FIRST_SPLIT' },
    { no: '⑥', what: '분리를 허용하지 않으면 2순위 연석', auto: TWO, cursor: 638, free: [100, 102, 400, 401], seats: ['S0081', 'S0082'], result: 'SECOND' },
    { no: '⑦', what: '2순위 연석도 없으면 2순위 분리', auto: TWO_SPLIT, cursor: 658, free: [100, 400, 402], seats: ['S0081', 'S0083'], result: 'SECOND_SPLIT' },
  ])('S-T19 AL-05 $no 지나간 자리 가운데 $what: $seats($result)', async ({ auto, cursor, free, seats, result }) => {
    const w = await soldOut(free, { second: 320, cursor, auto: { ...auto, secondTierId: 'S' } });
    expect(await w.ask()).toMatchObject({ seatIds: seats, assignResult: result });
    // 이어 찾기가 아니라 남은 자리 찾기가 한 번에 준 자리다
    expect([w.recorder.pages.length, w.recorder.readAt]).toEqual([2, [1]]);
  });

  test.each<{ no: string; where: string; seats: number; cursor: number; free: number[]; got: number; pages: Page[] }>([
    { no: '①', where: '첫 쪽', seats: 320, cursor: 0, free: [0, 100], got: 0, pages: [[0, 32]] },
    { no: '②', where: '처음으로 돌아온 쪽', seats: 320, cursor: 256, free: [10, 100], got: 10, pages: [[256, 32], [288, 32], [0, 32]] },
    { no: '③', where: '커서 뒤 끝 쪽(커서 앞에 더 좋은 자리가 있어도)', seats: 320, cursor: 256, free: [10, 319], got: 319, pages: [[256, 32], [288, 32]] },
    { no: '④', where: '32번째 쪽', seats: 1_100, cursor: 0, free: [1_023], got: 1_023, pages: range(0, 1_024, 32).map((s) => [s, 32]) },
  ])('S-T19 AL-06 $no 이어 찾기가 $where 에서 자리를 찾으면 비트맵을 읽지 않고, 묻는 쪽도 전과 같다', async ({ seats, cursor, free, got, pages }) => {
    const w = await world({ seats, cursor, free });
    expect((await w.ask()).seatIds).toEqual([seatId('R', got)]);
    expectPages(w, pages);
    expect(w.recorder.readAt).toEqual([]);
  });

  test.each([
    { no: '①', free: range(100, 140), got: 132, pages: [[0, 32], [100, 32], [132, 8]] as Page[] },
    { no: '②', free: range(100, 132), got: undefined, pages: [[0, 32], [100, 32]] as Page[] },
  ])('S-T19 AL-07 $no 비트맵을 읽은 바로 뒤 다른 사람들이 앞의 32자리를 모두 잡으면 다시 읽어, 남은 자리를 잡거나 없으면 409로 끝난다', async ({ free, got, pages }) => {
    const w = await soldOut(free);
    w.recorder.afterRead = async (n) => {
      if (n === 0) for (const i of free.slice(0, 32)) await w.pick(seatId('R', i));
    };
    if (got === undefined) await expectManual(w.ask());
    else expect((await w.ask()).seatIds).toEqual([seatId('R', got)]);
    expectPages(w, pages);
    expect(w.recorder.readAt).toEqual([1, 2]);
  });

  test('S-T19 AL-07 ③ 읽을 때마다 다른 사람들이 먼저 잡으면 남은 자리를 32번까지만 묻고, 자리가 더 남았어도 409로 끝난다', async () => {
    const w = await world({ seats: 2_200, cursor: 0, free: range(1_024, 2_200) });
    w.recorder.afterRead = async (n) => {
      for (const i of range(1_024 + n * 32, 1_056 + n * 32)) w.ev.bits.add(i);
    };
    await expectManual(w.ask());
    // 이어 찾기 32쪽(0~1,023) 뒤에 남은 자리 32쪽(1,024~2,047)이다
    expectPages(w, range(0, 2_048, 32).map((start) => [start, 32]));
    expect(w.ev.bits.size).toBe(2_048);
  });

  test('S-T19 AL-07 ④ 이어 찾기가 이미 물은 자리라도 그 뒤에 풀렸으면 잡는다', async () => {
    const w = await soldOut([]);
    w.recorder.afterAsk = async (n) => {
      if (n === 0) w.ev.bits.delete(5);
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 5)]);
    expectPages(w, [[0, 32], [5, 1]]);
  });

  test('S-T19 AL-07 ⑤ 비트맵을 읽은 뒤 같은 멱등 키의 요청이 먼저 잡으면 한 자리만 나가고 그 요청의 처음 응답을 돌려준다', async () => {
    const w = await soldOut([100, 200]);
    const who = w.person();
    const first: HoldResponse[] = [];
    w.recorder.afterRead = async () => {
      first.push(await w.other(who));
    };
    const answer = await w.ask(who);
    expect(answer.seatIds).toEqual([seatId('R', 100)]);
    expect([answer]).toEqual(first);
    expect(w.ev.bits.size).toBe(319);
    // 재생은 새 시도가 아니라 시도 기록을 남기지 않는다
    expect(w.attempts.records).toEqual([]);
  });

  test('S-T19 AL-08 ① S-T33 ⑤ 같은 계정이 방금 놓은 자리만 비었으면 한 번만 묻고 409고, 다른 계정은 그 자리를 잡는다', async () => {
    const w = await soldOut([100]);
    const who = w.person();
    w.ev.rel.set(who.accountId, new Map([[100, NOW + 30_000]]));
    await expectManual(w.ask(who));
    expectPages(w, [[0, 32], [100, 1]]);
    expect(w.ev.bits.size).toBe(319);
    expect((await w.ask()).seatIds).toEqual([seatId('R', 100)]);
  });

  test('S-T19 AL-08 ② S-T33 ⑤ 방금 놓은 자리가 앞의 32개를 다 채워도, 그것을 빼고 다시 골라 뒤의 자리를 잡는다', async () => {
    const mine = range(100, 140);
    const w = await soldOut([...mine, 200]);
    const who = w.person();
    w.ev.rel.set(who.accountId, new Map(mine.map((i) => [i, NOW + 30_000])));
    expect((await w.ask(who)).seatIds).toEqual([seatId('R', 200)]);
    expectPages(w, [[0, 32], [100, 32], [132, 9]]);
    expect(w.recorder.groupSeats[2]).toEqual([...range(132, 140), 200]);
  });

  test('S-T19 AL-09 ① 띄엄띄엄 고른 묶음(1,050·1,090) 가운데 둘째를 잡으면, 공유 커서는 첫 묶음의 차례 + 2로 가고 잡은 묶음의 다음(1,091)을 넘지 않는다', async () => {
    const w = await world({ seats: 1_100, cursor: 0, free: [1_050, 1_090] });
    w.recorder.afterRead = async () => {
      await w.pick(seatId('R', 1_050));
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 1_090)]);
    expect(w.recorder.groupSeats[32]).toEqual([1_050, 1_090]);
    expect(w.sharedCursor()).toBe(1_052);
  });

  test('S-T19 AL-09 ② 끝에 있던 공유 커서는 앞의 돌아온 자리를 잡아도 뒤로 가지 않는다', async () => {
    const w = await soldOut([100]);
    await w.ask();
    expect(w.sharedCursor()).toBe(320);
  });

  /** 503의 까닭·미룸 지표를 적는 신호 */
  const recorded = () => {
    const calls: string[] = [];
    return { calls, luaError: (script, code) => void calls.push(`${script}:${code}`), holdDeferred: (reason) => void calls.push(reason) } satisfies SeatSignals & { calls: string[] };
  };

  test('S-T19 AL-10 ① 비트맵 읽기가 일시 장애면 503이고 시도 기록과 미룸 지표가 커서 읽기의 장애와 같으며, 빈자리가 있어도 잡지 않는다', async () => {
    const down = new SeatStoreUnavailable(new Error('down'));
    const run = async (fail: 'cursorFails' | 'readFails') => {
      const signals = recorded();
      const w = await soldOut([100], { signals });
      w.recorder[fail] = down;
      const error: unknown = await w.ask().catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'STORE_UNAVAILABLE', cause: down });
      expect(w.ev.bits.size).toBe(319);
      return { records: w.attempts.records.map((r) => ({ ...r, eventId: '', accountId: '', purchaseSessionId: '' })), signals: signals.calls, pages: w.recorder.pages.length };
    };
    const byRead = await run('readFails');
    const byCursor = await run('cursorFails');
    expect(byRead.records).toEqual(byCursor.records);
    expect(byRead.records).toMatchObject([{ mode: 'AUTO', seatIds: [], tierId: 'R', result: 'ERROR' }]);
    expect(byRead.records[0]).not.toHaveProperty('autoResult');
    expect([byRead.signals, byCursor.signals]).toEqual([['store_unavailable'], ['store_unavailable']]);
    expect([byRead.pages, byCursor.pages]).toEqual([1, 0]);
  });

  test('S-T19 AL-10 ② 일시 장애가 아닌 오류는 바꾸지 않고 던지고 시도 기록 ERROR 하나를 남긴다', async () => {
    const bug = new Error('WRONGTYPE');
    const w = await soldOut([100]);
    w.recorder.readFails = bug;
    await expect(w.ask()).rejects.toBe(bug);
    expect(w.attempts.records.map((r) => [r.result, r.autoResult])).toEqual([['ERROR', undefined]]);
  });

  test('S-T19 AL-10 ③ 비트맵 읽기와 남은 자리 묻기는 그때 남은 시간을 마감으로 받는다', async () => {
    const w = await soldOut([100]);
    w.recorder.afterAsk = async (n) => {
      if (n === 0) w.clock.advance(20);
    };
    w.recorder.afterRead = async () => {
      w.clock.advance(10);
    };
    expect((await w.ask(w.person(), Deadline.after(60, w.clock))).seatIds).toEqual([seatId('R', 100)]);
    expect(w.recorder.readOptions).toEqual([{ deadlineMs: 40 }]);
    expect(w.recorder.askOptions).toEqual([{ deadlineMs: 60 }, { deadlineMs: 30 }]);
  });

  test('S-T19 AL-10 ④ 이어 찾기를 마쳤을 때 남은 시간이 5ms보다 적으면 비트맵을 읽지 않고 504다', async () => {
    const w = await soldOut([100]);
    w.recorder.afterAsk = async () => {
      w.clock.advance(56);
    };
    await expect(w.ask(w.person(), Deadline.after(60, w.clock))).rejects.toMatchObject({ code: 'DEADLINE_EXCEEDED' });
    expect([w.recorder.pages.length, w.recorder.readAt]).toEqual([1, []]);
    expect(w.ev.bits.size).toBe(319);
  });

  test('S-T19 AL-14 ① 남은 자리를 잡으면 시도 기록 HELD 하나를 남기고, 구매 세션의 첫 홀드일 때만 퍼널 first_hold를 센다', async () => {
    const funnel: string[] = [];
    const w = await soldOut([100, 200], { funnel: { count: (eventId, stage) => void funnel.push(`${eventId}:${stage}`) } });
    const who = w.person();
    await w.ask(who);
    await w.ask({ ...who, idempotencyKey: randomUUID() });
    expectPages(w, [[0, 32], [100, 2], [0, 32], [200, 1]]);
    const held = {
      eventId: w.eventId,
      accountId: who.accountId,
      purchaseSessionId: who.purchaseSessionId,
      journeyId: 'jny-1',
      mode: 'AUTO',
      tierId: 'R',
      sectionId: 'SEC-R',
      result: 'HELD',
      autoResult: 'FIRST',
      heldAtMs: NOW,
      occurredAtMs: NOW,
      latencyMs: 0,
    };
    expect(w.attempts.records).toEqual([
      { ...held, seatIds: ['R0101'], firstHeldInSession: true },
      { ...held, seatIds: ['R0201'], firstHeldInSession: false },
    ]);
    expect(funnel).toEqual([`${w.eventId}:first_hold`]);
  });

  type Hall = Awaited<ReturnType<typeof world>>;
  /** 정책 한도 2석(회차 한도는 4석) */
  const LIMIT_TWO = [{ version: 1, name: '1인 2매', rounds: 'ALL', rule: { then: { limitPerPerson: 2 } } }] satisfies AutoNextOptions['salePolicy'];
  // 비트맵을 읽은 뒤에 바뀐 회차·계정·세션을 자동 배정 Lua가 거절한다. 이어 찾기에서 받은 때와 같은 답이어야 한다
  test.each<{ no: string; what: string; change: (w: Hall, who: ReturnType<AutoNextWorld['person']>) => unknown; code: string; result: string; signals: string[] }>([
    { no: '②', what: '판매가 멈추면', change: (w) => w.ev.ctl.set('paused', '1'), code: 'PAUSED', result: 'ERROR', signals: [] },
    {
      no: '③',
      what: '같은 계정이 정책 한도 2석(회차 한도는 4석)을 채우면',
      change: async (w, who) => {
        for (const id of ['R0201', 'R0202']) await w.pick(id, { ...who, idempotencyKey: randomUUID() });
      },
      code: 'QUOTA_EXCEEDED',
      result: 'LIMIT',
      signals: [],
    },
    { no: '④', what: '구매 세션이 끝나면', change: (w, who) => w.ev.sessionHolds.set(who.purchaseSessionId, { holds: new Map(), first: false, ended: true }), code: 'SESSION_NOT_FOUND', result: 'ERROR', signals: [] },
    { no: '⑤', what: '같은 멱등 키가 다른 요청에 쓰이면', change: (w, who) => w.pick('R0201', who), code: 'IDEM_REUSED', result: 'ERROR', signals: [] },
    {
      no: '⑥',
      what: '세대 키가 없어지면',
      change: (w) => {
        w.ev.epoch = undefined;
      },
      code: 'NOT_READY',
      result: 'ERROR',
      signals: ['hold:NOT_READY', 'not_ready'],
    },
  ])('S-T19 AL-14 $no 비트맵을 읽은 뒤 $what 409 수동 선택이 아니라 $code 이고, 시도 기록 $result 하나를 남기며 자리를 잡지 않는다', async ({ change, code, result, signals }) => {
    const seen = recorded();
    const w = await soldOut([100, 200, 201], { signals: seen, salePolicy: LIMIT_TWO });
    const who = w.person();
    w.recorder.afterRead = async () => {
      await change(w, who);
    };
    await expect(w.ask(who)).rejects.toMatchObject({ code });
    expectPages(w, [[0, 32], [100, 3]]);
    expect(w.ev.bits.has(100)).toBe(false);
    expect(w.attempts.records).toHaveLength(1);
    expect(w.attempts.records).toMatchObject([{ mode: 'AUTO', seatIds: [], tierId: 'R', result }]);
    expect(w.attempts.records[0]).not.toHaveProperty('autoResult');
    expect(seen.calls).toEqual(signals);
  });

  test.each([
    { no: '⑦', what: '일시 장애', down: new SeatStoreUnavailable(new Error('down')), signals: ['store_unavailable'] },
    { no: '⑧', what: '메모리 부족', down: new SeatStoreUnavailable(new Error('OOM'), 'oom'), signals: ['hold:OOM', 'store_unavailable'] },
  ])('S-T19 AL-14 $no 남은 자리를 묻다가 좌석 저장소가 $what 이면 503이고 시도 기록 ERROR 하나를 남기며, 다시 묻지 않는다', async ({ down, signals }) => {
    const seen = recorded();
    const w = await soldOut([100], { signals: seen });
    w.recorder.beforeAsk = async (n) => {
      if (n > 0) throw down;
    };
    await expect(w.ask()).rejects.toMatchObject({ code: 'STORE_UNAVAILABLE', cause: down });
    expect(w.recorder.readAt).toEqual([1]);
    expect(w.ev.bits.size).toBe(319);
    expect(w.attempts.records.map((r) => [r.result, r.autoResult])).toEqual([['ERROR', undefined]]);
    expect(seen.calls).toEqual(signals);
  });

  test('S-T19 AL-14 ⑨ 남은 자리의 홀드는 판매 종료 + 1일까지, 구매 세션의 홀드 목록은 최대 체류 + 60초까지 산다', async () => {
    const maxStayUntilMs = NOW + 45 * 60_000;
    const w = await soldOut([100], { maxStayUntilMs });
    const who = w.person();
    await w.ask(who);
    expectPages(w, [[0, 32], [100, 1]]);
    expect(w.ev.expireAt.get(seatKeys.hold(w.eventId, 100))).toBe(w.saleEndsAtMs + 86_400_000);
    expect(w.ev.expireAt.get(seatKeys.holds(w.eventId, who.purchaseSessionId))).toBe(maxStayUntilMs + 60_000);
  });

  /** 32석씩 끊은 묶음마다 앞에서부터 한 칸씩 걸러 counts[k]자리만 비운다(많아야 16자리) */
  const dotted = (counts: readonly number[]): number[] => counts.flatMap((n, k) => range(k * 32 + 1, k * 32 + 1 + n * 2, 2));
  const times = (n: number, count: number): number[] => Array.from({ length: n }, () => count);
  // 커서는 목록의 끝이라 이어 찾기는 앞쪽 32묶음만 보고 못 찾는다. page는 그 뒤에 남은 자리로 묻는 [첫 묶음의 차례, 묶음 수],
  // asked는 그때 넘기는 좌석 색인 전부다(넘긴 차례 그대로)
  test.each<{ no: string; what: string; scene: Partial<Scene>; page: Page; asked: number[]; got: number[] }>([
    // 1,216석이 서로 떨어져 있어 분리 묶음 38개뿐이고, 뒤의 6개가 통째로 비었다
    { no: '①', what: '32석이 모두 빈 분리 묶음은 4개(128석)', scene: { seats: 1_216, apart: true, auto: TWO_SPLIT, cursor: 38, free: range(1_024, 1_216) }, page: [32, 4], asked: range(1_024, 1_152), got: [1_024, 1_025] },
    { no: '②', what: '4장 연석은 32개(128석)', scene: { auto: { ...ONE, count: 4 }, cursor: 317, free: range(100, 180) }, page: [100, 32], asked: range(100, 132).flatMap((i) => range(i, i + 4)), got: range(100, 104) },
    { no: '③', what: '5장 연석은 25개(125석)', scene: { auto: { ...ONE, count: 5 }, cursor: 316, free: range(100, 200) }, page: [100, 25], asked: range(100, 125).flatMap((i) => range(i, i + 5)), got: range(100, 105) },
    { no: '④', what: '8장 연석은 16개(128석)', scene: { auto: { ...ONE, count: 8 }, cursor: 313, free: range(100, 200) }, page: [100, 16], asked: range(100, 116).flatMap((i) => range(i, i + 8)), got: range(100, 108) },
    // 아래는 320석: 연석 묶음 319개 뒤에 32석짜리 분리 묶음 10개
    { no: '⑤', what: '빈자리 수가 다른 분리 묶음의 합이 정확히 128석이면 아홉 묶음 모두', scene: { auto: TWO_SPLIT, cursor: 329, free: dotted([...times(7, 16), 10, 6, 4]) }, page: [319, 9], asked: dotted([...times(7, 16), 10, 6]), got: [1, 3] },
    { no: '⑥', what: '한 석이라도 넘으면(129석) 그 앞까지', scene: { auto: TWO_SPLIT, cursor: 329, free: dotted([...times(7, 16), 10, 7]) }, page: [319, 8], asked: dotted([...times(7, 16), 10]), got: [1, 3] },
    { no: '⑦', what: '넘치는 묶음에서 멈추고 뒤의 작은 묶음을 당겨 넣지 않는다', scene: { auto: TWO_SPLIT, cursor: 329, free: dotted([...times(7, 16), 10, 7, 4]) }, page: [319, 8], asked: dotted([...times(7, 16), 10]), got: [1, 3] },
    { no: '⑧', what: '한 자리씩만 빈 앞의 두 묶음은 좌석 수에 넣지 않고 그 뒤의 8개', scene: { auto: TWO_SPLIT, cursor: 329, free: dotted([1, 1, ...times(8, 16)]) }, page: [321, 8], asked: dotted([0, 0, ...times(8, 16)]), got: [65, 67] },
    // 1,216석: 연석 묶음 1,215개 뒤에 분리 묶음 38개
    { no: '⑨', what: '두 자리씩만 빈 분리 묶음은 32개(64석)', scene: { seats: 1_216, auto: TWO_SPLIT, cursor: 1_253, free: dotted(times(38, 2)) }, page: [1_215, 32], asked: dotted(times(32, 2)), got: [1, 3] },
  ])('S-T19 AL-15 $no 남은 자리를 한 번에 묻는 양(128석까지, 분리 묶음은 빈 좌석만): $what', async ({ scene, page, asked, got }) => {
    const w = await soldOut([], { perAccountLimit: 10, ...scene });
    expect((await w.ask()).seatIds).toEqual(got.map((i) => seatId('R', i)));
    expect(w.recorder.pages).toEqual([[0, 32], page]);
    expect(w.recorder.groupIndexes[1]!.flat()).toEqual(asked);
  });

  test('S-T19 AL-15 ⑩ 분리 묶음은 빈 좌석을 선호 차례 그대로 넘긴다: 색인이 거꾸로인 판에서도 색인이 아니라 차례가 앞선 두 자리를 준다', async () => {
    const seatIndex = (i: number) => 319 - i;
    const free = [100, 110, 120].map(seatIndex);
    const w = await soldOut(free, { seatIndex, auto: TWO_SPLIT, cursor: 329 });
    expect((await w.ask()).seatIds).toEqual([seatId('R', 100), seatId('R', 110)]);
    expect(w.recorder.groupIndexes[1]).toEqual([[219, 209, 199]]);
  });

  test('S-T19 AL-15 ⑪ 비트맵을 읽은 뒤 묶음의 앞 두 자리를 다른 사람이 잡아도, 같은 묶음의 다음 빈자리를 한 번에 준다', async () => {
    const w = await soldOut(dotted(times(10, 16)), { auto: TWO_SPLIT, cursor: 329 });
    w.recorder.afterRead = async () => {
      for (const i of [1, 3]) await w.pick(seatId('R', i));
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 5), seatId('R', 7)]);
    expect(w.recorder.pages).toEqual([[0, 32], [319, 8]]);
  });

  test('S-T19 AL-15 ⑫ 물은 분리 묶음 8개를 다른 사람들이 모두 잡으면 다시 읽어 다음 묶음으로 넘어가 잡는다', async () => {
    const w = await soldOut(dotted(times(10, 16)), { auto: TWO_SPLIT, cursor: 329 });
    w.recorder.afterRead = async (n) => {
      if (n === 0) for (const i of dotted(times(8, 16))) await w.pick(seatId('R', i));
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 257), seatId('R', 259)]);
    expect(w.recorder.pages).toEqual([[0, 32], [319, 8], [327, 2]]);
  });

  test('S-T19 AL-15 ⑬ 앞의 분리 묶음 16개에 같은 계정이 방금 놓은 자리만 비었으면, 8개씩 두 번 거절당한 묶음을 모두 빼고 그다음 묶음으로 넘어가 잡는다', async () => {
    // 640석: 연석 묶음 639개 뒤에 분리 묶음 20개
    const w = await world({ seats: 640, cursor: 659, free: dotted(times(20, 16)), auto: TWO_SPLIT });
    const who = w.person();
    w.ev.rel.set(who.accountId, new Map(dotted(times(16, 16)).map((i) => [i, NOW + 30_000])));
    expect((await w.ask(who)).seatIds).toEqual([seatId('R', 513), seatId('R', 515)]);
    expect(w.recorder.pages).toEqual([[0, 32], [639, 8], [647, 8], [655, 4]]);
  });

  test('S-T19 AL-15 ⑭ 두 자리씩만 빈 분리 묶음 250개에서 물을 때마다 그 묶음들을 다른 200명이 먼저 사도, 자리가 남았으므로 409가 아니라 201번째 묶음을 잡는다', async () => {
    // 8,000석: 연석 묶음 7,999개 뒤에 분리 묶음 250개
    const w = await world({ seats: 8_000, cursor: 8_249, free: dotted(times(250, 2)), auto: TWO_SPLIT });
    let buyers = 200;
    w.recorder.beforeAsk = async (n, i) => {
      if (n === 0) return;
      for (const g of i.groups.slice(0, buyers)) {
        for (const s of g.seats) w.ev.bits.add(s.index);
        buyers--;
      }
    };
    expect((await w.ask()).seatIds).toEqual([seatId('R', 200 * 32 + 1), seatId('R', 200 * 32 + 3)]);
    expect(buyers).toBe(0);
  });

  test('S-T19 AL-15 ⑰ 한 요청이 남은 자리를 잡은 뒤 같은 묶음의 다른 자리가 풀리면, 다음 요청이 그 자리를 잡는다(함께 쓰는 후보 목록은 바뀌지 않는다)', async () => {
    const w = await soldOut([129, 131], { auto: TWO_SPLIT, cursor: 329 });
    expect((await w.ask()).seatIds).toEqual([seatId('R', 129), seatId('R', 131)]);
    for (const i of [133, 135]) w.ev.bits.delete(i);
    expect((await w.ask()).seatIds).toEqual([seatId('R', 133), seatId('R', 135)]);
    expect(w.recorder.pages).toEqual([[0, 32], [323, 1], [0, 32], [323, 1]]);
  });

  /** 후보 묶음 하나: 연석은 그 좌석 모두, 분리는 32석 가운데 앞의 빈 좌석을 매수만큼 잡는다 */
  interface Group {
    result: AutoAssignResult;
    split: boolean;
    seats: number[];
  }
  /** 정본(seat-hold.md §3)의 후보 차례: 1순위 연석 → 1순위 분리 → 2순위 연석 → 2순위 분리. 등급마다 좌석은 한 줄이다 */
  function groupsOf(o: { seats: number; second: number; count: number; allowSplit: boolean }): Group[] {
    const tier = (from: number, size: number, result: 'FIRST' | 'SECOND'): Group[] => {
      if (size < o.count) return [];
      const blocks = range(from, from + size - o.count + 1).map((i): Group => ({ result, split: false, seats: range(i, i + o.count) }));
      const chunks = range(from, from + size, 32).map((i): Group => ({ result: `${result}_SPLIT`, split: true, seats: range(i, Math.min(i + 32, from + size)) }));
      return o.allowSplit && o.count > 1 ? [...blocks, ...chunks] : blocks;
    };
    return [...tier(0, o.seats, 'FIRST'), ...tier(o.seats, o.second, 'SECOND')];
  }
  /** 이어 찾기가 찾는 묶음의 차례: 공유 커서부터 32묶음씩 32쪽(도는 사이 다른 요청은 없다) */
  function walk(total: number, shared: number, fits: (g: number) => boolean): number | undefined {
    let start = shared % total;
    for (let page = 0; page < 32; page++) {
      const end = Math.min(start + 32, total);
      const hit = range(start, end).find(fits);
      if (hit !== undefined) return hit;
      start = Math.max(end, shared) % total;
    }
    return undefined;
  }

  test('S-T19 AL-11 무작위 크기·매수·분리·2순위·커서·빈자리에서, 이어 찾기가 찾으면 그 좌석, 못 찾으면 목록에서 가장 앞의 맞는 묶음을 주고, 맞는 묶음이 하나도 없을 때만 409다', async () => {
    const seen: Record<string, number> = { walk: 0, manual: 0, FIRST: 0, FIRST_SPLIT: 0, SECOND: 0, SECOND_SPLIT: 0 };
    const scene = fc
      .record({
        count: fc.integer({ min: 1, max: 4 }),
        allowSplit: fc.oneof({ weight: 2, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
        seats: fc.oneof({ weight: 30, arbitrary: fc.integer({ min: 4, max: 150 }) }, { weight: 1, arbitrary: fc.integer({ min: 1_000, max: 1_200 }) }),
        second: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 3, arbitrary: fc.integer({ min: 1, max: 150 }) }),
      })
      .chain((s) => {
        const total = s.seats + s.second;
        return fc.record({
          ...{ count: fc.constant(s.count), allowSplit: fc.constant(s.allowSplit), seats: fc.constant(s.seats), second: fc.constant(s.second) },
          // 반은 커서가 끝(매진 뒤)이다. 이때 이어 찾기는 앞쪽 32묶음만 본다
          cursor: fc.oneof(fc.nat(groupsOf(s).length), fc.constant(groupsOf(s).length)),
          // 몇 자리만 비었거나, 이어진 자리가 비었거나, 한 칸씩 걸러 비었다
          free: fc.oneof(
            fc.uniqueArray(fc.nat(total - 1), { maxLength: 8 }),
            fc.tuple(fc.nat(total - 1), fc.integer({ min: 1, max: 6 })).map(([from, n]) => range(from, Math.min(from + n, total))),
            fc.tuple(fc.nat(total - 1), fc.integer({ min: 2, max: 5 }), fc.integer({ min: 2, max: 8 })).map(([from, step, n]) => range(from, Math.min(from + step * n, total), step)),
          ),
        });
      });
    await fc.assert(
      fc.asyncProperty(scene, async ({ count, allowSplit, seats, second, cursor, free }) => {
        const groups = groupsOf({ seats, second, count, allowSplit });
        const isFree = new Set(free);
        const picked = (g: number) => groups[g]!.seats.filter((i) => isFree.has(i)).slice(0, count);
        const fits = (g: number) => picked(g).length === count;
        const byWalk = walk(groups.length, cursor, fits);
        const want = byWalk ?? range(0, groups.length).find(fits);
        const w = await world({ seats, second, cursor, free, auto: { ...ONE, count, allowSplit, ...(second > 0 ? { secondTierId: 'S' } : {}) } });

        if (want === undefined) {
          await expectManual(w.ask());
          expect(w.ev.bits.size).toBe(seats + second - free.length);
          expect(w.sharedCursor()).toBe(cursor);
          seen.manual!++;
        } else {
          const { result } = groups[want]!;
          expect(await w.ask()).toMatchObject({ seatIds: picked(want).map((i) => w.defs[i]!.seatId), assignResult: result });
          expect(w.sharedCursor()).toBeLessThanOrEqual(Math.max(cursor, want + 1));
          seen[byWalk === undefined ? result : 'walk']!++;
        }
        // 도는 사이 다른 요청이 없으므로 이어 찾기가 찾으면 읽지 않고, 못 찾으면 한 번 읽고 많아야 한 번 묻는다
        expect(w.recorder.readAt.length).toBe(byWalk === undefined ? 1 : 0);
        expect(w.recorder.pages.length - (w.recorder.readAt[0] ?? w.recorder.pages.length)).toBe(byWalk === undefined && want !== undefined ? 1 : 0);
      }),
      { seed: 20_261_223, numRuns: 600 },
    );
    // 고정한 seed가 모든 갈래(이어 찾기, 409, 남은 자리의 결과 유형 넷)를 지났는지 본다
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThanOrEqual(10);
    // 600경우를 다 본다. 느린 CI 러너에서 기본 5초를 넘었다(2026-12-25 실행 51801377891)
  }, 30_000);
});

describe('좌석 비트맵 읽기 takenSeats [S-T19]', () => {
  test('S-T19 AL-12 ① 메모리 저장소는 바이트마다 높은 비트부터 찬 좌석을 적고, 아무것도 잡지 않은 회차는 모두 빈 것으로 읽는다', async () => {
    const clock = fakeClock({ now: NOW, monotonic: 50 });
    const store = new MemorySeatStore(clock);
    const w = await autoNextWorld(store, clock, { seats: 100 });
    expect(takenIndexes(await store.takenSeats(w.eventId), 200)).toEqual([]);
    for (const i of [0, 7, 9, 64, 99]) await w.pick(seatId('R', i));
    expectSameBits(await store.takenSeats(w.eventId), [0x81, 0x40, 0, 0, 0, 0, 0, 0, 0x80, 0, 0, 0, 0x10]);
  });

  test('S-T19 AL-12 ② Redis 저장소는 받은 마감과 비트맵 키(클러스터가 노드를 고르는 값)를 연결에 넘기고, 마감을 넘기면 일시 장애(SeatStoreUnavailable)로 던진다', async () => {
    const late = new RedisDeadlineError(37);
    const calls: { key: string | undefined; deadlineMs: number | undefined }[] = [];
    const fail = async (key?: string, o?: { deadlineMs?: number }): Promise<never> => {
      calls.push({ key, deadlineMs: o?.deadlineMs });
      throw late;
    };
    const redis: HotRedis = { command: (_a, o) => fail(o?.key, o), evalScript: (_s, keys, _a, o) => fail(keys[0], o), sendCommand: () => fail(), close: async () => {} };
    const error: unknown = await new RedisSeatStore(redis).takenSeats('ev-x', { deadlineMs: 37 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SeatStoreUnavailable);
    expect(error).toMatchObject({ reason: 'unavailable', cause: late });
    expect(calls).toEqual([{ key: seatKeys.bitmap('ev-x'), deadlineMs: 37 }]);
  });
});
