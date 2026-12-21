// 구매 세션 저장소와 시작 사건 더하기를 좌석 Redis(Valkey) Lua로 한다(BUILD_ORDER PRF-136, docs/features/seat-hold.md §2 '구매 세션 열기와 확인의 첫 구현', docs/data.md §3 s:jti·s:session).
// 키 이름은 sessionKeys다: 재사용 차단 표지와 세션 상태는 해시 태그가 같은 {jti}라 한 슬롯이고, 회차 Stream은 {event:E} 슬롯이다.
// 키에 넣는 값(jti·회차 ID)은 이 어댑터가 KEY_PART 모양을 다시 확인한다(해시 태그를 깨는 값이 키로 가지 않게).
import { Inject, Injectable } from '@nestjs/common';
import { type HotRedis, redisScript } from '@peaket/platform';
import {
  assertEndedEntry,
  assertHoldRecord,
  assertIndexArgs,
  assertPresenceArgs,
  assertPresenceTiming,
  assertJti,
  type EndedSession,
  type PresenceResult,
  type PresenceTimingOptions,
  type SweepSessionResult,
  assertOpenInput,
  assertSeq,
  assertStartedEntry,
  type OpenSessionInput,
  type OpenSessionResult,
  SESSION_GRACE_MS,
  SESSION_IDLE_MS,
  SESSION_KEY_GRACE_MS,
  SESSION_STARTED_GRACE_MS,
  SESSION_STARTED_KEEP_MS,
  SESSION_TTL_MS,
  type SessionEndedEntry,
  type SessionHoldEntry,
  type SessionStartedEntry,
  sessionCheckAt,
  sessionEndedFields,
  sessionStartedFields,
  type StoredSession,
} from '../domain/purchase-session.js';
import type { HoldAttemptCounts, PurchaseSessionStore, SeatCallOptions, SessionEndedLog, SessionHoldLists, SessionIndex, SessionStartedLog, SweepIdleOptions } from '../domain/ports.js';
import {
  ADVANCE_SESSION_LUA,
  APPEND_SESSION_ENDED_LUA,
  APPEND_SESSION_STARTED_LUA,
  END_SESSION_LUA,
  MARK_SESSION_STARTED_LUA,
  OPEN_SESSION_LUA,
  PAY_SESSION_LUA,
  SESSION_GRACE_LUA,
  RECORD_HOLD_LUA,
  CLAIM_SEAT_BEHAVIOR_LUA,
  COUNT_HOLD_ATTEMPT_LUA,
  PRESENCE_SESSION_LUA,
  SWEEP_SESSION_LUA,
} from './purchase-session-lua.js';
import { guard, SEAT_REDIS, seatKeys } from './redis-seat-store.js';
import { sessionHoldEntries } from './session-hold-entries.js';

/** 구매 세션 키 이름(docs/data.md §3). 표지와 세션 상태는 같은 {jti} 해시 태그, Stream은 좌석 쪽 seatKeys.stream과 같다 */
export const sessionKeys = {
  /** 구매 세션 정리 색인 s:{event:E}:sessions(BUILD_ORDER PRF-138) */
  index: (eventId: string) => seatKeys.sessions(eventId),
  marker: (jti: string) => `s:jti:{${jti}}`,
  session: (jti: string) => `s:session:{${jti}}`,
  stream: (eventId: string) => seatKeys.stream(eventId),
};

const OPEN = redisScript(OPEN_SESSION_LUA);
const ADVANCE = redisScript(ADVANCE_SESSION_LUA);
const APPEND = redisScript(APPEND_SESSION_STARTED_LUA);
const MARK = redisScript(MARK_SESSION_STARTED_LUA);
const RECORD = redisScript(RECORD_HOLD_LUA);
const CLAIM_BEHAVIOR = redisScript(CLAIM_SEAT_BEHAVIOR_LUA);
const COUNT_ATTEMPT = redisScript(COUNT_HOLD_ATTEMPT_LUA);
const END = redisScript(END_SESSION_LUA);
const SWEEP = redisScript(SWEEP_SESSION_LUA);
const PAY = redisScript(PAY_SESSION_LUA);
const GRACE = redisScript(SESSION_GRACE_LUA);
const PRESENCE = redisScript(PRESENCE_SESSION_LUA);
const APPEND_ENDED = redisScript(APPEND_SESSION_ENDED_LUA);

const deadlineOf = (o: SeatCallOptions | undefined): { deadlineMs?: number } => (o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {});
const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const isNil = (v: unknown): v is null | undefined => v === null || v === undefined;
const MS_TEXT = /^(0|[1-9][0-9]*)$/;

