// 참가자 해시를 이어 붙여 읽고 루트를 공시하는 Valkey 어댑터(ADR-0459 결정 2, docs/data.md §3 '로비·묶음 참가자').
// Lua 한 번이 SSCAN 한 번(COUNT 1,000)의 해시를 {커서, 개수, 이어 붙인 글, 집합 크기(SCARD)}로 준다. 한 번의 마감은 0.5초이고 실패하면 같은 커서만 세 번까지 읽는다.
// Lua 자체는 test-int/root-disclosure.int.test.ts가 실제 Valkey로 본다.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { type HotRedis, isRedisUnavailable, RedisDeadlineError } from '@peaket/platform';
import { sortHashes, sortPacked, unpackHashes } from '@peaket/shuffle';
import { afterEach, expect, test, vi } from 'vitest';
import { MemoryBatchStore } from '../src/modules/batch/adapters/memory-batch-store.js';
import { keys, RedisBatchStore } from '../src/modules/batch/adapters/redis-batch-store.js';

/** node:timers/promises로 쉰 시간(밀리초). 이 파일의 읽기·공시는 다시 부르기 사이에 쉬지 않아야 한다 */
const slept = vi.hoisted(() => [] as (number | undefined)[]);
vi.mock(import('node:timers/promises'), async (importOriginal) => {
  const real = await importOriginal();
  const noted: typeof real.setTimeout = async (ms, value) => (slept.push(ms), value as never);
  return { ...real, setTimeout: noted, default: { ...real.default, setTimeout: noted } };
});
afterEach(() => {
  vi.useRealTimers();
  slept.length = 0;
});

/**
 * node-redis가 명령을 소켓에 쓰기 전에 0.1초를 넘기면 던지는 진짜 오류 클래스(글이 비어 있고 name은 'Error'다). 플랫폼이 쓰는 것과 같은 것을 가져온다.
 * 이 서비스는 redis 꾸러미에 바로 기대지 않으므로 플랫폼 자리에서 찾는다
 */
const { TimeoutError: RedisClientTimeout } = createRequire(new URL('../../../packages/platform/src/redis.ts', import.meta.url))('redis') as { TimeoutError: new () => Error };

const E = 'evt-bytes';
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
type EvalScript = HotRedis['evalScript'];
/** 계산한 루트가 아니라 읽은 해시를 본다 */
const hashesOf = (packed: Uint8Array): string[] => unpackHashes(sortPacked(packed));

function over(evalScript: EvalScript): RedisBatchStore {
  return new RedisBatchStore({
    evalScript,
    command: async () => {
      throw new Error('이어 읽기와 루트 공시는 Lua로만 한다');
    },
    sendCommand: async () => null,
    close: async () => {},
  });
}
/** size: 그 쪽을 준 노드의 집합 크기(SCARD) */
const page = (next: string, hashes: string[], size: number): unknown[] => [next, hashes.length, hashes.join(''), size];

test('Q-T6 참가자 읽기 한 쪽이 마감을 넘기면 그 쪽만 다시 읽는다', async () => {
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(hash) as [string, string, string, string, string];
  const pages: Record<string, unknown[]> = { '0': page('17', [a, b], 5), '17': page('9', [c, b], 5), '9': page('0', [d, e], 5) };
  const calls: { key: string[]; cursor: string; args: string[]; source: string; deadlineMs: number | undefined }[] = [];
  let failures = 2;
  const store = over(async (script, k, args, o) => {
    const cursor = args[0]!;
    calls.push({ key: k, cursor, args, source: script.source, deadlineMs: o?.deadlineMs });
    if (cursor === '17' && failures > 0) {
      failures -= 1;
      throw new RedisDeadlineError(500);
    }
    return pages[cursor];
  });
  const { packed, size } = await store.memberBytes(E, 'lobby');
  expect(calls.map((x) => x.cursor)).toEqual(['0', '17', '17', '17', '9']);
  // 겹친 값(b)은 정렬이 하나로 줄인다. 여기서는 읽은 것이 빠짐없는지 본다
  expect(hashesOf(packed)).toEqual(sortHashes([a, b, c, d, e]));
  expect(packed.byteLength, '겹친 값을 빼는 것은 정렬의 몫이다').toBe(6 * 32);
  expect(size).toBe(5);
  for (const x of calls) {
    expect(x.key).toEqual([keys.lobbyMembers(E)]);
    expect(x.deadlineMs).toBe(500);
    // COUNT 1,000은 인자로 주거나 글에 적는다
    expect(x.args.includes('1000') || /'COUNT'\s*,\s*'?1000'?/i.test(x.source), `COUNT 1,000: ${x.args.join(' ')}`).toBe(true);
    expect(x.source).toMatch(/SSCAN/);
    expect(x.source).toMatch(/SCARD/);
    expect(x.source).toContain('MEMBERHASH');
  }
});

