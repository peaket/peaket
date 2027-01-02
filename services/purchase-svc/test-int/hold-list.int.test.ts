// 좌석 기록과 구매 세션의 홀드 좌석 목록(s:{event:E}:holds:{jti})이 늘 같은지를 실제 Valkey 8.1과 운영 어댑터·쓰임새로 본다
// (docs/adr/0512-hold-seat-list-in-event-slot.md, docs/features/seat-hold.md §3 '구매 세션의 홀드 좌석 목록과 첫 홀드 표시'·'홀드 좌석 변경'·§5, docs/data.md §3,
// 계획 docs/review/plans/FIX-hold-list-atomic-2026-12-22.md §2·§4 HL-01~05·07·08·11, FIX-hold-overlap-2026-12-23.md §2·§4 HL-13~15).
//
// 지키는 것(계획 §2)
// - I1: 잡힌(묶이지 않은) 일반 홀드의 좌석은 그 세션 목록의 h:{holdId}에 있다. 목록이 더 많은 것(만료로 풀린 좌석)은 된다.
// - I2: 닫은 세션은 좌석을 더 잡지 않고, 닫기가 돌려준 홀드를 풀면 묶이지 않은 좌석이 남지 않는다.
// - I3: Lua가 OK가 아니면 목록의 칸과 수명이 그대로다.
// - I4: 닫히지 않은 목록에서, 결제 실패 해제가 푼 좌석은 목록에서도 빠진다.
// - 목록에서 읽은 좌석으로 부르는 다섯 Lua(다시 읽기·연장·결제 화면 진입 3분·바꾸기·해제)는 앱이 본 목록과 지금 목록이 같을 때만 일한다(ADR-0512 결정 3).
// - 회차 슬롯을 통째로 잃고 다시 만들기 전에는 목록도 없다. 그때의 답은 '없는 홀드'(404)가 아니라 '준비 안 됨'(503)이다(seat-hold.md §3 '목록을 읽을 때 세대 키도 본다').
//
// 약속
// - 상태는 Redis 명령으로 직접 읽는다. 목록 키 이름은 data.md를 시험이 따로 적은 holdListKey다.
// - 응답 유실은 Redis가 Lua를 마친 뒤 연결에서 답만 버려서, 끼어드는 요청은 그 Lua를 보내기 바로 앞에 다른 진짜 요청을 끝까지 해서 만든다(tapped). 기다리는 시간은 없다.
// - 회차 슬롯 유실은 그 회차의 키를 모두 지워 만든다(loseSlot). 원장에서 다시 만드는 한 줄기는 seat-rebuild.int.test.ts HL-11이 본다.
// - 두 저장소가 함께 도는 홀드 Lua의 사례(목록 쓰기·거절)는 test/hold-cases.ts에 있다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createHotRedis, Deadline, fakeClock, type HotRedis, REDIS_CALL_DEADLINE_MS, RedisDeadlineError, redisScript, systemClock, uuidv7, PROBLEM_TYPES } from '@peaket/platform';
import fc, { type Scheduler } from 'fast-check';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { InventoryOrderSeatPins } from '../src/modules/booking/index.js';
import { AUTO_HOLD_LUA } from '../src/modules/inventory/adapters/auto-hold-lua.js';
import { HELD_SEATS_LUA, HOLD_AMEND_LUA, HOLD_EXTEND_LUA, HOLD_GRACE_LUA, HOLD_READ_LUA, HOLD_RELEASE_LUA } from '../src/modules/inventory/adapters/hold-lifecycle-lua.js';
import { HOLD_LUA } from '../src/modules/inventory/adapters/hold-lua.js';
import {
  type AutoHoldInput,
  type AutoHoldResult,
  EndPurchaseSession,
  HOLD_PROBLEMS,
  type HoldAmendInput,
  type HoldCommand,
  HoldError,
  type HoldInput,
  type HoldResult,
  HoldSeats,
  type HoldTarget,
  ManageHolds,
  type MemorySeatDef,
  MemorySeatMap,
  RecordingHoldAttempts,
  RedisHoldLifecycle,
  RedisOrderHolds,
  RedisPurchaseSessionStore,
  RedisSeatStore,
  RedisSessionEndedLog,
  SaleConfigUnavailable,
  type SeatRef,
  seatKeys,
  sessionKeys,
} from '../src/modules/inventory/index.js';
import { claimsOf, ISS, newKey, signAdmission } from '../test/admission-fixtures.js';
import { okOf } from '../test/expiry-cases.js';
import { ACCOUNT_A, ACCOUNT_B, autoHoldInput, DAY, held, holdInput, type HoldList, holdListKey, newEvent, ref, SEAT_COUNT, SEAT_DEFS } from '../test/hold-cases.js';
import { newJti, openInput } from '../test/purchase-session-cases.js';
import { patient } from './patient-redis.js';
import { hash, streamItems } from './seat-stream.js';
import { type ShardSubscriber, shardSubscriber, startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;
/** 겹침 시험의 다른 연결: 두 연결의 명령은 보낸 차례와 다르게 닿을 수 있다 */
let rival: HotRedis;
/** 구역 채널의 델타(화면에 보내는 좌석 변경 글)를 받는 구독 연결 */
let sub: ShardSubscriber | undefined;

beforeAll(async () => {
  valkey = await startValkey();
  [redis, rival] = (await Promise.all([createHotRedis({ url: valkey.url }), createHotRedis({ url: valkey.url })])).map(patient) as [HotRedis, HotRedis];
  sub = await shardSubscriber(valkey.url);
});
afterAll(async () => {
  sub?.close();
  await Promise.all([redis?.close(), rival?.close()]);
  valkey?.stop();
});

// ───────────────────────────── 끼어들기와 응답 유실 ─────────────────────────────

/**
 * 정한 Lua를 지켜보는 연결. 보내기 바로 앞에 줄 세운 다른 요청을 하나씩 끝까지 하고(beforeNext), Redis가 Lua를 마친 바로 뒤 어댑터가 답을 받기 전에 정한 일을 한 번 끝까지 한다(afterNext).
 * 보낸 수도 센다. 어댑터 바깥이 아니라 연결에서 끊으므로, 어댑터가 목록을 Lua 뒤에 따로 쓰면 그 쓰기까지 가지 못해 드러난다
 */
function tapped(inner: HotRedis, lua: readonly string[]) {
  const before: (() => Promise<unknown>)[] = [];
  let after: (() => unknown) | undefined;
  const sent = { count: 0 };
  const outer: HotRedis = {
    command: (args, o) => inner.command(args, o),
    sendCommand: (args) => inner.sendCommand(args),
    evalScript: async (script, keys, args, o) => {
      if (!lua.includes(script.source)) return inner.evalScript(script, keys, args, o);
      sent.count += 1;
      await before.shift()?.();
      const reply = await inner.evalScript(script, keys, args, o);
      const f = after;
      after = undefined;
      await f?.();
      return reply;
    },
    close: () => inner.close(),
  };
  return { redis: outer, sent, beforeNext: (...requests: (() => Promise<unknown>)[]) => void before.push(...requests), afterNext: (f: () => unknown) => void (after = f) };
}
/** 처음 부른 명령이나 Lua의 답이 어댑터에 닿기 전에 정한 일을 한 번 끝까지 하는 연결. 어댑터가 목록과 세대 키를 따로 읽으면 그 틈에 끼어든다 */
function inGap(inner: HotRedis, act: () => Promise<unknown>): HotRedis {
  let pending: (() => Promise<unknown>) | undefined = act;
  const relay = async <T>(sent: Promise<T>): Promise<T> => {
    const reply = await sent;
    const f = pending;
    pending = undefined;
    await f?.();
    return reply;
  };
  return {
    command: (args, o) => relay(inner.command(args, o)),
    sendCommand: (args) => relay(inner.sendCommand(args)),
    evalScript: (script, keys, args, o) => relay(inner.evalScript(script, keys, args, o)),
    close: () => inner.close(),
  };
}
/** 좌석 Redis는 일을 마쳤는데 앱은 답을 받지 못했다(호출 마감을 넘김) */
const loseReply = () => {
  throw new RedisDeadlineError(REDIS_CALL_DEADLINE_MS);
};

// ───────────────────────────── 좌석 Redis 읽기 ─────────────────────────────

const cmd = (key: string, args: string[]) => redis.command(args, { key });
const expireAt = async (key: string) => Number(await cmd(key, ['PEXPIRETIME', key]));

async function listOf(e: string, purchaseSessionId: string): Promise<HoldList | null> {
  const key = holdListKey(e, purchaseSessionId);
  const fields = hash(await cmd(key, ['HGETALL', key]));
  return Object.keys(fields).length > 0 ? { fields, expireAtMs: await expireAt(key) } : null;
}

interface SeatNow {
  seatId: string;
  holdId: string;
  owner: string;
  psid: string;
  /** 결제 접수로 묶였나(pin '1') */
  pinned: boolean;
}
/** 비트가 켜진 좌석과 그 홀드 Hash(회차 판의 좌석을 모두 훑는다). 이 파일은 우선 구매를 하지 않으므로 모두 일반 홀드다 */
async function seatsNow(e: string, defs: readonly SeatRef[]): Promise<SeatNow[]> {
  const rows = await Promise.all(
    defs.map(async (d) => {
      const key = seatKeys.hold(e, d.index);
      const [bit, h] = await Promise.all([cmd(seatKeys.bitmap(e), ['GETBIT', seatKeys.bitmap(e), String(d.index)]), cmd(key, ['HGETALL', key])]);
      const { holdId = '', owner = '', psid = '', pin } = hash(h);
      if ((Number(bit) === 1) !== (holdId !== '')) throw new Error(`좌석 ${d.seatId}: 비트 ${String(bit)}인데 홀드 Hash의 holdId가 '${holdId}'다`);
      return { seatId: d.seatId, holdId, owner, psid, pinned: pin === '1' };
    }),
  );
  return rows.filter((r) => r.holdId !== '');
}
const quotaOf = async (e: string, accountId: string) => Number((await cmd(seatKeys.quota(e, accountId), ['GET', seatKeys.quota(e, accountId)])) ?? 0);

/** 회차 슬롯 키 전부의 값(DUMP)과 만료 시각. 세대 키의 chk(표지를 마지막으로 견준 초)만 뺀다: 거절해도 세대는 확인한다(ADR-0210) */
async function dumpOf(e: string): Promise<Record<string, unknown>> {
  const keys = ((await cmd(seatKeys.epoch(e), ['KEYS', `s:{event:${e}}:*`])) as unknown[]).map(String).sort();
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (key === seatKeys.epoch(e)) {
      const { chk: _chk, ...rest } = hash(await cmd(key, ['HGETALL', key]));
      out[key] = rest;
    } else out[key] = [Buffer.from((await redis.command(['DUMP', key], { key, binary: true })) as Uint8Array).toString('hex'), await expireAt(key)];
  }
  return out;
}

/** 좌석들의 홀드 시간을 지난 것으로 만들고 만료 Lua로 푼다(시각은 Redis TIME이라 홀드 Hash와 만료 인덱스를 고친다) */
async function expireSeats(store: RedisSeatStore, e: string, seats: readonly SeatRef[], keepUntilMs: number): Promise<number> {
  const past = String(Date.now() - 60_000);
  for (const s of seats) {
    await cmd(seatKeys.hold(e, s.index), ['HSET', seatKeys.hold(e, s.index), 'exp', past]);
    await cmd(seatKeys.expiry(e), ['ZADD', seatKeys.expiry(e), past, String(s.index)]);
  }
  const due = await store.dueExpiries({ eventId: e, nowMs: Date.now(), limit: 100 });
  return okOf(await store.expire({ eventId: e, keepUntilMs, seats: due.map((d) => ({ index: d.index, expected: d.hold, seat: seats.find((s) => s.index === d.index)! })) })).released;
}

// ───────────────────────────── 무대 ─────────────────────────────

const key = newKey('k1');
type Change = Parameters<ManageHolds['amend']>[0]['change'];
/** 쓰임새가 답하는 홀드(openapi Hold) */
type HoldView = Awaited<ReturnType<ManageHolds['read']>>;

/** 답한 좌석(해제는 null), 거절이면 오류 코드 */
const answer = (p: Promise<{ seatIds: string[] } | null | void>): Promise<string[] | null | string> =>
  p.then(
    (r) => (r ? r.seatIds : null),
    (e: unknown) => {
      if (e instanceof HoldError) return e.code;
      throw e;
    },
  );
/** 거절의 HTTP 문제 상세(대응표). 거절이 아니면 실패한다 */
async function problemOf(p: Promise<unknown>) {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HoldError);
  const { code } = error as HoldError;
  if (code === 'EVENT_MISMATCH' || code === 'SEATS_REQUIRED') throw new Error(`이름 붙은 거절이 아니다: ${code}`);
  const { type, retryAfterSeconds } = HOLD_PROBLEMS[code];
  return { type, status: PROBLEM_TYPES[type].status, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
}
/** Valkey 시계와 이 PC 시계의 차이를 5초까지 봐준다(seat-store.int.test.ts의 skewMs와 같다) */
const CLOCK_GAP_MS = 5_000;
const LOST = { status: 503, type: 'seat-store-unavailable', retryAfterSeconds: 2 };
const ENDED = { status: 401, type: 'purchase-session-ended' };

/** 판매 설정을 읽다 실패하게 할 수 있는 좌석맵 판. 읽지 못하면 운영(LayoutSeatMap)도 config가 SaleConfigUnavailable을 던진다 */
class FailingSeatMap extends MemorySeatMap {
  failure: Error | undefined;
  override async config(eventId: string) {
    if (this.failure) throw this.failure;
    return super.config(eventId);
  }
}

