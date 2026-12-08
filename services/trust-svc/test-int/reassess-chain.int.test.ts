// Docker 통합: trust-reassess 작업자 → trust-svc 후보 소비 → queue-svc 격리까지 끝에서 끝까지(F-04-21-close, OPS-250-C ⑨, B-T12·ST-T5·ST-T6).
// 정본: docs/features/bot-defense.md §8·B-T12(상한 = 그 회차 발급 번호의 0.5%/10분 [가정], 도달하면 격리하지 않고 SEV3),
// docs/streaming.md §2.6·§5.5(후보 토픽·소비자), docs/observability.md §5 '재평가 후보 소비 신호'(trust_reassess_isolations_total{mode, result}).
// 계획: docs/review/plans/F-04-21-close.md §4.3 ⑨.
// 필요한 것: Docker 엔진, apache/kafka:3.9.2, valkey/valkey:8.1-alpine, clickhouse/clickhouse-server:24.12.
// 실행: pnpm exec turbo run build --filter=@peaket/trust-svc^... --filter=@peaket/queue-svc^... 뒤 pnpm --filter @peaket/trust-svc test:integration test-int/reassess-chain.int.test.ts
// (queue-svc 원본이 @peaket/shuffle을 쓰는데 trust-svc 의존이 아니라 dist가 있어야 한다. CI ci-node는 같은 잡에서 queue-svc^...를 먼저 빌드한다)
//
// 의존 선언 밖 상대 경로 가져오기(CLAUDE.md '큰 그림'): trust-reassess 원본(작업자·발행기·ClickHouse·이전기, 시험 ClickHouse 도우미)과
// queue-svc 원본(IsolateWaiting·RedisWaitingIsolation·isolateWaitingHandlers·대기 키)을 그대로 띄운다. 가짜는 없다
// (그림자·적용 모드 전환만 시험이 정한다. 실제 모드 설정 원천은 F-04-21-consume의 reassess-mode 시험이 본다).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { TrustVerdict } from '@peaket/contracts/asyncapi';
import { queueV1Queue } from '@peaket/contracts/proto';
import { createHotRedis, PlatformMetrics, systemClock, type HotRedis } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import { createKafkaProducer, type KafkaProducer } from '@peaket/platform/stream-worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { KafkaCandidatePublisher } from '../../trust-reassess/src/adapters/kafka-candidate-publisher.js';
import { ClickHouseHttp } from '../../trust-reassess/src/clickhouse.js';
import { migrateTrust } from '../../trust-reassess/src/migrate.js';
import { startTrustReassess } from '../../trust-reassess/src/worker.js';
import { startClickHouse, type ClickHouseContainer } from '../../trust-reassess/test-int/clickhouse.js';
import { keys as queueKeys } from '../../queue-svc/src/modules/entry/adapters/redis-entry-store.js';
import { IsolateWaiting } from '../../queue-svc/src/modules/reassess/application/isolate-waiting.js';
import { RedisWaitingIsolation } from '../../queue-svc/src/modules/reassess/adapters/redis-waiting-isolation.js';
import { isolateWaitingHandlers } from '../../queue-svc/src/modules/reassess/inbound/isolate-waiting.grpc.js';
import { AvroTelemetryRecorder } from '../src/modules/scoring/adapters/avro-telemetry-recorder.js';
import { PromReassessSignals } from '../src/modules/scoring/adapters/prom-reassess-signals.js';
import { RedisCandidateDedupe } from '../src/modules/scoring/adapters/redis-candidate-dedupe.js';
import { ConsumeTrustCandidate } from '../src/modules/scoring/application/consume-trust-candidate.js';
import { startTrustCandidateConsumer, trustCandidateSchemaSource } from '../src/modules/scoring/consumer/reassess-consumer.js';
import type { ReassessMode } from '../src/modules/scoring/domain/reassess-ports.js';
import { startGrpcServer } from '../src/grpc-server.js';
import { asyncapiTelemetry, telemetryEncoder } from '../test/avro-telemetry.js';
import { collectTopics, startKafka, until, type KafkaContainer, type TopicCollector } from './kafka.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BEHAVIOR = 'peaket.telemetry.BehaviorSignal';
const CANDIDATE = 'peaket.telemetry.TrustCandidate';
const BEHAVIOR_TOPIC = 'telemetry.behavior';
const CANDIDATES = 'telemetry.trust-candidates';
const VERDICTS = 'telemetry.trust-verdicts';
const ENV = 'ci';
const GROUP = `peaket.trust-svc.reassess.${ENV}`;
const WRITER_PASSWORD = 'It-Trust-Writer-Chain-1';
const FEATURES = { v: 1, windowMs: 60_000, pointerMoves: 12, pointerEntropy: 2.5, inputIntervalMeanMs: 120.123, inputIntervalStdMs: 33.5, scrollEvents: 3, scrollDistancePx: 100 };
/** 그 회차 발급 번호 400 → 상한 floor(400 × 0.5%) = 2(docs/features/bot-defense.md §8·B-T12 [가정]) */
const ISSUED = 400;
const CAP = 2;

