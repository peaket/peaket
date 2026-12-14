// queue-svc 시작 함수(src/start.ts)가 엣지 쓰기 어댑터와 대기 상태 파일 사본을 실제로 잇는지 본다
// (docs/features/queue-admission.md Q-T71 ⑦·Q-T72 ②③⑦, ADR-0456 결정 2·9, docs/observability.md §5 '엣지 매진 표시 신호', 계획 docs/review/plans/HOT-012-edge-adapters.md §2.2).
// 실제 Kafka·Valkey, 흉내 Lambda(실제 함수 코드)·저장소·S3. 시험 조립은 edge를 넘기지 않는 시작 파일을 잡지 못한다(BAT-195).
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { Writable } from 'node:stream';
import { CONTROL_TOPICS, createHotRedis, type HotRedis } from '@peaket/platform';
import { createKafkaProducer, type KafkaProducer } from '@peaket/platform/stream-worker';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { loadHandler } from '../../edge-flag-writer/test/contract.js';
import { FakeKvs } from '../../edge-flag-writer/test/fake-kvs.js';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';
import { QUEUE_TOPICS } from '../src/consumers/index.js';
import { keys } from '../src/modules/entry/adapters/redis-entry-store.js';
import type { EventSchedule } from '../src/modules/entry/domain/queue.js';
import { SEATS_TOPIC } from '../src/modules/sale/index.js';
import { start, type StartedService } from '../src/start.js';
import { FakeLambda, FUNCTION_ARN } from '../test/fake-lambda.js';
import { saleEvent } from '../test/sale-state-cases.js';
import { newEvent, openSchedule } from '../test/support.js';
import { type KafkaContainer, startKafka, until } from './kafka.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let kafka: KafkaContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let producer: KafkaProducer;
const open: (() => void | Promise<void>)[] = [];

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

const admissionKey = { ...(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'it-hot012' };

async function boot(extra: Record<string, string>) {
  const appPort = await freePort();
  const managementPort = await freePort();
  const lines: string[] = [];
  const svc: StartedService = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_KAFKA_BROKERS: kafka.brokers.join(','),
      PEAKET_POD: `pod-${randomUUID().slice(0, 8)}`,
      PEAKET_QUEUE_REDIS_URL: valkey.url,
      PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
      PEAKET_ADMISSION_TOKEN_KEY: JSON.stringify(admissionKey),
      PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.peaket.example',
      PEAKET_GRPC_PORT: String(await freePort()),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PORT: String(appPort),
      PEAKET_MANAGEMENT_PORT: String(managementPort),
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PEAKET_LOG_LEVEL: 'warn',
      ...extra,
    },
    logDestination: new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) }),
    onFatal: () => {},
  });
  open.push(() => svc.close());
  const management = `http://127.0.0.1:${managementPort}`;
  await until(async () => (await fetch(`${management}/ready`)).status === 200, 'queue-svc 준비', 60_000, 100);
  return { app: `http://127.0.0.1:${appPort}`, metrics: async () => (await fetch(`${management}/metrics`)).text(), lines };
}
/** 회차 일정 사본(쓰는 쪽은 판매 승인이라 이 시험이 대신 넣는다, test-int/admission-store.int.test.ts와 같은 꼴) */
async function writeSchedule(eventId: string, s: EventSchedule): Promise<void> {
  const key = keys.cfg(eventId);
  await redis.command(['HSET', key, 'opensAtMs', String(s.opensAtMs), 'startsAtMs', String(s.startsAtMs), 'lobbyShuffle', s.lobbyShuffle ? '1' : '0', 'openBatch', s.openBatch ? '1' : '0', 'rev', '1'], { key });
}
/** 라벨 이름과 값 하나를 가진 계수의 값(없으면 null) */
function valueOf(text: string, name: string, label?: [string, string]): number | null {
  for (const l of text.split('\n')) {
    if (!l.startsWith(name) || !/^[{ ]/.test(l.slice(name.length))) continue;
    if (label && !l.includes(`${label[0]}="${label[1]}"`)) continue;
    return Number(l.slice(l.lastIndexOf(' ') + 1));
  }
  return null;
}

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  [kafka, valkey] = await Promise.all([startKafka(), startValkey()]);
  redis = await createHotRedis({ url: valkey.url });
  for (const t of QUEUE_TOPICS) await kafka.createTopic(t, 1);
  await kafka.createTopic(CONTROL_TOPICS.settings, 1);
  await kafka.createTopic(CONTROL_TOPICS.sessionsTerminated, 2);
  producer = createKafkaProducer({ brokers: kafka.brokers, clientId: 'it-hot012-producer', kind: 'default' });
  await producer.connect();
}, 180_000);
afterEach(async () => {
  while (open.length) await open.pop()!();
});
afterAll(async () => {
  await producer?.disconnect().catch(() => {});
  await redis?.close();
  kafka?.stop();
  valkey?.stop();
  vi.unstubAllEnvs();
});

const RESULTS = ['written', 'newer_stored', 'rejected', 'conflict', 'timeout', 'denied', 'throttled', 'bad_response', 'error'];