/** 판매 중인 회차 하나와 계정 A가 연 구매 세션 하나, 그 위의 운영 쓰임새 */
async function stage(defs: readonly MemorySeatDef[] = SEAT_DEFS) {
  const eventId = newEvent();
  const jti = newJti();
  const saleEndsAtMs = Date.now() + DAY;
  const keepUntilMs = saleEndsAtMs + DAY;
  const seatMap = new FailingSeatMap();
  const saleUntil = (endsAtMs: number) => seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: endsAtMs }, defs);
  saleUntil(saleEndsAtMs);
  const sessions = new RedisPurchaseSessionStore(redis);
  /** 홀드·자동 배정 Lua의 연결과, 앱이 읽은 목록을 견주는 다섯 Lua(다시 읽기·연장·결제 화면 진입·바꾸기·해제)의 연결 */
  const onHold = tapped(redis, [HOLD_LUA, AUTO_HOLD_LUA]);
  const onList = tapped(redis, [HOLD_READ_LUA, HOLD_EXTEND_LUA, HOLD_GRACE_LUA, HOLD_AMEND_LUA, HOLD_RELEASE_LUA]);
  const store = new RedisSeatStore(onHold.redis);
  const lifecycle = new RedisHoldLifecycle(onList.redis);
  const attempts = new RecordingHoldAttempts();
  const holdSeats = new HoldSeats(store, seatMap, { get: (id) => sessions.read(id) }, attempts, systemClock, undefined, undefined, undefined, seatMap);
  const deps = { seatMap, sessions, keys: new Map([['k1', key.pub]]), issuer: ISS, clock: systemClock };
  const manage = new ManageHolds({ ...deps, lifecycle });
  /** 같은 세션의 다른 요청(다른 탭·겹친 재전송) */
  const otherTab = new ManageHolds({ ...deps, lifecycle: new RedisHoldLifecycle(rival) });
  const ending = new EndPurchaseSession({ store: sessions, ended: new RedisSessionEndedLog(redis), clock: systemClock, releaseHolds: manage });
  await store.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs });
  const opened = openInput({ now: () => Date.now() }, jti, { accountId: ACCOUNT_A, eventId });
  await sessions.open(opened);
  const sessionKeepUntilMs = opened.expiresAtMs + 60_000;
  const token = signAdmission(key, claimsOf({ nowMs: Date.now(), jti, accountId: ACCOUNT_A, eventId }));
  const mine = { accountId: ACCOUNT_A, purchaseSessionId: jti };
  const refs = (seatIds: readonly string[]) => seatIds.map((id) => defs.find((d) => d.seatId === id)!);
  const relKey = seatKeys.rel(eventId, ACCOUNT_A);
  /** 결제 접수와 실패 해제는 결제 Saga가 쓰는 다리로 부른다(다른 연결) */
  const orderPins = new InventoryOrderSeatPins({ pins: new RedisSeatStore(rival), seatMap });
  const s = {
    eventId,
    jti,
    keepUntilMs,
    sessionKeepUntilMs,
    sessions,
    store,
    lifecycle,
    onHold,
    onList,
    attempts,
    ending,
    refs,
    /** POST …/holds */
    hold: (body: HoldCommand['body'], over: Partial<HoldCommand> = {}) => holdSeats.execute({ ...mine, eventId, idempotencyKey: randomUUID(), body, ...over }),
    /** 홀드 Lua만(쓰임새 없이) 이 세션으로 */
    holdLua: (seatIds: readonly string[]) => store.hold(holdInput(eventId, seatIds, { ...mine, keepUntilMs, sessionKeepUntilMs })),
    autoLua: (seats: readonly SeatRef[]) => store.holdAuto(autoHoldInput(eventId, seats, { ...mine, keepUntilMs, sessionKeepUntilMs })),
    /** 좌석을 바꾸지 않는 셋: GET …/holds/{holdId}, POST …/extension, POST …/checkout-grace */
    readRaw: (holdId: string) => manage.read({ token, accountId: ACCOUNT_A, holdId }),
    extendRaw: (holdId: string) => manage.extend({ ...mine, holdId }),
    checkoutRaw: (holdId: string) => manage.checkoutGrace({ ...mine, holdId }),
    read: (holdId: string) => answer(manage.read({ token, accountId: ACCOUNT_A, holdId })),
    amend: (holdId: string, change: Change) => answer(manage.amend({ ...mine, holdId, change })),
    amendRaw: (holdId: string, change: Change, deadline?: Deadline) => manage.amend({ ...mine, holdId, change, ...(deadline ? { deadline } : {}) }),
    release: (holdId: string) => answer(manage.release({ ...mine, holdId })),
    releaseRaw: (holdId: string) => manage.release({ ...mine, holdId }),
    extend: (holdId: string) => answer(manage.extend({ ...mine, holdId })),
    checkout: (holdId: string) => answer(manage.checkoutGrace({ ...mine, holdId })),
    other: {
      amend: (holdId: string, change: Change) => answer(otherTab.amend({ ...mine, holdId, change })),
      release: (holdId: string) => answer(otherTab.release({ ...mine, holdId })),
    },
    order: (holdId: string, through: HotRedis = redis) => new RedisOrderHolds(through, seatMap).check({ ...mine, eventId, holdId }),
    /** 좌석 Redis가 이 회차 슬롯을 통째로 잃는다. 세대 키와 목록이 함께 사라지고, 구매 세션 상태(다른 슬롯)는 남는다 */
    loseSlot: async () => {
      const keys = ((await cmd(seatKeys.epoch(eventId), ['KEYS', `s:{event:${eventId}}:*`])) as unknown[]).map(String);
      expect(keys).toEqual(expect.arrayContaining([seatKeys.epoch(eventId), holdListKey(eventId, jti)]));
      await cmd(seatKeys.epoch(eventId), ['DEL', ...keys]);
    },
    /** 잃은 회차의 다시 만들기가 끝난다: 이 세션의 홀드 하나를 목록에 되살리고 세대 키를 쓴다(좌석 기록은 쓰지 않는다) */
    rebuildList: async (holdId: string, seatIds: readonly string[]) => {
      expect(await store.begin(eventId, 2, keepUntilMs)).toEqual({ result: 'OK' });
      expect(await store.finish(eventId, { quotas: new Map([[ACCOUNT_A, seatIds.length]]), gen: 2, keepUntilMs, sessionHolds: [{ purchaseSessionId: jti, holdId, seatIds }] })).toEqual({ result: 'OK' });
    },
    end: (reason: 'LEFT' | 'COMPLETED') => ending.execute({ sessionId: jti, reason }),
    /** 결제 접수 뒤의 좌석 묶기와, 결제가 실패한 주문의 해제(푼 좌석 수) */
    pin: async (holdId: string, seatIds: readonly string[]) => expect(await orderPins.pin({ ...mine, eventId, holdId, seatIds, limit: 4, orderGen: 1, keepUntilMs })).toEqual({ status: 'OK', gen: 1 }),
    fail: async (holdId: string, seatIds: readonly string[]) => {
      const r = await orderPins.releaseFailed({ ...mine, eventId, holdId, seatIds, keepUntilMs });
      expect(r.status).toBe('OK');
      return r.status === 'OK' ? r.released : -1;
    },
    /** 예매 제한(403)인 계정의 홀드를 모두 푼다. 세션은 이어진다 */
    restrict: () => manage.releaseSession({ eventId, accountId: ACCOUNT_A, sessionId: jti }),
    /** 판매 설정을 읽지 못하게 하거나(오류) 돌아오게 한다(undefined) */
    breakConfig: (failure: Error | undefined) => void (seatMap.failure = failure),
    /** 판매가 방금 끝났다 */
    endSale: () => saleUntil(Date.now() - 1),
    pauseSale: (on: boolean) => cmd(seatKeys.ctl(eventId), ['HSET', seatKeys.ctl(eventId), 'paused', on ? '1' : '0']),
    expire: (seatIds: readonly string[]) => expireSeats(store, eventId, refs(seatIds), keepUntilMs),
    target: (holdId: string, seatIds: readonly string[]): HoldTarget => ({ ...mine, eventId, holdId, seats: refs(seatIds) }),
    list: () => listOf(eventId, jti),
    seats: () => seatsNow(eventId, defs),
    quota: (accountId = ACCOUNT_A) => quotaOf(eventId, accountId),
    dump: () => dumpOf(eventId),
    /** 구매 세션 상태(다른 슬롯)의 칸 */
    session: async () => hash(await cmd(sessionKeys.session(jti), ['HGETALL', sessionKeys.session(jti)])),
    /** 그 홀드로 잡힌 좌석, 목록에 적힌 좌석(칸이 없으면 null), 계정 보유 수. 앞의 둘은 좌석 ID 차례 */
    both: async (holdId: string) => ({
      seats: (await seatsNow(eventId, defs)).filter((x) => x.holdId === holdId).map((x) => x.seatId).sort(),
      listed: (await listOf(eventId, jti))?.fields[`h:${holdId}`]?.split(',').sort() ?? null,
      quota: await quotaOf(eventId, ACCOUNT_A),
    }),
    /** 그 홀드가 잡은 좌석마다 만료 시각(exp)·연장 표시(ext)·만료 인덱스 점수 */
    expiries: async (holdId: string) => {
      const out: Record<string, { exp: number; ext: string; score: number }> = {};
      for (const { seatId } of (await seatsNow(eventId, defs)).filter((x) => x.holdId === holdId)) {
        const { index } = refs([seatId])[0]!;
        const { exp, ext } = hash(await cmd(seatKeys.hold(eventId, index), ['HGETALL', seatKeys.hold(eventId, index)]));
        out[seatId] = { exp: Number(exp), ext: ext!, score: Number(await cmd(seatKeys.expiry(eventId), ['ZSCORE', seatKeys.expiry(eventId), String(index)])) };
      }
      return out;
    },
    /** 다시 보낸 요청이 건드리면 안 되는 것: 좌석 사건, 보유 수, 30초 다시 잡기 시각 */
    traces: async () => ({
      events: (await streamItems(redis, eventId)).map((x) => ({ id: x.id, type: x.fields.type, seatId: x.fields.seatId })),
      quota: await quotaOf(eventId, ACCOUNT_A),
      rel: await cmd(relKey, ['ZRANGE', relKey, '0', '-1', 'WITHSCORES']),
    }),
  };
  return s;
}
type Stage = Awaited<ReturnType<typeof stage>>;

/** 잡힌 좌석과 목록이 같은 홀드의 모습(both). 좌석이 없으면 목록 칸도 보유 수도 없다 */
const settled = (seatIds: readonly string[]) => ({ seats: [...seatIds], listed: seatIds.length > 0 ? [...seatIds] : null, quota: seatIds.length });

/** 좌석 ID 차례와 색인 차례가 다른 좌석맵 판(자동 배정의 목록은 색인 차례다) */
const CROSSED: MemorySeatDef[] = ['Z01', 'A02', 'M03'].map((seatId, index) => ({ seatId, index, sectionId: 'SEC-A', sectionIndex: 0, seatOffset: index, tierId: 'R' }));

const AUTO_TWO = { auto: { firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false } };
const BODIES: [string, HoldCommand['body']][] = [
  ['직접 선택', { seatIds: ['A02', 'A01'] }],
  ['자동 배정', AUTO_TWO],
];

// ───────────────────────────── HL-01 ─────────────────────────────

