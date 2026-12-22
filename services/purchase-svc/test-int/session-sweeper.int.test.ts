// 구매 세션 정리 반복(SessionSweeper)을 실제 Valkey 8.1 위의 실제 어댑터로 돈다(BUILD_ORDER PRF-138, docs/features/seat-hold.md §2 '구매 세션 종료와 정리'·§5 '구매 세션 끝').
// RedisPurchaseSessionStore(점검·끝내기)·RedisSessionIndex(정리 색인)·RedisSessionStartedLog/RedisSessionEndedLog(Stream·색인)·RedisSweepLeases(정리 임대 줄)를 한데 묶는다.
// 앱 쪽 시각은 주입한 가짜 시계, 점검 Lua의 시각은 Redis TIME이라 유휴 시한은 세션 해시의 idle 칸을 과거로 써서 만든다.
import 'reflect-metadata';
import { createHotRedis, fakeClock, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  EndPurchaseSession,
  ManageHolds,
  MemorySeatMap,
  RedisHoldLifecycle,
  RedisPurchaseSessionStore,
  RedisSeatStore,
  RedisSessionEndedLog,
  RedisSessionIndex,
  RedisSessionStartedLog,
  RedisSweepLeases,
  SESSION_TTL_MS,
  SessionSweeper,
  seatKeys,
  sessionKeys,
  toPurchaseSessionEnded,
} from '../src/modules/inventory/index.js';
import { ISS } from '../test/admission-fixtures.js';
import { DAY, held, holdInput, idx, SEAT_COUNT, SEAT_DEFS } from '../test/hold-cases.js';
import { ACCOUNT, JOURNEY, newJti, openInput } from '../test/purchase-session-cases.js';
import { patient } from './patient-redis.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;

beforeAll(async () => {
  valkey = await startValkey();
  // 점검·닫기·해제가 100ms를 넘겨 '경고만 남기고 건너뜀'으로 끝나지 않게 한다(이 시험은 마감을 보지 않는다)
  redis = patient(await createHotRedis({ url: valkey.url }));
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const MIN = 60_000;

/** Hash·Stream 항목 본문(RESP2 평평한 배열, RESP3 객체·Map)을 글 사전으로 */
function dict(v: unknown): Record<string, string> {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [String(k), String(x)]));
  if (Array.isArray(v)) return Object.fromEntries(Array.from({ length: v.length / 2 }, (_, i) => [String(v[2 * i]), String(v[2 * i + 1])]));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]));
  return {};
}

/** 실제 어댑터 조립. 앱 시계는 Redis 시각에 가깝게 둔다(index.due의 지금). 끝난 세션의 홀드는 실제 닫기·해제 Lua로 푼다 */
function setup() {
  const clock = fakeClock({ now: Date.now(), monotonic: 0 });
  const store = new RedisPurchaseSessionStore(redis);
  const started = new RedisSessionStartedLog(redis);
  const ended = new RedisSessionEndedLog(redis);
  const index = new RedisSessionIndex(redis);
  const seats = new RedisSeatStore(redis, undefined, clock);
  const seatMap = new MemorySeatMap();
  const releaseHolds = new ManageHolds({ lifecycle: new RedisHoldLifecycle(redis), seatMap, sessions: store, keys: new Map(), issuer: ISS, clock });
  const ending = new EndPurchaseSession({ store, ended, clock, releaseHolds });
  const sweeper = new SessionSweeper({ store, index, expiries: seats, leases: new RedisSweepLeases(redis), ending, clock, podId: 'pod-int' });
  const eventId = `ev-${newJti()}`;
  seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: clock.now() + DAY }, SEAT_DEFS);
  /** 구매 세션을 열고 시작 사건(정리 색인 포함)을 더한다 */
  async function open(over: { maxStayMs?: number } = {}): Promise<string> {
    const jti = newJti();
    const now = Date.now();
    const maxStayUntilMs = now + (over.maxStayMs ?? 45 * MIN);
    const r = await store.open(openInput({ now: () => now }, jti, { eventId, expiresAtMs: maxStayUntilMs, reissueUntilMs: maxStayUntilMs + 45 * MIN, firstUseDeadlineMs: now + 5 * MIN }));
    if (r.kind !== 'CREATED') throw new Error('CREATED여야 한다');
    await started.appendStarted({ eventId, purchaseSessionId: jti, admissionJti: jti, journeyId: JOURNEY, startedAtMs: r.startedAtMs, maxStayUntilMs });
    return jti;
  }
  const score = async (jti: string) => {
    const key = seatKeys.sessions(eventId);
    const v = await redis.command(['ZSCORE', key, jti], { key });
    return v === null || v === undefined ? undefined : Number(String(v));
  };
  const entries = async () => {
    const key = seatKeys.stream(eventId);
    return ((await redis.command(['XRANGE', key, '-', '+'], { key })) as unknown[]).length;
  };
  return { clock, store, index, seats, sweeper, eventId, open, score, entries };
}