let kafka: KafkaContainer;
let valkey: ValkeyContainer;
let ch: ClickHouseContainer;
let redis: HotRedis;
let producer: KafkaProducer;
let collector: TopicCollector;
let queueServer: { port: number; close(): Promise<void> };
let queueClient: grpc.Client;
let worker: { started: Promise<void>; stop(): Promise<void> } | undefined;
let consumer: { started: Promise<void>; stop(): Promise<void> } | undefined;
let mode: ReassessMode = 'SHADOW';
const metrics = new PlatformMetrics('trust-svc');
const behaviorEncoder = createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: BEHAVIOR_TOPIC, record: BEHAVIOR }] });

const sqlStatements = (sql: string): string[] =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

const signal = (o: Record<string, unknown>) => ({
  pid: 'pid-x',
  eventId: randomUUID(),
  journeyId: randomUUID(),
  screen: 'LOBBY',
  deviceRef: 'dev-x',
  refMissing: false,
  netClass: 'HOSTING',
  asn: 64500,
  features: { ...FEATURES },
  ts: new Date().toISOString(),
  eventKey: randomUUID(),
  ...o,
});

async function sendSignals(list: Record<string, unknown>[]): Promise<void> {
  await producer.send({ topic: BEHAVIOR_TOPIC, messages: list.map((m) => ({ key: String(m.pid), value: behaviorEncoder.encode(BEHAVIOR_TOPIC, BEHAVIOR, m) })) });
}

function queuePackage(): { QueueService: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition } } {
  const def = protoLoader.fromJSON(queueV1Queue as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: proto 로더의 반환 타입은 느슨해 시험 쪽 모양으로 읽는다(reassess-candidate.int.test.ts와 같은 꼴, F-04-21-close)
  return (grpc.loadPackageDefinition(def) as unknown as { peaket: { queue: { v1: { QueueService: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition } } } } }).peaket.queue.v1;
}

/** 후보 소비자가 실제로 읽기 시작할 때까지(읽지 못하는 준비 레코드가 커밋될 때까지) 기다린다(reassess-candidate.int.test.ts MQ-02와 같은 법) */
async function consumerReady(): Promise<void> {
  let sentAt = 0;
  await until(
    async () => {
      const committed = (await kafka.groupOffsets(GROUP, CANDIDATES)).get(0) ?? 0;
      if (committed >= 1 && committed === (await kafka.endOffsets(CANDIDATES)).get(0)) return true;
      if (Date.now() - sentAt >= 1_000) {
        sentAt = Date.now();
        await producer.send({ topic: CANDIDATES, messages: [{ key: 'it-ready', value: Buffer.from('it-ready') }] });
      }
      return false;
    },
    '후보 소비자 준비(준비 레코드 커밋)',
    60_000,
    250,
  );
}

