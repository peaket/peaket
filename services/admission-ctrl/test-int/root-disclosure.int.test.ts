// 로비 루트 공시를 실제 Valkey 8.1로 끝에서 끝까지(ADR-0459 결정 2~5, docs/features/queue-admission.md §2 '루트를 공시할 시간', Q-T6).
// - 이어 읽기 Lua가 한 명씩 읽은 참가자와 같은 목록을 주는지(작은 집합·큰 집합의 저장 모양 둘 다)
// - 시작 파일(src/start.ts)이 리더·게시·저장소·작업 스레드·로그·지표를 잇고, 로비 5천 명이 라운드 전에 루트를 공시하고 결과를 내는지
// 걸린 시간은 합격 조건이 아니다(함께 쓰는 CI 서버에서 흔들린다). 재는 것은 loadtest/micro/shuffle-root.mjs와 MSR-040 T2다.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { combinedKey, commitment, merkleRoot, shuffle, sortHashes, sortPacked, TestSeedSealer, unpackHashes } from '@peaket/shuffle';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { keys, RedisBatchStore } from '../src/modules/batch/adapters/redis-batch-store.js';
import { start, type StartedService } from '../src/start.js';
import { RedisEventSchedules } from '../../queue-svc/src/modules/entry/adapters/redis-event-schedules.js';
import { controlPortOutsideEphemeralRange, until } from '../../queue-svc/test-int/control-client.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

/** 참이면 작업 스레드가 실리자마자 던진다(스레드 파일 누락·메모리 부족 흉내). 거짓이면 진짜 스레드 그대로다 */
const threads = vi.hoisted(() => ({ broken: false }));
vi.mock(import('node:worker_threads'), async (importOriginal) => {
  const real = await importOriginal();
  class MaybeBrokenWorker extends real.Worker {
    constructor(filename: string | URL, options?: ConstructorParameters<typeof real.Worker>[1]) {
      super(threads.broken ? new URL('data:text/javascript,throw new Error("thread-boom")') : filename, options);
    }
  }
  return { ...real, Worker: MaybeBrokenWorker, default: { ...real.default, Worker: MaybeBrokenWorker } };
});

const RANDOMNESS = Buffer.alloc(32, 5).toString('base64');
/** drand quicknet의 공개 값(docs/features/queue-admission.md §2, ADR-0231 결정 7) */
const GENESIS_MS = 1_692_803_367_000;
const PERIOD_MS = 3_000;
const DAY = 24 * 3600_000;

let valkey: ValkeyContainer;
let redis: HotRedis;
let resultDir: string;
let svc: StartedService | undefined;
/** 시작 파일이 쓴 로그 줄 */
const lines: Record<string, unknown>[] = [];
const disclosedLogs = (eventId: string) => lines.filter((l) => l.eventId === eventId && JSON.stringify(l).includes('shuffle_root_disclosed'));

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  resultDir = await mkdtemp(join(tmpdir(), 'peaket-root-'));
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await redis?.close();
  valkey?.stop();
  if (resultDir) await rm(resultDir, { recursive: true, force: true });
});

// 시작 파일이 같은 프로세스에서 결과 파일 4,096개를 동기로 쓰는 동안 이 시험의 Redis 답도 밀린다. 바쁜 PC에서 수십 초라 마감을 넉넉히 준다(합격 조건이 아니다)
const cmd = (key: string, args: string[]) => redis.command(args, { key, deadlineMs: 120_000 });
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
async function addMembers(eventId: string, members: readonly string[]): Promise<void> {
  const k = keys.lobbyMembers(eventId);
  for (let i = 0; i < members.length; i += 500) await cmd(k, ['SADD', k, ...members.slice(i, i + 500)]);
}

test('Q-T6 이어 읽은 참가자는 한 명씩 읽은 참가자와 같다', async () => {
  const store = new RedisBatchStore(redis);
  // 128명까지는 작은 집합 모양(listpack), 그보다 많으면 해시 표다
  for (const n of [1, 128, 5_000]) {
    const e = `evt-bytes-${n}-${Date.now()}`;
    const members = Array.from({ length: n }, (_, i) => hash(`${e}-${i}`));
    await addMembers(e, members);
    const read = await store.memberBytes(e, 'lobby');
    expect(read.size, `${n}명의 집합 크기`).toBe(Number(await cmd(keys.lobbyMembers(e), ['SCARD', keys.lobbyMembers(e)])));
    expect(read.size).toBe(n);
    const packed = sortPacked(read.packed);
    expect(unpackHashes(packed), `${n}명`).toEqual(sortHashes(members));
    expect(unpackHashes(packed), `${n}명`).toEqual(sortHashes(await store.members(e, 'lobby')));
    // 길이가 다른 값이 하나라도 있으면 전체를 거절한다
    await cmd(keys.lobbyMembers(e), ['SADD', keys.lobbyMembers(e), 'ab'.repeat(31)]);
    await expect(store.memberBytes(e, 'lobby'), `${n}명 + 62자`).rejects.toThrow('MEMBERHASH');
  }
  const none = await store.memberBytes(`evt-none-${Date.now()}`, 'lobby');
  expect([none.packed.byteLength, none.size]).toEqual([0, 0]);
}, 120_000);

