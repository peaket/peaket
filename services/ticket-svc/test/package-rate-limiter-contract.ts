// 회차 목록 받기 한도(PackageRateLimiter 포트)의 계약 시험(O-T54 SW-18, docs/features/offline-gate.md §6.3 '받기 한도와 거절').
// 메모리(단위, scanner-package-limit.test.ts)와 실제 Valkey(통합, scanner-web-fix.int.test.ts)에 같은 묶음을 돌린다. 시험 파일이 아니다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';

/** 계획 §2 '서버(S)'의 포트 모양. 구현 전이라 아직 src에 없어 여기 적는다 */
export interface PackageRateLimiterShape {
  take(i: { eventId: string; deviceId: string; nowMs: number }): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }>;
}

/** 구현 전에는 없는 모듈 값을 이름으로 꺼낸다. 없으면 그것을 쓰는 시험만 이 단언에서 떨어진다 */
export async function scannerExport<T>(name: string): Promise<T> {
  const mod: Record<string, unknown> = { ...(await import('../src/modules/scanner/index.js')) };
  expect(typeof mod[name], `modules/scanner/index.ts가 ${name}를 내보내지 않는다`).toBe('function');
  return mod[name] as T;
}

export function packageRateLimiterContract(name: string, make: () => Promise<{ limiter: PackageRateLimiterShape; nowMs(): number }>): void {
  describe(`O-T54 SW-18 목록 받기 한도 계약(${name})`, () => {
    test(`O-T54 SW-18 ① 60초 창에서 세 번까지 받고 네 번째부터 막으며 남은 초는 1~60이다(${name})`, async () => {
      const { limiter, nowMs } = await make();
      const key = { eventId: randomUUID(), deviceId: randomUUID() };
      for (let i = 1; i <= 3; i++) expect(await limiter.take({ ...key, nowMs: nowMs() }), `${i}번째`).toEqual({ allowed: true });
      for (let i = 4; i <= 5; i++) {
        const r = await limiter.take({ ...key, nowMs: nowMs() });
        expect(r, `${i}번째`).toEqual({ allowed: false, retryAfterSec: expect.any(Number) });
        const sec = r.allowed ? NaN : r.retryAfterSec;
        expect(Number.isInteger(sec)).toBe(true);
        expect(sec).toBeGreaterThanOrEqual(1);
        expect(sec).toBeLessThanOrEqual(60);
      }
    });

    test(`O-T54 SW-18 ② 다른 기기와 다른 회차는 따로 센다(${name})`, async () => {
      const { limiter, nowMs } = await make();
      const key = { eventId: randomUUID(), deviceId: randomUUID() };
      for (let i = 0; i < 3; i++) await limiter.take({ ...key, nowMs: nowMs() });
      expect((await limiter.take({ ...key, nowMs: nowMs() })).allowed).toBe(false);
      expect(await limiter.take({ ...key, deviceId: randomUUID(), nowMs: nowMs() })).toEqual({ allowed: true });
      expect(await limiter.take({ ...key, eventId: randomUUID(), nowMs: nowMs() })).toEqual({ allowed: true });
    });

    test(`O-T54 SW-18 ③ 한꺼번에 열 번 받아도 세 번만 통과한다(${name})`, async () => {
      const { limiter, nowMs } = await make();
      const key = { eventId: randomUUID(), deviceId: randomUUID(), nowMs: nowMs() };
      const all = await Promise.all(Array.from({ length: 10 }, () => limiter.take(key)));
      expect(all.filter((r) => r.allowed)).toHaveLength(3);
    });
  });
}
