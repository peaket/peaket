// queue-svc 재평가 격리 Lua 정적 검사(F-04-21-consume, 계획 §4.3·§6.2).
// 격리·보정 Lua는 회차 슬롯 키(removed·verify·seq·serving·reassess·reassess_meta)만 쓰고 사람 슬롯(q:dup·q:adm)을 쓰지 않는다.
// 조회 Lua만 사람 슬롯을 읽는다. Redis Cluster 교차 슬롯 금지와 상한 계산(10분 칸·비트 수)의 모양을 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { load, member, need } from './support-load.js';

function maxKey(lua: string): number {
  return Math.max(0, ...[...lua.matchAll(/KEYS\[(\d+)\]/g)].map((m) => Number(m[1])));
}

describe('F-04-21-consume 격리 Lua', () => {
  test('Lua는 event 슬롯 키만 쓰고 q:dup·q:adm을 쓰지 않는다', async () => {
    const mod = need(await load<Record<string, unknown>>('../src/modules/reassess/adapters/reassess-lua.js'), 'reassess-lua 모듈');
    const isolate = member<string>(mod, 'ISOLATE_WAITING_LUA', 'reassess-lua.ts');
    const compensate = member<string>(mod, 'COMPENSATE_ISOLATION_LUA', 'reassess-lua.ts');
    const lookup = member<string>(mod, 'LOOKUP_WAITING_LUA', 'reassess-lua.ts');

    for (const [name, lua] of [
      ['ISOLATE_WAITING_LUA', isolate],
      ['COMPENSATE_ISOLATION_LUA', compensate],
    ] as const) {
      expect(lua, name).not.toContain('q:dup');
      expect(lua, name).not.toContain('q:adm');
      expect(maxKey(lua), name).toBeLessThanOrEqual(name === 'ISOLATE_WAITING_LUA' ? 6 : 3);
    }
    // 조회 Lua만 사람 슬롯을 읽는다
    expect(lookup).toContain('q:dup');
    expect(lookup).toContain('q:adm');

    // 상한 계산: Redis TIME, 10분 칸 정리, 멱등 표시, 빠진 번호 비트, 격리 표시
    for (const token of ['TIME', 'ZREMRANGEBYSCORE', 'ZSCORE', 'HEXISTS', 'BITCOUNT', 'SETBIT', 'ZADD', 'HSET', 'HGET']) {
      expect(isolate, token).toContain(token);
    }
    // 보정은 쓴 verify 값이 그대로일 때만 지우고 eventKey 표시를 되돌린다
    for (const token of ['HGET', 'HDEL', 'ZREM', 'HDEL']) expect(compensate, token).toContain(token);

    const count = mod.COUNT_REMOVED_BETWEEN;
    expect(['string', 'function']).toContain(typeof count);
    if (typeof count === 'string') {
      expect(count).toContain('BITCOUNT');
      expect(count).toContain('GETRANGE');
    }
  });

  test('10분 칸·상한 값은 600,000ms와 5/1000이다', async () => {
    const domain = need(await load<Record<string, unknown>>('../src/modules/reassess/domain/reassess.js'), 'reassess 도메인 모듈');
    expect(domain.REASSESS_WINDOW_MS).toBe(600_000);
    const capOf = member<(waiting: number) => number>(domain, 'capOf', 'reassess.ts');
    expect(capOf(10_000)).toBe(50);
  });

  test('start.ts는 QueueService.IsolateWaiting을 같은 처리기로 등록한다', () => {
    const src = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8');
    const code = src
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    expect(code).toMatch(/QueueService/);
    expect(code).toMatch(/isolateWaitingHandlers/);
    expect(code).toMatch(/IsolateWaiting/);
  });
});