const cmd = (key: string, args: string[]) => redis.command(args, { key, deadlineMs: 5_000 });
const numberHeld = (seq: number, ticket: string) => `${seq}:1:req-chain-1:jny-chain::${ticket}`;

/** 회차 E에 번호를 ISSUED개 발급하고, pid마다 대기 번호를 하나씩 쥔 상태로 둔다(queue-svc test/reassess-cases.ts와 같은 키) */
async function seedWaiting(eventId: string, pids: readonly string[]): Promise<void> {
  await cmd(queueKeys.seq(eventId), ['SET', queueKeys.seq(eventId), String(ISSUED)]);
  await cmd(queueKeys.serving(eventId), ['SET', queueKeys.serving(eventId), '0']);
  for (const [i, pid] of pids.entries()) {
    const ticket = (i + 1).toString(16).padStart(64, '0');
    await cmd(queueKeys.dup(pid, eventId), ['SET', queueKeys.dup(pid, eventId), numberHeld(i + 1, ticket)]);
  }
}

const verdictsOf = async (n: number) => (await collector.waitFor((r) => r.topic === VERDICTS, n, 60_000)).map((r) => TrustVerdict.parse(asyncapiTelemetry('TrustVerdict', r.bytes!)));

function counterValue(text: string, name: string, labels: Record<string, string>): number {
  for (const line of text.split('\n')) {
    if (!line.startsWith(`${name}{`)) continue;
    const ok = Object.entries(labels).every(([k, v]) => line.includes(`${k}="${v}"`));
    if (ok) return Number(line.slice(line.lastIndexOf(' ') + 1));
  }
  return 0;
}

