// 홀드 수명 연산과 구매 세션의 홀드 좌석 목록의 좌석 Redis 구현(HoldLifecycle, docs/features/seat-hold.md §3·§5, Lua 계약은 hold-lifecycle-lua.ts, BUILD_ORDER HOT-070, ADR-0512).
import { type HotRedis, redisScript } from '@peaket/platform';
import { CLOSED_LIST_KEEP_MS, type HeldSeatsResult, HOLD_EXTENSION_MS, type HoldAmendInput, type HoldAmendResult, type HoldExtendResult, type HoldFreezeResult, type HoldGraceResult, type HoldLifecycle, type HoldMarkResult, type HoldMemberPage, type HoldReadResult, type HoldReleaseOptions, type HoldReleaseResult, type HoldTarget, type SessionHoldEntry } from '../domain/hold-lifecycle.js';
import { heldSeatIdsOf, KEY_PART, REHOLD_WAIT_MS, type SeatRef } from '../domain/hold.js';
import type { SeatCallOptions } from '../domain/ports.js';
import { CLOSE_SESSION_HOLDS_LUA, HELD_SEATS_LUA, HOLD_AMEND_LUA, HOLD_EXTEND_LUA, HOLD_FREEZE_LUA, HOLD_GRACE_LUA, HOLD_MARK_ORDERED_LUA, HOLD_READ_LUA, HOLD_RELEASE_LUA, HOLD_THAW_LUA } from './hold-lifecycle-lua.js';
import { guard, seatKeys } from './redis-seat-store.js';
import { sessionHoldEntries, sessionHoldEntriesOfHash } from './session-hold-entries.js';

const HELD_SEATS = redisScript(HELD_SEATS_LUA);
const READ = redisScript(HOLD_READ_LUA);
const RELEASE = redisScript(HOLD_RELEASE_LUA);
const EXTEND = redisScript(HOLD_EXTEND_LUA);
const GRACE = redisScript(HOLD_GRACE_LUA);
const AMEND = redisScript(HOLD_AMEND_LUA);
const CLOSE = redisScript(CLOSE_SESSION_HOLDS_LUA);
const MARK = redisScript(HOLD_MARK_ORDERED_LUA);
const FREEZE = redisScript(HOLD_FREEZE_LUA);
const THAW = redisScript(HOLD_THAW_LUA);

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const deadlineOf = (o: SeatCallOptions | undefined): { deadlineMs?: number } => (o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {});
const MEMBER = /^(0|[1-9][0-9]*)$/;

function num(v: unknown, what: string): number {
  const s = str(v);
  const n = Number(s);
  if (!/^[0-9]+$/.test(s) || !Number.isSafeInteger(n)) throw new Error(`홀드 수명 Lua의 ${what}이(가) 0 이상의 정수가 아니다`);
  return n;
}

/** 키 이름 묶음(docs/data.md §3) */
export const holdLifecycleKeys = { ordered: seatKeys.ordered, paused: seatKeys.paused };

/** 구매 세션의 홀드 좌석 목록 키. 해시 태그를 깨는 ID가 키로 가지 않게 모양을 먼저 본다(틀리면 RangeError) */
function listKeyOf(eventId: string, purchaseSessionId: string): string {
  if (!KEY_PART.test(eventId)) throw new RangeError('회차 ID가 키 조각 모양이 아니다');
  if (!KEY_PART.test(purchaseSessionId)) throw new RangeError('구매 세션 ID가 키 조각 모양이 아니다');
  return seatKeys.holds(eventId, purchaseSessionId);
}

/**
 * 구매 세션의 홀드 좌석 목록에서 홀드 하나를 찾는다(HELD_SEATS_LUA 한 번, 뜻은 HoldLifecycle.heldSeats). 주문 생성의 홀드 확인(RedisOrderHolds)도 이 함수로 읽는다:
 * 읽는 법이 두 벌이면 한쪽이 세대 키를 빠뜨려 살아 있는 홀드를 없다고 답하기 쉽다
 */
export async function readHeldSeats(redis: HotRedis, eventId: string, purchaseSessionId: string, holdId: string, o?: SeatCallOptions): Promise<HeldSeatsResult> {
  const listKey = listKeyOf(eventId, purchaseSessionId);
  if (!KEY_PART.test(holdId)) throw new RangeError('holdId가 키 조각 모양이 아니다');
  const r = (await guard(redis.evalScript(HELD_SEATS, [seatKeys.epoch(eventId), listKey], [holdId], deadlineOf(o)))) as unknown[];
  if (!Array.isArray(r)) throw new Error('홀드 좌석 목록 읽기 Lua가 모르는 값을 돌려줬다');
  const kind = str(r[0]);
  if (kind === 'NOT_READY' || kind === 'NOT_FOUND') return { kind };
  if (kind !== 'OK' || r.length !== 2) throw new Error('홀드 좌석 목록 읽기 Lua가 모르는 결과를 돌려줬다');
  return { kind: 'OK', seatIds: heldSeatIdsOf(str(r[1])) };
}