function msOf(v: unknown, what: string): number {
  const s = str(v);
  const n = Number(s);
  if (!MS_TEXT.test(s) || !Number.isSafeInteger(n)) throw new Error(`구매 세션의 ${what} 칸이 안전한 정수 글이 아니다`);
  return n;
}

/**
 * PurchaseSessionStore의 좌석 Redis 구현. open은 열기 Lua 한 번(KEYS = [표지, 세션 상태], 기본 마감 100ms), advance는 일련번호 올리기 Lua 한 번, markStarted는 기록 표시 Lua 한 번,
 * read는 HMGET 한 번이다(일반 명령). 일시 장애(platform isRedisUnavailable)는 SeatStoreUnavailable(err), 메모리 부족은 SeatStoreUnavailable(err, 'oom')로 바꿔 던지고
 * 그 밖(스크립트 오류·WRONGTYPE·모르는 결과 값)은 그대로 던진다
 */
@Injectable()
export class RedisPurchaseSessionStore implements PurchaseSessionStore, SessionHoldLists, HoldAttemptCounts {
  constructor(@Inject(SEAT_REDIS) private readonly redis: HotRedis) {}

  async open(i: OpenSessionInput): Promise<OpenSessionResult> {
    assertOpenInput(i);
    const keys = [sessionKeys.marker(i.jti), sessionKeys.session(i.jti)];
    const args = [i.accountId, i.loginSessionId, i.eventId, i.journeyId, i.clientKey ?? '', String(i.expiresAtMs), String(i.firstUseDeadlineMs), String(SESSION_IDLE_MS), String(SESSION_KEY_GRACE_MS), i.priorityGrantId ?? '', String(i.reissueUntilMs), String(SESSION_STARTED_GRACE_MS), String(SESSION_TTL_MS)];
    const r = await guard(this.redis.evalScript(OPEN, keys, args));
    if (!Array.isArray(r) || r.length < 1) throw new Error(`열기 Lua가 모르는 값을 돌려줬다: ${str(r)}`);
    const kind = str(r[0]);
    switch (kind) {
      case 'CREATED':
        return { kind, startedAtMs: msOf(r[1], 'started') };
      case 'REPLAY':
        return { kind, startedAtMs: msOf(r[1], 'started'), maxStayUntilMs: msOf(r[2], 'max'), needsStarted: str(r[3]) === '1' };
      case 'MISMATCH':
      case 'ENDED':
      case 'FIRST_USE_EXPIRED':
      case 'KEY_REQUIRED':
      case 'TOKEN_EXPIRED':
        return { kind };
      default:
        throw new Error(`열기 Lua가 모르는 결과를 돌려줬다: ${kind}`);
    }
  }

  async read(jti: string): Promise<StoredSession | undefined> {
    assertJti(jti);
    const key = sessionKeys.session(jti);
    const r = await guard(this.redis.command(['HMGET', key, 'acct', 'login', 'event', 'jny', 'cpk', 'seq', 'idle', 'started', 'max', 'prio', 'sel', 'sx', 'cg'], { key }));
    if (!Array.isArray(r) || r.length !== 13) throw new Error('구매 세션 읽기가 모르는 값을 돌려줬다');
    const [acct, login, event, jny, cpk, seq, idle, started, max, prio, sel, sx, cg] = r as unknown[];
    if (isNil(acct)) return undefined;
    if ([login, event, jny, cpk, seq, idle, started, max, sel].some(isNil)) throw new Error('구매 세션 상태의 칸이 모자란다');
    return {
      sessionId: jti,
      accountId: str(acct),
      loginSessionId: str(login),
      eventId: str(event),
      journeyId: str(jny),
      clientKey: str(cpk),
      lastSeq: msOf(seq, 'seq'),
      startedAtMs: msOf(started, 'started'),
      idleUntilMs: msOf(idle, 'idle'),
      maxStayUntilMs: msOf(max, 'max'),
      sessionExpiresAtMs: msOf(sel, 'sel'),
      sessionExtended: str(sx) === '1',
      checkoutGraceUsed: str(cg) === '1',
      ...(isNil(prio) ? {} : { priorityGrantId: str(prio) }),
    };
  }