beforeAll(async () => {
  [kafka, ch] = await Promise.all([startKafka(), startClickHouse()]);
  valkey = startValkey();
  for (const t of [BEHAVIOR_TOPIC, CANDIDATES, VERDICTS]) await kafka.createTopic(t, 1);

  // 분석 저장소 배포 차례(trust-reassess 통합 시험과 같다): analytics/0001 → trust/0001(이전기) → trust/0002(표 단위 INSERT)
  const users = readFileSync(`${ROOT}data/clickhouse/analytics/0001_users.sql`, 'utf8').replace(/\$\{[A-Z_]+\}/g, WRITER_PASSWORD);
  for (const s of sqlStatements(users)) await ch.query(s);
  await migrateTrust((sql) => ch.query(sql), `${ROOT}data/clickhouse/trust`, 'single');
  for (const s of sqlStatements(readFileSync(`${ROOT}data/clickhouse/trust/0002_trust_raw_grants.sql`, 'utf8'))) await ch.query(s);
  const writer = new ClickHouseHttp({ baseUrl: ch.url, user: 'trust_raw_writer', password: WRITER_PASSWORD });

  redis = await createHotRedis({ url: valkey.url });
  producer = createKafkaProducer({ kind: 'default', brokers: kafka.brokers, clientId: 'it-chain-producer' });
  await producer.connect();
  collector = await collectTopics(kafka.brokers, [VERDICTS], `${GROUP}-chain-reader`);

  // queue-svc: 진짜 격리 응용·Valkey 저장소·gRPC 처리기
  const pkg = queuePackage();
  const isolate = new IsolateWaiting(new RedisWaitingIsolation(redis), systemClock);
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: pkg.QueueService.service, handlers: isolateWaitingHandlers(isolate, () => undefined) as never }],
  });
  // type-escape: 클라이언트 생성자는 서비스 정의에서 오고 타입이 느슨하다(reassess-candidate.int.test.ts와 같은 꼴)
  queueClient = new (pkg.QueueService as unknown as new (address: string, credentials: grpc.ChannelCredentials) => grpc.Client)(`127.0.0.1:${queueServer.port}`, grpc.credentials.createInsecure());
  type IsolateCall = (r: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: { result?: string }) => void) => void;
  const call = (queueClient as unknown as { IsolateWaiting: IsolateCall }).IsolateWaiting.bind(queueClient);
  const RESULT: Record<string, 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED'> = {
    ISOLATE_RESULT_ISOLATED: 'ISOLATED',
    ISOLATE_RESULT_NOT_WAITING: 'NOT_WAITING',
    ISOLATE_RESULT_ALREADY_ISOLATED: 'ALREADY_ISOLATED',
    ISOLATE_RESULT_CAP_REACHED: 'CAP_REACHED',
  };
  const isolation = {
    async isolate(i: { eventId: string; pid: string; eventKey: string; pattern: string }) {
      const raw = await new Promise<string>((res, rej) =>
        call({ event_id: i.eventId, pid: i.pid, event_key: i.eventKey, pattern: `REASSESS_PATTERN_${i.pattern}` }, new grpc.Metadata(), { deadline: Date.now() + 5_000 }, (e, v) => (e ? rej(e) : res(v?.result ?? ''))),
      );
      const out = RESULT[raw];
      if (!out) throw new Error(`모르는 IsolateWaiting 결과 ${raw}`);
      return out;
    },
  };

  // trust-svc: 진짜 후보 소비(중복 기억 Valkey, 판정 Kafka, 지표 Prometheus)
  const verdictProducer = createKafkaProducer({ kind: 'default', brokers: kafka.brokers, clientId: 'it-chain-verdicts' });
  await verdictProducer.connect();
  const telemetry = new AvroTelemetryRecorder(
    {
      offer: (_record, topic, m) => {
        void verdictProducer.send({ topic, messages: [{ key: m.key, value: m.value }] }).catch(() => undefined);
      },
    },
    telemetryEncoder(),
  );
  const signals = new PromReassessSignals();
  signals.register(metrics.registry);
  const handler = new ConsumeTrustCandidate({
    mode: { mode: () => mode },
    dedupe: new RedisCandidateDedupe(redis),
    isolation,
    verdicts: { record: (v: Parameters<AvroTelemetryRecorder['reassess']>[0]) => telemetry.reassess(v) },
    signals,
    clock: systemClock,
  });
  consumer = startTrustCandidateConsumer({
    env: ENV,
    pod: 'it-chain-1',
    brokers: kafka.brokers,
    schemas: trustCandidateSchemaSource(ENV),
    readerSchemas: [avroSchemas[CANDIDATE]],
    handler,
    logger: { warn: () => undefined },
  });
  await consumer.started;
  await consumerReady();

  // trust-reassess: 진짜 작업자(행동 신호 → 원시 적재 → R1 후보 발행)
  const behaviorSchema = avroSchemas[BEHAVIOR];
  worker = startTrustReassess({
    env: ENV,
    pod: 'it-chain-reassess',
    brokers: kafka.brokers,
    groupId: `peaket.trust-reassess.chain-${randomUUID().slice(0, 8)}`,
    schemas: { byId: async (id: number) => (id === localSchemaIds[`${BEHAVIOR_TOPIC}-${BEHAVIOR}`] ? behaviorSchema : Promise.reject(new Error(`모르는 스키마 ${id}`))) },
    readerSchemas: [behaviorSchema],
    redis,
    clickhouse: writer,
    registry: new PlatformMetrics('trust-reassess').registry,
    startAt: 'earliest',
    maxRecords: 100,
    maxWaitMs: 100,
    publisher: new KafkaCandidatePublisher({
      producer,
      encoder: createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: CANDIDATES, record: CANDIDATE }] }),
      topic: CANDIDATES,
    }),
  });
  await worker.started;
}, 300_000);

afterAll(async () => {
  try {
    await worker?.stop().catch(() => undefined);
    await consumer?.stop().catch(() => undefined);
    queueClient?.close();
    await queueServer?.close().catch(() => undefined);
    await producer?.disconnect().catch(() => undefined);
    await collector?.close().catch(() => undefined);
    await redis?.close().catch(() => undefined);
  } finally {
    kafka?.stop();
    valkey?.stop();
    ch?.stop();
  }
});

