// 좌석 바꾸기가 좌석 Redis만 바꾸고 구매 세션의 홀드 좌석 목록을 못 고쳤을 때(503)와, 같은 요청을 다시 보내 맞추는 것을 실제 Valkey 8.1로 돈다
// (docs/features/seat-hold.md §3 '홀드 좌석 변경', ADR-0492 결정 4, ADR-0511, 계획 docs/review/plans/FIX-amend-503-2026-12-22.md AR-09).
// 화면 시험 apps/web/src/_pages/seats/model/amend-503.test.mjs의 가짜 서버가 여기서 확인한 답을 흉내 낸다. 답이 바뀌면 그쪽도 고친다.
import 'reflect-metadata';
import { type CallOptions, createHotRedis, Deadline, fakeClock, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  HOLD_PROBLEMS,
  HoldError,
  ManageHolds,
  type ManageHoldsDeps,
  MemorySeatMap,
  RedisHoldLifecycle,
  RedisPurchaseSessionStore,
  RedisSeatStore,
  SeatStoreUnavailable,
  seatKeys,
} from '../src/modules/inventory/index.js';
import { claimsOf, ISS, newKey, signAdmission } from '../test/admission-fixtures.js';
import { ACCOUNT_A, DAY, held, holdInput, idx, newEvent, SEAT_COUNT, SEAT_DEFS } from '../test/hold-cases.js';
import { newJti, openInput } from '../test/purchase-session-cases.js';
import { streamItems } from './seat-stream.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;
/** 호출 마감을 5초로 늘린다. 바쁜 시험 PC에서 기본 마감 100ms를 넘기면 여기서 만들지 않은 503이 섞인다(마감은 이 시험이 보는 것이 아니다, seat-model/system.ts와 같은 까닭) */
const patient = (r: HotRedis): HotRedis => ({
  command: (args: string[], o?: CallOptions) => r.command(args, { ...o, deadlineMs: 5_000 }),
  sendCommand: (args) => r.command(args, { key: args[1], deadlineMs: 5_000 }),
  evalScript: (script, keys, args, o) => r.evalScript(script, keys, args, { ...o, deadlineMs: 5_000 }),
  close: () => r.close(),
});
beforeAll(async () => {
  valkey = await startValkey();
  redis = patient(await createHotRedis({ url: valkey.url }));
});
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const key = newKey('k1');
type Change = Parameters<ManageHolds['amend']>[0]['change'];
type Sessions = ManageHoldsDeps['sessions'];

/** 진짜 세션 저장소를 그대로 부르되, 홀드 좌석 목록 쓰기만 정한 횟수만큼 실패시킨다 */
function withFailingList(real: RedisPurchaseSessionStore) {
  let failures = 0;
  const sessions: Sessions = {
    read: (jti) => real.read(jti),
    extendSession: (jti, kind, o) => real.extendSession(jti, kind, o),
    heldSeats: (jti, holdId, o) => real.heldSeats(jti, holdId, o),
    sessionHolds: (jti, o) => real.sessionHolds(jti, o),
    forgetHold: (jti, holdId, o) => real.forgetHold(jti, holdId, o),
    recordHold: async (jti, holdId, seatIds, o, idleUntilMs) => {
      if (failures > 0) {
        failures -= 1;
        throw new SeatStoreUnavailable('시험: 목록 쓰기 실패');
      }
      return real.recordHold(jti, holdId, seatIds, o, idleUntilMs);
    },
  };
  return { sessions, failNext: (times: number) => void (failures = times) };
}

/** 진짜 홀드 Lua를 그대로 부르되, 좌석을 바꾼 직후에 시험이 정한 일을 한다(남은 시간을 줄인다) */
class LifecycleWithAfterAmend extends RedisHoldLifecycle {
  afterAmend: () => void = () => undefined;
  override async amend(...args: Parameters<RedisHoldLifecycle['amend']>): ReturnType<RedisHoldLifecycle['amend']> {
    const r = await super.amend(...args);
    this.afterAmend();
    return r;
  }
}

/** 답한 좌석(해제는 null), 거절이면 오류 코드 */
const answer = (p: Promise<{ seatIds: string[] } | null | void>): Promise<string[] | null | string> =>
  p.then(
    (r) => (r ? r.seatIds : null),
    (e: unknown) => {
      if (e instanceof HoldError) return e.code;
      throw e;
    },
  );