  async extendSession(jti: string, kind: 'user' | 'checkout', o?: SeatCallOptions): Promise<{ kind: 'OK'; sessionExpiresAtMs: number } | { kind: 'ALREADY'; sessionExpiresAtMs: number } | { kind: 'GONE' }> {
    assertJti(jti);
    if (kind !== 'user' && kind !== 'checkout') throw new RangeError('연장 까닭이 user·checkout이 아니다');
    const args = [kind, String(SESSION_GRACE_MS), String(SESSION_IDLE_MS)];
    const r = (await guard(this.redis.evalScript(GRACE, [sessionKeys.session(jti)], args, deadlineOf(o)))) as unknown[];
    if (!Array.isArray(r) || r.length < 1) throw new Error(`세션 시한 Lua가 모르는 값을 돌려줬다: ${str(r)}`);
    const got = str(r[0]);
    if (got === 'GONE') return { kind: 'GONE' };
    if (got === 'ALREADY' && r.length >= 2) return { kind: 'ALREADY', sessionExpiresAtMs: msOf(r[1], 'sel') };
    if (got === 'OK' && r.length >= 2) return { kind: 'OK', sessionExpiresAtMs: msOf(r[1], 'sel') };
    throw new Error(`세션 시한 Lua가 모르는 결과를 돌려줬다: ${got}`);
  }

  async advance(jti: string, seq: number): Promise<boolean> {
    assertJti(jti);
    assertSeq(seq);
    const r = str(await guard(this.redis.evalScript(ADVANCE, [sessionKeys.session(jti)], [String(seq), String(SESSION_IDLE_MS)])));
    if (r === '1') return true;
    if (r === '0') return false;
    throw new Error(`일련번호 Lua가 모르는 값을 돌려줬다: ${r}`);
  }

  async end(jti: string, o?: SeatCallOptions): Promise<EndedSession | null> {
    assertJti(jti);
    const r = await guard(this.redis.evalScript(END, [sessionKeys.session(jti)], [], deadlineOf(o)));
    if (!Array.isArray(r) || r.length < 1) throw new Error(`세션 끝내기 Lua가 모르는 값을 돌려줬다: ${str(r)}`);
    const kind = str(r[0]);
    if (kind === 'GONE') return null;
    if (kind === 'ENDED' && r.length >= 3) {
      const holds = sessionHoldEntries(r.slice(4));
      return { eventId: str(r[1]), journeyId: str(r[2]), ...(holds.length > 0 ? { accountId: str(r[3]), holds } : {}) };
    }
    throw new Error(`세션 끝내기 Lua가 모르는 결과를 돌려줬다: ${kind}`);
  }

  async sweep(jti: string, o?: SeatCallOptions & SweepIdleOptions & PresenceTimingOptions): Promise<SweepSessionResult> {
    assertJti(jti);
    assertPresenceTiming(o);
    // 평소 ARGV는 유휴 ms 하나다. 판매 일시정지 선택값이 있으면 2 '1'·'0', 3 바닥 ms를 더하고,
    // 시험·조정이 프레즌스 임대를 넘기면 4에 둔다(없으면 Lua가 SESSION_PRESENCE_LEASE_MS와 같은 90000을 쓴다).
    const floor = o?.idleFloorMs !== undefined && Number.isSafeInteger(o.idleFloorMs) && o.idleFloorMs > 0 ? String(o.idleFloorMs) : '';
    const args = [String(SESSION_IDLE_MS)];
    if (o?.idlePaused === true || floor !== '') args.push(o?.idlePaused === true ? '1' : '0', floor);
    if (o?.presenceLeaseMs !== undefined) {
      if (args.length < 3) args.push('0', '');
      args.push(String(o.presenceLeaseMs));
    }
    const r = await guard(this.redis.evalScript(SWEEP, [sessionKeys.session(jti)], args, deadlineOf(o)));
    if (!Array.isArray(r) || r.length < 1) throw new Error(`정리 점검 Lua가 모르는 값을 돌려줬다: ${str(r)}`);
    const kind = str(r[0]);
    if (kind === 'GONE') return { kind: 'GONE' };
    if (kind === 'LIVE' && r.length === 2) return { kind: 'LIVE', nextCheckMs: msOf(r[1], 'nextCheck') };
    if (kind === 'ENDED' && r.length >= 5) {
      const reason = str(r[1]);
      if (reason !== 'IDLE' && reason !== 'MAX_STAY' && reason !== 'LEFT') throw new Error(`정리 점검 Lua가 모르는 까닭을 돌려줬다: ${reason}`);
      const holds = sessionHoldEntries(r.slice(6));
      return { kind: 'ENDED', reason, eventId: str(r[2]), journeyId: str(r[3]), endedAtMs: msOf(r[4], 'endedAt'), ...(holds.length > 0 ? { accountId: str(r[5]), holds } : {}) };
    }
    throw new Error(`정리 점검 Lua가 모르는 결과를 돌려줬다: ${kind}`);
  }