/** 앱이 읽은 목록 글(HoldTarget.seats는 목록에서 읽은 차례 그대로다). Lua가 지금 목록과 견준다 */
const listTextOf = (t: HoldTarget): string => t.seats.map((s) => s.seatId).join(',');

export class RedisHoldLifecycle implements HoldLifecycle {
  constructor(private readonly redis: HotRedis) {}

  heldSeats(eventId: string, purchaseSessionId: string, holdId: string, o?: SeatCallOptions): Promise<HeldSeatsResult> {
    return readHeldSeats(this.redis, eventId, purchaseSessionId, holdId, o);
  }

  async sessionHolds(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<SessionHoldEntry[]> {
    const key = listKeyOf(eventId, purchaseSessionId);
    return sessionHoldEntriesOfHash(await guard(this.redis.command(['HGETALL', key], { key, ...deadlineOf(o) })));
  }

  async closeSession(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<SessionHoldEntry[]> {
    const key = listKeyOf(eventId, purchaseSessionId);
    const r = await guard(this.redis.evalScript(CLOSE, [key], [String(CLOSED_LIST_KEEP_MS)], deadlineOf(o)));
    if (!Array.isArray(r)) throw new Error('홀드 좌석 목록 닫기 Lua가 모르는 값을 돌려줬다');
    return sessionHoldEntries(r);
  }

  async read(t: HoldTarget, o?: SeatCallOptions): Promise<HoldReadResult> {
    const keys = [seatKeys.epoch(t.eventId), seatKeys.holds(t.eventId, t.purchaseSessionId), ...t.seats.map((s) => seatKeys.hold(t.eventId, s.index))];
    const r = (await guard(this.redis.evalScript(READ, keys, [t.holdId, t.accountId, t.purchaseSessionId, listTextOf(t)], deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('홀드 읽기 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'NOT_READY' || kind === 'NOT_FOUND' || kind === 'LIST_CHANGED') return { kind };
    if (kind !== 'OK') throw new Error('홀드 읽기 Lua가 모르는 결과를 돌려줬다');
    return { kind: 'OK', expiresAtMs: num(r[1], '만료 시각'), extended: str(r[2]) === '1', fencingToken: num(r[3], '토큰'), frozen: str(r[4]) === '1' };
  }

  async release(t: HoldTarget, keepUntilMs: number, o?: HoldReleaseOptions): Promise<HoldReleaseResult> {
    const e = t.eventId;
    const a = t.accountId;
    const keys = [
      seatKeys.bitmap(e),
      seatKeys.expiry(e),
      seatKeys.quota(e, a),
      seatKeys.stream(e),
      seatKeys.epoch(e),
      seatKeys.secver(e),
      seatKeys.rel(e, a),
      holdLifecycleKeys.ordered(e),
      holdLifecycleKeys.paused(e),
      seatKeys.holds(e, t.purchaseSessionId),
      ...t.seats.map((s) => seatKeys.hold(e, s.index)),
    ];
    const args = [
      a,
      t.holdId,
      t.purchaseSessionId,
      String(REHOLD_WAIT_MS),
      String(keepUntilMs),
      seatKeys.section(e, ''),
      listTextOf(t),
      ...t.seats.flatMap((s) => [String(s.index), String(s.sectionIndex), String(s.seatOffset), s.seatId, s.tierId, s.sectionId]),
      ...(o?.leavePinned ? ['1'] : []),
    ];
    const r = (await guard(this.redis.evalScript(RELEASE, keys, args, deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('홀드 해제 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'NOT_READY' || kind === 'NOT_FOUND' || kind === 'LIST_CHANGED' || kind === 'PINNED') return { kind };
    if (kind !== 'OK') throw new Error('홀드 해제 Lua가 모르는 결과를 돌려줬다');
    const released = num(r[1], '푼 수');
    if (released > t.seats.length) throw new Error('홀드 해제 Lua의 푼 수가 넘긴 좌석 수보다 크다');
    return { kind: 'OK', released };
  }

  async extend(t: HoldTarget, o?: SeatCallOptions): Promise<HoldExtendResult> {
    const keys = [seatKeys.expiry(t.eventId), seatKeys.epoch(t.eventId), seatKeys.holds(t.eventId, t.purchaseSessionId), ...t.seats.map((s) => seatKeys.hold(t.eventId, s.index))];
    const r = (await guard(this.redis.evalScript(EXTEND, keys, [t.accountId, t.holdId, t.purchaseSessionId, String(HOLD_EXTENSION_MS), listTextOf(t)], deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('홀드 연장 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'NOT_READY' || kind === 'NOT_FOUND' || kind === 'LIST_CHANGED' || kind === 'PINNED' || kind === 'ALREADY') return { kind };
    if (kind !== 'OK') throw new Error('홀드 연장 Lua가 모르는 결과를 돌려줬다');
    return { kind: 'OK', expiresAtMs: num(r[1], '새 만료 시각'), fencingToken: num(r[2], '토큰') };
  }

  async grace(t: HoldTarget, o?: SeatCallOptions): Promise<HoldGraceResult> {
    const keys = [seatKeys.expiry(t.eventId), seatKeys.epoch(t.eventId), seatKeys.holds(t.eventId, t.purchaseSessionId), ...t.seats.map((s) => seatKeys.hold(t.eventId, s.index))];
    const r = (await guard(this.redis.evalScript(GRACE, keys, [t.accountId, t.holdId, t.purchaseSessionId, String(HOLD_EXTENSION_MS), listTextOf(t)], deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('홀드 체크아웃 연장 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'NOT_READY' || kind === 'NOT_FOUND' || kind === 'LIST_CHANGED' || kind === 'PINNED') return { kind };
    if (kind !== 'OK') throw new Error('홀드 체크아웃 연장 Lua가 모르는 결과를 돌려줬다');
    return { kind: 'OK', expiresAtMs: num(r[1], '새 만료 시각'), fencingToken: num(r[2], '토큰') };
  }

  async amend(t: HoldTarget, change: HoldAmendInput, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldAmendResult> {
    const e = t.eventId;
    const a = t.accountId;
    const byId = new Map<string, { seat: SeatRef; add: boolean; remove: boolean }>();
    const put = (seat: SeatRef, patch: { add?: boolean; remove?: boolean }) => {
      const cur = byId.get(seat.seatId);
      if (cur) {
        if (patch.add) cur.add = true;
        if (patch.remove) cur.remove = true;
      } else byId.set(seat.seatId, { seat, add: patch.add === true, remove: patch.remove === true });
    };
    for (const seat of t.seats) put(seat, {});
    for (const seat of change.add) put(seat, { add: true });
    for (const seat of change.remove) put(seat, { remove: true });
    const union = [...byId.values()].sort((x, y) => (x.seat.seatId < y.seat.seatId ? -1 : x.seat.seatId > y.seat.seatId ? 1 : 0));
    const keys = [
      seatKeys.bitmap(e),
      seatKeys.expiry(e),
      seatKeys.quota(e, a),
      seatKeys.stream(e),
      seatKeys.epoch(e),
      seatKeys.secver(e),
      seatKeys.rel(e, a),
      seatKeys.fence(e),
      seatKeys.ctl(e),
      seatKeys.holds(e, t.purchaseSessionId),
      ...union.map((x) => seatKeys.hold(e, x.seat.index)),
    ];
    const args = [
      a,
      t.purchaseSessionId,
      t.holdId,
      String(keepUntilMs),
      String(REHOLD_WAIT_MS),
      seatKeys.section(e, ''),
      String(change.limit),
      listTextOf(t),
      ...union.flatMap((x) => [
        String(x.seat.index),
        String(x.seat.sectionIndex),
        String(x.seat.seatOffset),
        x.seat.seatId,
        x.seat.tierId,
        x.seat.sectionId,
        x.add ? '1' : '',
        x.remove ? '1' : '',
      ]),
    ];
    const r = (await guard(this.redis.evalScript(AMEND, keys, args, deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('홀드 좌석 변경 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'OK') {
      const expiresAtMs = num(r[1], '만료 시각');
      const fencingToken = num(r[2], '토큰');
      return { kind: 'OK', expiresAtMs, fencingToken };
    }
    if (kind === 'EMPTY' || kind === 'SESSION_ENDED' || kind === 'LIST_CHANGED' || kind === 'NOT_FOUND' || kind === 'PINNED' || kind === 'PAUSED' || kind === 'NOT_READY' || kind === 'QUOTA_EXCEEDED') return { kind };
    if (kind === 'CONFLICT') return { kind: 'CONFLICT', seatId: str(r[1]) };
    if (kind === 'REHOLD_WAIT') {
      const availableAtMs = num(r[1], '다시 잡기 시각');
      return { kind: 'REHOLD_WAIT', availableAtMs, seatIds: r.slice(2).map((v) => str(v)) };
    }
    throw new Error(`홀드 좌석 변경 Lua가 모르는 결과를 돌려줬다: ${kind}`);
  }

  async markOrdered(t: HoldTarget, maxStayMs: number, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldMarkResult> {
    const keys = [holdLifecycleKeys.ordered(t.eventId), seatKeys.epoch(t.eventId), ...t.seats.map((s) => seatKeys.hold(t.eventId, s.index))];
    const r = (await guard(this.redis.evalScript(MARK, keys, [t.accountId, t.holdId, t.purchaseSessionId, String(maxStayMs), String(keepUntilMs), ...t.seats.map((s) => String(s.index))], deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r)) throw new Error('주문 표시 Lua가 모르는 값을 돌려줬다');
    const kind = str(r[0]);
    if (kind === 'NOT_READY' || kind === 'NOT_FOUND') return { kind };
    if (kind !== 'OK') throw new Error('주문 표시 Lua가 모르는 결과를 돌려줬다');
    return { kind: 'OK', added: num(r[1], '넣은 수') };
  }

  /** 정수가 아닌 멤버는 키를 만들 수 없어 그 자리에서 지우고 수만 돌려준다(앞줄을 막지 않게) */
  async #page(key: string, range: readonly string[]): Promise<HoldMemberPage> {
    const r = await guard(this.redis.command(['ZRANGE', key, ...range], { key }));
    if (!Array.isArray(r)) throw new Error('ZRANGE 답이 배열이 아니다');
    const indexes: number[] = [];
    const bad: string[] = [];
    for (const v of r) {
      const m = str(v);
      const n = Number(m);
      if (MEMBER.test(m) && Number.isSafeInteger(n)) indexes.push(n);
      else bad.push(m);
    }
    if (bad.length > 0) await guard(this.redis.command(['ZREM', key, ...bad], { key }));
    return { indexes, malformed: bad.length };
  }

  orderedPage(eventId: string, limit: number): Promise<HoldMemberPage> {
    return this.#page(holdLifecycleKeys.ordered(eventId), ['0', String(limit - 1)]);
  }

  frozenPage(eventId: string, limit: number, dueBeforeMs?: number): Promise<HoldMemberPage> {
    const key = holdLifecycleKeys.paused(eventId);
    return dueBeforeMs === undefined ? this.#page(key, ['0', String(limit - 1)]) : this.#page(key, ['-inf', String(dueBeforeMs), 'BYSCORE', 'LIMIT', '0', String(limit)]);
  }

  async frozenCount(eventId: string): Promise<number> {
    const key = holdLifecycleKeys.paused(eventId);
    return num(await guard(this.redis.command(['ZCARD', key], { key })), '멈춘 홀드 수');
  }

  async #batch(script: typeof FREEZE, keys: string[], args: string[], what: string): Promise<HoldFreezeResult> {
    const r = (await guard(this.redis.evalScript(script, keys, args))) as unknown[];
    if (!Array.isArray(r)) throw new Error(`${what} Lua가 모르는 값을 돌려줬다`);
    const kind = str(r[0]);
    if (kind === 'NOT_READY') return { kind };
    if (kind !== 'OK') throw new Error(`${what} Lua가 모르는 결과를 돌려줬다`);
    return { kind: 'OK', moved: num(r[1], '옮긴 수'), dropped: num(r[2], '뺀 수'), corrupt: num(r[3], '망가진 수') };
  }

  freeze(eventId: string, pausedSinceMs: number, keepUntilMs: number, indexes: readonly number[]): Promise<HoldFreezeResult> {
    const e = eventId;
    return this.#batch(FREEZE, [holdLifecycleKeys.ordered(e), seatKeys.expiry(e), holdLifecycleKeys.paused(e), seatKeys.epoch(e), ...indexes.map((i) => seatKeys.hold(e, i))], [String(pausedSinceMs), String(keepUntilMs), ...indexes.map(String)], '옮기기');
  }

  thaw(eventId: string, keepUntilMs: number, indexes: readonly number[]): Promise<HoldFreezeResult> {
    const e = eventId;
    return this.#batch(THAW, [holdLifecycleKeys.paused(e), seatKeys.expiry(e), holdLifecycleKeys.ordered(e), seatKeys.epoch(e), ...indexes.map((i) => seatKeys.hold(e, i))], [String(keepUntilMs), ...indexes.map(String)], '되돌리기');
  }
}