describe('HL-01 201을 받은 홀드는 바로 쓸 수 있다', () => {
  test.each(BODIES)('FR-010 HL-01 ④ %s 201 뒤 목록이 이미 있어 주문 확인·다시 읽기·연장·결제 화면 진입·바꾸기·해제가 모두 된다. 목록 수명은 세션 최대 체류 + 60초이고 세션 상태에는 홀드 칸이 없다', async (_name, body) => {
    const s = await stage();
    const made = await s.hold(body);
    expect(made.seatIds).toEqual(['A01', 'A02']);
    expect(await s.list()).toEqual({ fields: { [`h:${made.holdId}`]: 'A01,A02', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    const state = Object.keys(hash(await cmd(sessionKeys.session(s.jti), ['HGETALL', sessionKeys.session(s.jti)])));
    expect(state.length).toBeGreaterThan(0);
    expect(state.filter((f) => f === 'fh' || f.startsWith('h:'))).toEqual([]);

    expect(await s.order(made.holdId)).toMatchObject({ status: 'OK', seats: [{ seatId: 'A01' }, { seatId: 'A02' }] });
    expect(await s.read(made.holdId)).toEqual(['A01', 'A02']);
    expect(await s.extend(made.holdId)).toEqual(['A01', 'A02']);
    expect(await s.checkout(made.holdId)).toEqual(['A01', 'A02']);
    expect(await s.amend(made.holdId, { add: ['A03'] })).toEqual(['A01', 'A02', 'A03']);
    expect(await s.list()).toEqual({ fields: { [`h:${made.holdId}`]: 'A01,A02,A03', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    expect(await s.order(made.holdId)).toMatchObject({ status: 'OK', seats: [{ seatId: 'A01' }, { seatId: 'A02' }, { seatId: 'A03' }] });

    expect(await s.release(made.holdId)).toBeNull();
    expect(await s.both(made.holdId)).toEqual(settled([]));
    expect(await s.list()).toEqual({ fields: { fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    expect(await s.read(made.holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.order(made.holdId)).toEqual({ status: 'NOT_FOUND' });
  });

  test('FR-010 HL-01 ⑤ 시도 기록의 firstHeldInSession은 그 세션의 첫 201만 참이다. 홀드를 모두 놓은 뒤의 201(자동 배정·직접 선택)도 거짓이고, 재생은 시도로 남지 않는다', async () => {
    const s = await stage();
    const idempotencyKey = randomUUID();
    const first = await s.hold({ seatIds: ['A01'] }, { idempotencyKey });
    expect((await s.hold({ seatIds: ['A01'] }, { idempotencyKey })).holdId).toBe(first.holdId);
    // 놓으면 목록에 홀드가 하나도 없지만 첫 홀드 표시(fh)는 남는다
    expect(await s.release(first.holdId)).toBeNull();
    const auto = await s.hold(AUTO_TWO);
    expect(await s.release(auto.holdId)).toBeNull();
    await s.hold({ seatIds: ['B01'] });
    expect(s.attempts.records.map((r) => ({ result: r.result, first: r.firstHeldInSession }))).toEqual([
      { result: 'HELD', first: true },
      { result: 'HELD', first: false },
      { result: 'HELD', first: false },
    ]);
  });

  test('FR-010 HL-01 ⑥ 좌석 ID 차례와 색인 차례가 다른 판에서 자동 배정한 홀드(목록은 색인 차례)도 다시 읽기·바꾸기·해제가 된다', async () => {
    const s = await stage(CROSSED);
    const auto = autoHoldInput(s.eventId, s.refs(['Z01', 'A02']), { accountId: ACCOUNT_A, purchaseSessionId: s.jti, keepUntilMs: s.keepUntilMs, sessionKeepUntilMs: s.sessionKeepUntilMs });
    expect((await s.store.holdAuto(auto)).kind).toBe('OK');
    expect((await s.list())?.fields).toEqual({ [`h:${auto.holdId}`]: 'Z01,A02', fh: '1' });
    const read = await s.read(auto.holdId);
    expect([...(read as string[])].sort()).toEqual(['A02', 'Z01']);
    expect(await s.amend(auto.holdId, { add: ['M03'], remove: ['Z01'] })).toEqual(['A02', 'M03']);
    expect(await s.both(auto.holdId)).toEqual(settled(['A02', 'M03']));
    expect(await s.release(auto.holdId)).toBeNull();
    expect(await s.both(auto.holdId)).toEqual(settled([]));
  });

  test('FR-010 HL-01 ⑦ 만료로 풀린 홀드는 목록에 남아도 없는 것으로 답하고, 그 좌석을 다시 잡은 다른 사람의 홀드를 건드리지 않는다', async () => {
    const s = await stage();
    const made = held(await s.holdLua(['A01', 'A02']));
    expect(await s.expire(['A01', 'A02'])).toBe(2);
    const theirs = held(await s.store.hold(holdInput(s.eventId, ['A01'], { accountId: ACCOUNT_B, purchaseSessionId: newJti(), keepUntilMs: s.keepUntilMs })));
    const list = await s.list();
    expect(list?.fields).toEqual({ [`h:${made.holdId}`]: 'A01,A02', fh: '1' });
    expect(await s.read(made.holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.extend(made.holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.checkout(made.holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.amend(made.holdId, { add: ['A03'] })).toBe('HOLD_NOT_FOUND');
    expect(await s.release(made.holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.order(made.holdId)).toEqual({ status: 'NOT_FOUND' });
    expect((await s.seats()).map((x) => [x.seatId, x.holdId])).toEqual([['A01', theirs.holdId]]);
    expect([await s.quota(ACCOUNT_A), await s.quota(ACCOUNT_B)]).toEqual([0, 1]);
    expect(await s.list()).toEqual(list);
  });

  test('ST35_ FR-010 HL-01 ⑧ 한 세션의 첫 홀드 20개(직접·자동 열씩)를 두 연결로 함께 보내도 firstInSession이 참인 것은 정확히 하나이고, 목록에는 홀드 칸 20개가 모두 남는다', async () => {
    const s = await stage();
    const stores = [s.store, new RedisSeatStore(rival)];
    const input = { accountId: ACCOUNT_A, purchaseSessionId: s.jti, keepUntilMs: s.keepUntilMs, sessionKeepUntilMs: s.sessionKeepUntilMs, limit: 20 };
    const results = await Promise.all(
      SEAT_DEFS.slice(0, 20).map(async ({ seatId }, k): Promise<HoldResult | AutoHoldResult> => {
        const store = stores[(k >> 1) % 2]!;
        return k % 2 === 0 ? store.hold(holdInput(s.eventId, [seatId], input)) : store.holdAuto(autoHoldInput(s.eventId, [ref(seatId)], input));
      }),
    );
    expect(results.map((r) => r.kind)).toEqual(Array.from({ length: 20 }, () => 'OK'));
    expect(results.filter((r) => r.kind === 'OK' && r.firstInSession)).toHaveLength(1);
    const { fh, ...holds } = (await s.list())!.fields;
    expect(fh).toBe('1');
    expect(Object.values(holds).sort()).toEqual(SEAT_DEFS.slice(0, 20).map((d) => d.seatId));
  });
});

// ───────────────────────────── HL-02 ─────────────────────────────

describe('HL-02 좌석 Redis는 일을 마쳤는데 앱이 답을 잃으면', () => {
  test.each(BODIES)('ST24_ FR-010 HL-02 ① %s 홀드는 503이지만 좌석과 목록이 이미 맞고, 같은 키는 처음 201을 그대로 준다. 그 홀드로 모든 동작이 된다', async (_name, body) => {
    const s = await stage();
    const idempotencyKey = randomUUID();
    s.onHold.afterNext(loseReply);
    expect(await problemOf(s.hold(body, { idempotencyKey }))).toMatchObject(LOST);
    const taken = await s.seats();
    expect(taken.map((x) => x.seatId)).toEqual(['A01', 'A02']);
    const { holdId } = taken[0]!;
    expect(await s.both(holdId)).toEqual(settled(['A01', 'A02']));

    const again = await s.hold(body, { idempotencyKey });
    expect(again).toMatchObject({ holdId, seatIds: ['A01', 'A02'] });
    const hold = seatKeys.hold(s.eventId, 0);
    const { exp, fence } = hash(await cmd(hold, ['HGETALL', hold]));
    expect([again.expiresAt, again.fencingToken]).toEqual([new Date(Number(exp)).toISOString(), Number(fence)]);
    expect(await s.quota()).toBe(2);
    expect(await s.order(holdId)).toMatchObject({ status: 'OK' });
    expect(await s.read(holdId)).toEqual(['A01', 'A02']);
    expect(await s.extend(holdId)).toEqual(['A01', 'A02']);
    expect(await s.amend(holdId, { remove: ['A01'] })).toEqual(['A02']);
    expect(await s.release(holdId)).toBeNull();
    expect(await s.both(holdId)).toEqual(settled([]));
  });

  const ROWS: { name: string; before: string[]; change: Change; events: string[]; after: string[] }[] = [
    { name: '더하기', before: ['A01'], change: { add: ['A02'] }, events: ['HELD A02'], after: ['A01', 'A02'] },
    { name: '빼기', before: ['A01', 'A02'], change: { remove: ['A02'] }, events: ['RELEASED A02'], after: ['A01'] },
    { name: '맞바꾸기', before: ['A01'], change: { add: ['A02'], remove: ['A01'] }, events: ['HELD A02', 'RELEASED A01'], after: ['A02'] },
  ];

  test.each(ROWS)('FR-010 HL-02 ② 좌석 $name: 503 뒤 다시 읽기가 바뀐 좌석을 답하고 목록도 같다. 같은 PATCH는 좌석 사건·보유 수·다시 잡기 시각을 건드리지 않는다', async (row) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(row.before));
    const started = (await s.traces()).events.length;
    s.onList.afterNext(loseReply);
    expect(await problemOf(s.amendRaw(holdId, row.change))).toMatchObject(LOST);
    expect(await s.both(holdId)).toEqual(settled(row.after));
    expect(await s.read(holdId)).toEqual(row.after);
    const before = await s.traces();
    expect(before.events.slice(started).map((x) => `${x.type} ${x.seatId}`).sort()).toEqual(row.events);

    expect(await s.amend(holdId, row.change)).toEqual(row.after);
    expect(await s.traces()).toEqual(before);
    expect(await s.both(holdId)).toEqual(settled(row.after));
  });

  test('FR-010 HL-02 ③ 답을 잃은 해제도 좌석과 목록을 함께 비웠다: 503 뒤 다시 읽기와 같은 DELETE는 404다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    s.onList.afterNext(loseReply);
    expect(await problemOf(s.releaseRaw(holdId))).toMatchObject(LOST);
    expect(await s.both(holdId)).toEqual(settled([]));
    expect(await s.read(holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.release(holdId)).toBe('HOLD_NOT_FOUND');
  });

  test('FR-010 HL-02 ④ 좌석을 바꾼 뒤 남은 시간이 거의 없어도 200이다(뒤에 따로 쓰는 것이 없어 504로 끝나지 않는다)', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01']));
    const clock = fakeClock();
    s.onList.afterNext(() => clock.advance(999));
    expect(await answer(s.amendRaw(holdId, { add: ['A02'] }, Deadline.after(1_000, clock)))).toEqual(['A01', 'A02']);
    expect(await s.both(holdId)).toEqual(settled(['A01', 'A02']));
  });

  test('FR-010 HL-02 ⑤ 판매 정지 중에는 답을 잃은 바꾸기를 다시 보내도 423이지만 다시 읽기는 바뀐 좌석을 답한다. 풀리면 같은 PATCH가 200이고, 해제는 정지 중에도 된다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01']));
    s.onList.afterNext(loseReply);
    expect(await problemOf(s.amendRaw(holdId, { add: ['A02'] }))).toMatchObject(LOST);
    await s.pauseSale(true);
    expect(await problemOf(s.amendRaw(holdId, { add: ['A02'] }))).toMatchObject({ status: 423, type: 'sale-paused' });
    expect(await s.read(holdId)).toEqual(['A01', 'A02']);
    await s.pauseSale(false);
    expect(await s.amend(holdId, { add: ['A02'] })).toEqual(['A01', 'A02']);
    await s.pauseSale(true);
    expect(await s.release(holdId)).toBeNull();
    expect(await s.both(holdId)).toEqual(settled([]));
  });

  test('S-T33 FR-010 HL-02 ⑥ 답을 잃은 바꾸기로 놓은 좌석도 30초 동안 다시 잡지 못하고, 함께 보낸 새 좌석도 더하지 않는다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    s.onList.afterNext(loseReply);
    expect(await problemOf(s.amendRaw(holdId, { remove: ['A02'] }))).toMatchObject(LOST);
    const wait = await s.amendRaw(holdId, { add: ['A02', 'A03'] }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(wait).toBeInstanceOf(HoldError);
    expect(wait).toMatchObject({ code: 'REHOLD_WAIT', details: { recentlyReleasedSeats: ['A02'] } });
    expect(await s.both(holdId)).toEqual(settled(['A01']));
  });
});

// ───────────────────────────── HL-03 ─────────────────────────────

describe('HL-03 끝난 세션은 좌석을 더 잡지 않고 남기지 않는다(I2)', () => {
  test.each(['LEFT', 'IDLE', 'MAX_STAY'] as const)('S-T33 ⑥ FR-010 HL-03 ③ %s로 끝나면 그 세션의 홀드가 모두 바로 풀리고 목록은 끝 표시만 남아 60초 뒤 사라진다', async (reason) => {
    const s = await stage();
    held(await s.holdLua(['A01', 'A02']));
    held(await s.holdLua(['B01']));
    const gone = await s.sessions.end(s.jti);
    expect(gone).toMatchObject({ eventId: s.eventId, accountId: ACCOUNT_A });
    await s.ending.recordEnded({ eventId: s.eventId, sessionId: s.jti, reason, endedAtMs: Date.now(), accountId: gone!.accountId });
    expect(await s.seats()).toEqual([]);
    expect(await s.quota()).toBe(0);
    const list = (await s.list())!;
    expect(list.fields).toEqual({ fh: '1', end: '1' });
    expect(Math.abs(list.expireAtMs! - Date.now() - 60_000)).toBeLessThanOrEqual(CLOCK_GAP_MS);
    expect((await streamItems(redis, s.eventId)).at(-1)?.fields).toMatchObject({ type: 'SESSION_ENDED' });
  });

  test('FR-010 HL-03 ④ COMPLETED로 끝나면 목록만 닫고 홀드는 풀지 않는다(판매로 간 좌석이다). 그 뒤 늦게 닿은 홀드는 거절된다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01']));
    expect(await s.end('COMPLETED')).toBe(true);
    expect((await s.seats()).map((x) => x.seatId)).toEqual(['A01']);
    expect((await s.list())?.fields).toEqual({ [`h:${holdId}`]: 'A01', fh: '1', end: '1' });
    expect(await s.holdLua(['A02'])).toEqual({ kind: 'SESSION_ENDED' });
    expect((await s.seats()).map((x) => x.seatId)).toEqual(['A01']);
  });

  test('FR-010 HL-03 ⑤ 답을 잃은 홀드도 세션이 끝날 때 목록에 있어 함께 풀린다', async () => {
    const s = await stage();
    s.onHold.afterNext(loseReply);
    expect(await problemOf(s.hold({ seatIds: ['A01', 'A02'] }))).toMatchObject(LOST);
    expect(await s.quota()).toBe(2);
    expect(await s.end('LEFT')).toBe(true);
    expect(await s.seats()).toEqual([]);
    expect(await s.quota()).toBe(0);
  });

  test('FR-010 HL-03 ⑥ 닫은 뒤의 홀드·자동 배정·바꾸기(더하기·빼기·그대로)는 SESSION_ENDED이고 회차 키가 하나도 바뀌지 않는다. 두 번 닫아도 같은 홀드를 돌려주고, 해제는 닫은 뒤에도 된다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const entry = { holdId, seatIds: ['A01', 'A02'] };
    expect(await s.lifecycle.closeSession(s.eventId, s.jti)).toEqual([entry]);
    const before = await s.dump();
    expect(await s.holdLua(['A03'])).toEqual({ kind: 'SESSION_ENDED' });
    expect(await s.autoLua([ref('A04')])).toEqual({ kind: 'SESSION_ENDED' });
    const mine = s.target(holdId, ['A01', 'A02']);
    for (const change of [{ add: s.refs(['A03']), remove: [] }, { add: [], remove: s.refs(['A02']) }, { add: s.refs(['A01']), remove: [] }]) {
      expect(await s.lifecycle.amend(mine, { ...change, limit: 4 }, s.keepUntilMs)).toEqual({ kind: 'SESSION_ENDED' });
    }
    expect(await s.dump()).toEqual(before);

    expect(await s.lifecycle.closeSession(s.eventId, s.jti)).toEqual([entry]);
    expect(await s.lifecycle.release(mine, s.keepUntilMs)).toEqual({ kind: 'OK', released: 2 });
    expect(await s.lifecycle.closeSession(s.eventId, s.jti)).toEqual([]);
    expect(await s.seats()).toEqual([]);
  });

  test('FR-010 HL-03 ⑦ 홀드를 잡은 적 없는 세션도 닫으면 끝 표시가 60초 동안 남아, 늦게 닿은 첫 홀드가 좌석을 잡지 못한다', async () => {
    const s = await stage();
    expect(await s.lifecycle.closeSession(s.eventId, s.jti)).toEqual([]);
    const list = (await s.list())!;
    expect(list.fields).toEqual({ end: '1' });
    // 닫기가 새로 만든 키에도 수명이 있다(없으면 좌석을 잡지 않고 나간 세션마다 키가 남는다)
    expect(Math.abs(list.expireAtMs! - Date.now() - 60_000)).toBeLessThanOrEqual(CLOCK_GAP_MS);
    expect(await s.holdLua(['A01'])).toEqual({ kind: 'SESSION_ENDED' });
    expect(await s.seats()).toEqual([]);
  });

  test('FR-010 HL-03 ⑧ 세션을 읽은 뒤 홀드 Lua가 돌기 전에 세션이 끝나면 홀드도 바꾸기도 401 purchase-session-ended이고 좌석이 남지 않는다', async () => {
    const s = await stage();
    const made = held(await s.holdLua(['A01']));
    // 바꾸기가 세션과 목록을 읽은 뒤에 나가기가 끝난다
    s.onList.beforeNext(() => s.end('LEFT'));
    expect(await problemOf(s.amendRaw(made.holdId, { add: ['A02'] }))).toMatchObject(ENDED);
    expect(await s.seats()).toEqual([]);

    const t = await stage();
    // 인증 훅이 세션을 읽은 뒤에 나가기가 끝난다
    const session = await t.sessions.read(t.jti);
    expect(await t.end('LEFT')).toBe(true);
    expect(await problemOf(t.hold({ seatIds: ['A01'] }, { session: session! }))).toMatchObject(ENDED);
    expect(await problemOf(t.hold(AUTO_TWO, { session: session! }))).toMatchObject(ENDED);
    expect(await t.seats()).toEqual([]);
  });

  test('FR-010 HL-03 ⑨ 홀드 여섯·자동 배정 둘·바꾸기 하나와 닫기를 두 연결로 겹쳐 되풀이해도, 닫기가 돌려준 홀드가 잡힌 홀드 모두이고 그것을 풀면 남는 좌석·보유 수·비트가 0이다', async () => {
    let taken = 0;
    let refused = 0;
    for (let round = 0; round < 30; round += 1) {
      const s = await stage();
      const theirs = { store: new RedisSeatStore(rival), lifecycle: new RedisHoldLifecycle(rival) };
      const input = { accountId: ACCOUNT_A, purchaseSessionId: s.jti, keepUntilMs: s.keepUntilMs, sessionKeepUntilMs: s.sessionKeepUntilMs, limit: 20 };
      const first = held(await s.store.hold(holdInput(s.eventId, ['A01'], input)));
      // 새 홀드 여덟(하나 걸러 다른 연결로 보낸다)과, 이미 있는 홀드에 A08을 더하는 바꾸기
      const holds = [
        ...['A02', 'A03', 'A04', 'A05', 'A06', 'A07'].map((id, k) => {
          const i = holdInput(s.eventId, [id], input);
          return { holdId: i.holdId, send: (): Promise<{ kind: string }> => (k % 2 === 0 ? s.store : theirs.store).hold(i) };
        }),
        ...[['A09', 'A10'], ['A11']].map((ids, k) => {
          const i = autoHoldInput(s.eventId, ids.map(ref), input);
          return { holdId: i.holdId, send: (): Promise<{ kind: string }> => (k % 2 === 0 ? s.store : theirs.store).holdAuto(i) };
        }),
      ];
      const grow = (): Promise<{ kind: string }> => s.lifecycle.amend(s.target(first.holdId, ['A01']), { add: [ref('A08')], remove: [], limit: 20 }, s.keepUntilMs);
      // 닫기를 맨 앞에서 맨 뒤까지 옮겨 가며 끼운다
      let returned: { holdId: string; seatIds: string[] }[] = [];
      const close = async () => {
        returned = await theirs.lifecycle.closeSession(s.eventId, s.jti);
        return { kind: 'CLOSED' };
      };
      const requests = [...holds.map((h) => h.send), grow];
      const at = round % (requests.length + 1);
      const done = await Promise.all([...requests.slice(0, at), close, ...requests.slice(at)].map((send) => send()));
      const results = done.filter((_, k) => k !== at);

      const where = `라운드 ${round}`;
      const lost = results.filter((r) => r.kind !== 'OK');
      expect(lost, where).toEqual(lost.map(() => ({ kind: 'SESSION_ENDED' })));
      const won = holds.filter((_, k) => results[k]!.kind === 'OK').map((h) => h.holdId);
      expect(returned.map((x) => x.holdId).sort(), where).toEqual([...won, first.holdId].sort());
      expect(returned.find((x) => x.holdId === first.holdId)?.seatIds, where).toEqual(results.at(-1)!.kind === 'OK' ? ['A01', 'A08'] : ['A01']);

      for (const x of returned) expect(await s.lifecycle.release(s.target(x.holdId, x.seatIds), s.keepUntilMs), where).toEqual({ kind: 'OK', released: x.seatIds.length });
      expect(await s.seats(), where).toEqual([]);
      expect(await s.quota(), where).toBe(0);
      expect(Number(await cmd(seatKeys.bitmap(s.eventId), ['BITCOUNT', seatKeys.bitmap(s.eventId)])), where).toBe(0);
      taken += won.length;
      refused += lost.length;
    }
    // 닫기가 앞선 경우와 뒤진 경우가 모두 나와야 겹침을 본 것이다
    expect(taken).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  }, 60_000);

  test('FR-010 HL-03 ⑩ 회차를 다시 만드는 중(세대 키 없음)에도 닫힌다: 적힌 홀드를 돌려주고 끝 표시를 남긴다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await cmd(seatKeys.epoch(s.eventId), ['DEL', seatKeys.epoch(s.eventId)]);
    expect(await s.lifecycle.closeSession(s.eventId, s.jti)).toEqual([{ holdId, seatIds: ['A01', 'A02'] }]);
    expect((await s.list())?.fields).toEqual({ [`h:${holdId}`]: 'A01,A02', fh: '1', end: '1' });
  });
});

// ───────────────────────────── HL-04 ─────────────────────────────

describe('HL-04 한 세션의 바꾸기·해제가 겹쳐도 좌석과 목록이 같다(I1)', () => {
  const OVERLAPS: { name: string; before: string[]; mine: Change | '해제'; theirs: Change | '해제'; answer: string[] | null | string; after: string[] }[] = [
    { name: '더하기 사이에 다른 더하기', before: ['A01'], mine: { add: ['A02'] }, theirs: { add: ['A03'] }, answer: ['A01', 'A02', 'A03'], after: ['A01', 'A02', 'A03'] },
    { name: '더하기 사이에 같은 더하기', before: ['A01'], mine: { add: ['A02'] }, theirs: { add: ['A02'] }, answer: ['A01', 'A02'], after: ['A01', 'A02'] },
    { name: '더하기 사이에 빼기', before: ['A01', 'A02'], mine: { add: ['A03'] }, theirs: { remove: ['A01'] }, answer: ['A02', 'A03'], after: ['A02', 'A03'] },
    { name: '빼기 사이에 더하기', before: ['A01', 'A02'], mine: { remove: ['A01'] }, theirs: { add: ['A03'] }, answer: ['A02', 'A03'], after: ['A02', 'A03'] },
    { name: '맞바꾸기 사이에 더하기', before: ['A01'], mine: { add: ['A02'], remove: ['A01'] }, theirs: { add: ['A03'] }, answer: ['A02', 'A03'], after: ['A02', 'A03'] },
    { name: '더하기 사이에 맞바꾸기', before: ['A01'], mine: { add: ['A03'] }, theirs: { add: ['A02'], remove: ['A01'] }, answer: ['A02', 'A03'], after: ['A02', 'A03'] },
    { name: '마지막 좌석 빼기 사이에 더하기', before: ['A01'], mine: { remove: ['A01'] }, theirs: { add: ['A02'] }, answer: ['A02'], after: ['A02'] },
    { name: '빼기 사이에 나머지 좌석 빼기', before: ['A01', 'A02'], mine: { remove: ['A01'] }, theirs: { remove: ['A02'] }, answer: null, after: [] },
    { name: '더하기 사이에 해제', before: ['A01'], mine: { add: ['A02'] }, theirs: '해제', answer: 'HOLD_NOT_FOUND', after: [] },
    { name: '해제 사이에 더하기', before: ['A01'], mine: '해제', theirs: { add: ['A02'] }, answer: null, after: [] },
    { name: '해제 사이에 빼기', before: ['A01', 'A02'], mine: '해제', theirs: { remove: ['A01'] }, answer: null, after: [] },
    { name: '해제 사이에 맞바꾸기', before: ['A01'], mine: '해제', theirs: { add: ['A02'], remove: ['A01'] }, answer: null, after: [] },
  ];

  test.each(OVERLAPS)('FR-010 HL-04 ① $name: 목록부터 다시 읽어 맞는 결과가 되고 좌석과 목록이 같다', async ({ before, mine, theirs, answer: expected, after }) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(before));
    const others: (string[] | null | string)[] = [];
    s.onList.beforeNext(async () => others.push(theirs === '해제' ? await s.other.release(holdId) : await s.other.amend(holdId, theirs)));
    const got = mine === '해제' ? await s.release(holdId) : await s.amend(holdId, mine);
    // 끼어든 요청이 정말 끝까지 갔다(거절 코드가 아니다)
    expect(others.map((x) => typeof x)).toEqual(['object']);
    expect(got).toEqual(expected);
    expect(await s.both(holdId)).toEqual(settled(after));
    expect((await s.list())?.expireAtMs).toBe(s.sessionKeepUntilMs);
  });

  test('FR-010 HL-04 ② 세 번 내리 끼어들면 503이고 네 번째로 부르지 않는다. 좌석과 목록은 끼어든 요청들의 결과로 같고, 같은 PATCH를 다시 보내면 된다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01']));
    s.onList.beforeNext(
      () => s.other.amend(holdId, { add: ['A03'] }),
      () => s.other.amend(holdId, { remove: ['A03'] }),
      () => s.other.amend(holdId, { add: ['A04'] }),
    );
    expect(await problemOf(s.amendRaw(holdId, { add: ['A02'] }))).toMatchObject(LOST);
    expect(s.onList.sent.count).toBe(3);
    expect(await s.both(holdId)).toEqual(settled(['A01', 'A04']));
    expect(await s.amend(holdId, { add: ['A02'] })).toEqual(['A01', 'A02', 'A04']);
    expect(await s.both(holdId)).toEqual(settled(['A01', 'A02', 'A04']));
  });

  test('FR-010 HL-04 ③ 해제도 세 번 내리 끼어들면 503이고 좌석과 목록이 같다. 다시 보내면 모두 풀린다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01']));
    s.onList.beforeNext(
      () => s.other.amend(holdId, { add: ['A03'] }),
      () => s.other.amend(holdId, { remove: ['A03'] }),
      () => s.other.amend(holdId, { add: ['A04'] }),
    );
    expect(await problemOf(s.releaseRaw(holdId))).toMatchObject(LOST);
    expect(s.onList.sent.count).toBe(3);
    expect(await s.both(holdId)).toEqual(settled(['A01', 'A04']));
    expect(await s.release(holdId)).toBeNull();
    expect(await s.both(holdId)).toEqual(settled([]));
  });

  test('FR-010 HL-04 ④ 두 연결로 더하기 셋을 겹치면 셋 다 들고, 더하기와 해제를 겹치면 좌석이 남지 않는다(되풀이)', async () => {
    for (let round = 0; round < 15; round += 1) {
      const s = await stage();
      const { holdId } = held(await s.holdLua(['A01']));
      await Promise.all([s.amend(holdId, { add: ['A02'] }), s.other.amend(holdId, { add: ['A03'] }), s.amend(holdId, { add: ['A04'] })]);
      expect(await s.both(holdId), `라운드 ${round}`).toEqual(settled(['A01', 'A02', 'A03', 'A04']));

      const t = await stage();
      const other = held(await t.holdLua(['A01']));
      await Promise.all(round % 2 === 0 ? [t.release(other.holdId), t.other.amend(other.holdId, { add: ['A02'] })] : [t.amend(other.holdId, { add: ['A02'] }), t.other.release(other.holdId)]);
      expect(await t.both(other.holdId), `라운드 ${round}`).toEqual(settled([]));
    }
  }, 60_000);
});

