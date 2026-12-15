// IR-12 queue-svc 대기 인원 읽기 어댑터 시험(F-02-5 OPS-300, 계획 8.3, ADR-0365 결정 11·16).
// seq·serving·skipped는 같은 q:{event:E} 슬롯 키라 Lua 한 번(evalScript)으로 한 시점의 값을 읽어야 한다.
// 세 번의 따로 읽기(GET·GET·LRANGE)로 serving 전진과 겹치면 어긋난 대기 인원이 나간다(TR-08의 실제 Valkey 경합 재현은 별도 항목).
import { describe, expect, test } from 'vitest';
import type { HotRedis, RedisScript } from '@peaket/platform';
import { RedisQueueWaitingReader } from '../src/modules/entry/adapters/redis-preview-waiting.js';

const E = '0190f25a-7c2e-7a00-8000-0000000000e1';

type Call = { readonly kind: 'command'; readonly args: string[] } | { readonly kind: 'eval'; readonly source: string; readonly keys: string[]; readonly args: string[] };

function fakeRedis(o: { readonly eval?: (script: RedisScript, keys: string[], args: string[]) => unknown; readonly command?: (args: string[]) => unknown }) {
  const calls: Call[] = [];
  const redis = {
    command: async (args: string[]) => {
      calls.push({ kind: 'command', args });
      return o.command ? o.command(args) : null;
    },
    evalScript: async (script: RedisScript, keys: string[], args: string[]) => {
      calls.push({ kind: 'eval', source: script.source, keys, args });
      return o.eval ? o.eval(script, keys, args) : null;
    },
    sendCommand: async () => null,
    close: async () => {},
  } as unknown as HotRedis;
  return { redis, calls };
}

const maxKey = (lua: string): number => Math.max(0, ...[...lua.matchAll(/KEYS\[(\d+)\]/g)].map((m) => Number(m[1])));

describe('IR-12 queue-svc PreviewWaiting 대기 인원은 같은 슬롯 Lua 한 번으로 읽는다', () => {
  test('IR-12 seq·serving·skipped를 evalScript 한 번으로 읽고 command는 부르지 않으며 한 시점 값으로 대기 인원을 센다', async () => {
    const { redis, calls } = fakeRedis({
      // 따로 읽었다면 serving이 이미 900으로 전진해 100이 나오는 시험 세계다. 한 번에 읽은 답은 [5000, 1000, skipped]다
      command: (args) => (args[0] === 'GET' && args[1] === `q:{event:${E}}:serving` ? '900' : args[0] === 'GET' ? '5000' : ['3001:3500:1']),
      eval: () => ['5000', '1000', ['3001:3500:1', '4001:4100:2']],
    });
    const before = Date.now();
    const r = await new RedisQueueWaitingReader(redis).waiting(E);
    const after = Date.now();
    expect(r).toBeDefined();
    expect(r!.waiting).toBe(5_000 - 1_000 - 500 - 100);
    expect(r!.measuredAtMs).toBeGreaterThanOrEqual(before);
    expect(r!.measuredAtMs).toBeLessThanOrEqual(after);
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.kind).toBe('eval');
    if (c.kind !== 'eval') throw new Error('evalScript가 아니다');
    expect(c.keys).toEqual([`q:{event:${E}}:seq`, `q:{event:${E}}:serving`, `q:{event:${E}}:skipped`]);
    expect(c.args).toEqual([]);
    // 스크립트는 읽기만 하고 세 키만 KEYS로 쓴다
    expect(c.source).toContain('redis.call(\'GET\', KEYS[1])');
    expect(c.source).toContain('redis.call(\'GET\', KEYS[2])');
    expect(c.source).toContain('redis.call(\'LRANGE\', KEYS[3], 0, -1)');
    expect(c.source).not.toMatch(/redis\.call\(['"](SET|DEL|INCR|INCRBY|RPUSH|LPUSH|PEXPIRE|PEXPIREAT|HSET|HDEL|ZADD)['"]/);
    expect(maxKey(c.source)).toBeLessThanOrEqual(3);
  });

  test('IR-12 발급 번호(seq)가 없으면 한 번 읽고 undefined(no-source)이며 다른 명령을 부르지 않는다', async () => {
    const { redis, calls } = fakeRedis({ eval: () => null });
    expect(await new RedisQueueWaitingReader(redis).waiting(E)).toBeUndefined();
    expect(calls.map((c) => c.kind)).toEqual(['eval']);
  });

  test('IR-12 건너뛴 구간은 serving 위·seq 이하만 빼고, 0 아래로 내려가지 않으며, 꼴이 틀린 줄은 건너뛴다', async () => {
    const cases: { answer: unknown; waiting: number }[] = [
      { answer: ['2000', '1500', ['101:600:1']], waiting: 500 },
      { answer: ['2000', '1200', ['1001:1400:1']], waiting: 600 },
      { answer: ['9999', '9999', []], waiting: 0 },
      { answer: ['30', '10', ['5:8:1', 'bad', '20:40:2']], waiting: 9 },
    ];
    for (const c of cases) {
      const { redis } = fakeRedis({ eval: () => c.answer });
      const r = await new RedisQueueWaitingReader(redis).waiting(E);
      expect(r?.waiting).toBe(c.waiting);
    }
  });
});