describe('SessionSweeper (실제 Valkey 위의 세 갈래: 끝냄·살아 있음·없음)', () => {
  test('QT11_POL009_ADR0183_11_색인에 든 세션 넷 중 세션 TTL이 지난 것은 MAX_STAY로 끝나 SESSION_ENDED가 Stream에 한 건 쌓이고 색인에서 빠지며, 살아 있는 것은 점수가 다음 점검 시각으로 바뀌고, 유휴 시한이 TTL보다 이르면 sel로 올려 살려 두며, 세션이 이미 없는 것은 색인에서 빠진다', async () => {
    const w = setup();
    // 해당 회차는 판매 중인 회차 목록에 올린다
    await redis.command(['SADD', seatKeys.ctlEvents(), w.eventId], { key: seatKeys.ctlEvents() });
    const ended = await w.open();
    const live = await w.open();
    const clamped = await w.open();
    const gone = await w.open();
    // 점검 시각이 되도록 색인 점수를 과거로, ended의 세션 TTL sel도 과거로, clamped의 유휴 시한 idle만 과거로 쓴다
    const key = seatKeys.sessions(w.eventId);
    for (const j of [ended, live, clamped, gone]) await redis.command(['ZADD', key, String(Date.now() - 1000), j], { key });
    await redis.command(['HSET', sessionKeys.session(ended), 'sel', String(Date.now() - 1000)], { key: sessionKeys.session(ended) });
    await redis.command(['HSET', sessionKeys.session(clamped), 'idle', String(Date.now() - 1000)], { key: sessionKeys.session(clamped) });
    await redis.command(['DEL', sessionKeys.session(gone)], { key: sessionKeys.session(gone) });
    const startedStream = await w.entries();

    const t = await w.sweeper.tick();
    const mine = t.events.find((e) => e.eventId === w.eventId)!;
    expect(mine).toMatchObject({ outcome: 'DRAINED', checked: 4, ended: 1, gone: 1 });

    // 끝난 것: 세션 상태 없음, 표지 남음, 색인에서 빠짐, 종료 사건 한 건
    expect(await w.store.read(ended)).toBeUndefined();
    expect(await w.score(ended)).toBeUndefined();
    expect(await w.entries()).toBe(startedStream + 1);
    const streamKey = seatKeys.stream(w.eventId);
    const raw = (await redis.command(['XRANGE', streamKey, '-', '+'], { key: streamKey })) as unknown[];
    const last = raw[raw.length - 1] as unknown;
    const body = (Array.isArray(last) ? last[1] : (last as { message?: unknown })?.message) as unknown;
    const fields: Record<string, string> = {};
    if (body instanceof Map) for (const [k, v] of body) fields[String(k)] = String(v);
    else if (Array.isArray(body)) for (let i = 0; i + 1 < body.length; i += 2) fields[String(body[i])] = String(body[i + 1]);
    else if (body && typeof body === 'object') for (const [k, v] of Object.entries(body)) fields[k] = String(v);
    expect(toPurchaseSessionEnded(w.eventId, fields)).toMatchObject({ eventId: w.eventId, purchaseSessionId: ended, admissionJti: ended, reason: 'MAX_STAY' });
    // 살아 있는 것: 세션 그대로, 점수는 다음 점검 시각(세션 TTL)으로
    expect(await w.store.read(live)).toBeDefined();
    const next = await w.score(live);
    expect(next).toBeGreaterThan(Date.now());
    expect(next).toBeLessThanOrEqual(Date.now() + SESSION_TTL_MS + 5000);
    // 유휴 시한만 과거인 세션은 ADR-0491에 따라 세션 TTL(sel)로 올려 살려 둔다
    const kept = await w.store.read(clamped);
    expect(kept).toBeDefined();
    expect(kept!.idleUntilMs).toBe(kept!.sessionExpiresAtMs);
    expect(await w.score(clamped)).toBeGreaterThan(Date.now());
    // 이미 없던 것은 색인에서만 빠졌다(사건 없음)
    expect(await w.score(gone)).toBeUndefined();
    // 같은 틱을 되풀이해도 더 끝나는 것이 없고 사건이 늘지 않는다
    const again = await w.sweeper.tick();
    expect(again.events.find((e) => e.eventId === w.eventId)).toMatchObject({ checked: 0, ended: 0 });
    expect(await w.entries()).toBe(startedStream + 1);
  });

  test('POL009_T10_최대 체류에 닿은 세션은 Paying이어도 MAX_STAY로 끝난다. 정리 임대는 만료 임대와 다른 키다', async () => {
    const w = setup();
    await redis.command(['SADD', seatKeys.ctlEvents(), w.eventId], { key: seatKeys.ctlEvents() });
    const jti = await w.open({ maxStayMs: 1500 });
    expect(await w.store.setPaying(jti, true)).toBe(true);
    const key = seatKeys.sessions(w.eventId);
    await redis.command(['ZADD', key, '0', jti], { key });
    // 최대 체류 앞이라 Paying은 LIVE다(앱 시계는 가짜라 점수 0으로 점검 시각이 지난 것으로 만든다)
    const first = await w.sweeper.tick();
    expect(first.events.find((e) => e.eventId === w.eventId)).toMatchObject({ outcome: 'DRAINED', checked: 1, ended: 0 });
    await new Promise((r) => setTimeout(r, 1700));
    await redis.command(['ZADD', key, '0', jti], { key });
    const second = await w.sweeper.tick();
    expect(second.events.find((e) => e.eventId === w.eventId)).toMatchObject({ checked: 1, ended: 1 });
    expect(await w.store.read(jti)).toBeUndefined();
    // 정리 임대 키는 sesweep, 만료 임대 키 sweep은 만들어지지 않았다
    const ses = seatKeys.sessionSweep(w.eventId);
    const exp = seatKeys.sweep(w.eventId);
    expect(String(await redis.command(['GET', ses], { key: ses }))).toBe('pod-int');
    expect(await redis.command(['GET', exp], { key: exp })).toBeNull();
  });
});