/** 좌석을 바꾸지 않고 목록에서 읽은 좌석으로 부르는 셋. plus는 만료에 더하는 시간(1회 연장·결제 화면 진입 3분, POL-012·ADR-0491), ext는 그 뒤의 1회 연장 표시 */
const LOOKERS: { what: string; ask: (s: Stage, holdId: string) => Promise<HoldView>; plus: number; ext: string }[] = [
  { what: '다시 읽기', ask: (s, holdId) => s.readRaw(holdId), plus: 0, ext: '0' },
  { what: '연장', ask: (s, holdId) => s.extendRaw(holdId), plus: 180_000, ext: '1' },
  { what: '결제 화면 진입', ask: (s, holdId) => s.checkoutRaw(holdId), plus: 180_000, ext: '0' },
];

describe('HL-04 조회·연장·결제 화면 진입에 바꾸기가 끼어들어도 살아 있는 홀드가 없는 것이 되지 않는다', () => {
  const MEANWHILE: { change: string; before: string[]; theirs: Change; after: string[] }[] = [
    { change: '더하기', before: ['A01'], theirs: { add: ['A02'] }, after: ['A01', 'A02'] },
    { change: '빼기', before: ['A01', 'A02'], theirs: { remove: ['A01'] }, after: ['A02'] },
    { change: '맞바꾸기', before: ['A01'], theirs: { add: ['A02'], remove: ['A01'] }, after: ['A02'] },
  ];

  test.each(LOOKERS.flatMap((l) => MEANWHILE.map((m) => ({ ...l, ...m }))))('FR-010 HL-04 ⑤ $what 사이에 $change: 목록부터 다시 읽어 지금 좌석으로 답하고, 그 홀드의 모든 좌석이 같은 때 만료된다', async ({ ask, plus, ext, before, theirs, after }) => {
    const s = await stage();
    const made = held(await s.holdLua(before));
    const others: (string[] | null | string)[] = [];
    s.onList.beforeNext(async () => others.push(await s.other.amend(made.holdId, theirs)));
    const body = await ask(s, made.holdId);
    // 끼어든 바꾸기가 정말 끝까지 갔다
    expect(others).toEqual([after]);
    const at = made.expiresAtMs + plus;
    expect({ seatIds: body.seatIds, expiresAt: body.expiresAt }).toEqual({ seatIds: after, expiresAt: new Date(at).toISOString() });
    expect(await s.expiries(made.holdId)).toEqual(Object.fromEntries(after.map((id) => [id, { exp: at, ext, score: at }])));
    expect(await s.both(made.holdId)).toEqual(settled(after));
  });

  test.each(LOOKERS)('FR-010 HL-04 ⑥ $what: 세 번 내리 끼어들면 503이고 네 번째로 부르지 않는다. 만료와 연장 표시는 그대로이고 좌석과 목록은 끼어든 요청들의 결과로 같다', async ({ ask }) => {
    const s = await stage();
    const made = held(await s.holdLua(['A01']));
    s.onList.beforeNext(
      () => s.other.amend(made.holdId, { add: ['A03'] }),
      () => s.other.amend(made.holdId, { remove: ['A03'] }),
      () => s.other.amend(made.holdId, { add: ['A04'] }),
    );
    expect(await problemOf(ask(s, made.holdId))).toMatchObject(LOST);
    expect(s.onList.sent.count).toBe(3);
    const same = { exp: made.expiresAtMs, ext: '0', score: made.expiresAtMs };
    expect(await s.expiries(made.holdId)).toEqual({ A01: same, A04: same });
    expect(await s.both(made.holdId)).toEqual(settled(['A01', 'A04']));
    expect((await s.list())?.expireAtMs).toBe(s.sessionKeepUntilMs);
    expect(await s.read(made.holdId)).toEqual(['A01', 'A04']);
  });
});

