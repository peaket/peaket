// 가림 열람 하루 상한의 공용 카운터(F-06-5 T2). 운영은 세션·캐시 Redis의 키 하나를 모든 파드가 본다.
// - 키 `ops:fan-unmask:{KST 날짜}:{관리 계정}:{팬 계정}`. INCR와 첫 증가의 PEXPIRE를 Lua 한 번으로 해 TTL 없는 키를 남기지 않는다.
// - 값은 시도 횟수다(성공·404·410 모두 센다). 상한 판정은 유스케이스가 UNMASK_DAILY_MAX로 한다.
// - local·ci에 Redis가 없을 때는 메모리 대역을 쓴다(파드 하나 시험 전용). 운영은 시작 조립이 Redis를 넘긴다.
import { redisScript, type HotRedis } from '@peaket/platform';
import type { UnmaskDailyCounter } from '../domain/ports.js';

/** 날짜 키의 수명. KST 하루 + 다음 날 늦은 요청을 덮는 2일 [가정] */
const KEY_TTL_MS = 2 * 86_400_000;
const COUNTER_SCRIPT = redisScript(`
local n = redis.call('INCR', KEYS[1])
if n == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return n
`);

export function unmaskDailyKey(adminAccountId: string, fanAccountId: string, day: number): string {
  return `ops:fan-unmask:${day}:${adminAccountId}:${fanAccountId}`;
}

export class RedisUnmaskDailyCounter implements UnmaskDailyCounter {
  constructor(
    private readonly redis: Pick<HotRedis, 'evalScript'>,
    private readonly timeoutMs = 100,
  ) {}

  async hit(adminAccountId: string, fanAccountId: string, day: number): Promise<number> {
    const reply = await this.redis.evalScript(COUNTER_SCRIPT, [unmaskDailyKey(adminAccountId, fanAccountId, day)], [String(KEY_TTL_MS)], { deadlineMs: this.timeoutMs });
    const count = Number(reply);
    if (!Number.isSafeInteger(count) || count < 1) throw new Error('unmask daily counter reply is not a count');
    return count;
  }
}

/** 시험·local 대역. 파드가 여럿이면 합산되지 않는다 */
export class MemoryUnmaskDailyCounter implements UnmaskDailyCounter {
  readonly #counts = new Map<string, number>();

  async hit(adminAccountId: string, fanAccountId: string, day: number): Promise<number> {
    const key = unmaskDailyKey(adminAccountId, fanAccountId, day);
    const next = (this.#counts.get(key) ?? 0) + 1;
    this.#counts.set(key, next);
    return next;
  }
}
