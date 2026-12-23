// 파드 사이에서 함께 세는 회차 목록 받기 한도(offline-gate §6.3, ADR-0521 결정 8). 키 scanner:package:{eventId}:{deviceId}.
import { type HotRedis, redisScript } from '@peaket/platform';
import type { PackageRateLimiter } from '../domain/ports.js';
import { SCANNER_PACKAGE_LIMIT, SCANNER_PACKAGE_WINDOW_MS } from '../domain/scanner-gate.js';

// 셈과 만료를 한 스크립트로 건다. 만료는 첫 셈에만 걸어 창이 늘지 않고, 만료 없는 키가 남아 기기가 계속 막히지도 않는다
const TAKE = redisScript(`
local n = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {n, ttl}
`);

/** 셈 저장소가 죽어 있는 동안 경고를 되풀이하지 않는 간격 */
const ALERT_EVERY_MS = 60_000;

export interface RedisPackageRateLimiterOptions {
  /** 셈 저장소 오류로 한도가 풀렸음을 알린다. 없으면 남기지 않는다 */
  readonly alert?: (message: string, fields: Record<string, unknown>) => void;
}

export class RedisPackageRateLimiter implements PackageRateLimiter {
  #lastAlertAtMs = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly redis: Pick<HotRedis, 'evalScript'>,
    private readonly options: RedisPackageRateLimiterOptions = {},
  ) {}

  async take(i: { eventId: string; deviceId: string; nowMs: number }): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
    let reply: unknown;
    try {
      reply = await this.redis.evalScript(TAKE, [`scanner:package:${i.eventId}:${i.deviceId}`], [String(SCANNER_PACKAGE_WINDOW_MS)]);
    } catch (e) {
      this.#alertUnavailable(e, i.nowMs);
      // 한도는 서버를 아끼려는 것이라, 셈 저장소가 죽었다고 현장 입장을 멈추지 않는다(ADR-0521 결정 8)
      return { allowed: true };
    }
    const [count, ttlMs] = Array.isArray(reply) ? reply.map(Number) : [];
    if (count === undefined || ttlMs === undefined || !(count > SCANNER_PACKAGE_LIMIT)) return { allowed: true };
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)) };
  }

  #alertUnavailable(e: unknown, nowMs: number): void {
    if (nowMs - this.#lastAlertAtMs < ALERT_EVERY_MS) return;
    this.#lastAlertAtMs = nowMs;
    this.options.alert?.('scanner-package-limit.unavailable', { err: e });
  }
}
