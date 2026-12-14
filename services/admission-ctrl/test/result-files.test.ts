// 결과 파일을 객체 저장소 포트에 쓰는 어댑터(BUILD_ORDER HOT-050, ADR-0232 결정 1·12, ADR-0058 결정 5): 키는 요청 경로와 같고, 머리는 파일 캐시 규칙을 따른다
import { createHash } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { drandRoundAfter } from '@peaket/shuffle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';
import { MemoryBatchStore, MemoryResultObjects, MemoryShuffleRecords } from '../src/modules/batch/adapters/memory-batch-store.js';
import { MAX_CONCURRENT_PUTS, ObjectStoreResultFiles, RESULT_CACHE_CONTROL } from '../src/modules/batch/adapters/object-store-result-files.js';
import { TestRandomness } from '../src/modules/batch/adapters/test-randomness.js';
import { PublishBatchResults } from '../src/modules/batch/application/publish-batch-results.js';
import * as batch from '../src/modules/batch/index.js';

const file = (n: number): Record<string, number> => ({ ['a'.repeat(64)]: n });
const three = (i: number) => i.toString(16).padStart(3, '0');

describe('객체 저장소 결과 파일', () => {
  test('[ASVS v5.0.0-3.2.1] FR-038 로비·묶음 파일을 요청 경로와 같은 키에 JSON 머리와 공개 캐시로 쓴다', async () => {
    const objects = new MemoryResultObjects();
    const files = new ObjectStoreResultFiles(objects);
    await files.write('e1', 'lobby', new Map([['abc', file(7)]]));
    await files.write('e1', 1, new Map([['abc', file(9)]]));
    const lobby = objects.get('queue/fallback/v1/queues/e1/shuffle-results/abc.json');
    expect(lobby).toMatchObject({ contentType: 'application/json; charset=utf-8', cacheControl: RESULT_CACHE_CONTROL });
    expect(JSON.parse(lobby!.body)).toEqual(file(7));
    expect(JSON.parse(objects.get('queue/fallback/v1/queues/e1/batch-results/abc.json')!.body)).toEqual(file(9));
    expect(RESULT_CACHE_CONTROL).toBe('public, max-age=60');
  });

  test('FR-038 동시 쓰기는 상한을 넘지 않고 파일을 모두 쓴다', async () => {
    const objects = new MemoryResultObjects({ delayMs: 1 });
    const files = new ObjectStoreResultFiles(objects);
    const many = new Map(Array.from({ length: 300 }, (_, i) => [three(i), file(i + 1)] as const));
    await files.write('e1', 'lobby', many);
    expect(objects.size()).toBe(300);
    expect(objects.maxInFlight()).toBeLessThanOrEqual(MAX_CONCURRENT_PUTS);
    expect(MAX_CONCURRENT_PUTS).toBe(64);
  });

  test('[ASVS v5.0.0-16.5.2] 파일 하나를 쓰지 못하면 던져 게시 표시를 쓰지 않게 한다', async () => {
    const objects = new MemoryResultObjects({ failKey: 'queue/fallback/v1/queues/e1/shuffle-results/abc.json' });
    await expect(new ObjectStoreResultFiles(objects).write('e1', 'lobby', new Map([['abc', file(1)]]))).rejects.toThrow();
  });

  test('[ASVS v5.0.0-16.5.2] PUT 하나가 실패하면 새 PUT을 시작하지 않고, 진행 중인 PUT이 끝난 뒤 던져 재시도와 겹치지 않는다', async () => {
    const started: string[] = [];
    let inFlight = 0;
    const files = new ObjectStoreResultFiles({
      put: async (i) => {
        started.push(i.key);
        inFlight += 1;
        await new Promise((r) => setTimeout(r, 2));
        inFlight -= 1;
        if (i.key.endsWith('/000.json')) throw new Error('S3 503');
      },
    });
    const many = new Map(Array.from({ length: 300 }, (_, i) => [three(i), file(i + 1)] as const));
    await expect(files.write('e1', 'lobby', many)).rejects.toThrow('S3 503');
    expect(inFlight).toBe(0);
    expect(started.length).toBeLessThanOrEqual(MAX_CONCURRENT_PUTS);
  });

  test('회차 ID·앞자리 모양이 틀리면 키를 만들지 않는다', async () => {
    const objects = new MemoryResultObjects();
    const files = new ObjectStoreResultFiles(objects);
    await expect(files.write('../x', 'lobby', new Map([['abc', file(1)]]))).rejects.toThrow();
    await expect(files.write('e1', 'lobby', new Map([['ABCD', file(1)]]))).rejects.toThrow();
    expect(objects.size()).toBe(0);
  });
});