describe('HL-04 바꾸기는 지금 정말 잡고 있는 좌석만 목록에 적는다', () => {
  test.each<{ name: string; before: string[]; change: Change; after: string[] }>([
    { name: '더하기', before: ['A01', 'A02'], change: { add: ['A03'] }, after: ['A02', 'A03'] },
    { name: '빼기', before: ['A01', 'A02', 'A03'], change: { remove: ['A02'] }, after: ['A03'] },
    { name: '맞바꾸기', before: ['A01', 'A02'], change: { add: ['A03'], remove: ['A02'] }, after: ['A03'] },
    { name: '남은 마지막 좌석 빼기', before: ['A01', 'A02'], change: { remove: ['A02'] }, after: [] },
  ])('FR-010 HL-04 ⑦ 목록의 좌석 하나가 이미 풀려 남이 잡은 홀드의 $name: 그 좌석은 목록에서 떨어지고, 바로 이은 조회가 지금 좌석을 답한다', async ({ before, change, after }) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(before));
    expect(await s.expire(['A01'])).toBe(1);
    const theirs = held(await s.store.hold(holdInput(s.eventId, ['A01'], { accountId: ACCOUNT_B, purchaseSessionId: newJti(), keepUntilMs: s.keepUntilMs })));
    // 바꾸기 전에는 목록의 좌석 하나가 없어 조회가 404다
    expect(await s.read(holdId)).toBe('HOLD_NOT_FOUND');
    // 거절 코드가 아니라 200(좌석들)이나 204(null)다. 200 본문은 앱이 읽은 목록에서 셈해 이미 풀린 좌석이 들 수 있어 보지 않는다(계획 §5의 알려진 한계)
    expect(typeof (await s.amend(holdId, change))).toBe('object');
    expect(await s.both(holdId)).toEqual(settled(after));
    expect(await s.read(holdId)).toEqual(after.length > 0 ? after : 'HOLD_NOT_FOUND');
    expect((await s.seats()).find((x) => x.seatId === 'A01')).toMatchObject({ holdId: theirs.holdId, owner: ACCOUNT_B });
  });

  test('FR-010 HL-04 ⑧ 좌석 하나가 이미 풀린 홀드를 해제하면 남은 좌석이 풀리고 목록 칸도 지워진다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    expect(await s.expire(['A02'])).toBe(1);
    // 만료는 목록을 건드리지 않아 A02가 아직 적혀 있다
    expect(await s.both(holdId)).toEqual({ seats: ['A01'], listed: ['A01', 'A02'], quota: 1 });
    expect(await s.lifecycle.release(s.target(holdId, ['A01', 'A02']), s.keepUntilMs)).toEqual({ kind: 'OK', released: 1 });
    expect(await s.both(holdId)).toEqual(settled([]));
  });

  test('FR-010 HL-04 ⑨ 이미 풀린 좌석을 빼 달라는 요청은 바뀔 좌석이 없어도 목록에서 그 좌석을 떨어뜨린다: 200이고, 바로 이은 조회와 연장도 된다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    expect(await s.expire(['A01'])).toBe(1);
    expect(await s.read(holdId)).toBe('HOLD_NOT_FOUND');
    const before = await s.traces();
    expect(await s.amend(holdId, { remove: ['A01'] })).toEqual(['A02']);
    expect(await s.list()).toEqual({ fields: { [`h:${holdId}`]: 'A02', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    // 좌석 사건·보유 수·다시 잡기 시각은 그대로다
    expect(await s.traces()).toEqual(before);
    expect(await s.read(holdId)).toEqual(['A02']);
    expect(await s.extend(holdId)).toEqual(['A02']);
  });

  test.each<[string, (s: Stage) => Partial<HoldAmendInput>]>([
    ['이미 풀린 좌석 빼기', (s) => ({ remove: s.refs(['A01']) })],
    ['이미 잡은 좌석 더하기', (s) => ({ add: s.refs(['A02']) })],
  ])('FR-010 HL-04 ⑩ 그 고쳐 쓰기(%s)는 목록의 그 칸만 바꾼다: 목록의 수명도 다른 회차 키도 하나도 바뀌지 않는다', async (_what, change) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    expect(await s.expire(['A01'])).toBe(1);
    const key = holdListKey(s.eventId, s.jti);
    const { [key]: _old, ...others } = await s.dump();
    // 더 늦은 keepUntil을 넘겨, 어느 키의 수명이라도 늘리면 드러나게 한다
    const r = await s.lifecycle.amend(s.target(holdId, ['A01', 'A02']), { add: [], remove: [], limit: 4, ...change(s) }, s.keepUntilMs + DAY);
    expect(r.kind).toBe('OK');
    expect(await s.list()).toEqual({ fields: { [`h:${holdId}`]: 'A02', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    const { [key]: _new, ...after } = await s.dump();
    expect(after).toEqual(others);
  });
});

// ───────────────────────────── HL-05 ─────────────────────────────

describe('HL-05 바꾸기·해제 Lua가 거절하면 아무것도 바뀌지 않는다(I3)', () => {
  /** 이미 A01·A02를 잡은 세션이 부르기 전의 준비. 돌려준 칸이 그 호출의 입력을 바꾼다 */
  type Arrange = (s: Stage, holdId: string) => Promise<{ holdId?: string; seats?: string[]; change?: Partial<HoldAmendInput> } | void>;
  const setHold = (s: Stage, seatId: string, field: string, value: string) => cmd(seatKeys.hold(s.eventId, ref(seatId).index), ['HSET', seatKeys.hold(s.eventId, ref(seatId).index), field, value]);
  const notReady: Arrange = async (s) => void (await cmd(seatKeys.epoch(s.eventId), ['DEL', seatKeys.epoch(s.eventId)]));
  const noSuchHold: Arrange = async () => ({ holdId: 'h-none' });
  const staleList: Arrange = async () => ({ seats: ['A01'] });
  const pinned: Arrange = async (s) => void (await setHold(s, 'A02', 'pin', '1'));
  const alreadyFreed: Arrange = async (s) => void expect(await s.expire(['A01', 'A02'])).toBe(2);
  const takenByOther: Arrange = async (s) => void held(await s.store.hold(holdInput(s.eventId, ['A03'], { accountId: ACCOUNT_B, keepUntilMs: s.keepUntilMs })));

  async function kindUntouched(arrange: Arrange, call: (s: Stage, t: HoldTarget, change: HoldAmendInput) => Promise<{ kind: string }>) {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const over = (await arrange(s, holdId)) ?? {};
    const before = await s.dump();
    expect((await s.list())?.fields).toMatchObject({ [`h:${holdId}`]: 'A01,A02', fh: '1' });
    const r = await call(s, s.target(over.holdId ?? holdId, over.seats ?? ['A01', 'A02']), { add: [ref('A03')], remove: [], limit: 4, ...over.change });
    expect(await s.dump()).toEqual(before);
    return r.kind;
  }

  test.each<[string, string, Arrange]>([
    ['NOT_READY', '세대 키 없음', notReady],
    ['PAUSED', '판매 정지', async (s) => void (await s.pauseSale(true))],
    ['SESSION_ENDED', '닫힌 목록', async (s) => void (await s.lifecycle.closeSession(s.eventId, s.jti))],
    ['NOT_FOUND', '목록에 없는 holdId', noSuchHold],
    ['LIST_CHANGED', '앱이 읽은 목록이 지금과 다름', staleList],
    ['NOT_FOUND', '목록에는 있으나 만료로 풀림', alreadyFreed],
    ['PINNED', '결제 접수로 묶임', pinned],
    ['CONFLICT', '더할 좌석을 다른 사람이 잡음', takenByOther],
    // 거절이면 이미 풀린 좌석이 남은 목록도 고쳐 쓰지 않는다
    [
      'CONFLICT',
      '좌석 하나가 이미 풀린 홀드에 다른 사람이 잡은 좌석을 더함',
      async (s, holdId) => {
        expect(await s.expire(['A01'])).toBe(1);
        return takenByOther(s, holdId);
      },
    ],
    ['REHOLD_WAIT', '더할 좌석이 방금 놓은 좌석', async (s) => void (await cmd(seatKeys.rel(s.eventId, ACCOUNT_A), ['ZADD', seatKeys.rel(s.eventId, ACCOUNT_A), String(Date.now() + 60_000), String(ref('A03').index)]))],
    ['QUOTA_EXCEEDED', '한도 초과', async () => ({ change: { limit: 2 } })],
    ['EMPTY', '남는 좌석 없음', async (s) => ({ change: { add: [], remove: s.refs(['A01', 'A02']) } })],
    ['OK', '바뀔 좌석 없음', async (s) => ({ change: { add: s.refs(['A01']), remove: s.refs(['A05']) } })],
  ])('FR-010 HL-05 ⑤ 바꾸기가 %s(%s)이면 회차 키가 하나도 바뀌지 않는다', async (kind, _why, arrange) => {
    expect(await kindUntouched(arrange, (s, t, change) => s.lifecycle.amend(t, change, s.keepUntilMs + DAY))).toBe(kind);
  });

  test.each<[string, string, Arrange]>([
    ['NOT_READY', '세대 키 없음', notReady],
    ['NOT_FOUND', '목록에 없는 holdId', noSuchHold],
    ['LIST_CHANGED', '앱이 읽은 목록이 지금과 다름', staleList],
    ['NOT_FOUND', '목록에는 있으나 만료로 풀림', alreadyFreed],
    ['PINNED', '결제 접수로 묶임', pinned],
  ])('FR-010 HL-05 ⑥ 해제가 %s(%s)이면 회차 키가 하나도 바뀌지 않는다', async (kind, _why, arrange) => {
    expect(await kindUntouched(arrange, (s, t) => s.lifecycle.release(t, s.keepUntilMs + DAY))).toBe(kind);
  });

  test('FR-010 HL-05 ⑨ 목록의 차례가 좌석 ID 차례와 다른 홀드(자동 배정)도 바뀔 좌석이 없으면 목록을 고쳐 쓰지 않는다: 회차 키가 하나도 바뀌지 않는다', async () => {
    const s = await stage(CROSSED);
    const auto = autoHoldInput(s.eventId, s.refs(['Z01', 'A02']), { accountId: ACCOUNT_A, purchaseSessionId: s.jti, keepUntilMs: s.keepUntilMs, sessionKeepUntilMs: s.sessionKeepUntilMs });
    expect((await s.store.holdAuto(auto)).kind).toBe('OK');
    expect((await s.list())?.fields).toEqual({ [`h:${auto.holdId}`]: 'Z01,A02', fh: '1' });
    const before = await s.dump();
    const r = await s.lifecycle.amend(s.target(auto.holdId, ['Z01', 'A02']), { add: s.refs(['Z01']), remove: s.refs(['M03']), limit: 4 }, s.keepUntilMs + DAY);
    expect(r.kind).toBe('OK');
    expect(await s.dump()).toEqual(before);
  });

  const listOfHold = (s: Stage) => holdListKey(s.eventId, s.jti);
  type Reason = 'NOT_READY' | 'PAUSED' | 'SESSION_ENDED' | 'NOT_FOUND' | 'LIST_CHANGED' | 'PINNED';
  const REASONS: Record<Reason, Arrange> = {
    NOT_READY: notReady,
    PAUSED: async (s) => void (await s.pauseSale(true)),
    SESSION_ENDED: async (s) => void (await cmd(listOfHold(s), ['HSET', listOfHold(s), 'end', '1'])),
    NOT_FOUND: async (s, holdId) => void (await cmd(listOfHold(s), ['HDEL', listOfHold(s), `h:${holdId}`])),
    LIST_CHANGED: staleList,
    PINNED: pinned,
  };
  /** 거절할 까닭 둘을 함께 만들면 차례가 앞인 것으로 답하고, 그때도 아무것도 바꾸지 않는다(모든 짝) */
  async function frontWins(order: readonly Reason[], call: (s: Stage, t: HoldTarget) => Promise<{ kind: string }>) {
    for (const [i, front] of order.entries()) {
      for (const back of order.slice(i + 1)) {
        const s = await stage();
        const { holdId } = held(await s.holdLua(['A01', 'A02']));
        const over = [(await REASONS[front](s, holdId)) ?? {}, (await REASONS[back](s, holdId)) ?? {}].find((x) => x.seats) ?? {};
        const before = await s.dump();
        const r = await call(s, s.target(holdId, over.seats ?? ['A01', 'A02']));
        expect(r, `${front} + ${back}`).toEqual({ kind: front });
        expect(await s.dump(), `${front} + ${back}`).toEqual(before);
      }
    }
  }

  test('FR-010 HL-05 ⑦ 바꾸기가 거절할 까닭이 둘이면 세대 키 없음 → 판매 정지 → 끝난 세션 → 목록에 없음 → 목록 바뀜 → 묶임 차례로 앞의 것을 답한다', async () => {
    await frontWins(['NOT_READY', 'PAUSED', 'SESSION_ENDED', 'NOT_FOUND', 'LIST_CHANGED', 'PINNED'], (s, t) => s.lifecycle.amend(t, { add: [ref('A03')], remove: [], limit: 4 }, s.keepUntilMs));
  });

  test('FR-010 HL-05 ⑧ 해제가 거절할 까닭이 둘이면 세대 키 없음 → 목록에 없음 → 목록 바뀜 → 묶임 차례로 앞의 것을 답한다', async () => {
    await frontWins(['NOT_READY', 'NOT_FOUND', 'LIST_CHANGED', 'PINNED'], (s, t) => s.lifecycle.release(t, s.keepUntilMs));
  });
});

// ───────────────────────────── HL-07 ─────────────────────────────

/**
 * 회차의 모습을 한순간에 읽는다(Lua 한 번이라 다른 요청의 쓰기 사이에 끼지 않는다): 좌석마다 비트, 홀드 Hash의 주인·만료 시각·묶임, 만료 인덱스 점수, 구매 세션마다 목록, 계정마다 보유 수.
 * KEYS: 1 비트맵, 2 만료 인덱스, 그다음 좌석 n개의 홀드, 세션 m개의 목록, 계정들의 보유 수. ARGV: 1 n, 2 m, 3.. 좌석 색인
 */
const SCAN = redisScript(`#!lua flags=no-writes
local n, m = tonumber(ARGV[1]), tonumber(ARGV[2])
local seats, lists, quotas = {}, {}, {}
for i = 1, n do
  local h = redis.call('HMGET', KEYS[2 + i], 'holdId', 'owner', 'psid', 'exp', 'pin')
  seats[i] = {redis.call('GETBIT', KEYS[1], ARGV[2 + i]), h[1] or '', h[2] or '', h[3] or '', h[4] or '', redis.call('ZSCORE', KEYS[2], ARGV[2 + i]) or '', h[5] or ''}
end
for j = 1, m do lists[j] = redis.call('HGETALL', KEYS[2 + n + j]) end
for k = 3 + n + m, #KEYS do quotas[#quotas + 1] = redis.call('GET', KEYS[k]) or '0' end
return {seats, lists, quotas}
`);

/**
 * 호출을 보내는 차례를 fast-check 스케줄러가 고르는 연결(seat-model/system.ts의 경합과 같은 방식). 호출은 보내기 전에 줄을 서고, 앞 호출의 답이 돌아온 뒤 다음 하나를 고른다.
 * 그냥 함께 보내면 요청들이 한 박자로 나아가 끼어드는 차례가 거의 나오지 않는다. 이렇게 하면 한 요청이 목록을 읽고 Lua를 보내기까지 어디에든 다른 요청이 끼어들고, 씨앗이 같으면 차례도 같다
 */
function inRandomOrder(inner: HotRedis, sch: Scheduler) {
  let flying = 0;
  const turn = async <T>(send: () => Promise<T>): Promise<T> => {
    await sch.schedule(Promise.resolve());
    flying += 1;
    try {
      return await send();
    } finally {
      flying -= 1;
    }
  };
  const outer: HotRedis = {
    command: (args, o) => turn(() => inner.command(args, o)),
    sendCommand: (args) => inner.sendCommand(args),
    evalScript: (script, keys, args, o) => turn(() => inner.evalScript(script, keys, args, o)),
    close: () => inner.close(),
  };
  /** 함께 시작한 일이 모두 끝날 때까지 줄 선 호출을 하나씩 보낸다. 한 박자(이벤트 고리 한 바퀴) 쉬는 것은 답을 받은 요청이 다음 호출의 줄에 서게 하려는 것이다 */
  async function drive<T>(work: Promise<T>): Promise<T> {
    let done = false;
    const watched = work.finally(() => void (done = true));
    watched.catch(() => undefined);
    while (!done) {
      if (flying === 0 && sch.count() > 0) await sch.waitNext(1);
      await new Promise((next) => setImmediate(next));
    }
    return watched;
  }
  return { redis: outer, drive };
}

describe('HL-07 무작위 차례에서도 I1·I2·I4가 지켜진다', () => {
  /** 좌석 여덟(두 계정의 한도를 더한 수): 좌석 ID 차례와 색인 차례가 다르다(자동 배정의 목록은 색인 차례, 나머지는 좌석 ID 차례) */
  const DEFS: MemorySeatDef[] = ['Z01', 'A02', 'M03', 'B04', 'Y05', 'C06', 'X07', 'D08'].map((seatId, index) => ({ seatId, index, sectionId: 'SEC-A', sectionIndex: 0, seatOffset: index, tierId: 'R' }));
  const ACCOUNTS = [ACCOUNT_A, ACCOUNT_B];
  /** 세션 자리 셋의 계정: 앞의 둘은 한 계정의 두 탭이다 */
  const OWNERS = [ACCOUNT_A, ACCOUNT_A, ACCOUNT_B];

  /** 홀드 하나를 다루는 요청. pick은 살아 있는 홀드 가운데 몇 번째인지, add는 좌석 색인, remove는 그 홀드의 좌석 가운데 몇 번째인지다. 연장과 결제 화면 진입은 저마다 만료를 3분 늘린다. order는 홀드 확인과 확인한 좌석의 묶기까지이고, meanwhile은 그사이 다른 탭이 더하는 빈 좌석이 몇 번째인지다(일부만 묶인 홀드가 된다) */
  type OnHold = { op: 'amend'; pick: number; add: number[]; remove: number[] } | { op: 'read' | 'release' | 'extend' | 'checkout'; pick: number } | { op: 'order'; pick: number; meanwhile: number };
  /** 새로 잡는 요청. who는 세션 자리다 */
  type NewHold = { op: 'hold'; who: number; seats: number[] } | { op: 'auto'; who: number; count: number };
  /** 함께 보내도 되는 요청. again은 앞서 보낸 홀드·자동 배정을 같은 멱등 키로 다시 보내고, fail은 묶은 주문 하나의 결제가 실패해 좌석을 푼다 */
  type Request = OnHold | NewHold | { op: 'again'; pick: number } | { op: 'end'; who: number } | { op: 'fail'; pick: number };
  /** 혼자 도는 걸음: 홀드 하나의 만료 */
  type Alone = { op: 'expire'; pick: number };

  const who = fc.nat(OWNERS.length - 1);
  const seat = fc.nat(DEFS.length - 1);
  const order: fc.Arbitrary<OnHold> = fc.record({ op: fc.constant('order' as const), pick: fc.nat(), meanwhile: fc.nat() });
  const onHold: fc.Arbitrary<OnHold> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ op: fc.constant('amend' as const), pick: fc.nat(), add: fc.uniqueArray(seat, { maxLength: 2 }), remove: fc.array(fc.nat(), { maxLength: 1 }) }) },
    { weight: 6, arbitrary: fc.record({ op: fc.constantFrom('read' as const, 'extend' as const, 'checkout' as const), pick: fc.nat() }) },
    { weight: 2, arbitrary: fc.record({ op: fc.constant('release' as const), pick: fc.nat() }) },
    { weight: 3, arbitrary: order },
  );
  const newHold: fc.Arbitrary<NewHold> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ op: fc.constant('hold' as const), who, seats: fc.uniqueArray(seat, { minLength: 1, maxLength: 2 }) }) },
    { weight: 1, arbitrary: fc.record({ op: fc.constant('auto' as const), who, count: fc.integer({ min: 1, max: 2 }) }) },
  );
  const request: fc.Arbitrary<Request> = fc.oneof(
    { weight: 9, arbitrary: newHold },
    { weight: 5, arbitrary: fc.record({ op: fc.constant('again' as const), pick: fc.nat() }) },
    { weight: 7, arbitrary: onHold },
    { weight: 2, arbitrary: fc.record({ op: fc.constant('end' as const), who }) },
    { weight: 4, arbitrary: fc.record({ op: fc.constant('fail' as const), pick: fc.nat() }) },
  );
  /** 한 홀드에 겹치는 요청 둘이나 셋 */
  const clash: fc.Arbitrary<Request[]> = fc.tuple(fc.nat(), fc.array(onHold, { minLength: 2, maxLength: 3 })).map(([pick, requests]) => requests.map((r) => ({ ...r, pick })));
  /** 한 세션의 끝과, 그 세션이 새로 잡는 요청 하나나 둘(끝보다 늦게 닿을 수 있다) */
  const closing: fc.Arbitrary<Request[]> = fc.tuple(who, fc.array(newHold, { minLength: 1, maxLength: 2 })).map(([k, requests]) => [...requests.map((r) => ({ ...r, who: k })), { op: 'end', who: k }]);
  /** 걸음 하나: 함께 보내는 요청 하나 ~ 셋, 또는 만료 하나 */
  const step: fc.Arbitrary<(Request | Alone)[]> = fc.oneof(
    { weight: 4, arbitrary: fc.array(request, { minLength: 1, maxLength: 3 }) },
    { weight: 5, arbitrary: clash },
    { weight: 1, arbitrary: closing },
    { weight: 2, arbitrary: fc.tuple(order) },
    { weight: 1, arbitrary: fc.tuple(fc.record({ op: fc.constant('expire' as const), pick: fc.nat() })) },
  );

  async function world(seen: Set<string>, sch: Scheduler) {
    const eventId = newEvent();
    const saleEndsAtMs = Date.now() + DAY;
    const keepUntilMs = saleEndsAtMs + DAY;
    const seatMap = new MemorySeatMap();
    seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs }, DEFS);
    // 준비와 혼자 도는 걸음은 그냥 연결로, 함께 보내는 요청은 차례를 고르는 연결로 한다
    const plain = new RedisSeatStore(redis);
    const calls = inRandomOrder(redis, sch);
    const store = new RedisSeatStore(calls.redis);
    const sessions = new RedisPurchaseSessionStore(calls.redis);
    const manage = new ManageHolds({ lifecycle: new RedisHoldLifecycle(calls.redis), seatMap, sessions, keys: new Map([['k1', key.pub]]), issuer: ISS, clock: systemClock });
    const ending = new EndPurchaseSession({ store: sessions, ended: new RedisSessionEndedLog(calls.redis), clock: systemClock, releaseHolds: manage });
    await plain.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs });
    /** 자리마다 지금 세션, 지금까지 연 세션 모두, 끝낸 세션과 끝낸 걸음 */
    const slots: string[] = [];
    const jtis: string[] = [];
    const ended = new Map<string, number>();
    let steps = 0;
    const holds: { holdId: string; jti: string; accountId: string }[] = [];
    /** 묶기를 보낸 주문. 실패하면 뺀다 */
    const orders: { holdId: string; jti: string; accountId: string; seatIds: string[] }[] = [];
    /** 주문을 만든 홀드 */
    const ordered = new Set<string>();
    /** 만료로 풀린 좌석이 목록에 남아 있을 수 있는 홀드(만료 Lua는 목록을 쓰지 않는다, ADR-0512 결정 2) */
    const expired = new Set<string>();
    const orderHolds = new RedisOrderHolds(calls.redis, seatMap);
    const tokens = new Map<string, string>();
    /** 이번 걸음에서 홀드 하나를 다룬 요청과 그 답(거절이면 오류 코드) */
    let answers: { what: string; holdId: string; got: string[] | null | string }[] = [];
    const sent: ({ what: 'hold'; input: HoldInput } | { what: 'auto'; input: AutoHoldInput })[] = [];
    const open = async (k: number) => {
      slots[k] = newJti();
      jtis.push(slots[k]);
      tokens.set(slots[k], signAdmission(key, claimsOf({ nowMs: Date.now(), jti: slots[k], accountId: OWNERS[k]!, eventId })));
      await new RedisPurchaseSessionStore(redis).open(openInput({ now: () => Date.now() }, slots[k], { accountId: OWNERS[k]!, eventId }));
    };
    for (const k of OWNERS.keys()) await open(k);
    const sessionOf = (k: number) => ({ accountId: OWNERS[k]!, purchaseSessionId: slots[k]!, keepUntilMs, sessionKeepUntilMs: Date.now() + 46 * 60_000 });
    const refs = (indexes: readonly number[]) => indexes.map((i) => DEFS[i]!).sort((a, b) => (a.seatId < b.seatId ? -1 : 1));
    const send = async (x: (typeof sent)[number]) => {
      const r = x.what === 'hold' ? await store.hold(x.input) : await store.holdAuto(x.input);
      seen.add(`${x.what} ${r.kind}`);
      if (r.kind === 'OK') holds.push({ holdId: r.holdId, jti: x.input.purchaseSessionId, accountId: x.input.accountId });
    };
    /** 걸음을 시작할 때 살아 있던 홀드 가운데 하나(없으면 마지막에 잡은 것)에 쓰임새를 부른다 */
    const chosen = (pick: number) => {
      const alive = holds.filter((h) => last.live.some((x) => x.holdId === h.holdId));
      return alive[pick % alive.length] ?? holds.at(-1);
    };
    const manageOne = async (what: string, pick: number, call: (c: Parameters<ManageHolds['release']>[0]) => Promise<HoldView | null | void>) => {
      const h = chosen(pick);
      if (!h) return;
      const got = await answer(call({ accountId: h.accountId, purchaseSessionId: h.jti, holdId: h.holdId }));
      answers.push({ what, holdId: h.holdId, got });
      seen.add(`${what} ${typeof got === 'string' ? got : 'OK'}`);
    };

    /** 한순간의 모습 */
    async function scan(connection: HotRedis) {
      const keys = [seatKeys.bitmap(eventId), seatKeys.expiry(eventId), ...DEFS.map((d) => seatKeys.hold(eventId, d.index)), ...jtis.map((jti) => holdListKey(eventId, jti)), ...ACCOUNTS.map((a) => seatKeys.quota(eventId, a))];
      const [seats, lists, quotas] = (await connection.evalScript(SCAN, keys, [String(DEFS.length), String(jtis.length), ...DEFS.map((d) => String(d.index))])) as [unknown[][], unknown[], unknown[]];
      const listed = new Map(jtis.map((jti, k) => [jti, hash(lists[k])]));
      const live = seats
        .map(([bit, holdId, owner, psid, exp, score, pin], k) => ({ seatId: DEFS[k]!.seatId, bit: Number(bit), holdId: String(holdId), owner: String(owner), psid: String(psid), exp: Number(exp), score: String(score), pinned: String(pin) === '1' }))
        .filter((x) => x.bit === 1 || x.holdId !== '');
      return { live, listed, quotas: quotas.map(Number) };
    }
    type Snapshot = Awaited<ReturnType<typeof scan>>;
    /**
     * 언제 보아도 참이어야 하는 것: 비트와 홀드 Hash가 같고, 묶이지 않은 좌석이 목록에 있고(I1), 닫히지 않은 목록에 풀린 좌석이 없고(I4, 만료만 예외),
     * 한 홀드의 묶이지 않은 좌석은 같은 때 만료되고 묶인 좌석은 만료 인덱스에 없으며, 보유 수가 잡은 좌석 수다
     */
    const torn = ({ live, listed, quotas }: Snapshot): string[] => [
      ...[...listed.values()]
        .filter((fields) => fields.end === undefined)
        .flatMap((fields) => Object.entries(fields).filter(([f]) => f.startsWith('h:') && !expired.has(f.slice(2))))
        .flatMap(([f, text]) => text.split(',').filter((id) => !live.some((x) => x.seatId === id && x.holdId === f.slice(2))).map((id) => `I4 좌석 ${id}: 풀렸는데 목록 ${f}가 '${text}'다`)),
      ...live.filter((x) => x.pinned && x.score !== '').map((x) => `좌석 ${x.seatId}: 묶였는데 만료 인덱스에 ${x.score}가 있다`),
      ...live.filter((x) => x.bit !== 1 || x.holdId === '').map((x) => `좌석 ${x.seatId}: 비트 ${x.bit}인데 홀드 Hash의 holdId가 '${x.holdId}'다`),
      ...live.filter((x) => !x.pinned && !(listed.get(x.psid)?.[`h:${x.holdId}`] ?? '').split(',').includes(x.seatId)).map((x) => `I1 좌석 ${x.seatId}: 홀드 ${x.holdId}의 목록이 '${listed.get(x.psid)?.[`h:${x.holdId}`]}'다`),
      ...live
        .filter((x) => !x.pinned && (Number(x.score) !== x.exp || x.exp !== live.find((y) => y.holdId === x.holdId && !y.pinned)!.exp))
        .map((x) => `좌석 ${x.seatId}: 홀드 ${x.holdId}의 만료 ${live.find((y) => y.holdId === x.holdId && !y.pinned)!.exp}인데 이 좌석은 exp ${x.exp}, 만료 인덱스 ${x.score}다`),
      ...ACCOUNTS.filter((a, k) => live.filter((x) => x.owner === a).length !== quotas[k]).map((a) => `보유 수 ${quotas[ACCOUNTS.indexOf(a)]}인데 잡은 좌석은 ${live.filter((x) => x.owner === a).length}개다(${a})`),
    ];

    const failOrder = async (o: (typeof orders)[number]) => {
      const r = await store.releaseFailed({ eventId, accountId: o.accountId, purchaseSessionId: o.jti, holdId: o.holdId, seats: refs(o.seatIds.map((id) => DEFS.findIndex((d) => d.seatId === id))), keepUntilMs });
      if (r.kind !== 'OK') throw new Error(`실패 해제가 ${r.kind}다`);
      // 묶이지 않은 좌석이 남은 홀드(주문 확인 뒤에 바꾸기가 좌석을 더했다)에서 푼 것이 이 시험의 핵심이다
      seen.add(r.released > 0 && last.live.some((x) => x.holdId === o.holdId && !x.pinned) ? 'fail 일부만 묶인 홀드' : 'fail');
    };
    const run = async (a: Request | Alone): Promise<void> => {
      switch (a.op) {
        case 'hold': {
          const seats = refs(a.seats);
          const x = { what: 'hold' as const, input: { ...holdInput(eventId, ['A01'], sessionOf(a.who)), seats, fingerprint: seats.map((s) => s.seatId).join('|') } };
          sent.push(x);
          return send(x);
        }
        case 'auto': {
          const blocks = Array.from({ length: DEFS.length - a.count + 1 }, (_, i) => ({ assignResult: 'FIRST' as const, split: false, seats: DEFS.slice(i, i + a.count) }));
          const x = { what: 'auto' as const, input: { ...autoHoldInput(eventId, DEFS.slice(0, a.count), sessionOf(a.who)), groups: blocks } };
          sent.push(x);
          return send(x);
        }
        case 'again': {
          const x = sent[a.pick % sent.length];
          if (!x) return;
          const holdId = uuidv7(systemClock);
          return send(x.what === 'hold' ? { what: 'hold', input: { ...x.input, holdId } } : { what: 'auto', input: { ...x.input, holdId } });
        }
        case 'amend': {
          const own = last.live.filter((x) => x.holdId === chosen(a.pick)?.holdId).map((x) => x.seatId);
          const remove = own.length > 0 ? a.remove.map((k) => own[k % own.length]!) : [];
          const change = { add: refs(a.add).map((x) => x.seatId).filter((id) => !remove.includes(id)), remove };
          return change.add.length + change.remove.length === 0 ? undefined : manageOne('amend', a.pick, (c) => manage.amend({ ...c, change }));
        }
        case 'read':
          return manageOne('read', a.pick, (c) => manage.read({ token: tokens.get(c.purchaseSessionId), accountId: c.accountId, holdId: c.holdId }));
        case 'release':
          return manageOne('release', a.pick, (c) => manage.release(c));
        case 'extend':
          return manageOne('extend', a.pick, (c) => manage.extend(c));
        case 'checkout':
          return manageOne('checkout', a.pick, (c) => manage.checkoutGrace(c));
        case 'order': {
          // 한 홀드에 주문은 하나다(purchase_order.hold_id 유일)
          const fresh = holds.filter((h) => !ordered.has(h.holdId) && last.live.some((x) => x.holdId === h.holdId));
          const h = fresh[a.pick % fresh.length];
          if (!h) return;
          const mine = { eventId, accountId: h.accountId, purchaseSessionId: h.jti, holdId: h.holdId };
          const checked = await orderHolds.check(mine);
          seen.add(`order ${checked.status}`);
          if (checked.status !== 'OK' || ordered.has(h.holdId)) return;
          ordered.add(h.holdId);
          const seatIds = checked.seats.map((x) => x.seatId).sort();
          const free = DEFS.filter((d) => !last.live.some((x) => x.seatId === d.seatId));
          if (free.length > 0) {
            const added = await answer(manage.amend({ accountId: h.accountId, purchaseSessionId: h.jti, holdId: h.holdId, change: { add: [free[a.meanwhile % free.length]!.seatId] } }));
            answers.push({ what: 'amend', holdId: h.holdId, got: added });
          }
          orders.push({ ...h, seatIds });
          const r = await store.pin({ ...mine, seats: refs(seatIds.map((id) => DEFS.findIndex((d) => d.seatId === id))), limit: 4, orderGen: 1, keepUntilMs });
          seen.add(`pin ${r.kind}`);
          return;
        }
        case 'fail': {
          // 좌석이 아직 잡힌 주문이 있으면 그 가운데서 고른다(이미 놓은 홀드의 주문만 실패하면 헛돈다)
          const alive = orders.filter((o) => last.live.some((x) => x.holdId === o.holdId));
          const from = alive.length > 0 ? alive : orders;
          const o = from[a.pick % from.length];
          if (!o) return;
          orders.splice(orders.indexOf(o), 1);
          return failOrder(o);
        }
        case 'end': {
          const jti = slots[a.who]!;
          if (await ending.execute({ sessionId: jti, reason: 'LEFT' })) seen.add('end');
          ended.set(jti, steps);
          return;
        }
        case 'expire': {
          const { live } = await scan(redis);
          const running = live.filter((x) => !x.pinned);
          const one = running[a.pick % running.length];
          if (!one) return;
          expired.add(one.holdId);
          const seats = DEFS.filter((d) => running.some((x) => x.seatId === d.seatId && x.holdId === one.holdId));
          expect(await expireSeats(plain, eventId, seats, keepUntilMs)).toBe(seats.length);
          seen.add('expire');
        }
      }
    };
    let last = await scan(redis);
    /** 요청들을 함께 보내면서 그 호출들 사이 어디에선가 한 번, 모두 끝난 뒤 한 번 본다. 어긋난 것을 글로 돌려준다 */
    async function takeStep(requests: (Request | Alone)[]): Promise<string[]> {
      const before = last;
      answers = [];
      steps += 1;
      // 다시 잡기 30초가 지난 것으로 하고, 끝난 자리는 한 걸음 더 둔 뒤(늦게 닿는 요청) 새 세션을 연다. 그래야 걸음 대부분이 거절로 헛돌지 않는다
      await cmd(seatKeys.rel(eventId, ACCOUNT_A), ['DEL', ...ACCOUNTS.map((x) => seatKeys.rel(eventId, x))]);
      for (const k of OWNERS.keys()) if (steps - (ended.get(slots[k]!) ?? steps) > 1) await open(k);
      const [during] = await calls.drive(Promise.all([scan(calls.redis), ...requests.map(run)]));
      last = await scan(redis);
      const leftovers = last.live.filter((x) => !x.pinned && ended.has(x.psid)).map((x) => `I2 좌석 ${x.seatId}: 끝난 세션 ${x.psid}가 잡고 있다`);
      // 풀린 홀드는 돌아오지 않으니, 걸음 앞뒤로 살아 있으면 내내 살아 있었다. 함께 보낸 요청이 셋이라 세 번 내리 어긋나는 일(503)도 없다
      const alive = (holdId: string) => [before, last].every((snap) => snap.live.some((x) => x.holdId === holdId && !x.pinned));
      const denied = answers.filter((x) => x.got === 'STORE_UNAVAILABLE' || (x.got === 'HOLD_NOT_FOUND' && alive(x.holdId))).map((x) => `${x.what}: 홀드 ${x.holdId}에 ${String(x.got)}로 답했다`);
      return [...torn(during).map((x) => `도는 중 ${x}`), ...torn(last), ...leftovers, ...denied];
    }
    /** 아직 결과를 모르던 결제가 모두 실패한다 */
    const failAll = async () => {
      for (const o of orders.splice(0)) await failOrder(o);
    };
    return { takeStep, scan, failAll, drive: calls.drive };
  }

  /**
   * 필요한 갈래를 모두 한 번씩 지나는 정해진 걸음. 무작위 판에서는 어떤 갈래가 드물게만 나와, 느린 PC에서 판이 줄면 맞는 구현도 갈래가 빠질 수 있다.
   * 걸음마다 요청이 하나라(곁의 scan은 읽기만 한다) 스케줄러가 어떤 차례를 골라도 지나는 갈래가 같다
   */
  const WALK: (Request | Alone)[] = [
    { op: 'hold', who: 0, seats: [0] },
    { op: 'again', pick: 0 },
    { op: 'auto', who: 2, count: 1 },
    { op: 'again', pick: 1 },
    { op: 'amend', pick: 0, add: [2], remove: [] },
    { op: 'read', pick: 0 },
    { op: 'extend', pick: 0 },
    { op: 'checkout', pick: 0 },
    // 첫 홀드의 두 좌석을 묶는 사이 다른 탭이 좌석 하나를 더하고, 그 결제가 실패한다. 남은 좌석은 조회와 해제가 된다
    { op: 'order', pick: 0, meanwhile: 0 },
    { op: 'fail', pick: 0 },
    { op: 'read', pick: 0 },
    { op: 'release', pick: 0 },
    { op: 'expire', pick: 0 },
    // 일부만 묶인 채 세션이 끝난다. 끝난 세션에 늦게 닿은 홀드는 거절되고, 결제는 판의 끝에 실패한다
    { op: 'hold', who: 0, seats: [4] },
    { op: 'order', pick: 0, meanwhile: 0 },
    { op: 'end', who: 0 },
    { op: 'hold', who: 0, seats: [5] },
  ];
  /** 걸음을 차례로 돌며 걸음마다 어긋난 것이 없는지 보고, 모두 끝내고 결제가 모두 실패하면 아무것도 남지 않는지 본다. 지나온 갈래를 돌려준다 */
  async function play(sch: Scheduler, steps: (Request | Alone)[][]): Promise<string[]> {
    const seen = new Set<string>();
    const w = await world(seen, sch);
    for (const [k, requests] of steps.entries()) expect(await w.takeStep(requests), `걸음 ${k + 1} ${JSON.stringify(requests)}`).toEqual([]);
    expect(await w.takeStep(OWNERS.map((_, k) => ({ op: 'end', who: k })))).toEqual([]);
    await w.drive(w.failAll());
    const rest = await w.scan(redis);
    expect([rest.live, rest.quotas]).toEqual([[], [0, 0]]);
    return [...seen];
  }

  test('FR-010 HL-07 ② HL-13 HL-14 정해진 걸음 열일곱으로 필요한 갈래를 모두 지나며 ①과 같은 것을 본다', async () => {
    let seen: string[] = [];
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (sch) => void (seen = await play(sch, WALK.map((a) => [a])))),
      { numRuns: 1 },
    );
    expect(seen).toEqual(expect.arrayContaining(['hold OK', 'hold IDEM_REPLAY', 'hold SESSION_ENDED', 'auto OK', 'auto IDEM_REPLAY', 'amend OK', 'read OK', 'release OK', 'extend OK', 'checkout OK', 'order OK', 'pin OK', 'fail 일부만 묶인 홀드', 'expire', 'end']));
  });

  test('FR-010 HL-07 ① HL-13 HL-14 홀드·자동 배정·바꾸기·해제·조회·연장·결제 화면 진입·주문(묶기)·결제 실패·만료·세션 끝·재생을 섞고 셋까지 어떤 차례로 겹쳐도, 잡힌 좌석은 목록에 있고 한 홀드의 좌석은 같은 때 만료되며 살아 있는 홀드를 없다고 답하지 않고 끝난 세션이 잡은 좌석은 묶인 것뿐이고 결제 실패로 풀린 좌석은 목록에 없다. 모두 끝내고 결제가 모두 실패하면 좌석이 남지 않는다', async () => {
    let runs = 0;
    const until = Date.now() + 35_000;
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.array(step, { minLength: 12, maxLength: 30 }), async (sch, steps) => {
        // 바쁜 PC에서도 1분 안에 끝나게, 시간이 다 되면 남은 차례(실패한 뒤의 줄이기 포함)는 돌지 않는다. 덜 돈 것은 아래 확인이 잡는다
        if (Date.now() > until) return;
        await play(sch, steps);
        runs += 1;
      }),
      {
        numRuns: 40,
        // 실패하면 fast-check가 seed와 path를 찍는다. 그 값을 MBT_SEED·MBT_PATH로 주면 같은 차례를 다시 돈다(seat-model.int.test.ts와 같다)
        ...(process.env.MBT_SEED ? { seed: Number(process.env.MBT_SEED) } : {}),
        ...(process.env.MBT_PATH ? { path: process.env.MBT_PATH } : {}),
      },
    );
    // 갈래가 다 나오는지는 판 수에 기대지 않고 ②가 정해진 걸음으로 본다
    expect(runs).toBeGreaterThanOrEqual(5);
  }, 60_000);
});