test('Q-T6 같은 쪽이 세 번 모두 실패하면 네 번째를 부르지 않고 던진다', async () => {
  const cursors: string[] = [];
  const err = new RedisDeadlineError(500);
  const store = over(async (_s, _k, args) => {
    cursors.push(args[0]!);
    if (args[0] === '17') throw err;
    return page('17', [hash('a')], 2);
  });
  await expect(store.memberBytes(E, 1)).rejects.toBe(err);
  expect(cursors).toEqual(['0', '17', '17', '17']);
});

test('Q-T6 실패 횟수는 쪽마다 따로 센다', async () => {
  // 쪽마다 두 번씩 늦어도 모두 읽는다(전체를 합쳐 세 번이 아니다)
  const left: Record<string, number> = { '0': 2, '5': 2 };
  const store = over(async (_s, k, args) => {
    expect(k).toEqual([keys.batchMembers(E, 1)]);
    const cursor = args[0]!;
    if (left[cursor]! > 0) {
      left[cursor]! -= 1;
      throw new RedisDeadlineError(500);
    }
    return cursor === '0' ? page('5', [hash('a')], 2) : page('0', [hash('b')], 2);
  });
  expect(hashesOf((await store.memberBytes(E, 1)).packed)).toEqual(sortHashes([hash('a'), hash('b')]));
});

test('Q-T6 글자로 오든 바이트로 오든 답을 모두 읽고 빈 쪽은 건너뛴다', async () => {
  // SSCAN은 원소 없이 커서만 줄 수 있다. 커서 0과 글자 '0'은 같은 끝이다
  const answers: unknown[] = [
    [Buffer.from('3'), 0, Buffer.from(''), 2],
    [Buffer.from('4'), 1, Buffer.from(hash('a')), 2],
    ['0', 1, hash('b'), 2],
  ];
  const store = over(async () => answers.shift());
  const read = await store.memberBytes(E, 'lobby');
  expect(hashesOf(read.packed)).toEqual(sortHashes([hash('a'), hash('b')]));
  expect(read.size).toBe(2);
  expect(answers).toHaveLength(0);
  const none = await over(async () => ['0', 0, '', 0]).memberBytes(E, 'lobby');
  expect([none.packed.byteLength, none.size]).toEqual([0, 0]);
});

test('Q-T6 집합 크기는 마지막 쪽이 준 값이다', async () => {
  // 읽는 사이 노드가 바뀌면 쪽마다 크기가 다를 수 있다. 커서 0을 준 쪽이 '다 읽은 때'의 노드다(ADR-0459 결정 2)
  const pages: Record<string, unknown[]> = { '0': page('17', [hash('a')], 7), '17': page('9', [hash('b')], 4), '9': page('0', [hash('c')], 3) };
  const read = await over(async (_s, _k, args) => pages[args[0]!]).memberBytes(E, 'lobby');
  expect(read.size).toBe(3);
  // 읽은 수와 크기가 달라도 여기서는 그대로 돌려준다. 견주는 것은 게시가 한다(publish-root.test.ts)
  const short = await over(async () => page('0', [hash('a')], 5)).memberBytes(E, 'lobby');
  expect([hashesOf(short.packed), short.size]).toEqual([[hash('a')], 5]);
});