describe('queue-svc 시작 파일의 엣지 쓰기와 사본 조립', () => {
  test('Q-T71 ⑦ 함수 환경 값이 있으면 매진 사건이 함수를 거쳐 엣지 저장소에 남고, 아홉 결과가 0부터 세어져 written만 1이며, 저장소가 없다는 경고가 없다', async () => {
    const createHandler = await loadHandler();
    const kvs = await FakeKvs.start();
    open.push(() => kvs.close());
    const lambda = await FakeLambda.start(
      createHandler(
        { PEAKET_ENV: 'ci', PEAKET_EDGE_WRITER_SCOPE: 'sale', PEAKET_EDGE_WRITER_KVS_ARN: kvs.arn, PEAKET_EDGE_WRITER_KVS_ENDPOINT: kvs.url, AWS_REGION: 'ap-northeast-2' },
        { requestHandler: kvs.requestHandler, log: () => undefined },
      ),
    );
    open.push(() => lambda.close());
    const s = await boot({ PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, PEAKET_LAMBDA_ENDPOINT: lambda.url });
    const zero = await s.metrics();
    for (const r of RESULTS) expect(valueOf(zero, 'queue_edge_writer_calls_total', ['result', r]), r).toBe(0);

    const eventId = newEvent();
    const schedule = openSchedule(Date.now());
    await writeSchedule(eventId, schedule);
    await producer.send({ topic: SEATS_TOPIC, messages: [{ key: eventId, value: JSON.stringify(saleEvent(eventId, { status: 'SOLD_OUT', version: 3, available: 0 })) }] });
    await until(() => kvs.raw(`sale:${eventId}`) !== null, '엣지 저장소의 매진 표시', 60_000, 100);
    // 판매 종료는 공연 하루 전
    expect(kvs.json(`sale:${eventId}`)).toEqual({ soldOut: true, version: 3, expireAtMs: schedule.startsAtMs - 24 * 3_600_000 });
    await until(async () => valueOf(await s.metrics(), 'queue_edge_writer_calls_total', ['result', 'written']) === 1, 'written 1', 10_000);
    const text = await s.metrics();
    for (const r of RESULTS.slice(1)) expect(valueOf(text, 'queue_edge_writer_calls_total', ['result', r]), r).toBe(0);
    expect(s.lines.filter((l) => l.includes('엣지 매진 표시 저장소가 없어'))).toEqual([]);
  }, 180_000);

  test('Q-T71 ⑦ Q-T72 ⑤ 두 환경 값이 없으면 지금처럼 엣지와 사본 없이 돌고, 지표는 0으로 있으며 경고를 한 줄 남긴다', async () => {
    const s = await boot({});
    const text = await s.metrics();
    expect(valueOf(text, 'queue_state_mirror_failures_total')).toBe(0);
    for (const r of RESULTS) expect(valueOf(text, 'queue_edge_writer_calls_total', ['result', r]), r).toBe(0);
    expect(s.lines.filter((l) => l.includes('엣지 매진 표시 저장소가 없어'))).toHaveLength(1);
  }, 120_000);

  test('[ASVS v5.0.0-16.5.2] Q-T72 ③⑦ 시작 파일은 사본을 다시 시도하지 않게 잇는다: 503이면 PUT마다 한 번뿐이고 실패 지표가 그만큼 는다', async () => {
    const s3 = await FakeS3.start();
    open.push(() => s3.close());
    s3.answer = () => ({ status: 503, code: 'SlowDown' });
    const s = await boot({ PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files', PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url });
    const eventId = newEvent();
    await writeSchedule(eventId, openSchedule(Date.now()));
    expect((await fetch(`${s.app}/v1/queues/${eventId}/segment-states/0.json`)).status).toBe(200);
    const key = `queue/fallback/v1/queues/${eventId}/segment-states/0.json`;
    await until(() => s3.puts.filter((p) => p.key === key).length >= 3, '임박 구간 사본 PUT 세 번', 30_000, 50);
    // 매초 하나씩 새 본문이다. 다시 시도했다면 같은 본문이 두 번 온다
    const bodies = s3.puts.filter((p) => p.key === key).map((p) => (JSON.parse(p.body) as { generatedAtMs: number }).generatedAtMs);
    expect(new Set(bodies).size).toBe(bodies.length);
    await until(async () => (valueOf(await s.metrics(), 'queue_state_mirror_failures_total') ?? 0) >= 3, '사본 실패 지표', 10_000);
    s3.answer = () => undefined;
    await until(() => s3.objects.has(key), '풀린 뒤의 사본', 10_000, 50);
    expect(s3.objects.get(key)!.bucket).toBe('peaket-queue-files');
  }, 120_000);

  test('[ASVS v5.0.0-16.5.2] Q-T72 ② 시작 파일이 준 사본 마감은 2초 [가정]다: 답하지 않는 PUT이 2초 뒤 실패로 끝나고 그 다음 경계에 다시 쓴다', async () => {
    const s3 = await FakeS3.start();
    open.push(() => s3.close());
    const at: number[] = [];
    s3.answer = (p) => (p.key.endsWith('/segment-states/0.json') ? (at.push(performance.now()), 'hang') : undefined);
    const s = await boot({ PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files', PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url });
    const eventId = newEvent();
    await writeSchedule(eventId, openSchedule(Date.now()));
    await fetch(`${s.app}/v1/queues/${eventId}/segment-states/0.json`);
    await until(() => at.length >= 1, '첫 사본 PUT', 30_000, 20);
    await until(async () => (valueOf(await s.metrics(), 'queue_state_mirror_failures_total') ?? 0) >= 1, '사본 마감', 10_000, 50);
    const gaveUp = performance.now() - at[0]!;
    expect(gaveUp).toBeGreaterThan(1_900);
    // 앞 번이 끝나지 않으면 그 경계는 건너뛴다. 결과 파일의 5초 마감을 잘못 쓰면 여기서 갈린다
    expect(gaveUp).toBeLessThan(4_000);
    await until(() => at.length >= 2, '다음 사본 PUT', 10_000, 20);
    expect(at[1]! - at[0]!).toBeLessThan(4_500);
  }, 120_000);
});