// ───────────────────────────── HL-13·HL-14: 주문 확인과 바꾸기가 겹쳐 일부만 묶인 홀드 ─────────────────────────────

/** 주문 확인 직후 같은 세션의 바꾸기가 좌석을 더했다: 주문의 좌석(기본 A01·A02)만 묶이고, 더한 좌석(기본 A03)은 묶이지 않은 채 같은 홀드에 있다 */
async function partlyPinned(s: Stage, { ordered = ['A01', 'A02'], added = ['A03'] } = {}) {
  const { holdId } = held(await s.holdLua(ordered));
  expect(await s.order(holdId)).toMatchObject({ status: 'OK', seats: ordered.map((seatId) => ({ seatId })) });
  expect(await s.amend(holdId, { add: added })).toEqual([...ordered, ...added].sort());
  await s.pin(holdId, ordered);
  return { holdId, ordered, added };
}
const pinnedOf = async (s: Stage) => (await s.seats()).map((x) => `${x.seatId}${x.pinned ? ' 묶임' : ''}`);

describe('HL-13 결제가 실패한 주문의 좌석은 목록에서도 빠져, 같은 홀드에 남은 좌석을 계속 쓴다(I4)', () => {
  /** A03 하나만 남은 홀드로 오는 요청과 그 답, 그 뒤의 좌석 */
  const REQUESTS: { what: string; ask: (s: Stage, holdId: string) => Promise<unknown>; got: unknown; after: string[] }[] = [
    { what: '조회', ask: (s, holdId) => s.read(holdId), got: ['A03'], after: ['A03'] },
    { what: '연장', ask: (s, holdId) => s.extend(holdId), got: ['A03'], after: ['A03'] },
    { what: '결제 화면 진입', ask: (s, holdId) => s.checkout(holdId), got: ['A03'], after: ['A03'] },
    { what: '더하기', ask: (s, holdId) => s.amend(holdId, { add: ['A04'] }), got: ['A03', 'A04'], after: ['A03', 'A04'] },
    { what: '맞바꾸기', ask: (s, holdId) => s.amend(holdId, { add: ['A04'], remove: ['A03'] }), got: ['A04'], after: ['A04'] },
    { what: '마지막 좌석 빼기', ask: (s, holdId) => s.amend(holdId, { remove: ['A03'] }), got: null, after: [] },
    { what: '해제', ask: (s, holdId) => s.release(holdId), got: null, after: [] },
  ];

  test.each(REQUESTS)('FR-010 HL-13 ⑭ 실패 해제 뒤의 $what: 남은 좌석으로 답하고 본문에 풀린 좌석이 없다. 좌석·목록·보유 수가 같다', async ({ ask, got, after }) => {
    const s = await stage();
    const { holdId, ordered } = await partlyPinned(s);
    expect(await s.fail(holdId, ordered)).toBe(2);
    expect(await s.both(holdId)).toEqual(settled(['A03']));
    expect(await s.list()).toEqual({ fields: { [`h:${holdId}`]: 'A03', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    expect(await ask(s, holdId)).toEqual(got);
    expect(await s.both(holdId)).toEqual(settled(after));
  });

  test.each(REQUESTS)('FR-010 HL-13 ⑮ $what: 목록을 읽은 뒤 실패 해제가 끼어들어도 목록부터 다시 읽어 남은 좌석으로 답한다', async ({ ask, got, after }) => {
    const s = await stage();
    const { holdId, ordered } = await partlyPinned(s);
    const freed: number[] = [];
    s.onList.beforeNext(async () => freed.push(await s.fail(holdId, ordered)));
    const answered = await ask(s, holdId);
    expect(freed).toEqual([2]);
    expect(answered).toEqual(got);
    expect(await s.both(holdId)).toEqual(settled(after));
  });

  test('FR-010 HL-13 ⑯ 판매 종료 뒤에는 결제 실패로 풀린 좌석을 다시 더할 수 없다(410 sale-ended). 남은 좌석을 빼는 것은 된다', async () => {
    const s = await stage();
    const { holdId, ordered } = await partlyPinned(s, { ordered: ['A01', 'A02'], added: ['A03', 'A04'] });
    expect(await s.fail(holdId, ordered)).toBe(2);
    s.endSale();
    expect(await problemOf(s.amendRaw(holdId, { add: ['A01'] }))).toMatchObject({ status: 410, type: 'sale-ended' });
    expect(await s.both(holdId)).toEqual(settled(['A03', 'A04']));
    expect(await s.amend(holdId, { remove: ['A03'] })).toEqual(['A04']);
  });

  test('FR-010 HL-13 ⑰ 주문의 좌석이 홀드의 전부였으면 실패 해제 뒤 칸이 없고 조회와 주문 확인은 없는 홀드로 답한다. 같은 세션의 다른 홀드는 그대로 쓴다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const another = held(await s.holdLua(['B01']));
    await s.pin(holdId, ['A01', 'A02']);
    expect(await s.fail(holdId, ['A01', 'A02'])).toBe(2);
    expect(await s.list()).toEqual({ fields: { [`h:${another.holdId}`]: 'B01', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    expect(await s.read(holdId)).toBe('HOLD_NOT_FOUND');
    expect(await s.order(holdId)).toEqual({ status: 'NOT_FOUND' });
    expect(await s.extend(another.holdId)).toEqual(['B01']);
  });
});

describe('HL-14 끝난 세션의 묶이지 않은 좌석은 풀리고 묶인 좌석은 남는다(I2)', () => {
  /** 세션을 그 까닭으로 끝낸다. 예매 제한은 세션을 끝내지 않는다 */
  const FINISH: [string, (s: Stage) => Promise<unknown>][] = [
    ...(['LEFT', 'IDLE', 'MAX_STAY'] as const).map((reason): [string, (s: Stage) => Promise<unknown>] => [
      reason,
      async (s) => {
        const gone = await s.sessions.end(s.jti);
        await s.ending.recordEnded({ eventId: s.eventId, sessionId: s.jti, reason, endedAtMs: Date.now(), accountId: gone!.accountId });
      },
    ]),
    ['예매 제한', (s) => s.restrict()],
  ];
  const bitCount = async (s: Stage) => Number(await cmd(seatKeys.bitmap(s.eventId), ['BITCOUNT', seatKeys.bitmap(s.eventId)]));

  test.each(FINISH)('S-T33 ⑥ FR-010 HL-14 ④ %s: 묶인 좌석의 기록·보유 수는 그대로이고 나머지는 보통 해제와 같은 흔적을 남기며 풀린다. 목록에는 묶인 좌석만 남는다. 그 뒤 결제가 실패하면 좌석도 보유 수도 0이다', async (what, finish) => {
    const s = await stage();
    const { holdId, ordered } = await partlyPinned(s, { ordered: ['A01', 'B01'], added: ['A02'] });
    // 같은 세션의 묶이지 않은 다른 홀드는 통째로 풀린다
    held(await s.holdLua(['A05']));
    const hashOf = async (seatId: string) => hash(await cmd(seatKeys.hold(s.eventId, ref(seatId).index), ['HGETALL', seatKeys.hold(s.eventId, ref(seatId).index)]));
    const versions = async () => hash(await cmd(seatKeys.secver(s.eventId), ['HGETALL', seatKeys.secver(s.eventId)]));
    const rel = (seatId: string) => cmd(seatKeys.rel(s.eventId, ACCOUNT_A), ['ZSCORE', seatKeys.rel(s.eventId, ACCOUNT_A), String(ref(seatId).index)]);
    const kept = await Promise.all(ordered.map(hashOf));
    const started = (await s.traces()).events.length;
    const before = await versions();

    await finish(s);

    expect(await pinnedOf(s)).toEqual(['A01 묶임', 'B01 묶임']);
    expect(await Promise.all(ordered.map(hashOf))).toEqual(kept);
    expect([await s.quota(), await bitCount(s)]).toEqual([2, 2]);
    const list = (await s.list())!;
    expect(list.fields).toEqual({ [`h:${holdId}`]: 'A01,B01', fh: '1', ...(what === '예매 제한' ? {} : { end: '1' }) });
    if (what === '예매 제한') expect(list.expireAtMs).toBe(s.sessionKeepUntilMs);
    else expect(Math.abs(list.expireAtMs! - Date.now() - 60_000)).toBeLessThanOrEqual(CLOCK_GAP_MS);
    // 푼 좌석의 흔적: 좌석마다 RELEASED 한 건, 30초 다시 잡기 대기, 바뀐 구역의 번호(홀드 둘을 따로 풀어 구역 A만 +2)
    const freed = (await s.traces()).events.slice(started).filter((x) => x.type !== 'SESSION_ENDED');
    expect(freed.map((x) => `${x.type} ${x.seatId}`).sort()).toEqual(['RELEASED A02', 'RELEASED A05']);
    for (const id of ['A02', 'A05']) expect(Math.abs(Number(await rel(id)) - Date.now() - 30_000), id).toBeLessThanOrEqual(CLOCK_GAP_MS);
    expect(await rel('A01')).toBeNull();
    expect(await versions()).toEqual({ ...before, '0': String(Number(before['0']) + 2) });

    expect(await s.fail(holdId, ordered)).toBe(2);
    expect(await s.seats()).toEqual([]);
    expect([await s.quota(), await bitCount(s)]).toEqual([0, 0]);
  });

  test.each(FINISH)('FR-010 HL-14 ⑪ %s: 화면에 보내는 구역 델타에는 푼 좌석만 가능(:0)으로 실린다. 같은 구역의 묶인 좌석은 싣지 않고, 번호·세대·시각은 구역 번호·세대 키·RELEASED 사건과 같다', async (_what, finish) => {
    const s = await stage();
    await partlyPinned(s, { ordered: ['A01', 'A03'], added: ['A02', 'B01'] });
    const channel = (section: string) => seatKeys.section(s.eventId, section);
    await sub!.subscribe([channel('0'), channel('1')]);
    const versions = async () => hash(await cmd(seatKeys.secver(s.eventId), ['HGETALL', seatKeys.secver(s.eventId)]));
    const before = await versions();

    await finish(s);

    expect(await pinnedOf(s)).toEqual(['A01 묶임', 'A03 묶임']);
    await sub!.sync();
    const now = await versions();
    expect(now).toEqual({ '0': String(Number(before['0']) + 1), '1': String(Number(before['1']) + 1) });
    const epoch = String(await cmd(seatKeys.epoch(s.eventId), ['HGET', seatKeys.epoch(s.eventId), 'epoch']));
    const released = (await streamItems(redis, s.eventId)).map((x) => x.fields).filter((x) => x.type === 'RELEASED');
    expect(released.map((x) => [x.seatId, x.sectionVersion, x.seatEpoch])).toEqual([
      ['A02', now['0'], epoch],
      ['B01', now['1'], epoch],
    ]);
    const at = released[0]!.occurredAtMs;
    expect(sub!.messages.filter((m) => m.channel.startsWith(channel('')))).toEqual([
      { channel: channel('0'), message: `1 ${epoch} 0 ${now['0']} ${at} ${ref('A02').seatOffset}:0` },
      { channel: channel('1'), message: `1 ${epoch} 1 ${now['1']} ${at} ${ref('B01').seatOffset}:0` },
    ]);
  });

  /** 끝난 세션의 닫기 → 해제 사이나 앞뒤 어디에 결제 쪽이 끼어드는가 */
  const settle = async (s: Stage, holdId: string) => void (await s.fail(holdId, ['A01', 'A02']));
  test.each<[string, (s: Stage, holdId: string) => Promise<unknown>]>([
    ['실패 해제 → 닫기 → 해제', async (s, holdId) => [await settle(s, holdId), await s.end('LEFT')]],
    ['닫기 → 실패 해제 → 해제', async (s, holdId) => [s.onList.beforeNext(() => settle(s, holdId)), await s.end('LEFT'), expect(s.onList.sent.count).toBe(1)]],
    ['닫기 → 해제 → 실패 해제', async (s, holdId) => [await s.end('LEFT'), await settle(s, holdId)]],
    ['예매 제한의 목록 읽기 → 해제 → 실패 해제 → 세션 끝', async (s, holdId) => [await s.restrict(), await settle(s, holdId), await s.end('LEFT')]],
  ])('FR-010 HL-14 ⑤ %s 차례로 겹쳐도 좌석·보유 수·비트가 남지 않는다', async (_what, run) => {
    const s = await stage();
    const { holdId } = await partlyPinned(s);
    s.onList.sent.count = 0;
    await run(s, holdId);
    expect(await s.seats()).toEqual([]);
    expect([await s.quota(), await bitCount(s)]).toEqual([0, 0]);
  });

  test('FR-010 HL-14 ⑥ 닫기와 해제 사이에 결제 접수가 좌석을 묶어도 묶인 좌석만 남고, 결제가 실패하면 모두 풀린다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02', 'A03']));
    s.onList.beforeNext(() => s.pin(holdId, ['A01', 'A02']));
    expect(await s.end('LEFT')).toBe(true);
    expect(await pinnedOf(s)).toEqual(['A01 묶임', 'A02 묶임']);
    expect(await s.quota()).toBe(2);
    expect(await s.fail(holdId, ['A01', 'A02'])).toBe(2);
    expect([await s.seats(), await s.quota()]).toEqual([[], 0]);
  });

  test('S-T29 FR-010 HL-14 ⑦ 사용자의 해제와 비우는 바꾸기는 일부만 묶였어도 409 hold-in-payment이고 회차 키가 하나도 바뀌지 않는다', async () => {
    const s = await stage();
    const { holdId } = await partlyPinned(s);
    const before = await s.dump();
    expect(await problemOf(s.releaseRaw(holdId))).toMatchObject({ status: 409, type: 'hold-in-payment' });
    expect(await problemOf(s.amendRaw(holdId, { remove: ['A01', 'A02', 'A03'] }))).toMatchObject({ status: 409, type: 'hold-in-payment' });
    expect(await s.dump()).toEqual(before);
  });

  const leave = { leavePinned: true };
  const expireThem = (seatIds: string[]) => async (s: Stage) => void expect(await s.expire(seatIds)).toBe(seatIds.length);
  test.each<[string, string, string[], ((s: Stage, holdId: string) => Promise<unknown>) | undefined, string[]?]>([
    ['PINNED', '모두 묶임', ['A01', 'A02', 'A03'], undefined],
    ['PINNED', '묶이지 않은 좌석은 이미 만료로 풀림', ['A01', 'A02'], expireThem(['A03'])],
    ['NOT_FOUND', '묶인 좌석 없이 모두 만료로 풀림', [], expireThem(['A01', 'A02', 'A03'])],
    ['NOT_FOUND', '목록에 없는 홀드', ['A01'], (s, holdId) => cmd(holdListKey(s.eventId, s.jti), ['HDEL', holdListKey(s.eventId, s.jti), `h:${holdId}`])],
    ['LIST_CHANGED', '앱이 읽은 목록이 지금과 다름', ['A01'], undefined, ['A01', 'A03']],
    ['NOT_READY', '세대 키 없음', ['A01'], (s) => cmd(seatKeys.epoch(s.eventId), ['DEL', seatKeys.epoch(s.eventId)])],
  ])('FR-010 HL-14 ⑧ 묶인 좌석을 두고 푸는 해제가 %s(%s)이면 회차 키가 하나도 바뀌지 않는다', async (kind, _why, pinned, arrange, seen = ['A01', 'A02', 'A03']) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02', 'A03']));
    if (pinned.length > 0) await s.pin(holdId, pinned);
    await arrange?.(s, holdId);
    const before = await s.dump();
    expect(await s.lifecycle.release(s.target(holdId, seen), s.keepUntilMs + DAY, leave)).toEqual({ kind });
    expect(await s.dump()).toEqual(before);
  });

  test('FR-010 HL-14 ⑨ 남긴 목록은 묶인 좌석만, 적힌 차례(자동 배정은 색인 차례) 그대로다. 이미 만료로 풀린 좌석도 떨어지고 수명은 그대로다. 묶인 좌석이 없으면 칸을 지운다', async () => {
    const defs: MemorySeatDef[] = ['Z01', 'M02', 'X03', 'A04'].map((seatId, index) => ({ seatId, index, sectionId: 'SEC-A', sectionIndex: 0, seatOffset: index, tierId: 'R' }));
    const all = defs.map((d) => d.seatId);
    const s = await stage(defs);
    const auto = async () => {
      const i = autoHoldInput(s.eventId, s.refs(all), { accountId: ACCOUNT_A, purchaseSessionId: s.jti, keepUntilMs: s.keepUntilMs, sessionKeepUntilMs: s.sessionKeepUntilMs });
      expect((await s.store.holdAuto(i)).kind).toBe('OK');
      return i.holdId;
    };
    const holdId = await auto();
    await s.pin(holdId, ['A04', 'Z01']);
    await expireThem(['M02'])(s);
    expect(await s.lifecycle.release(s.target(holdId, all), s.keepUntilMs + DAY, leave)).toEqual({ kind: 'OK', released: 1 });
    expect(await pinnedOf(s)).toEqual(['Z01 묶임', 'A04 묶임']);
    expect(await s.list()).toEqual({ fields: { [`h:${holdId}`]: 'Z01,A04', fh: '1' }, expireAtMs: s.sessionKeepUntilMs });

    expect(await s.fail(holdId, ['A04', 'Z01'])).toBe(2);
    await cmd(seatKeys.rel(s.eventId, ACCOUNT_A), ['DEL', seatKeys.rel(s.eventId, ACCOUNT_A)]);
    const free = await auto();
    expect(await s.lifecycle.release(s.target(free, all), s.keepUntilMs, leave)).toEqual({ kind: 'OK', released: 4 });
    expect(await s.list()).toEqual({ fields: { fh: '1' }, expireAtMs: s.sessionKeepUntilMs });
    expect([await s.seats(), await s.quota()]).toEqual([[], 0]);
  });

  test("FR-010 HL-14 ⑩ 묶인 좌석을 두라는 뜻은 ARGV 맨 끝의 '1' 하나다. 주지 않으면 전과 같은 인자다. 그 밖의 값이나 개수는 PEAKET_RELEASE_ARGS이고 아무것도 쓰지 않는다 [ASVS v5.0.0-2.2.1]", async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await s.pin(holdId, ['A01', 'A02']);
    const sent: { keys: string[]; args: string[] }[] = [];
    const watching: HotRedis = {
      command: (args, o) => redis.command(args, o),
      sendCommand: (args) => redis.sendCommand(args),
      evalScript: (script, keys, args, o) => {
        sent.push({ keys: [...keys], args: [...args] });
        return redis.evalScript(script, keys, args, o);
      },
      close: () => redis.close(),
    };
    const life = new RedisHoldLifecycle(watching);
    const mine = s.target(holdId, ['A01', 'A02']);
    for (const o of [undefined, { leavePinned: false }, leave]) expect(await life.release(mine, s.keepUntilMs, o)).toEqual({ kind: 'PINNED' });
    const [plain, off, on] = sent as [(typeof sent)[number], (typeof sent)[number], (typeof sent)[number]];
    expect(plain.args).toHaveLength(7 + 6 * 2);
    expect(off).toEqual(plain);
    expect(on).toEqual({ keys: plain.keys, args: [...plain.args, '1'] });

    const before = await s.dump();
    const script = redisScript(HOLD_RELEASE_LUA);
    for (const tail of [['0'], [''], ['true'], ['1', '1']]) await expect(redis.evalScript(script, plain.keys, [...plain.args, ...tail], {}), JSON.stringify(tail)).rejects.toThrow('PEAKET_RELEASE_ARGS');
    expect(await s.dump()).toEqual(before);
  });
});

