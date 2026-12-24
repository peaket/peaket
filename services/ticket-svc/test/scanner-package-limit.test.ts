// 회차 목록 받기 한도(O-T54 SW-18): 메모리 셈의 창 경계, Redis 장애 때 막지 않기, HTTP 429와 Retry-After.
// 정본: docs/features/offline-gate.md §6.3 '받기 한도와 거절', openapi scanner-package-rate-limited, ADR-0521 결정 8.
// 실제 Valkey와 start() 조립은 test-int/scanner-web-fix.int.test.ts.
import { randomUUID } from 'node:crypto';
import type { HotRedis } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { packageRateLimiterContract, scannerExport, type PackageRateLimiterShape } from './package-rate-limiter-contract.js';
import { scannerHttpWorld, type ScannerHttpWorld, type Staff } from './scanner-http-world.js';

const NOW = Date.parse('2026-12-23T10:00:00.000Z');
const memoryLimiter = async () => new (await scannerExport<new () => PackageRateLimiterShape>('MemoryPackageRateLimiter'))();

packageRateLimiterContract('메모리', async () => ({ limiter: await memoryLimiter(), nowMs: () => NOW }));

describe('O-T54 SW-18 고정 60초 창의 경계(메모리)', () => {
  const key = { eventId: randomUUID(), deviceId: randomUUID() };

  test('O-T54 SW-18 ④ 창은 첫 요청부터 60초로 고정이고, 59,999ms에는 막고 60,000ms부터 다시 세 번 받는다', async () => {
    const limiter = await memoryLimiter();
    const at = (ms: number) => limiter.take({ ...key, nowMs: NOW + ms });
    expect(await at(0)).toEqual({ allowed: true });
    expect(await at(50_000)).toEqual({ allowed: true });
    expect(await at(55_000)).toEqual({ allowed: true });
    expect(await at(55_000)).toEqual({ allowed: false, retryAfterSec: 5 });
    expect(await at(59_999)).toEqual({ allowed: false, retryAfterSec: 1 });
    // 미끄러지는 창이면 50초·55초의 둘이 남아 한 번만 받는다
    for (const ms of [60_000, 60_001, 60_002]) expect(await at(ms), `${ms}ms`).toEqual({ allowed: true });
    expect(await at(60_003)).toEqual({ allowed: false, retryAfterSec: 60 });
  });

  test('O-T54 SW-18 ⑤ 막힌 요청은 창을 늘리지 않는다', async () => {
    const limiter = await memoryLimiter();
    for (let i = 0; i < 3; i++) await limiter.take({ ...key, nowMs: NOW });
    for (let ms = 10_000; ms < 60_000; ms += 10_000) expect(await limiter.take({ ...key, nowMs: NOW + ms })).toEqual({ allowed: false, retryAfterSec: (60_000 - ms) / 1000 });
    expect(await limiter.take({ ...key, nowMs: NOW + 60_000 })).toEqual({ allowed: true });
  });
});

