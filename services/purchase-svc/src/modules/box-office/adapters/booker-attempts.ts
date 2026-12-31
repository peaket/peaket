// 예매자 확인을 틀린 수(ADR-0708). 파드가 여럿이어도 함께 세도록 Redis에 두고, 첫 실패부터 10분 [가정] 뒤에 지워진다.
// 키에는 스태프 계정과 예매번호의 해시만 넣는다. 이름과 전화번호는 넣지 않는다.
import { createHash } from 'node:crypto';
import type { Clock, HotRedis } from '@peaket/platform';
import { BOOKER_FAILURE_LIMIT, BOOKER_FAILURE_WINDOW_MS, type BookerAttempts } from '../domain/paper-exchange.js';
import { PaperTicketsUnavailable } from '../domain/ports.js';

const redisKeyOf = (key: string): string => `scanner:booker:fail:${createHash('sha256').update(key).digest('base64url')}`;

export class RedisBookerAttempts implements BookerAttempts {
  constructor(private readonly redis: Pick<HotRedis, 'command'>) {}

  async isAllowed(key: string): Promise<boolean> {
    const failures = Number((await this.#command('GET', key)) ?? 0);
    return failures < BOOKER_FAILURE_LIMIT;
  }

  async failed(key: string): Promise<void> {
    if (Number(await this.#command('INCR', key)) === 1) await this.#command('PEXPIRE', key, String(BOOKER_FAILURE_WINDOW_MS));
  }

  async succeeded(key: string): Promise<void> {
    await this.#command('DEL', key);
  }

  async #command(name: string, key: string, ...args: string[]): Promise<unknown> {
    const redisKey = redisKeyOf(key);
    try {
      return await this.redis.command([name, redisKey, ...args], { key: redisKey });
    } catch (err) {
      throw new PaperTicketsUnavailable(err);
    }
  }
}

/** 시험과 로컬 조립에서 쓴다. 규칙은 RedisBookerAttempts와 같다 */
export class MemoryBookerAttempts implements BookerAttempts {
  readonly #failures = new Map<string, { count: number; endsAtMs: number }>();
  constructor(private readonly clock: Clock) {}

  async isAllowed(key: string): Promise<boolean> {
    return (this.#live(key)?.count ?? 0) < BOOKER_FAILURE_LIMIT;
  }
  async failed(key: string): Promise<void> {
    const { count, endsAtMs } = this.#live(key) ?? { count: 0, endsAtMs: this.clock.now() + BOOKER_FAILURE_WINDOW_MS };
    this.#failures.set(key, { count: count + 1, endsAtMs });
  }
  async succeeded(key: string): Promise<void> {
    this.#failures.delete(key);
  }
  #live(key: string) {
    const window = this.#failures.get(key);
    return window && window.endsAtMs > this.clock.now() ? window : undefined;
  }
}