/** seats를 잡은 구매 세션 하나와 그 쓰임새 */
async function stage(seats: string[]) {
  const eventId = newEvent();
  const jti = newJti();
  const keepUntilMs = Date.now() + 2 * DAY;
  const store = new RedisSeatStore(redis);
  const real = new RedisPurchaseSessionStore(redis);
  await store.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs });
  await real.open(openInput({ now: () => Date.now() }, jti, { accountId: ACCOUNT_A, eventId }));
  const { holdId, expiresAtMs } = held(await store.hold(holdInput(eventId, seats, { accountId: ACCOUNT_A, purchaseSessionId: jti, keepUntilMs })));
  await real.recordHold(jti, holdId, seats, {}, expiresAtMs);

  const seatMap = new MemorySeatMap();
  seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: Date.now() + DAY }, SEAT_DEFS);
  const { sessions, failNext } = withFailingList(real);
  const lifecycle = new LifecycleWithAfterAmend(redis);
  const uc = new ManageHolds({ lifecycle, seatMap, sessions, keys: new Map([['k1', key.pub]]), issuer: ISS, clock: systemClock });
  const c = { accountId: ACCOUNT_A, purchaseSessionId: jti, holdId };
  const token = signAdmission(key, claimsOf({ nowMs: Date.now(), jti, accountId: ACCOUNT_A, eventId }));

  const cmd = (k: string, args: string[]) => redis.command(args, { key: k });
  const quotaKey = seatKeys.quota(eventId, ACCOUNT_A);
  const relKey = seatKeys.rel(eventId, ACCOUNT_A);
  const heldBySeatRedis = async (seatId: string) => {
    const bit = Number(await cmd(seatKeys.bitmap(eventId), ['GETBIT', seatKeys.bitmap(eventId), String(idx(seatId))]));
    const owner = await cmd(seatKeys.hold(eventId, idx(seatId)), ['HGET', seatKeys.hold(eventId, idx(seatId)), 'holdId']);
    expect(String(owner ?? '')).toBe(bit === 1 ? holdId : '');
    return bit === 1;
  };
  const rel = async (seatId: string) => {
    const v = await cmd(relKey, ['ZSCORE', relKey, String(idx(seatId))]);
    return v === null || v === undefined ? null : Number(v);
  };
  return {
    failNext,
    amend: (change: Change) => answer(uc.amend({ ...c, change })),
    amendRaw: (change: Change) => uc.amend({ ...c, change }),
    /** 좌석을 바꾼 직후 남은 시간이 leftMs가 되는 바꾸기(시험 시계라 실제로 기다리지 않는다) */
    amendLeaving: (leftMs: number, change: Change) => {
      const clock = fakeClock();
      lifecycle.afterAmend = () => {
        clock.advance(1_000 - leftMs);
        lifecycle.afterAmend = () => undefined;
      };
      return uc.amend({ ...c, change, deadline: Deadline.after(1_000, clock) });
    },
    pauseSale: (on: boolean) => cmd(seatKeys.ctl(eventId), on ? ['HSET', seatKeys.ctl(eventId), 'paused', '1'] : ['HDEL', seatKeys.ctl(eventId), 'paused']),
    read: () => answer(uc.read({ token, accountId: ACCOUNT_A, holdId })),
    release: () => answer(uc.release(c)),
    extend: () => answer(uc.extend(c)),
    list: () => real.heldSeats(jti, holdId),
    /** 좌석 Redis에 이 홀드로 잡힌 좌석과 계정 보유 수 */
    seats: async () => {
      const on: string[] = [];
      for (const s of ['A01', 'A02', 'A03']) if (await heldBySeatRedis(s)) on.push(s);
      return { on, quota: Number((await cmd(quotaKey, ['GET', quotaKey])) ?? 0) };
    },
    /** 다시 보낸 요청이 건드리면 안 되는 것: 좌석 사건, 보유 수, 30초 다시 잡기 시각 */
    traces: async () => ({
      events: (await streamItems(redis, eventId)).map((x) => ({ id: x.id, type: x.fields.type, seatId: x.fields.seatId })),
      quota: Number((await cmd(quotaKey, ['GET', quotaKey])) ?? 0),
      rel: { A01: await rel('A01'), A02: await rel('A02') },
    }),
  };
}