// ───────────────────────────── HL-15 ─────────────────────────────

describe('HL-15 판매 설정을 읽지 못하면 홀드 요청은 500이 아니라 503이다', () => {
  test.each<[string, (s: Stage, holdId: string) => Promise<unknown>, string[] | null]>([
    ['조회', (s, holdId) => s.readRaw(holdId), ['A01', 'A02']],
    ['연장', (s, holdId) => s.extendRaw(holdId), ['A01', 'A02']],
    ['결제 화면 진입', (s, holdId) => s.checkoutRaw(holdId), ['A01', 'A02']],
    ['바꾸기', (s, holdId) => s.amendRaw(holdId, { add: ['A03'] }), ['A01', 'A02', 'A03']],
    ['해제', (s, holdId) => s.releaseRaw(holdId), null],
  ])('NFR-015 FR-010 HL-15 ⑥ %s: 503 seat-store-unavailable이고 구매 세션의 시한도 회차 키도 그대로다. 설정이 돌아오면 같은 요청이 된다', async (_what, ask, after) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const before = [await s.session(), await s.dump()];
    s.breakConfig(new SaleConfigUnavailable('status 503'));
    // 새 홀드도 같은 답이다
    expect(await problemOf(s.hold({ seatIds: ['B01'] }))).toMatchObject(LOST);
    expect(await problemOf(ask(s, holdId))).toMatchObject(LOST);
    expect([await s.session(), await s.dump()]).toEqual(before);
    s.breakConfig(undefined);
    expect(await ask(s, holdId).then((r) => (r ? (r as HoldView).seatIds : null))).toEqual(after);
  });
});

