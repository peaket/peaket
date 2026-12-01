// F-04-15 예매 제한 화면용 사본(운영 세션·캐시 Redis, docs/data.md §3 `sup:rst:{account}`).
// Hash 칸: st(ACTIVE·LIFTED)·rid(제한 ID)·rc(사유 코드)·start(시작 ms)·until(끝 ms, 비면 끝 없음)·due(소명 기한 ms)·ver(판 번호).
// 칸 이름은 q:rst·s:rst와 같은 짧은 이름을 쓰고, 판 번호가 저장된 값보다 클 때만 한 Lua로 원자적으로 덮는다.
// 수명은 q:rst와 같다: ACTIVE면 끝 시각 + 1일(끝이 없으면 30일 [가정]), LIFTED면 30일 [가정].
import { type HotRedis, redisScript } from '@peaket/platform';
import type { BookingRestrictionViewRecord } from '../domain/booking-restriction.js';
import type { BookingRestrictionViews } from '../domain/ports.js';

const DAY_MS = 86_400_000;
const KEY_PREFIX = 'sup:rst:';
/** 화면 사본은 요청 경로에서 읽고 쓴다. Redis가 느리면 화면도 늦어지므로 짧게 끊는다 */
const DEADLINE_MS = 300;

/** 더 큰 판만 쓴다. 판 칸이 망가졌으면 새 판으로 덮는다(집행 사본이 아니라 화면용이다). */
const SET_BOOKING_RESTRICTION_VIEW_LUA = `
local key = KEYS[1]
local version = tonumber(ARGV[7])
local current = redis.call('HGET', key, 'ver')
if current then
  local cur = tonumber(current)
  if cur and cur >= version then return 0 end
end
redis.call('HSET', key, 'st', ARGV[1], 'rid', ARGV[2], 'rc', ARGV[3], 'start', ARGV[4], 'until', ARGV[5], 'due', ARGV[6], 'ver', ARGV[7])
local ttl = tonumber(ARGV[8])
if ttl and ttl > 0 then redis.call('PEXPIRE', key, ttl) end
return 1
`;
const SET = redisScript(SET_BOOKING_RESTRICTION_VIEW_LUA);

type Command = Pick<HotRedis, 'command'>;
type Script = Pick<HotRedis, 'evalScript'>;

export const bookingRestrictionViewKeyOf = (accountId: string): string => `${KEY_PREFIX}${accountId}`;

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const isNil = (v: unknown): v is null | undefined => v === null || v === undefined;

function validate(v: BookingRestrictionViewRecord): void {
  if (typeof v.accountId !== 'string' || v.accountId === '') throw new RangeError('예매 제한 화면용 사본의 계정 ID가 비었다');
  if (typeof v.restrictionId !== 'string' || v.restrictionId === '') throw new RangeError('예매 제한 화면용 사본의 제한 ID가 비었다');
  if (v.state !== 'ACTIVE' && v.state !== 'LIFTED') throw new RangeError('예매 제한 화면용 사본의 상태가 ACTIVE·LIFTED가 아니다');
  if (!Number.isSafeInteger(v.version) || v.version < 1) throw new RangeError('예매 제한 화면용 사본의 판 번호가 1 이상 정수가 아니다');
  for (const [name, ms] of [['시작 시각', v.startsAtMs], ['끝 시각', v.endsAtMs], ['소명 기한', v.appealDueAtMs]] as const) {
    if (ms !== null && (!Number.isSafeInteger(ms) || ms < 0)) throw new RangeError(`예매 제한 화면용 사본의 ${name}이 0 이상 정수가 아니다`);
  }
}

export class RedisBookingRestrictionViews implements BookingRestrictionViews {
  constructor(private readonly redis: Command & Script) {}

  async set(v: BookingRestrictionViewRecord): Promise<{ changed: boolean }> {
    validate(v);
    const nowMs = Date.now();
    const ttlMs =
      v.state === 'ACTIVE' ? (v.endsAtMs === null ? 30 * DAY_MS : Math.max(1_000, v.endsAtMs + DAY_MS - nowMs)) : 30 * DAY_MS;
    const key = bookingRestrictionViewKeyOf(v.accountId);
    const r = await this.redis.evalScript(
      SET,
      [key],
      [
        v.state,
        v.restrictionId,
        v.reasonCode,
        v.startsAtMs === null ? '' : String(v.startsAtMs),
        v.endsAtMs === null ? '' : String(v.endsAtMs),
        v.appealDueAtMs === null ? '' : String(v.appealDueAtMs),
        String(v.version),
        String(ttlMs),
      ],
      { deadlineMs: DEADLINE_MS },
    );
    return { changed: Number(str(r)) === 1 };
  }

  async get(accountId: string): Promise<BookingRestrictionViewRecord | null> {
    const key = bookingRestrictionViewKeyOf(accountId);
    const reply = await this.redis.command(['HMGET', key, 'st', 'rid', 'rc', 'start', 'until', 'due', 'ver'], { key, deadlineMs: DEADLINE_MS });
    if (!Array.isArray(reply) || reply.length !== 7) throw new Error('예매 제한 화면용 사본 읽기가 모르는 값을 돌려줬다');
    const [st, rid, rc, start, until, due, ver] = reply;
    if (reply.every(isNil)) return null;
    // 화면용 사본이라 망가진 값은 제한 없음으로 본다(집행은 q:rst·s:rst가 막는다).
    if (isNil(st) || (str(st) !== 'ACTIVE' && str(st) !== 'LIFTED')) return null;
    return {
      accountId,
      restrictionId: isNil(rid) ? '' : str(rid),
      state: str(st) as BookingRestrictionViewRecord['state'],
      reasonCode: isNil(rc) ? '' : str(rc),
      startsAtMs: numOf(start),
      endsAtMs: numOf(until),
      appealDueAtMs: numOf(due),
      version: numOf(ver) ?? 0,
    };
  }
}

const MS_TEXT = /^(0|[1-9][0-9]*)$/;

function numOf(v: unknown): number | null {
  if (isNil(v)) return null;
  const s = str(v);
  if (!MS_TEXT.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