interface Row {
  id: string;
  name: string;
  before: string[];
  change: Change;
  /** 목록 쓰기만 실패한 뒤: 좌석 Redis, 낡은 목록, 다시 읽기의 답 */
  torn: { on: string[]; list: string; read: string[] | string };
  /** 이 바꾸기가 만드는 좌석 사건 */
  events: string[];
  /** 30초 동안 다시 잡지 못하는 좌석 */
  rel: ('A01' | 'A02')[];
  after: string[];
}
const ROWS: Row[] = [
  { id: '①', name: '더하기', before: ['A01'], change: { add: ['A02'] }, torn: { on: ['A01', 'A02'], list: 'A01', read: ['A01'] }, events: ['HELD A02'], rel: [], after: ['A01', 'A02'] },
  { id: '②', name: '빼기', before: ['A01', 'A02'], change: { remove: ['A02'] }, torn: { on: ['A01'], list: 'A01,A02', read: 'HOLD_NOT_FOUND' }, events: ['RELEASED A02'], rel: ['A02'], after: ['A01'] },
  { id: '③', name: '맞바꾸기', before: ['A01'], change: { add: ['A02'], remove: ['A01'] }, torn: { on: ['A02'], list: 'A01', read: 'HOLD_NOT_FOUND' }, events: ['HELD A02', 'RELEASED A01'], rel: ['A01'], after: ['A02'] },
];

/** 좌석만 바뀌고 목록은 그대로인 것을 본 뒤, 같은 PATCH가 맞추고 좌석 사건·보유 수·다시 잡기 시각을 건드리지 않는 것을 본다. started는 바꾸기 앞의 사건 수다 */
async function expectTornThenSettled(s: Awaited<ReturnType<typeof stage>>, row: Row, started: number): Promise<void> {
  expect(await s.seats()).toEqual({ on: row.torn.on, quota: row.torn.on.length });
  expect(await s.list()).toBe(row.torn.list);
  expect(await s.read()).toEqual(row.torn.read);
  const before = await s.traces();
  expect(before.events.slice(started).map((x) => `${x.type} ${x.seatId}`).sort()).toEqual(row.events);
  for (const id of ['A01', 'A02'] as const) expect(before.rel[id] === null, id).toBe(!row.rel.includes(id));

  expect(await s.amend(row.change)).toEqual(row.after);
  expect(await s.seats()).toEqual({ on: row.after, quota: row.after.length });
  expect(await s.list()).toBe(row.after.join(','));
  expect(await s.read()).toEqual(row.after);
  expect(await s.traces()).toEqual(before);
}
/** 거절의 HTTP 문제 상세(대응표). 거절이 아니면 실패한다 */
async function problemOf(p: Promise<unknown>) {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HoldError);
  return HOLD_PROBLEMS[(error as HoldError).code];
}

test.each(ROWS)('FR-010 AR-09 $id $name: 목록 쓰기가 두 번 실패하면 503이고 좌석과 목록이 어긋난다. 같은 PATCH가 맞추고, 좌석 사건·보유 수·다시 잡기 시각은 그대로다', async (row) => {
  const s = await stage(row.before);
  const started = (await s.traces()).events.length;
  s.failNext(2);
  expect(await problemOf(s.amendRaw(row.change))).toMatchObject({ status: 503, type: 'seat-store-unavailable', retryAfterSeconds: 2 });
  await expectTornThenSettled(s, row, started);
});

test('FR-010 AR-09 ④ 어긋난 채 다른 동작을 하면 맞춰지지 않는다: 더한 좌석은 해제해도 남고, 뺀 좌석은 잡은 것으로 답하며, 맞바꾼 홀드는 찾지 못한다', async () => {
  const added = await stage(['A01']);
  added.failNext(2);
  expect(await added.amend({ add: ['A02'] })).toBe('STORE_UNAVAILABLE');
  expect(await added.amend({ add: ['A03'] })).toEqual(['A01', 'A03']);
  expect(await added.seats()).toEqual({ on: ['A01', 'A02', 'A03'], quota: 3 });
  expect(await added.release()).toBeNull();
  expect(await added.seats()).toEqual({ on: ['A02'], quota: 1 });

  const removed = await stage(['A01', 'A02']);
  removed.failNext(2);
  expect(await removed.amend({ remove: ['A02'] })).toBe('STORE_UNAVAILABLE');
  expect(await removed.extend()).toBe('HOLD_NOT_FOUND');
  expect(await removed.amend({ add: ['A03'] })).toEqual(['A01', 'A02', 'A03']);
  expect(await removed.seats()).toEqual({ on: ['A01', 'A03'], quota: 2 });
  expect(await removed.read()).toBe('HOLD_NOT_FOUND');

  const swapped = await stage(['A01']);
  swapped.failNext(2);
  expect(await swapped.amend({ add: ['A02'], remove: ['A01'] })).toBe('STORE_UNAVAILABLE');
  expect(await swapped.amend({ add: ['A03'] })).toBe('HOLD_NOT_FOUND');
  expect(await swapped.seats()).toEqual({ on: ['A02'], quota: 1 });
});