describe('OPS-250-C ⑨ 재평가 끝에서 끝까지', () => {
  test('OPS-250-C ⑨ 실제 Kafka·Valkey·ClickHouse에서 trust-reassess 후보가 trust-svc를 거쳐 queue-svc 격리까지 간다(B-T12·ST-T5·ST-T6)', async () => {
    // ── 그림자 모드: 한 기기의 pid 6명 → 후보 6 → 판정 6, 격리 없음 ──
    const shadowEvent = randomUUID();
    const shadowPids = Array.from({ length: 6 }, (_, i) => `pid-chain-shadow-${i + 1}`);
    await seedWaiting(shadowEvent, shadowPids);
    await sendSignals(shadowPids.map((pid) => signal({ eventId: shadowEvent, pid, deviceRef: 'dev-chain-shadow' })));
    const shadow = (await verdictsOf(6)).filter((v) => String(v.pid).startsWith('pid-chain-shadow-'));
    expect(shadow).toHaveLength(6);
    expect(new Set(shadow.map((v) => v.pid))).toEqual(new Set(shadowPids));
    for (const v of shadow) expect(v).toMatchObject({ source: 'REASSESS', action: 'NONE', shadow: true });
    expect(Number(await cmd(queueKeys.verify(shadowEvent), ['HLEN', queueKeys.verify(shadowEvent)]))).toBe(0);

    // ── 적용 모드: 발급 400 → 상한 2. 격리 2·상한 도달 4 ──
    mode = 'ENFORCE';
    const enforceEvent = randomUUID();
    const enforcePids = Array.from({ length: 6 }, (_, i) => `pid-chain-enforce-${i + 1}`);
    await seedWaiting(enforceEvent, enforcePids);
    await sendSignals(enforcePids.map((pid) => signal({ eventId: enforceEvent, pid, deviceRef: 'dev-chain-enforce' })));
    const enforce = (await verdictsOf(12)).filter((v) => String(v.pid).startsWith('pid-chain-enforce-'));
    expect(enforce).toHaveLength(6);
    const isolated = enforce.filter((v) => v.action === 'CHALLENGE');
    const capped = enforce.filter((v) => v.action === 'NONE');
    expect(isolated).toHaveLength(CAP);
    expect(capped).toHaveLength(6 - CAP);
    for (const v of isolated) expect(v).toMatchObject({ source: 'REASSESS', shadow: false });
    for (const v of capped) expect(v).toMatchObject({ source: 'REASSESS', shadow: true });

    // queue-svc: 격리된 두 사람의 대기표만 verify에 남는다
    expect(Number(await cmd(queueKeys.verify(enforceEvent), ['HLEN', queueKeys.verify(enforceEvent)]))).toBe(CAP);

    // 경보가 읽는 지표(docs/observability.md §5): 적용 모드 상한 도달 4·격리 2, 그림자 모드는 격리 지표에 없다
    await until(async () => counterValue(await metrics.registry.metrics(), 'trust_reassess_isolations_total', { mode: 'ENFORCE', result: 'cap_reached' }) === 6 - CAP, '상한 도달 지표', 10_000);
    const text = await metrics.registry.metrics();
    expect(counterValue(text, 'trust_reassess_isolations_total', { mode: 'ENFORCE', result: 'cap_reached' })).toBe(6 - CAP);
    expect(counterValue(text, 'trust_reassess_isolations_total', { mode: 'ENFORCE', result: 'isolated' })).toBe(CAP);
    expect(counterValue(text, 'trust_reassess_isolations_total', { mode: 'SHADOW', result: 'cap_reached' })).toBe(0);
    // 원시 적재: 두 회차 12행
    const raw = await ch.rows<{ c: string }>('SELECT count() c FROM trust.behavior_raw WHERE event_id IN ({a:String}, {b:String})', { a: shadowEvent, b: enforceEvent });
    expect(Number(raw[0]!.c)).toBe(12);
  }, 180_000);
});