// ───────────────────────────── HL-08 ─────────────────────────────

describe('HL-08 망가진 목록', () => {
  test('ST4_ FR-010 HL-08 ⑫ 목록 키의 형이 틀리면(문자열) 자동 배정·목록 읽기·주문 확인·다시 읽기·연장·결제 화면 진입·바꾸기·해제·닫기가 PEAKET_CORRUPT_KEY로 끝나고 회차 키가 하나도 바뀌지 않는다 [ASVS v5.0.0-2.2.3]', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const list = holdListKey(s.eventId, s.jti);
    await cmd(list, ['SET', list, 'x']);
    const before = await s.dump();
    const mine = s.target(holdId, ['A01', 'A02']);
    const calls: [string, () => Promise<unknown>][] = [
      ['자동 배정', () => s.autoLua([ref('A05')])],
      ['목록 읽기', () => s.lifecycle.heldSeats(s.eventId, s.jti, holdId)],
      ['주문 확인', () => s.order(holdId)],
      ['다시 읽기', () => s.lifecycle.read(mine)],
      ['연장', () => s.lifecycle.extend(mine)],
      ['결제 화면 진입', () => s.lifecycle.grace(mine)],
      ['바꾸기', () => s.lifecycle.amend(mine, { add: [ref('A03')], remove: [], limit: 4 }, s.keepUntilMs)],
      ['해제', () => s.lifecycle.release(mine, s.keepUntilMs)],
      ['닫기', () => s.lifecycle.closeSession(s.eventId, s.jti)],
    ];
    for (const [what, call] of calls) {
      await expect(call(), what).rejects.toThrow(`PEAKET_CORRUPT_KEY ${list}`);
      expect(await s.dump(), what).toEqual(before);
    }
  });

  test('FR-010 HL-08 ⑬ heldSeats는 적힌 차례대로 읽고 없으면 NOT_FOUND, 칸이 망가졌으면 오류다. sessionHolds와 닫기는 망가진 칸만 건너뛰고 나머지를 돌려준다', async () => {
    const s = await stage();
    const list = holdListKey(s.eventId, s.jti);
    const heldSeats = (holdId: string) => s.lifecycle.heldSeats(s.eventId, s.jti, holdId);
    expect(await heldSeats('h-1')).toEqual({ kind: 'NOT_FOUND' });
    expect(await s.lifecycle.sessionHolds(s.eventId, s.jti)).toEqual([]);
    await cmd(list, ['HSET', list, 'fh', '1', 'h:h-1', 'B01,A02', 'h:h-2', 'A03', 'h:h-empty', '', 'h:h-twice', 'A01,,A02', 'end', '1']);
    expect(await heldSeats('h-1')).toEqual({ kind: 'OK', seatIds: ['B01', 'A02'] });
    expect(await heldSeats('h-none')).toEqual({ kind: 'NOT_FOUND' });
    for (const bad of ['h-empty', 'h-twice']) await expect(heldSeats(bad), bad).rejects.toThrow(Error);
    const whole = [
      { holdId: 'h-1', seatIds: ['B01', 'A02'] },
      { holdId: 'h-2', seatIds: ['A03'] },
    ];
    for (const holds of [await s.lifecycle.sessionHolds(s.eventId, s.jti), await s.lifecycle.closeSession(s.eventId, s.jti)]) {
      expect(holds.sort((a, b) => (a.holdId < b.holdId ? -1 : 1))).toEqual(whole);
    }
  });

  test('FR-010 HL-08 ⑯ 목록에 망가진 칸이 있어도 세션이 끝나면 나머지 홀드는 모두 풀린다', async () => {
    const s = await stage();
    held(await s.holdLua(['A01', 'A02']));
    held(await s.holdLua(['B01']));
    const list = holdListKey(s.eventId, s.jti);
    await cmd(list, ['HSET', list, 'h:h-empty', '', 'h:h-twice', 'A01,,A02']);
    expect(await s.end('LEFT')).toBe(true);
    expect(await s.seats()).toEqual([]);
    expect(await s.quota()).toBe(0);
  });
});

describe('HL-08 다시 읽기·연장·결제 화면 진입 Lua도 앱이 본 목록과 견준다', () => {
  type Look = (s: Stage, t: HoldTarget) => Promise<{ kind: string }>;
  type Prepare = (s: Stage, holdId: string) => Promise<unknown>;
  const LOOKS: [string, Look][] = [
    ['다시 읽기', (s, t) => s.lifecycle.read(t)],
    ['연장', (s, t) => s.lifecycle.extend(t)],
    ['결제 화면 진입', (s, t) => s.lifecycle.grace(t)],
  ];
  /** A01·A02를 잡은 홀드를 두고, 넘길 좌석과 좌석 Redis의 준비를 바꿔 부른다. 회차 키가 하나도 바뀌지 않는지 보고 결과를 돌려준다 */
  async function untouched(look: Look, o: { seats?: string[]; arrange?: Prepare }) {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await o.arrange?.(s, holdId);
    const before = await s.dump();
    const r = await look(s, s.target(holdId, o.seats ?? ['A01', 'A02']));
    expect(await s.dump()).toEqual(before);
    return r;
  }
  const unlist: Prepare = (s, holdId) => cmd(holdListKey(s.eventId, s.jti), ['HDEL', holdListKey(s.eventId, s.jti), `h:${holdId}`]);
  const pin: Prepare = (s) => cmd(seatKeys.hold(s.eventId, ref('A02').index), ['HSET', seatKeys.hold(s.eventId, ref('A02').index), 'pin', '1']);
  const dropEpoch: Prepare = (s) => cmd(seatKeys.epoch(s.eventId), ['DEL', seatKeys.epoch(s.eventId)]);

  test.each(LOOKS)('FR-010 HL-08 ⑰ %s: h:{holdId} 칸이 없으면 NOT_FOUND, 넘긴 좌석이 지금 목록과 다르면(모자람·더 많음·차례가 다름) LIST_CHANGED이고 회차 키가 하나도 바뀌지 않는다', async (_what, look) => {
    expect(await untouched(look, { arrange: unlist })).toEqual({ kind: 'NOT_FOUND' });
    for (const seats of [['A01'], ['A01', 'A02', 'A03'], ['A02', 'A01']]) expect(await untouched(look, { seats }), seats.join(',')).toEqual({ kind: 'LIST_CHANGED' });
    // 목록이 그사이 바뀌어 넘긴 좌석이 이 홀드의 것이 아니어도, 없는 홀드(NOT_FOUND)가 아니라 LIST_CHANGED다
    expect(await untouched(look, { seats: ['A05'] })).toEqual({ kind: 'LIST_CHANGED' });
  });

  test.each(LOOKS)('FR-010 HL-08 ⑱ %s의 검사 차례: 세대 키 없음 → 목록에 없음 → 목록 바뀜 → 좌석(묶임)', async (what, look) => {
    const both = (first: Prepare, second: Prepare): Prepare => async (s, holdId) => {
      await first(s, holdId);
      await second(s, holdId);
    };
    expect(await untouched(look, { arrange: both(dropEpoch, unlist) })).toEqual({ kind: 'NOT_READY' });
    expect(await untouched(look, { arrange: dropEpoch, seats: ['A01'] })).toEqual({ kind: 'NOT_READY' });
    expect(await untouched(look, { arrange: unlist, seats: ['A01'] })).toEqual({ kind: 'NOT_FOUND' });
    expect(await untouched(look, { arrange: both(unlist, pin) })).toEqual({ kind: 'NOT_FOUND' });
    expect(await untouched(look, { arrange: pin, seats: ['A02'] })).toEqual({ kind: 'LIST_CHANGED' });
    // 묶인 홀드의 다시 읽기는 거절이 아니라 멈춘 시계로 답한다(ADR-0254)
    expect(await untouched(look, { arrange: pin })).toMatchObject(what === '다시 읽기' ? { kind: 'OK', frozen: true } : { kind: 'PINNED' });
  });

  test.each(LOOKS)('FR-010 HL-08 ⑲ %s는 목록의 끝 표시를 보지 않고(풀기 전까지 살아 있는 홀드다) 목록에 쓰지 않는다', async (_what, look) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await s.lifecycle.closeSession(s.eventId, s.jti);
    const list = await s.list();
    expect(list?.fields).toEqual({ [`h:${holdId}`]: 'A01,A02', fh: '1', end: '1' });
    expect((await look(s, s.target(holdId, ['A01', 'A02']))).kind).toBe('OK');
    expect(await s.list()).toEqual(list);
  });
});

describe('HL-08 목록 읽기 Lua(HELD_SEATS_LUA)는 세대 키와 목록 칸을 한 번에 본다', () => {
  const epochKey = (s: Stage) => seatKeys.epoch(s.eventId);
  const listKey = (s: Stage) => holdListKey(s.eventId, s.jti);
  const RESULTS = { OK: { kind: 'OK', seatIds: ['A01', 'A02'] }, NOT_FOUND: { kind: 'NOT_FOUND' }, NOT_READY: { kind: 'NOT_READY' } };

  test.each<[string, keyof typeof RESULTS, (s: Stage, holdId: string) => Promise<unknown>]>([
    ['세대 키와 그 홀드의 칸이 있으면', 'OK', async () => {}],
    ['목록에 끝 표시가 있어도(풀기 전까지 읽혀야 한다)', 'OK', (s) => s.lifecycle.closeSession(s.eventId, s.jti)],
    ['그 홀드의 칸이 없으면', 'NOT_FOUND', (s, holdId) => cmd(listKey(s), ['HDEL', listKey(s), `h:${holdId}`])],
    ['목록 키가 없으면', 'NOT_FOUND', (s) => cmd(listKey(s), ['DEL', listKey(s)])],
    ['목록은 남고 세대 키가 없으면', 'NOT_READY', (s) => cmd(epochKey(s), ['DEL', epochKey(s)])],
    ['세대 키에 epoch 칸이 없으면', 'NOT_READY', (s) => cmd(epochKey(s), ['HDEL', epochKey(s), 'epoch'])],
    [
      '세대 키가 없으면 목록 키의 형이 틀려도',
      'NOT_READY',
      async (s) => {
        await cmd(epochKey(s), ['DEL', epochKey(s)]);
        await cmd(listKey(s), ['SET', listKey(s), 'x']);
      },
    ],
  ])('FR-010 HL-08 ㉔ %s %s이고 회차 키가 하나도 바뀌지 않는다', async (_what, kind, arrange) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await arrange(s, holdId);
    const before = await s.dump();
    expect(await s.lifecycle.heldSeats(s.eventId, s.jti, holdId)).toEqual(RESULTS[kind]);
    expect(await s.dump()).toEqual(before);
  });

  test('FR-010 HL-08 ㉕ 키가 둘이 아니거나 인자가 하나가 아니면 PEAKET_BAD_INPUT이다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const script = redisScript(HELD_SEATS_LUA);
    const keys = [epochKey(s), listKey(s)];
    expect(await redis.evalScript(script, keys, [holdId], {})).toEqual(['OK', 'A01,A02']);
    for (const [badKeys, badArgs] of [[[epochKey(s)], [holdId]], [[...keys, listKey(s)], [holdId]], [keys, []], [keys, [holdId, 'A01,A02']]] as [string[], string[]][]) {
      await expect(redis.evalScript(script, badKeys, badArgs, {}), `KEYS ${badKeys.length} ARGV ${badArgs.length}`).rejects.toThrow('PEAKET_BAD_INPUT');
    }
  });
});

// ───────────────────────────── HL-11 ─────────────────────────────

describe('HL-11 회차 슬롯을 통째로 잃고 다시 만들기 전에는 살아 있는 홀드를 없다고 답하지 않는다', () => {
  /** 이미 잡은 홀드로 오는 다섯 요청 */
  const REQUESTS: [string, (s: Stage, holdId: string) => Promise<string[] | null | string>][] = [
    ['조회', (s, holdId) => s.read(holdId)],
    ['연장', (s, holdId) => s.extend(holdId)],
    ['결제 화면 진입', (s, holdId) => s.checkout(holdId)],
    ['바꾸기', (s, holdId) => s.amend(holdId, { add: ['A03'] })],
    ['해제', (s, holdId) => s.release(holdId)],
  ];
  /** 다섯 요청과 주문 확인의 답을 한 표로 */
  async function answersFor(s: Stage, holdId: string): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const [what, ask] of REQUESTS) out[what] = await ask(s, holdId);
    return { ...out, '주문 확인': (await s.order(holdId)).status };
  }

  test('FR-010 HL-11 ① 조회·연장·결제 화면 진입·바꾸기·해제는 404가 아니라 503이고 주문 확인은 STORE_UNAVAILABLE이다. 새 홀드도 전처럼 503이며, 어느 요청도 회차 키를 만들거나 세션 시한을 늘리지 않는다 [S-T26]', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    await s.loseSlot();
    const session = sessionKeys.session(s.jti);
    const before = [hash(await cmd(session, ['HGETALL', session])), await expireAt(session)];
    expect(await answersFor(s, holdId)).toEqual({ 조회: 'NOT_READY', 연장: 'NOT_READY', '결제 화면 진입': 'NOT_READY', 바꾸기: 'NOT_READY', 해제: 'NOT_READY', '주문 확인': 'STORE_UNAVAILABLE' });
    expect({ ...HOLD_PROBLEMS.NOT_READY, status: PROBLEM_TYPES[HOLD_PROBLEMS.NOT_READY.type].status }).toMatchObject(LOST);
    for (const [name, body] of BODIES) expect(await answer(s.hold(body)), name).toBe('NOT_READY');
    expect(await s.dump()).toEqual({});
    expect([hash(await cmd(session, ['HGETALL', session])), await expireAt(session)]).toEqual(before);
  });

  test('FR-010 HL-11 ② 세대 키가 있으면 정말 없는 holdId는 여전히 404이고 주문 확인은 NOT_FOUND다. 그 세션이 잡은 적이 없어 목록 키가 없을 때도 같다', async () => {
    const s = await stage();
    const missing = { 조회: 'HOLD_NOT_FOUND', 연장: 'HOLD_NOT_FOUND', '결제 화면 진입': 'HOLD_NOT_FOUND', 바꾸기: 'HOLD_NOT_FOUND', 해제: 'HOLD_NOT_FOUND', '주문 확인': 'NOT_FOUND' };
    expect(await s.list()).toBeNull();
    expect(await answersFor(s, uuidv7(systemClock))).toEqual(missing);
    held(await s.holdLua(['A01', 'A02']));
    expect(await answersFor(s, uuidv7(systemClock))).toEqual(missing);
  });

  test.each(REQUESTS)('FR-010 HL-11 ③ %s: 읽은 목록이 그사이 바뀌어 다시 읽을 때 슬롯이 없어도 503이다(다시 읽기도 세대 키를 본다)', async (_what, ask) => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    // 첫 Lua 앞에 다른 탭이 좌석을 더해 LIST_CHANGED가 되고, 그 답이 닿기 전에 슬롯을 잃는다
    s.onList.beforeNext(() => s.other.amend(holdId, { add: ['A05'] }));
    s.onList.afterNext(() => s.loseSlot());
    expect(await ask(s, holdId)).toBe('NOT_READY');
    // 목록을 다시 읽는 데서 멈춘다: 목록 없이 Lua를 더 부르지 않는다
    expect(s.onList.sent.count).toBe(1);
  });

  test('FR-010 HL-11 ④ 목록과 세대 키를 따로 읽는 틈이 없다: 목록을 읽는 사이 다시 만들기가 끝나거나 슬롯을 잃어도 살아 있는 홀드를 NOT_FOUND로 읽지 않는다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    const readWhile = (act: () => Promise<unknown>) => new RedisHoldLifecycle(inGap(redis, act)).heldSeats(s.eventId, s.jti, holdId);
    // 세대 키를 먼저 읽는 앱이라면 '준비됨'을 본 뒤 목록을 잃는다
    expect(await readWhile(() => s.loseSlot())).toEqual({ kind: 'OK', seatIds: ['A01', 'A02'] });
    // 목록을 먼저 읽는 앱이라면 빈 목록을 본 뒤 '준비됨'을 본다
    expect(await readWhile(() => s.rebuildList(holdId, ['A01', 'A02']))).toEqual({ kind: 'NOT_READY' });
    expect(await s.lifecycle.heldSeats(s.eventId, s.jti, holdId)).toEqual({ kind: 'OK', seatIds: ['A01', 'A02'] });
  });

  test('FR-010 HL-11 ⑤ 주문 확인도 같은 틈이 없다: 목록을 읽는 사이 슬롯을 잃거나 다시 만들기가 끝나면 NOT_FOUND가 아니라 STORE_UNAVAILABLE이다', async () => {
    const s = await stage();
    const { holdId } = held(await s.holdLua(['A01', 'A02']));
    expect(await s.order(holdId, inGap(redis, () => s.loseSlot()))).toEqual({ status: 'STORE_UNAVAILABLE' });
    expect(await s.order(holdId, inGap(redis, () => s.rebuildList(holdId, ['A01', 'A02'])))).toEqual({ status: 'STORE_UNAVAILABLE' });
  });
});
