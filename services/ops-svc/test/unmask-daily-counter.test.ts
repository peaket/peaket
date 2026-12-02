// F-06-5 ⑨ 가림 열람 하루 상한의 공용 카운터 어댑터.
// 정본: openapi createOpsFanUnmasking(계정+부른 관리 계정, KST 하루 200회 [가정]),
// docs/architecture.md §4 서비스 층 공용 카운터(모든 파드가 같은 Redis 키를 본다).
import { describe, expect, test } from 'vitest';
import { MemoryUnmaskDailyCounter, RedisUnmaskDailyCounter, unmaskDailyKey } from '../src/modules/fan-lookup/index.js';

describe('F-06-5 ⑨ 가림 열람 하루 상한 공용 카운터', () => {
  test('F-06-5 ⑨ Redis 카운터는 KST 날짜·관리 계정·팬 계정 키 하나에 Lua 한 번으로 세고 2일 수명을 건다', async () => {
    const calls: Array<{ keys: string[]; args: string[]; deadlineMs?: number }> = [];
    const redis = {
      async evalScript(_script: unknown, keys: string[], args: string[], o?: { deadlineMs?: number }) {
        calls.push({ keys, args, ...(o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {}) });
        return calls.length;
      },
    };
    const counter = new RedisUnmaskDailyCounter(redis as never);
    expect(await counter.hit('admin-1', 'fan-1', 20_000)).toBe(1);
    expect(await counter.hit('admin-1', 'fan-1', 20_000)).toBe(2);
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.keys).toEqual([unmaskDailyKey('admin-1', 'fan-1', 20_000)]);
      expect(c.keys[0]).toBe('ops:fan-unmask:20000:admin-1:fan-1');
      expect(c.args).toEqual([String(2 * 86_400_000)]);
      expect(c.deadlineMs).toBe(100);
    }
  });

  test('F-06-5 ⑨ Redis 답이 1 이상의 정수가 아니면 실패한다(0건으로 속이지 않는다)', async () => {
    const counter = new RedisUnmaskDailyCounter({ async evalScript() { return 'not-a-count'; } } as never);
    await expect(counter.hit('admin-1', 'fan-1', 20_000)).rejects.toThrow('unmask daily counter reply is not a count');
  });

  test('F-06-5 ⑨ 메모리 대역도 같은 키 규칙으로 관리 계정+팬 계정을 센다', async () => {
    const counter = new MemoryUnmaskDailyCounter();
    expect(await counter.hit('admin-1', 'fan-1', 20_000)).toBe(1);
    expect(await counter.hit('admin-1', 'fan-1', 20_000)).toBe(2);
    expect(await counter.hit('admin-1', 'fan-1', 20_001)).toBe(1);
    expect(await counter.hit('admin-2', 'fan-1', 20_000)).toBe(1);
  });
});
