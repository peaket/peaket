// F-05-12 IR-11 부스 코드 시도 제한: 프로세스 메모리(시험·로컬)와 Redis(파드 공유)가 같은 규칙을 지킨다.
// 정본: openapi createScannerBoothAuthorization '책임자당 10분 5회 실패 제한 [가정]', ASVS 2.4.1·6.6.3.
// 시험 값은 정본 숫자(10분 600,000ms, 5회)를 그대로 쓴다. 코드 상수를 가져오지 않는다.
import type { HotRedis } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryBoothAttemptLimiter } from '../src/modules/ticket/adapters/memory-booth-attempt-limiter.js';
import { RedisBoothAttemptLimiter } from '../src/modules/ticket/adapters/redis-booth-attempt-limiter.js';

const WINDOW_MS = 10 * 60_000;
const KEY = 'account-1:device-1';

describe('IR-11 부스 코드 실패 제한', () => {
  test('O-T28 ② IR-11 메모리 계수기는 10분 창에 5회까지 허용하고 6번째를 막으며, 창이 지나거나 성공하면 다시 허용한다', async () => {
    const limiter = new MemoryBoothAttemptLimiter();
    const at = 1_000_000;
    for (let n = 0; n < 5; n += 1) {
      expect(await limiter.allowed(KEY, at)).toBe(true);
      await limiter.failed(KEY, at);
    }
    // 다섯 번째 실패 뒤 같은 창에서는 더 시도할 수 없다
    expect(await limiter.allowed(KEY, at)).toBe(false);
    expect(await limiter.allowed(KEY, at + WINDOW_MS - 1)).toBe(false);
    expect(await limiter.allowed(KEY, at + WINDOW_MS)).toBe(true);

    // 성공하면 그 키의 셈을 지운다(책임자가 옳은 코드를 찍은 뒤)
    await limiter.failed(KEY, at + WINDOW_MS + 1);
    await limiter.succeeded(KEY);
    expect(await limiter.allowed(KEY, at + WINDOW_MS + 2)).toBe(true);
    // 다른 책임자·기기 키는 따로 센다
    expect(await limiter.allowed('account-1:device-2', at + WINDOW_MS + 2)).toBe(true);
  });

  test('O-T28 ② IR-11 Redis 계수기는 같은 키를 INCR로 세고 10분 TTL을 걸며, 성공하면 키를 지운다', async () => {
    const counts = new Map<string, number>();
    const ttls = new Map<string, number>();
    const calls: string[][] = [];
    const redis: Pick<HotRedis, 'command'> = {
      command: async (args: string[]) => {
        calls.push(args);
        if (args[0] === 'GET') return counts.has(args[1]!) ? String(counts.get(args[1])) : null;
        if (args[0] === 'INCR') {
          const n = (counts.get(args[1]!) ?? 0) + 1;
          counts.set(args[1]!, n);
          return n;
        }
        if (args[0] === 'PEXPIRE') {
          ttls.set(args[1]!, Number(args[2]));
          return 1;
        }
        if (args[0] === 'DEL') {
          counts.delete(args[1]!);
          return 1;
        }
        return null;
      },
    };
    const limiter = new RedisBoothAttemptLimiter(redis);
    for (let n = 0; n < 5; n += 1) {
      expect(await limiter.allowed(KEY)).toBe(true);
      await limiter.failed(KEY);
    }
    expect(await limiter.allowed(KEY)).toBe(false);
    expect(calls).toContainEqual(['PEXPIRE', `scanner:booth:fail:${KEY}`, String(WINDOW_MS)]);
    // 첫 INCR에만 TTL을 건다(다섯 번 모두 PEXPIRE를 걸면 창이 늘어난다)
    expect(calls.filter((c) => c[0] === 'PEXPIRE')).toHaveLength(1);
    await limiter.succeeded(KEY);
    expect(calls).toContainEqual(['DEL', `scanner:booth:fail:${KEY}`]);
    expect(await limiter.allowed(KEY)).toBe(true);
  });
});
