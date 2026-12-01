// 파드 사이에서 함께 세는 부스 코드 실패 제한(IR-11). 키 scanner:booth:fail:{staffAccountId}:{deviceId} (10분 [가정]).
// 값은 INCR 카운터이고 첫 실패에 PEXPIRE를 건다. 성공하면 키를 지운다. 계정·기기 ID만 이름표에 쓰고 코드·토큰은 넣지 않는다.
import type { HotRedis } from '@peaket/platform';
import { BOOTH_FAILURE_LIMIT, BOOTH_FAILURE_WINDOW_MS, type BoothAttemptLimiter } from '../domain/booth.js';

const keyOf = (key: string): string => `scanner:booth:fail:${key}`;

export class RedisBoothAttemptLimiter implements BoothAttemptLimiter {
  constructor(private readonly redis: Pick<HotRedis, 'command'>) {}

  async allowed(key: string): Promise<boolean> {
    const raw = await this.redis.command(['GET', keyOf(key)]);
    const n = typeof raw === 'string' ? Number(raw) : 0;
    // 창은 Redis TTL이 지킨다. 한도는 메모리 어댑터와 같은 값이다
    return !Number.isFinite(n) || n < BOOTH_FAILURE_LIMIT;
  }

  async failed(key: string): Promise<void> {
    const count = Number(await this.redis.command(['INCR', keyOf(key)]));
    if (count === 1) await this.redis.command(['PEXPIRE', keyOf(key), String(BOOTH_FAILURE_WINDOW_MS)]);
  }

  async succeeded(key: string): Promise<void> {
    await this.redis.command(['DEL', keyOf(key)]);
  }
}