test('FR-010 AR-09 ⑤ 같은 PATCH로 맞춘 뒤에는 다음 동작이 맞는다: 새 차이는 고른 좌석만 남기고, 해제는 모두 풀고, 방금 놓은 좌석은 다시 잡지 못한다', async () => {
  const torn = async (before: string[], change: Change) => {
    const s = await stage(before);
    s.failNext(2);
    expect(await s.amend(change)).toBe('STORE_UNAVAILABLE');
    await s.amend(change);
    return s;
  };
  const other = await torn(['A01'], { add: ['A02'] });
  expect(await other.amend({ add: ['A03'], remove: ['A02'] })).toEqual(['A01', 'A03']);
  expect(await other.seats()).toEqual({ on: ['A01', 'A03'], quota: 2 });
  expect(await other.read()).toEqual(['A01', 'A03']);

  const released = await torn(['A01'], { add: ['A02'] });
  expect(await released.release()).toBeNull();
  expect(await released.seats()).toEqual({ on: [], quota: 0 });
  expect(await released.read()).toBe('HOLD_NOT_FOUND');

  const again = await torn(['A01', 'A02'], { remove: ['A02'] });
  const wait = await again.amendRaw({ add: ['A02', 'A03'] }).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(wait).toBeInstanceOf(HoldError);
  expect((wait as HoldError).code).toBe('REHOLD_WAIT');
  expect((wait as HoldError).details.recentlyReleasedSeats).toEqual(['A02']);
  expect(await again.seats()).toEqual({ on: ['A01'], quota: 1 });
});

test('FR-010 AR-09 ⑥ 목록 쓰기가 한 번만 실패하면 503이 아니고, 503이 거듭돼도 같은 PATCH가 되는 순간 맞는다', async () => {
  const once = await stage(['A01']);
  once.failNext(1);
  expect(await once.amend({ add: ['A02'] })).toEqual(['A01', 'A02']);
  expect(await once.list()).toBe('A01,A02');

  const twice = await stage(['A01', 'A02']);
  twice.failNext(4);
  expect(await twice.amend({ remove: ['A02'] })).toBe('STORE_UNAVAILABLE');
  expect(await twice.amend({ remove: ['A02'] })).toBe('STORE_UNAVAILABLE');
  expect(await twice.list()).toBe('A01,A02');
  expect(await twice.amend({ remove: ['A02'] })).toEqual(['A01']);
  expect(await twice.list()).toBe('A01');
  expect(await twice.read()).toEqual(['A01']);
});

test('FR-010 AR-09 ⑦ 좌석을 바꾼 뒤 남은 시간이 5ms가 안 되면 목록을 쓰지 않고 504다. 좌석은 이미 바뀌어 503과 똑같이 어긋나고 같은 PATCH가 맞춘다', async () => {
  for (const row of ROWS) {
    const s = await stage(row.before);
    const started = (await s.traces()).events.length;
    const problem = await problemOf(s.amendLeaving(4, row.change));
    expect(problem, row.name).toMatchObject({ status: 504, type: 'deadline-exceeded' });
    expect(problem.retryAfterSeconds, row.name).toBeUndefined();
    await expectTornThenSettled(s, row, started);
  }
  const enough = await stage(['A01']);
  expect(await answer(enough.amendLeaving(5, { add: ['A02'] }))).toEqual(['A01', 'A02']);
  expect(await enough.list()).toBe('A01,A02');
});

test('FR-010 AR-09 ⑧ 판매 정지 중에는 같은 PATCH도 좌석을 보기 전에 423이라 어긋남이 남고, 풀리면 맞는다. 해제는 정지 중에도 된다', async () => {
  const s = await stage(['A01']);
  s.failNext(2);
  expect(await s.amend({ add: ['A02'] })).toBe('STORE_UNAVAILABLE');
  await s.pauseSale(true);
  expect(await problemOf(s.amendRaw({ add: ['A02'] }))).toMatchObject({ status: 423, type: 'sale-paused' });
  expect(await s.seats()).toEqual({ on: ['A01', 'A02'], quota: 2 });
  expect(await s.list()).toBe('A01');
  await s.pauseSale(false);
  expect(await s.amend({ add: ['A02'] })).toEqual(['A01', 'A02']);
  expect(await s.list()).toBe('A01,A02');

  await s.pauseSale(true);
  expect(await s.release()).toBeNull();
  expect(await s.seats()).toEqual({ on: [], quota: 0 });
});