describe('O-T54 SW-18 셈 저장소 장애', () => {
  test('O-T54 SW-18 ⑥ Redis가 답하지 않으면 네 번 넘게 받아도 막지 않는다', async () => {
    let calls = 0;
    const fail = async (): Promise<never> => {
      calls++;
      throw new Error('connect ECONNREFUSED 127.0.0.1:6379');
    };
    const redis: Pick<HotRedis, 'command' | 'evalScript'> = { command: fail, evalScript: fail };
    const Limiter = await scannerExport<new (r: Pick<HotRedis, 'command' | 'evalScript'>) => PackageRateLimiterShape>('RedisPackageRateLimiter');
    const limiter = new Limiter(redis);
    // 같은 회차·기기라, 장애 때 다른 셈으로 물러나 막는 구현도 떨어진다
    const same = { eventId: randomUUID(), deviceId: randomUUID(), nowMs: NOW };
    for (let i = 1; i <= 5; i++) expect(await limiter.take(same), `${i}번째`).toEqual({ allowed: true });
    expect(calls).toBeGreaterThanOrEqual(5);
  });

  test('O-T54 SW-18 IR-08 ① 셈 저장소 오류는 경고 scanner-package-limit.unavailable을 1분에 한 번만 남긴다', async () => {
    let broken = true;
    const evalScript = async (): Promise<unknown> => {
      if (broken) throw new Error('connect ECONNREFUSED 127.0.0.1:6379');
      return [1, 60_000];
    };
    const alerts: string[] = [];
    type Alert = (message: string, fields: Record<string, unknown>) => void;
    const Limiter = await scannerExport<new (r: Pick<HotRedis, 'evalScript'>, o: { alert: Alert }) => PackageRateLimiterShape>('RedisPackageRateLimiter');
    const limiter = new Limiter({ evalScript }, { alert: (message) => void alerts.push(message) });
    // 기기가 달라도 저장소 오류는 하나다
    const at = (ms: number) => limiter.take({ eventId: randomUUID(), deviceId: randomUUID(), nowMs: NOW + ms });
    for (const ms of [0, 1, 30_000, 59_999]) expect(await at(ms)).toEqual({ allowed: true });
    expect(alerts).toEqual(['scanner-package-limit.unavailable']);
    await at(60_000);
    expect(alerts).toEqual(['scanner-package-limit.unavailable', 'scanner-package-limit.unavailable']);
    broken = false;
    await at(180_000);
    expect(alerts).toHaveLength(2);
  });
});

describe('O-T54 SW-18 GET /v1/scanner/events/{eventId}/package', () => {
  let w: ScannerHttpWorld | undefined;
  afterEach(async () => {
    await w?.close();
    w = undefined;
  });
  const EVENT = randomUUID();
  const PATH = `/v1/scanner/events/${EVENT}/package`;

  async function gateWith(limiter: PackageRateLimiterShape) {
    w = await scannerHttpWorld({ nowMs: NOW, wiring: { packageLimiter: limiter } });
    const world = w;
    const login = async (name: string) => {
      const deviceId = await world.device(name);
      await world.place(EVENT, deviceId);
      const staff: Staff = { accountId: randomUUID(), sessionId: randomUUID() };
      world.sessions.put(staff.sessionId, deviceId, { valid: true, role: 'gate_staff', proxy: false, eventId: EVENT, accountId: staff.accountId });
      return { get: (path = PATH) => world.send('GET', path, deviceId, { staff }) };
    };
    return { world, login };
  }

  test('O-T54 SW-18 ⑦ [ASVS v5.0.0-15.1.3] [ASVS v5.0.0-15.2.2] 네 번째는 429 scanner-package-rate-limited와 창이 끝날 때까지의 Retry-After이고, 창이 끝나면 다시 준다', async () => {
    const { world, login } = await gateWith(await memoryLimiter());
    const a = await login('동문-01');
    for (let i = 1; i <= 3; i++) expect((await a.get()).statusCode, `${i}번째`).toBe(200);
    world.clock.advance(20_000);
    const limited = await a.get();
    expect(limited.statusCode).toBe(429);
    expect(JSON.parse(limited.payload)).toMatchObject({ type: 'https://peaket.example/problems/scanner-package-rate-limited', status: 429 });
    expect(limited.headers['retry-after']).toBe('40');
    // 같은 회차의 다른 기기와, 막힌 기기의 변경분은 그대로 받는다
    const b = await login('동문-02');
    expect((await b.get()).statusCode).toBe(200);
    expect((await a.get(`/v1/scanner/events/${EVENT}/changes?after=0`)).statusCode).toBe(200);
    world.clock.advance(40_000);
    expect((await a.get()).statusCode).toBe(200);
  });

  test('O-T54 SW-18 ⑧ 한도는 요청 기기 ID와 회차로 센다', async () => {
    const seen: { eventId: string; deviceId: string; nowMs: number }[] = [];
    const recording: PackageRateLimiterShape = {
      take: async (i) => {
        seen.push(i);
        return { allowed: true };
      },
    };
    const { world, login } = await gateWith(recording);
    const a = await login('동문-01');
    expect((await a.get()).statusCode).toBe(200);
    expect(seen).toEqual([{ eventId: EVENT, deviceId: [...world.devices.devices.keys()][0], nowMs: NOW }]);
  });
});