test('Q-T6 모양이 틀린 해시가 있으면 루트를 만들지 않는다', async () => {
  const good = hash('a');
  const bad: Record<string, unknown> = {
    '개수가 길이보다 많음': ['0', 2, good, 2],
    '개수가 길이보다 적음': ['0', 1, good + hash('b'), 2],
    '한 글자 모자람': ['0', 1, good.slice(1), 1],
    '한 글자 많음': ['0', 1, `${good}0`, 1],
    대문자: ['0', 1, good.toUpperCase(), 1],
    '16진이 아닌 글자': ['0', 1, `${good.slice(0, 63)}g`, 1],
    '가운데에 16진이 아닌 글자': ['0', 2, `${good.slice(0, 30)}zz${good.slice(32)}${good}`, 2],
    '둘의 길이가 어긋나지만 합은 맞음': ['0', 2, `${good} ${good.slice(1)}`, 2],
    // 크기를 모르면 덜 읽었는지 알 수 없다
    '크기가 없음': ['0', 1, good],
    '크기가 숫자가 아님': ['0', 1, good, 'many'],
    '크기가 빈 글자': ['0', 1, good, ''],
    '크기가 null': ['0', 1, good, null],
  };
  for (const [name, answer] of Object.entries(bad)) {
    await expect(over(async () => answer).memberBytes(E, 'lobby'), name).rejects.toThrow();
    // 앞 쪽이 멀쩡해도 뒤쪽 하나가 틀리면 전체를 버린다
    await expect(over(async (_s, _k, args) => (args[0] === '0' ? page('8', [hash('b')], 2) : answer)).memberBytes(E, 'lobby'), `${name}(둘째 쪽)`).rejects.toThrow();
  }
  // Lua가 길이가 다른 원소를 본 때의 오류도 루트로 넘어가지 않는다
  await expect(over(async () => Promise.reject(new Error('MEMBERHASH'))).memberBytes(E, 'lobby')).rejects.toThrow('MEMBERHASH');
});

test('Q-T6 node-redis가 명령을 보내기 전에 시간을 넘긴 것도 그 쪽만 다시 읽는다', async () => {
  const cursors: string[] = [];
  let failures = 2;
  const store = over(async (_s, _k, args) => {
    cursors.push(args[0]!);
    if (args[0] === '17' && failures-- > 0) throw new RedisClientTimeout();
    return args[0] === '0' ? page('17', [hash('a')], 2) : page('0', [hash('b')], 2);
  });
  expect(hashesOf((await store.memberBytes(E, 'lobby')).packed)).toEqual(sortHashes([hash('a'), hash('b')]));
  // 커서 0부터 다시 읽지 않는다
  expect(cursors).toEqual(['0', '17', '17', '17']);

  // 같은 한도(세 번)를 지키고 마지막 오류를 그대로 던진다
  const err = new RedisClientTimeout();
  let calls = 0;
  const dead = over(async () => ((calls += 1), Promise.reject(err)));
  await expect(dead.memberBytes(E, 'lobby')).rejects.toBe(err);
  expect(calls).toBe(3);

  // 공시도 같은 길이다
  const cell = rootCell((n) => n <= 2, true, () => new RedisClientTimeout());
  expect(await cell.store.markRoot(E, 'lobby', 'ab'.repeat(32), 1)).toEqual({ root: 'ab'.repeat(32), atMs: 1_794_000_001_000 });
  expect(cell.state.calls).toBe(3);
});

test('Q-T6 기다려도 낫지 않는 오류는 다시 부르지 않고, 다른 서비스의 503 판정은 넓히지 않는다', async () => {
  const lasting: Record<string, Error> = {
    '모양이 틀린 원소': new Error('MEMBERHASH'),
    '키의 종류가 다름': new Error('WRONGTYPE Operation against a key holding the wrong kind of value'),
    '서버 메모리 부족': new Error("OOM command not allowed when used memory > 'maxmemory'."),
    '스크립트 오류': new Error('ERR user_script:1: attempt to index a nil value'),
    // 이름도 글도 node-redis의 시간 초과와 같지만 그 클래스가 아니다
    '글이 빈 다른 오류': new Error(''),
    '다른 부품의 시간 초과': Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
    '코드의 잘못': new TypeError("Cannot read properties of undefined (reading 'map')"),
  };
  for (const [name, err] of Object.entries(lasting)) {
    let calls = 0;
    const store = over(async () => ((calls += 1), Promise.reject(err)));
    await expect(store.memberBytes(E, 'lobby'), name).rejects.toBe(err);
    expect(calls, `${name}: 읽기`).toBe(1);
    await expect(store.markRoot(E, 'lobby', 'ab'.repeat(32), 1), name).rejects.toBe(err);
    expect(calls, `${name}: 공시`).toBe(2);
  }
  // 이 오류를 다시 부르는 것은 루트 공시까지의 읽기와 쓰기뿐이다. 플랫폼 판정을 넓히면 모든 서비스가 503으로 답하는 조건이 바뀐다
  expect(isRedisUnavailable(new RedisClientTimeout())).toBe(false);
});