test('Q-T6 루트 공시는 다시 불러도 먼저 쓴 값과 저장소 시각을 지킨다', async () => {
  const store = new RedisBatchStore(redis);
  const e = `evt-mark-${Date.now()}`;
  const first = await store.markRoot(e, 'lobby', 'ab'.repeat(32), Date.now() + DAY);
  expect(first.root).toBe('ab'.repeat(32));
  expect(await store.markRoot(e, 'lobby', 'cd'.repeat(32), Date.now() + DAY)).toEqual(first);
  expect(await store.earlyRootOf(e, 'lobby')).toEqual(first);
});

/** 공시 기록을 쓰고 로비를 여는 일정을 넣는다. 게시는 떠 있는 시작 파일의 리더가 한다 */
async function openLobby(e: string, members: readonly string[]): Promise<{ seed: Buffer; opensAtMs: number; roundAtMs: number }> {
  await addMembers(e, members);
  // 라운드 경계 1ms 뒤에 오픈하면 다음다음 라운드까지 5,999ms다. 느린 실행기에서도 판정이 시간에 흔들리지 않게 가장 긴 여유를 준다
  const round = Math.ceil((Date.now() + 2_000 - GENESIS_MS) / PERIOD_MS) + 3;
  const roundAtMs = GENESIS_MS + (round - 1) * PERIOD_MS;
  const opensAtMs = roundAtMs - 5_999;
  const startsAtMs = opensAtMs + 8 * DAY;
  const seed = Buffer.alloc(32, 3);
  const sealer = TestSeedSealer.fromEnv({ PEAKET_ENV: 'ci', PEAKET_TEST_BATCH_RANDOMNESS: RANDOMNESS });
  await cmd(keys.shuffle(e), ['HSET', keys.shuffle(e), 'commit:lobby', commitment(e, seed).toString('hex'), 'round:lobby', String(round), 'sealed:lobby', await sealer.seal(e, 'lobby', seed), 'at:lobby', String(opensAtMs - 600_000)]);
  await cmd(keys.cfg(e), ['HSET', keys.cfg(e), 'opensAtMs', String(opensAtMs), 'startsAtMs', String(startsAtMs), 'lobbyShuffle', '1', 'openBatch', '0', 'rev', '1']);
  // queue-svc가 일정을 읽으며 세대 키와 진행 중인 회차 목록을 쓴다
  expect(await new RedisEventSchedules(redis, systemClock).get(e)).not.toBeNull();
  return { seed, opensAtMs, roundAtMs };
}