describe('실제 어댑터로 게시한다(HOT-012, ADR-0456 결정 9)', () => {
  let s3: FakeS3;
  beforeEach(async () => {
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    s3 = await FakeS3.start();
  });
  afterEach(async () => {
    await s3.close();
    vi.unstubAllEnvs();
  });

  function publisher() {
    const make = (batch as unknown as { resultFilesFromEnv?: (env: Record<string, string | undefined>, warn: (message: string) => void) => batch.ResultFiles }).resultFilesFromEnv;
    if (!make) throw new Error('구현 없음: src/modules/batch/index.ts가 resultFilesFromEnv를 내놓지 않는다');
    const files = make({ PEAKET_ENV: 'ci', PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files', PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url }, () => undefined);
    const clock = fakeClock({ now: Date.parse('2026-11-03T03:00:05Z') });
    const opensAtMs = clock.now() - 3_000;
    const store = new MemoryBatchStore(clock);
    const members = ['a', 'b', 'c', 'd', 'e'].map((s) => createHash('sha256').update(s).digest('hex'));
    store.setForTest('evt-hot012', { startsAtMs: Date.parse('2026-11-10T11:00:00Z'), opensAtMs, members, closed: { first: 11, size: 5, gen: 1 } });
    const records = new MemoryShuffleRecords();
    records.setForTest('evt-hot012', 1, { commit: '00'.repeat(32), round: drandRoundAfter(opensAtMs + 2_000), sealed: 'x', atMs: 0 });
    const randomness = new TestRandomness(Buffer.alloc(32, 9));
    return { store, members, publish: new PublishBatchResults(store, records, randomness, randomness, files, clock) };
  }

  test('[ASVS v5.0.0-16.5.2] Q-T72 ④ 파일 하나가 끝내 실패하면 게시 표시를 쓰지 않고, 풀린 뒤 다시 부르면 4,096개를 모두 쓰고 게시한다', async () => {
    const { store, members, publish } = publisher();
    const key = 'queue/fallback/v1/queues/evt-hot012/batch-results/0ff.json';
    s3.answer = (p) => (p.key === key ? { status: 503, code: 'SlowDown' } : undefined);
    // 보려는 실패는 정한 파일의 503 하나다. 흉내 서버가 늦게 받은 연결의 PUT이 먼저 마감에 걸리지 않게 한다
    s3.holdUntilConnected(MAX_CONCURRENT_PUTS);
    await expect(publish.run({ eventId: 'evt-hot012' })).rejects.toThrow();
    expect(store.publishedForTest('evt-hot012')).toBeNull();
    // 결과 파일은 3번 [가정]까지 시도한다
    expect(s3.puts.filter((p) => p.key === key)).toHaveLength(3);
    s3.answer = () => undefined;
    expect(await publish.run({ eventId: 'evt-hot012' })).toMatchObject({ status: 'PUBLISHED', count: 5 });
    expect(store.publishedForTest('evt-hot012')).not.toBeNull();
    expect(s3.objects.size).toBe(4_096);
    const all = Object.assign({}, ...[...s3.objects.values()].map((o) => JSON.parse(o.body) as Record<string, number>)) as Record<string, number>;
    expect(Object.keys(all).sort()).toEqual([...members].sort());
    for (const h of members) expect(String(all[h])).toBe(store.resultOf(h)!.value.split(':')[0]);
    // 머리와 키는 파일마다 같다
    for (const o of s3.objects.values()) expect(o.headers['cache-control']).toBe('public, max-age=60');
    // 속도를 보는 시험이 아니다. 4,096개 쓰기는 CPU 몫에 비례해 느려져 바쁜 러너에서 1분을 넘길 수 있다
  }, 180_000);

  // real-time: 소켓이 답하지 않는 마감은 실제 시계로만 잴 수 있다 HOT-012
  test('[ASVS v5.0.0-16.5.2] Q-T72 ②④ PUT 하나가 답하지 않으면 5초 [가정]에 실패로 끝나 게시가 매달리지 않고, 게시 표시도 없다', async () => {
    const { store, publish } = publisher();
    const key = 'queue/fallback/v1/queues/evt-hot012/batch-results/001.json';
    let sentAt = 0;
    s3.answer = (p) => {
      if (p.key !== key) return undefined;
      sentAt = performance.now();
      return 'hang';
    };
    s3.holdUntilConnected(MAX_CONCURRENT_PUTS);
    const startedAt = performance.now();
    await expect(publish.run({ eventId: 'evt-hot012' })).rejects.toThrow();
    const endedAt = performance.now();
    // 사본의 2초 마감을 잘못 쓰거나 시도마다 마감을 새로 세면 여기서 갈린다(나머지 파일이 다 나가는 시간이 있어 위쪽은 넉넉하다).
    // 마감은 보내기 전부터 세므로 아래쪽은 게시를 부른 때부터 잰다. 서버가 받은 때부터 재면 바쁜 러너에서 그만큼 짧게 나온다
    expect(endedAt - startedAt).toBeGreaterThan(4_500);
    expect(sentAt).toBeGreaterThan(0);
    expect(endedAt - sentAt).toBeLessThan(9_500);
    expect(s3.puts.filter((p) => p.key === key)).toHaveLength(1);
    expect(store.publishedForTest('evt-hot012')).toBeNull();
  }, 60_000);

  test('Q-T72 ② 동시 쓰기 64개 [가정]가 소켓을 기다리지 않는다: 답을 잡아 두면 PUT 64개가 함께 나와 있다', async () => {
    const { publish } = publisher();
    s3.answer = () => 'hang';
    const run = expect(publish.run({ eventId: 'evt-hot012' })).rejects.toThrow();
    await vi.waitFor(() => expect(s3.puts).toHaveLength(64), { timeout: 4_000, interval: 20 });
    await run;
    expect(s3.puts).toHaveLength(64);
  }, 30_000);
});