describe('정리 반복이 끝낸 세션의 홀드(ADR-0512 결정 4, 실제 닫기·해제 Lua까지)', () => {
  test('S-T33 ⑥ FR-010 HL-03 ⑱ 세션 TTL이 지난 세션을 끝내면 그 세션의 홀드가 바로 풀리고(비트·홀드 Hash·보유 수·목록 칸), 목록은 끝 표시만 남아 60초 안에 사라진다. 풀린 사건이 SESSION_ENDED보다 먼저고, 그 세션의 늦은 홀드는 SESSION_ENDED로 거절된다', async () => {
    const w = setup();
    const cmd = (key: string, args: string[]) => redis.command(args, { key });
    const keepUntilMs = Date.now() + 2 * DAY;
    await w.seats.openSale({ eventId: w.eventId, seatCount: SEAT_COUNT, keepUntilMs });
    await cmd(seatKeys.ctlEvents(), ['SADD', seatKeys.ctlEvents(), w.eventId]);
    const jti = await w.open();
    const mine = { accountId: ACCOUNT, purchaseSessionId: jti, keepUntilMs, sessionKeepUntilMs: Date.now() + 46 * MIN };
    const { holdId } = held(await w.seats.hold(holdInput(w.eventId, ['A01', 'A02'], mine)));
    const list = `s:{event:${w.eventId}}:holds:${jti}`;
    expect(dict(await cmd(list, ['HGETALL', list]))).toEqual({ [`h:${holdId}`]: 'A01,A02', fh: '1' });
    // 세션 TTL이 지난 것으로 만들고 점검 시각이 되게 한다(점수 0이면 준비에 시간이 걸려도 정리 반복의 멈춘 시계보다 늘 이르다)
    const session = sessionKeys.session(jti);
    await cmd(session, ['HSET', session, 'sel', String(Date.now() - 1000)]);
    const index = seatKeys.sessions(w.eventId);
    await cmd(index, ['ZADD', index, '0', jti]);

    const t = await w.sweeper.tick();
    expect(t.events.find((e) => e.eventId === w.eventId)).toMatchObject({ outcome: 'DRAINED', checked: 1, ended: 1 });
    const bitmap = seatKeys.bitmap(w.eventId);
    for (const seatId of ['A01', 'A02']) {
      const hold = seatKeys.hold(w.eventId, idx(seatId));
      expect([Number(await cmd(bitmap, ['GETBIT', bitmap, String(idx(seatId))])), Number(await cmd(hold, ['EXISTS', hold]))], seatId).toEqual([0, 0]);
    }
    const quota = seatKeys.quota(w.eventId, ACCOUNT);
    expect(Number((await cmd(quota, ['GET', quota])) ?? 0)).toBe(0);
    expect(dict(await cmd(list, ['HGETALL', list]))).toEqual({ fh: '1', end: '1' });
    const left = Number(await cmd(list, ['PTTL', list]));
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(60_000);
    const stream = seatKeys.stream(w.eventId);
    const items = ((await cmd(stream, ['XRANGE', stream, '-', '+'])) as unknown[]).map((x) => dict(Array.isArray(x) ? x[1] : (x as { message?: unknown }).message));
    expect(items.map((x) => [x.type, x.seatId ?? x.reason])).toEqual([
      ['SESSION_STARTED', undefined],
      ['HELD', 'A01'],
      ['HELD', 'A02'],
      ['RELEASED', 'A01'],
      ['RELEASED', 'A02'],
      ['SESSION_ENDED', 'MAX_STAY'],
    ]);
    expect(await w.seats.hold(holdInput(w.eventId, ['A03'], mine))).toEqual({ kind: 'SESSION_ENDED' });
  });
});