  async presence(jti: string, eventId: string, visible: boolean, o?: SeatCallOptions & PresenceTimingOptions): Promise<PresenceResult> {
    assertPresenceArgs(jti, eventId, visible);
    const timing = assertPresenceTiming(o);
    const args = [eventId, visible ? '1' : '0', String(timing.absentGraceMs), String(timing.presenceLeaseMs)];
    const r = await guard(this.redis.evalScript(PRESENCE, [sessionKeys.session(jti)], args, deadlineOf(o)));
    if (!Array.isArray(r) || r.length < 1) throw new Error(`프레즌스 Lua가 모르는 값을 돌려줬다: ${str(r)}`);
    const kind = str(r[0]);
    if (kind === 'GONE') return { kind: 'GONE' };
    if (kind === 'MISMATCH') return { kind: 'MISMATCH' };
    if (kind === 'LIVE' && r.length >= 2) return { kind: 'LIVE', nextCheckMs: msOf(r[1], 'nextCheck') };
    throw new Error(`프레즌스 Lua가 모르는 결과를 돌려줬다: ${kind}`);
  }

  async heldSeats(jti: string, holdId: string, o?: SeatCallOptions): Promise<string | null> {
    assertJti(jti);
    const key = sessionKeys.session(jti);
    const v = await guard(this.redis.command(['HGET', key, `h:${holdId}`], { key, ...deadlineOf(o) }));
    return v === null || v === undefined ? null : str(v);
  }

  async sessionHolds(jti: string, o?: SeatCallOptions): Promise<SessionHoldEntry[]> {
    assertJti(jti);
    const key = sessionKeys.session(jti);
    const r = await guard(this.redis.command(['HGETALL', key], { key, ...deadlineOf(o) }));
    const flat: unknown[] = [];
    if (Array.isArray(r)) flat.push(...r);
    else if (r instanceof Map) for (const [k, v] of r) flat.push(k, v);
    else if (r && typeof r === 'object') for (const [k, v] of Object.entries(r)) flat.push(k, v);
    const held: unknown[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const name = str(flat[i]);
      if (name.startsWith('h:')) held.push(name.slice(2), flat[i + 1]);
    }
    return sessionHoldEntries(held);
  }

  async forgetHold(jti: string, holdId: string, o?: SeatCallOptions): Promise<void> {
    assertJti(jti);
    const key = sessionKeys.session(jti);
    await guard(this.redis.command(['HDEL', key, `h:${holdId}`], { key, ...deadlineOf(o) }));
  }

  async setPaying(jti: string, paying: boolean, o?: SeatCallOptions): Promise<boolean> {
    assertJti(jti);
    const r = str(await guard(this.redis.evalScript(PAY, [sessionKeys.session(jti)], [paying ? '1' : '0', String(SESSION_IDLE_MS)], deadlineOf(o))));
    if (r === '1') return true;
    if (r === '0') return false;
    throw new Error(`Paying 표시 Lua가 모르는 값을 돌려줬다: ${r}`);
  }

  async recordHold(jti: string, holdId: string, seatIds: readonly string[], o?: SeatCallOptions, idleUntilMs?: number): Promise<boolean | null> {
    assertHoldRecord(jti, holdId, seatIds, idleUntilMs);
    const args = [holdId, seatIds.join(','), idleUntilMs === undefined ? '' : String(idleUntilMs)];
    const r = str(await guard(this.redis.evalScript(RECORD, [sessionKeys.session(jti)], args, o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {})));
    if (r === '-1') return null;
    if (r === '1') return true;
    if (r === '0') return false;
    throw new Error(`홀드 기록 Lua가 모르는 값을 돌려줬다: ${r}`);
  }

  async claimSeatBehavior(jti: string, o?: SeatCallOptions): Promise<boolean | null> {
    assertJti(jti);
    const r = str(await guard(this.redis.evalScript(CLAIM_BEHAVIOR, [sessionKeys.session(jti)], [], o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {})));
    if (r === '-1') return null;
    if (r === '1') return true;
    if (r === '0') return false;
    throw new Error(`행동 요약 표시 Lua가 모르는 값을 돌려줬다: ${r}`);
  }