test('Q-T6 로비 5천 명이 라운드 전에 루트를 공시하고 결과를 낸다', async () => {
  let rest = '';
  const logDestination = new Writable({
    write: (chunk, _enc, cb) => {
      const parts = (rest + String(chunk)).split('\n');
      rest = parts.pop()!;
      for (const l of parts) if (l.startsWith('{')) lines.push(JSON.parse(l) as Record<string, unknown>);
      cb();
    },
  });
  const managementPort = await controlPortOutsideEphemeralRange();
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_POD: 'admission-root',
      PEAKET_QUEUE_REDIS_URL: valkey.url,
      PEAKET_BATCH_RESULT_DIR: resultDir,
      PEAKET_TEST_BATCH_RANDOMNESS: RANDOMNESS,
      PORT: '0',
      PEAKET_MANAGEMENT_PORT: String(managementPort),
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PEAKET_LOG_LEVEL: 'info',
    },
    logDestination,
  });

  const e = `evt-lobby-${Date.now()}`;
  const members = Array.from({ length: 5_000 }, (_, i) => hash(`${e}-${i}`));
  const { seed, opensAtMs, roundAtMs } = await openLobby(e, members);

  const done = keys.batchDone(e);
  await until(async () => cmd(done, ['HGET', done, 'pub:lobby']), (v) => v !== null, '로비 게시', { timeoutMs: 240_000, intervalMs: 100 });
  const [root, rootAt, marker] = ((await cmd(done, ['HMGET', done, 'root:lobby', 'rootAt:lobby', 'lobby'])) as unknown[]).map(String) as [string, string, string];
  expect(Number(rootAt)).toBeGreaterThanOrEqual(opensAtMs);
  expect(Number(rootAt)).toBeLessThanOrEqual(roundAtMs);
  expect(await cmd(keys.shuffle(e), ['HGET', keys.shuffle(e), 'stop:lobby'])).toBeNull();

  // 게시한 결과 파일로 누구나 다시 센다: 파일의 해시 전부가 잎이고, 공시한 시드·비콘으로 섞은 순서가 번호 순서다
  const dir = join(resultDir, e, 'shuffle-results');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  expect(files).toHaveLength(4_096);
  const entries = files.flatMap((f) => Object.entries(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, number>));
  const sorted = sortHashes(entries.map(([h]) => h));
  expect(sorted).toEqual(sortHashes(members));
  const leafRoot = merkleRoot(sorted.map((h) => Buffer.from(h, 'hex')));
  expect(root).toBe(leafRoot.toString('hex'));
  const beacon = String(await cmd(keys.shuffle(e), ['HGET', keys.shuffle(e), 'beacon:lobby']));
  const order = shuffle(sorted, combinedKey(seed, Buffer.from(beacon, 'hex'), leafRoot, e));
  expect(entries.sort((a, b) => a[1] - b[1]).map(([h]) => h)).toEqual(order);
  expect(marker).toBe('1:5000:1');
  expect(entries.map(([, n]) => n)).toEqual(Array.from({ length: 5_000 }, (_, i) => i + 1));

  // 공시 로그 한 줄과 지표 하나(회차를 라벨로 달지 않는다)
  const logged = disclosedLogs(e);
  expect(logged).toHaveLength(1);
  expect(logged[0]).toMatchObject({ level: 'info', eventId: e, group: 'lobby', members: 5_000, sinceFixMs: Number(rootAt) - opensAtMs, leadMs: roundAtMs - Number(rootAt) });
  for (const k of ['readMs', 'sortMs', 'rootMs']) expect(Number.isFinite(logged[0]![k]), k).toBe(true);
  expect(logged[0]!.threads, '작업 스레드로 셌다').toBe(1);
  expect(logged[0]!.fallback).toBeUndefined();
  const metrics = await (await fetch(`http://127.0.0.1:${managementPort}/metrics`)).text();
  expect(metrics).toMatch(/^queue_shuffle_root_disclose_seconds_count 1$/m);
  // 밀리초가 아니라 초로 넣는다
  const sum = Number(/^queue_shuffle_root_disclose_seconds_sum (\S+)$/m.exec(metrics)?.[1]);
  expect(sum).toBeCloseTo((Number(rootAt) - opensAtMs) / 1_000, 6);
}, 360_000);

test('Q-T6 작업 스레드가 죽어 주 스레드로 물러나면 까닭을 경고로 남긴다', async () => {
  // 앞 시험이 띄운 시작 파일을 그대로 쓴다. 조용히 물러나면 모든 회차가 주 스레드로 세어 이벤트 루프를 막는데 까닭이 어디에도 없다
  expect(svc, '앞 시험이 시작 파일을 띄웠다').toBeDefined();
  threads.broken = true;
  try {
    const e = `evt-broken-${Date.now()}`;
    const members = Array.from({ length: 4_096 }, (_, i) => hash(`${e}-${i}`));
    await openLobby(e, members);
    const done = keys.batchDone(e);
    const root = await until(async () => cmd(done, ['HGET', done, 'root:lobby']), (v) => v !== null, '루트 공시', { timeoutMs: 120_000, intervalMs: 100 });
    // 루트는 주 스레드가 세어도 같다
    expect(String(root)).toBe(merkleRoot(sortHashes(members).map((h) => Buffer.from(h, 'hex'))).toString('hex'));
    const logged = await until(async () => disclosedLogs(e), (l) => l.length > 0, '공시 로그', { timeoutMs: 30_000, intervalMs: 50 });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'warn', group: 'lobby', members: 4_096, threads: 0, fallback: 'exit' });
    expect(JSON.stringify(logged[0])).toContain('thread-boom');
  } finally {
    threads.broken = false;
  }
}, 240_000);