/** 루트 공시 Lua의 흉내: 비어 있을 때만 쓰고 남은 값을 돌려준다. 부를 때마다 저장소 시각이 1초 흐른다 */
function rootCell(lost: (call: number) => boolean, writes = true, error: () => Error = () => new RedisDeadlineError(500)) {
  const state = { root: null as string | null, at: 0, calls: 0, deadlines: [] as (number | undefined)[] };
  const store = over(async (_s, k, args, o) => {
    expect(k).toEqual([keys.batchDone(E)]);
    state.calls += 1;
    state.deadlines.push(o?.deadlineMs);
    if (writes && state.root === null) Object.assign(state, { root: args[1]!, at: 1_794_000_000_000 + state.calls * 1_000 });
    if (lost(state.calls)) throw error();
    return [state.root, String(state.at)];
  });
  return { state, store };
}

test('Q-T6 루트 공시의 답을 잃어도 먼저 쓴 값과 시각을 돌려받는다', async () => {
  const root = 'ab'.repeat(32);
  const { state, store } = rootCell((n) => n === 1);
  // 시각은 첫 호출이 쓴 것이다. 다시 부른 때의 시각으로 바뀌면 공시가 늦은 것으로 잘못 멈춘다
  expect(await store.markRoot(E, 'lobby', root, 1)).toEqual({ root, atMs: 1_794_000_001_000 });
  expect(state.calls).toBe(2);
  expect(state.deadlines).toEqual([500, 500]);
});

test('Q-T6 루트 공시는 세 번까지만 부르고 그래도 안 되면 던진다', async () => {
  const twice = rootCell((n) => n <= 2);
  expect(await twice.store.markRoot(E, 1, 'cd'.repeat(32), 1)).toEqual({ root: 'cd'.repeat(32), atMs: 1_794_000_001_000 });
  expect(twice.state.calls).toBe(3);
  const dead = rootCell(() => true, false);
  await expect(dead.store.markRoot(E, 1, 'cd'.repeat(32), 1)).rejects.toBeInstanceOf(RedisDeadlineError);
  expect(dead.state.calls).toBe(3);
});

test('Q-T6 메모리 저장소도 같은 모양으로 주고 참가자 읽기 횟수에 함께 센다', async () => {
  const store = new MemoryBatchStore({ now: () => 0 });
  const members = ['a', 'b', 'c'].map(hash);
  store.setForTest(E, { startsAtMs: 1, members, closed: { first: 1, size: 3, gen: 1 }, group: 'lobby' });
  const read = await store.memberBytes(E, 'lobby');
  expect(hashesOf(read.packed)).toEqual(sortHashes(members));
  expect(read.size).toBe(3);
  expect(await store.memberBytes('evt-none', 'lobby')).toEqual({ packed: new Uint8Array(0), size: 0 });
  expect(store.membersCallsForTest()).toBe(2);
  await store.members(E, 'lobby');
  expect(store.membersCallsForTest()).toBe(3);
  // 크기는 겹침을 뺀 참가자 수다. 닫힌 크기(3)가 아니다(SADD를 잃은 회차)
  store.setForTest(E, { startsAtMs: 1, members: [members[0]!, members[1]!, members[0]!], closed: { first: 1, size: 3, gen: 1 }, group: 'lobby' });
  expect((await store.memberBytes(E, 'lobby')).size).toBe(2);
});

test('Q-T6 읽기와 공시를 다시 부를 때 쉬지 않는다', async () => {
  // 한 쪽이 늦어도 드는 시간은 마감뿐이다(0.5초 × 세 번, ADR-0459). 시계를 멈춰 두고 타이머 없이 끝나는지 본다
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const settles = async <T>(p: Promise<T>): Promise<T> => {
    const state: { done: boolean } = { done: false };
    const watched = p.finally(() => (state.done = true));
    for (let i = 0; i < 100 && !state.done; i++) await new Promise<void>((r) => setImmediate(r));
    expect(state.done, '멈춘 시계에서 끝나지 않았다(다시 부르기 사이에 쉰다)').toBe(true);
    return watched;
  };
  let late = 2;
  const read = over(async () => {
    if (late-- > 0) throw new RedisDeadlineError(500);
    return page('0', [hash('a')], 1);
  });
  expect((await settles(read.memberBytes(E, 'lobby'))).size).toBe(1);
  const cell = rootCell((n) => n <= 2);
  expect((await settles(cell.store.markRoot(E, 'lobby', 'ab'.repeat(32), 1))).root).toBe('ab'.repeat(32));
  expect(cell.state.calls).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
  expect(slept).toEqual([]);
});
