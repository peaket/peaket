// F-04-15-graph-source IP 원문 열람의 하루 상한(SCR-071, LCH-310, ASVS v5.0.0-16.3.3).
// 정본: docs/security/authz-matrix.md §4.3 5, docs/api/guidelines.md §12(429 + Retry-After).
// - 계정·UTC 하루 키 하나에 쓴 개수를 센다. 정확히 200개까지 허용하고 거절은 세지 않는다.
// - 운영은 세션·캐시 Redis(tenantRedis, 없으면 reauthRedis)의 키 하나를 모든 파드가 본다.
//   키 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`, 만료는 다음 UTC 자정 + 1시간이다.
// - local·ci는 Redis가 없을 때 메모리 대역을 쓴다(파드 하나 시험 전용). Redis 오류는 그대로 던져 응답을 503으로 닫는다.
import { redisScript, type HotRedis } from '@peaket/platform';
import { GRAPH_IP_REVEAL_DAILY_LIMIT } from '../domain/fraud-graph.js';
import type { IpRevealDecision, IpRevealLimiter } from '../domain/ports.js';

/** GET→한도 확인→INCRBY→첫 증가에 PEXPIREAT. 응답은 [허용(1/0), 쓴 수, 남은 TTL ms]다 */
const TAKE_SCRIPT = redisScript(`
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local limit = tonumber(ARGV[1])
local add = tonumber(ARGV[2])
if used + add > limit then
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then ttl = 0 end
  return {0, used, ttl}
end
local after = redis.call('INCRBY', KEYS[1], add)
if redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIREAT', KEYS[1], ARGV[3])
end
return {1, after, redis.call('PTTL', KEYS[1])}
`);

const utcDayOf = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);

/** 다음 UTC 자정 + 1시간. 시간대 경계에서 키가 먼저 사라지지 않게 한 시간을 더 둔다 */
export function ipRevealExpiresAtMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 1, 0, 0, 0);
}

export function ipRevealLimitKey(accountId: string, nowMs: number): string {
  return `ops:graph-ip-reveal:${accountId}:${utcDayOf(nowMs)}`;
}

const retryAfterOf = (nowMs: number): number => Math.max(1, Math.ceil((ipRevealExpiresAtMs(nowMs) - nowMs) / 1_000));

export class MemoryIpRevealLimiter implements IpRevealLimiter {
  readonly #used = new Map<string, number>();

  async take(i: { accountId: string; points: number; nowMs: number }): Promise<IpRevealDecision> {
    const key = ipRevealLimitKey(i.accountId, i.nowMs);
    const used = this.#used.get(key) ?? 0;
    if (used + i.points > GRAPH_IP_REVEAL_DAILY_LIMIT) {
      return { allowed: false, retryAfterSeconds: retryAfterOf(i.nowMs) };
    }
    this.#used.set(key, used + i.points);
    return { allowed: true };
  }
}

export class RedisIpRevealLimiter implements IpRevealLimiter {
  constructor(
    private readonly redis: Pick<HotRedis, 'evalScript'>,
    private readonly timeoutMs = 500,
  ) {}

  async take(i: { accountId: string; points: number; nowMs: number }): Promise<IpRevealDecision> {
    const expiresAtMs = ipRevealExpiresAtMs(i.nowMs);
    const reply = await this.redis.evalScript(
      TAKE_SCRIPT,
      [ipRevealLimitKey(i.accountId, i.nowMs)],
      [String(GRAPH_IP_REVEAL_DAILY_LIMIT), String(i.points), String(expiresAtMs)],
      { deadlineMs: this.timeoutMs },
    );
    if (!Array.isArray(reply) || reply.length < 3) throw new Error('graph ip reveal limiter reply is not [allowed, used, ttl]');
    const allowed = Number(reply[0]) === 1;
    if (allowed) return { allowed: true };
    const ttlMs = Number(reply[2]);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((Number.isFinite(ttlMs) ? ttlMs : 0) / 1_000)) };
  }
}
