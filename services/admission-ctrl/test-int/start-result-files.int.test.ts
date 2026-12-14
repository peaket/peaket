// admission-ctrl 시작 함수(src/start.ts)가 고른 결과 파일 저장소를 게시가 실제로 쓰는지 본다
// (docs/features/queue-admission.md Q-T72 ①⑤, §2 '결과 파일', ADR-0456 결정 9, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.3).
// 실제 Valkey와 흉내 S3. 환경 값에는 버킷만 있고 폴더는 없다. 시작 파일이 고른 것을 버리고 폴더에 쓰면 흉내 S3가 비어 여기서 갈린다(시험 리뷰 RV-06).
import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createHotRedis, type HotRedis } from '@peaket/platform';
import { commitment, drandRoundAfter, TestSeedSealer } from '@peaket/shuffle';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';
import { keys } from '../src/modules/batch/adapters/redis-batch-store.js';
import { start, type StartedService } from '../src/start.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const RANDOMNESS = Buffer.alloc(32, 5).toString('base64');
const DAY = 86_400_000;

let valkey: ValkeyContainer;
let redis: HotRedis;
let s3: FakeS3;
let svc: StartedService | undefined;

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
}, 180_000);
beforeEach(async () => {
  s3 = await FakeS3.start();
});
afterEach(async () => {
  await svc?.close();
  svc = undefined;
  await s3?.close();
});
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
  vi.unstubAllEnvs();
});

/** 시작은 시험 안에서 한다(준비 단계에서 던지면 시험이 실패가 아니라 건너뜀으로 세어진다) */
const startWithBucket = (): Promise<StartedService> =>
  start({
    env: {
      PEAKET_ENV: 'ci',
      HOSTNAME: 'admission-hot012',
      PEAKET_QUEUE_REDIS_URL: valkey.url,
      PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files',
      PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url,
      PEAKET_TEST_BATCH_RANDOMNESS: RANDOMNESS,
      PORT: '0',
      PEAKET_MANAGEMENT_PORT: '0',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PEAKET_LOG_LEVEL: 'fatal',
    },
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
const cmd = (key: string, args: string[]) => redis.command(args, { key });

/** 닫힌 로비가 있는 회차를 두고 리더가 게시할 때까지 기다린다 */
async function publishLobby(): Promise<{ eventId: string; members: string[] }> {
  const eventId = randomUUID();
  const members = ['s1', 's2', 's3', 's4'].map((m) => createHash('sha256').update(m).digest('hex'));
  const seed = createHash('sha256').update(eventId).digest();
  const sealed = await TestSeedSealer.fromEnv({ PEAKET_ENV: 'ci', PEAKET_TEST_BATCH_RANDOMNESS: RANDOMNESS }).seal(eventId, 'lobby', seed);
  // 막 오픈한 회차(test-int/batch-store.int.test.ts와 같은 꼴). 리더가 보는 회차 목록에는 마지막에 넣어, 덜 쓴 회차를 리더가 먼저 보지 않게 한다
  const opensAt = Date.now() - 1_000;
  const startsAt = Date.now() + 3 * DAY;
  await cmd(keys.cfg(eventId), ['HSET', keys.cfg(eventId), 'opensAtMs', String(opensAt), 'startsAtMs', String(startsAt), 'lobbyShuffle', '1', 'openBatch', '0', 'rev', '1']);
  await cmd(keys.lobbyMembers(eventId), ['SADD', keys.lobbyMembers(eventId), ...members]);
  await cmd(keys.batchDone(eventId), ['HSET', keys.batchDone(eventId), 'lobby', '1:4:1']);
  await cmd(keys.shuffle(eventId), ['HSET', keys.shuffle(eventId), 'commit:lobby', commitment(eventId, seed).toString('hex'), 'round:lobby', String(drandRoundAfter(opensAt)), 'sealed:lobby', sealed, 'at:lobby', '0']);
  await cmd('q:{admission}:events', ['ZADD', 'q:{admission}:events', String(startsAt), eventId]);

  // 게시 표시는 파일을 모두 쓴 뒤에만 생긴다
  await expect.poll(async () => (await cmd(keys.batchDone(eventId), ['HGET', keys.batchDone(eventId), 'pub:lobby'])) ?? null, { timeout: 60_000, interval: 200 }).not.toBeNull();
  return { eventId, members };
}

test('Q-T72 ①⑤ 버킷만 있는 시작 함수의 리더가 닫힌 로비를 게시하면 결과 파일 4,096개가 그 버킷에 생기고 대기열 Redis의 번호와 같다', async () => {
  svc = await startWithBucket();
  const { eventId, members } = await publishLobby();
  const prefix = `queue/fallback/v1/queues/${eventId}/shuffle-results/`;
  const mine = [...s3.objects.values()].filter((o) => o.key.startsWith(prefix));
  expect(mine).toHaveLength(4_096);
  expect(new Set(mine.map((o) => o.bucket))).toEqual(new Set(['peaket-queue-files']));
  const all = Object.assign({}, ...mine.map((o) => JSON.parse(o.body) as Record<string, number>)) as Record<string, number>;
  expect(Object.keys(all).sort()).toEqual([...members].sort());
  for (const m of members) expect(String(await cmd(keys.lobbyResult(m), ['GET', keys.lobbyResult(m)]))).toBe(`${all[m]}:1`);
}, 120_000);

test('Q-T72 ⑤ 종료하면 S3 연결이 남지 않는다', async () => {
  svc = await startWithBucket();
  await publishLobby();
  // 쉬는 연결이 실제로 남아 있어야 닫는 것을 볼 수 있다
  expect(await s3.connections()).toBeGreaterThanOrEqual(1);
  await svc.close();
  await expect.poll(() => s3.connections(), { timeout: 2_000, interval: 50 }).toBe(0);
}, 120_000);