describe('구매 세션 프레즌스(실제 Valkey Lua)', () => {
  test('보임·숨김 하트비트가 seen·away·awayUntil을 쓰고 LIVE를 돌려주며, 회차가 다르면 MISMATCH, 끝난 세션이면 GONE이다', async () => {
    const w = setup();
    const jti = await w.open();
    const key = sessionKeys.session(jti);
    const live = await w.store.presence(jti, w.eventId, true);
    expect(live.kind).toBe('LIVE');
    const seen = Number(String(await redis.command(['HGET', key, 'seen'], { key })));
    expect(seen).toBeGreaterThan(0);

    const hidden = await w.store.presence(jti, w.eventId, false);
    expect(hidden.kind).toBe('LIVE');
    expect(String(await redis.command(['HGET', key, 'away'], { key }))).toBe('1');
    const awayUntil = Number(String(await redis.command(['HGET', key, 'awayUntil'], { key })));
    expect(awayUntil).toBeGreaterThan(seen);

    const back = await w.store.presence(jti, w.eventId, true);
    expect(back.kind).toBe('LIVE');
    expect(await redis.command(['HGET', key, 'away'], { key })).toBeNull();
    expect(await redis.command(['HGET', key, 'awayUntil'], { key })).toBeNull();
    expect((await w.store.presence(jti, `ev-${newJti()}`, true)).kind).toBe('MISMATCH');

    await w.store.end(jti);
    expect((await w.store.presence(jti, w.eventId, true)).kind).toBe('GONE');
  });
});
