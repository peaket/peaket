// F-05-12 IR-11 실제 Valkey: 부스 코드 실패 제한을 파드 둘이 함께 세고, 10분 TTL과 성공 삭제가 실제로 동작한다.
// 정본: openapi createScannerBoothAuthorization '책임자당 10분 5회 실패 제한 [가정]', ASVS 2.4.1·6.6.3.
import { createHotRedis, REDIS_GENERAL_DEADLINE_MS, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RedisBoothAttemptLimiter } from '../src/modules/ticket/adapters/redis-booth-attempt-limiter.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer;
let redis: HotRedis;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url, deadlineMs: REDIS_GENERAL_DEADLINE_MS });
});
afterAll(async () => {
  await redis?.close().catch(() => {});
  valkey?.stop();
});

describe('IR-11 실제 Valkey 부스 코드 실패 제한', () => {
  test('O-T28 ② IR-11 파드 둘이 같은 키를 세고 6번째를 막으며, 성공하면 지우고 TTL은 10분 이하다', async () => {
    const a = new RedisBoothAttemptLimiter(redis);
    const b = new RedisBoothAttemptLimiter(redis);
    const key = `account-${Date.now()}:device`;
    for (let n = 0; n < 5; n += 1) {
      expect(await a.allowed(key)).toBe(true);
      await a.failed(key);
    }
    // 다른 파드(별도 인스턴스)도 같은 셈을 본다
    expect(await b.allowed(key)).toBe(false);
    const ttl = Number(await redis.command(['PTTL', `scanner:booth:fail:${key}`]));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(10 * 60_000);

    // 책임자가 옳은 코드를 찍으면 그 키의 셈을 지운다
    await b.succeeded(key);
    expect(await a.allowed(key)).toBe(true);
    expect(await redis.command(['GET', `scanner:booth:fail:${key}`])).toBeNull();
  });
});