  /** 홀드 시도 세기 Lua 한 번(KEYS = [세션 상태]). 응답을 보낸 뒤 텔레메트리 어댑터가 부른다(ADR-0357 결정 7) */
  async countHoldAttempt(jti: string): Promise<number | null> {
    assertJti(jti);
    const r = str(await guard(this.redis.evalScript(COUNT_ATTEMPT, [sessionKeys.session(jti)], [])));
    if (r === '-1') return null;
    const n = Number(r);
    if (!MS_TEXT.test(r) || !Number.isSafeInteger(n) || n < 1) throw new Error(`홀드 시도 세기 Lua가 모르는 값을 돌려줬다: ${r}`);
    return n - 1;
  }

  async markStarted(jti: string): Promise<boolean> {
    assertJti(jti);
    const r = str(await guard(this.redis.evalScript(MARK, [sessionKeys.session(jti)], [])));
    if (r === '1') return true;
    if (r === '0') return false;
    throw new Error(`시작 사건 표시 Lua가 모르는 값을 돌려줬다: ${r}`);
  }
}

/** SessionStartedLog의 좌석 Redis 구현: 시작 사건 더하기 Lua 한 번(KEYS = [회차 Stream]) */
@Injectable()
export class RedisSessionStartedLog implements SessionStartedLog {
  constructor(@Inject(SEAT_REDIS) private readonly redis: HotRedis) {}

  async appendStarted(e: SessionStartedEntry): Promise<void> {
    assertStartedEntry(e);
    const keepUntil = e.maxStayUntilMs + SESSION_STARTED_KEEP_MS;
    const keys = [sessionKeys.stream(e.eventId), sessionKeys.index(e.eventId)];
    const r = str(await guard(this.redis.evalScript(APPEND, keys, [String(keepUntil), e.purchaseSessionId, String(sessionCheckAt(e.startedAtMs, e.maxStayUntilMs)), ...sessionStartedFields(e)])));
    if (r !== '1') throw new Error(`시작 사건 Lua가 모르는 값을 돌려줬다: ${r}`);
  }
}

/** SessionEndedLog의 좌석 Redis 구현: 종료 사건 더하기 Lua 한 번(KEYS = [회차 Stream, 정리 색인]) */
@Injectable()
export class RedisSessionEndedLog implements SessionEndedLog {
  constructor(@Inject(SEAT_REDIS) private readonly redis: HotRedis) {}

  async appendEnded(e: SessionEndedEntry, o?: SeatCallOptions): Promise<void> {
    assertEndedEntry(e);
    const keepUntil = e.endedAtMs + SESSION_STARTED_KEEP_MS;
    const keys = [sessionKeys.stream(e.eventId), sessionKeys.index(e.eventId)];
    const r = str(await guard(this.redis.evalScript(APPEND_ENDED, keys, [String(keepUntil), e.admissionJti, ...sessionEndedFields(e)], deadlineOf(o))));
    if (r !== '1') throw new Error(`종료 사건 Lua가 모르는 값을 돌려줬다: ${r}`);
  }
}

/** SessionIndex의 좌석 Redis 구현: 정렬 집합 s:{event:E}:sessions를 일반 명령으로 읽고 고친다 */
@Injectable()
export class RedisSessionIndex implements SessionIndex {
  constructor(@Inject(SEAT_REDIS) private readonly redis: HotRedis) {}

  async due(eventId: string, nowMs: number, limit: number, o?: SeatCallOptions): Promise<string[]> {
    assertIndexArgs(eventId, undefined, nowMs);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('limit이 1 ~ 1000의 정수가 아니다');
    const key = sessionKeys.index(eventId);
    const r = await guard(this.redis.command(['ZRANGE', key, '-inf', String(nowMs), 'BYSCORE', 'LIMIT', '0', String(limit)], { key, ...deadlineOf(o) }));
    if (!Array.isArray(r)) throw new Error('정리 색인 읽기가 모르는 값을 돌려줬다');
    return r.map(str);
  }

  async requeue(eventId: string, jti: string, atMs: number, o?: SeatCallOptions): Promise<void> {
    assertIndexArgs(eventId, jti, atMs);
    const key = sessionKeys.index(eventId);
    await guard(this.redis.command(['ZADD', key, 'XX', String(atMs), jti], { key, ...deadlineOf(o) }));
  }

  async drop(eventId: string, jti: string, o?: SeatCallOptions): Promise<void> {
    assertIndexArgs(eventId, jti, 0);
    const key = sessionKeys.index(eventId);
    await guard(this.redis.command(['ZREM', key, jti], { key, ...deadlineOf(o) }));
  }
}
