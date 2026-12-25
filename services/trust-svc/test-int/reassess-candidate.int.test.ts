// Docker 통합: 실제 Kafka 3.9.2·Valkey 8.1·가짜 queue gRPC로 후보 소비를 돈다(F-04-21-consume, 계획 §6.3).
// 2026-12-07 합치기 게이트(MQ-02)에서 처음 실제로 돌려, LATEST 새 그룹이 읽기 전에 보낸 후보를 건너뛰던 시험 조립을 고쳤다.
// 필요한 것: Docker 엔진, apache/kafka:3.9.2, valkey/valkey:8.1-alpine. Kafka 토픽은 시험이 먼저 만든다(자동 생성 끔).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { queueV1Queue } from '@peaket/contracts/proto';
import { TrustVerdict } from '@peaket/contracts/asyncapi';
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import { createKafkaProducer, type KafkaProducer } from '@peaket/platform/stream-worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AvroTelemetryRecorder } from '../src/modules/scoring/adapters/avro-telemetry-recorder.js';
import { startGrpcServer } from '../src/grpc-server.js';
import { asyncapiTelemetry, telemetryEncoder } from '../test/avro-telemetry.js';
import { candidate, KEY, load, member, need, type ReassessCandidate, type ReassessMode } from '../test/reassess-support.js';
import { collectTopics, startKafka, until, type KafkaContainer, type TopicCollector } from './kafka.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const CANDIDATES = 'telemetry.trust-candidates';
const VERDICTS = 'telemetry.trust-verdicts';
const RECORD = 'peaket.telemetry.TrustCandidate';
/** 소비자와 같은 환경 값에서 그룹을 만든다(RV-02: 수집기·groupOffsets가 같은 그룹을 봐야 한다) */
const ENV = 'ci';
const GROUP = `peaket.trust-svc.reassess.${ENV}`;

let kafka: KafkaContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let collector: TopicCollector;
let producer: KafkaProducer;
let verdictProducer: KafkaProducer;
let queueServer: { port: number; close(): Promise<void> };
interface QueueClient extends grpc.Client {
  IsolateWaiting(r: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: { result?: string }) => void): void;
}
let queueClient: QueueClient;
let consumer: { started: Promise<void>; stop(): Promise<void> } | undefined;
let startConsumer: ((pod: string) => { started: Promise<void>; stop(): Promise<void> }) | undefined;
let mode: ReassessMode = 'SHADOW';
let queueCalls = 0;
const queueResults: string[] = [];
const warnings: Record<string, unknown>[] = [];
/** 준비 레코드가 끝난 뒤의 후보 토픽 커밋 위치. 아래 시험의 오프셋은 모두 이 위치에서 센다 */
let base = 0;

/**
 * 후보 소비자가 실제로 읽기 시작할 때까지 기다린다(MQ-02).
 * 소비자는 정본대로 커밋이 없으면 LATEST에서 시작하고(docs/streaming.md §2.6), `started`는 '연결하고 구독했다'까지다.
 * 그래서 파티션을 받아 끝 위치를 정하기 전에 보낸 후보는 건너뛴다. 읽지 못하는 준비 레코드(Avro 머리 없음 → 위치만 남기고 커밋,
 * 판정·격리 없음)를 1초마다 보내고, 커밋 위치가 토픽 끝과 같아질 때까지 본다.
 */
async function ready(): Promise<void> {
  let sentAt = 0;
  await until(
    async () => {
      const committed = (await kafka.groupOffsets(GROUP, CANDIDATES)).get(0) ?? 0;
      if (committed >= 1 && committed === (await kafka.endOffsets(CANDIDATES)).get(0)) {
        base = committed;
        return true;
      }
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

const encoder = createAvroEncoder({
  schemaIds: { [`${CANDIDATES}-${RECORD}`]: localSchemaIds[`${CANDIDATES}-${RECORD}`]! },
  schemas: avroSchemas,
  produces: [{ topic: CANDIDATES, record: RECORD }],
});

const avroCandidate = (c: ReassessCandidate) => ({
  eventId: c.eventId,
  pid: c.pid,
  pattern: c.pattern,
  evidenceCount: c.evidenceCount,
  windowStart: c.windowStartMs,
  detectedAt: c.detectedAtMs,
  eventKey: c.eventKey,
});

async function send(candidates: ReassessCandidate[]): Promise<void> {
  await producer.send({
    topic: CANDIDATES,
    messages: candidates.map((c) => ({ key: c.pid, value: encoder.encode(CANDIDATES, RECORD, avroCandidate(c)) })),
  });
}

function queuePackage(): { QueueService: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition } } {
  const def = protoLoader.fromJSON(queueV1Queue as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: proto 로더의 반환 타입은 느슨해 시험 쪽 모양으로 읽는다(기존 grpc 시험과 같은 꼴, F-04-21-consume)
  return (grpc.loadPackageDefinition(def) as unknown as { peaket: { queue: { v1: { QueueService: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition } } } } }).peaket.queue.v1;
}

const RESULT_ENUM: Record<string, string> = {
  ISOLATED: 'ISOLATE_RESULT_ISOLATED',
  NOT_WAITING: 'ISOLATE_RESULT_NOT_WAITING',
  ALREADY_ISOLATED: 'ISOLATE_RESULT_ALREADY_ISOLATED',
  CAP_REACHED: 'ISOLATE_RESULT_CAP_REACHED',
};

beforeAll(async () => {
  kafka = await startKafka();
  await kafka.createTopic(CANDIDATES, 1);
  await kafka.createTopic(VERDICTS, 1);
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  collector = await collectTopics(kafka.brokers, [VERDICTS], `${GROUP}-reader`);
  producer = createKafkaProducer({ kind: 'default', brokers: kafka.brokers, clientId: 'it-f0421-producer' });
  await producer.connect();
  verdictProducer = createKafkaProducer({ kind: 'default', brokers: kafka.brokers, clientId: 'it-f0421-verdicts' });
  await verdictProducer.connect();

  // 가짜 queue gRPC: 소비자가 부른 차례와 결과를 남긴다
  const pkg = queuePackage();
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [
      {
        definition: pkg.QueueService.service,
        handlers: {
          IsolateWaiting: (call: { request: object }, cb: (e: Error | null, v?: { result: string }) => void) => {
            queueCalls += 1;
            const next = queueResults.shift() ?? 'ISOLATED';
            cb(null, { result: RESULT_ENUM[next]! });
          },
        // type-escape: gRPC 처리기 묶음 타입은 유니언이라 시험 처리기를 never로 끼운다(기존 시험과 같은 꼴)
        } as never,
      },
    ],
  });
  // type-escape: 클라이언트 생성자는 서비스 정의에서 오고 타입이 느슨해 시험 쪽 QueueClient로 읽는다
  queueClient = new (pkg.QueueService as unknown as new (address: string, credentials: grpc.ChannelCredentials) => QueueClient)(`127.0.0.1:${queueServer.port}`, grpc.credentials.createInsecure());

  const consumerMod = need(await load<Record<string, unknown>>('../src/modules/scoring/consumer/reassess-consumer.js'), 'reassess-consumer 모듈');
  const appMod = need(await load<Record<string, unknown>>('../src/modules/scoring/application/consume-trust-candidate.js'), 'consume-trust-candidate 모듈');
  const dedupeMod = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/redis-candidate-dedupe.js'), 'redis-candidate-dedupe 모듈');
  const Start = member<(o: Record<string, unknown>) => { started: Promise<void>; stop(): Promise<void> }>(consumerMod, 'startTrustCandidateConsumer', 'reassess-consumer.ts');
  const schemaSource = member<(env: string, url?: string) => { byId(id: number): Promise<unknown> }>(consumerMod, 'trustCandidateSchemaSource', 'reassess-consumer.ts')(ENV);
  const Consume = member<new (o: Record<string, unknown>) => { run(c: unknown): Promise<void> }>(appMod, 'ConsumeTrustCandidate', 'consume-trust-candidate.ts');
  const RedisDedupe = member<new (redis: HotRedis) => { has(k: string): Promise<boolean>; mark(k: string): Promise<void> }>(dedupeMod, 'RedisCandidateDedupe', 'redis-candidate-dedupe.ts');
  const telemetry = new AvroTelemetryRecorder(
    {
      offer: (record, topic, m) => {
        void verdictProducer.send({ topic, messages: [{ key: m.key, value: m.value }] }).catch(() => undefined);
      },
    },
    telemetryEncoder(),
  );
  // type-escape: 메서드는 프로토타입에 있어 공개 심볼 검사에 인스턴스를 Record로 넘긴다(F-04-21-consume)
  const reassess = member<(v: unknown) => void>(telemetry as unknown as Record<string, unknown>, 'reassess', 'AvroTelemetryRecorder.reassess');

  const isolation = {
    async isolate(i: { eventId: string; pid: string; eventKey: string; pattern: string }) {
      const result = await new Promise<string>((res, rej) => queueClient.IsolateWaiting({ event_id: i.eventId, pid: i.pid, event_key: i.eventKey, pattern: `REASSESS_PATTERN_${i.pattern}` }, new grpc.Metadata(), { deadline: Date.now() + 5_000 }, (e, v) => (e ? rej(e) : res(v?.result ?? ''))));
      switch (result) {
        case 'ISOLATE_RESULT_ISOLATED':
          return 'ISOLATED';
        case 'ISOLATE_RESULT_NOT_WAITING':
          return 'NOT_WAITING';
        case 'ISOLATE_RESULT_ALREADY_ISOLATED':
          return 'ALREADY_ISOLATED';
        case 'ISOLATE_RESULT_CAP_REACHED':
          return 'CAP_REACHED';
        default:
          throw new Error(`모르는 IsolateWaiting 결과 ${result}`);
      }
    },
  };
  const handler = new Consume({
    mode: { mode: () => mode },
    dedupe: new RedisDedupe(redis),
    isolation,
    verdicts: { record: reassess },
    signals: { candidate: () => undefined, isolation: () => undefined },
    clock: systemClock,
  });
  consumer = Start({
    env: ENV,
    pod: 'it-f0421-1',
    brokers: kafka.brokers,
    schemas: schemaSource,
    readerSchemas: [avroSchemas['peaket.telemetry.TrustCandidate']],
    handler,
    logger: { warn: (o: object) => void warnings.push(o as Record<string, unknown>) },
  });
  startConsumer = (pod) =>
    Start({
      env: ENV,
      pod,
      brokers: kafka.brokers,
      schemas: schemaSource,
      readerSchemas: [avroSchemas['peaket.telemetry.TrustCandidate']],
      handler,
      logger: { warn: (o: object) => void warnings.push(o as Record<string, unknown>) },
    });
  await consumer.started;
  await ready();
}, 180_000);

afterAll(async () => {
  await consumer?.stop().catch(() => undefined);
  queueClient?.close();
  await queueServer?.close().catch(() => undefined);
  await producer?.disconnect().catch(() => undefined);
  await verdictProducer?.disconnect().catch(() => undefined);
  await collector?.close().catch(() => undefined);
  await redis?.close().catch(() => undefined);
  valkey?.stop();
  kafka?.stop();
});

const verdicts = async (n: number) => (await collector.waitFor((r) => r.topic === VERDICTS, n, 30_000)).map((r) => TrustVerdict.parse(asyncapiTelemetry('TrustVerdict', r.bytes!)));

describe('ST-T5·ST-T6·ST-T13 실제 Kafka·Valkey·queue gRPC 후보 소비', () => {
  test('ST-T5 [ASVS v5.0.0-2.4.1] 그림자 모드는 후보 6건에 판정 6건을 내고 격리 RPC를 부르지 않는다', async () => {
    const six = Array.from({ length: 6 }, (_, i) => candidate({ pid: `pid-it-shadow-${i}`, eventKey: KEY(7000 + i) }));
    await send(six);
    const got = await verdicts(6);

    expect(new Set(got.map((v) => v.eventKey))).toEqual(new Set(six.map((c) => c.eventKey)));
    for (const v of got) {
      expect(v).toMatchObject({ source: 'REASSESS', category: 'CHALLENGED', action: 'NONE', shadow: true });
      expect(v.pid).toBeDefined();
      expect(v.journeyId).toBeUndefined();
      expect(v.deviceRef).toBeUndefined();
    }
    expect(queueCalls).toBe(0);
  });

  test('ST-T6 [ASVS v5.0.0-2.4.1] 적용 모드는 격리 성공을 CHALLENGE/false, 상한 도달을 NONE/true로 남긴다', async () => {
    mode = 'ENFORCE';
    queueResults.push('ISOLATED', 'CAP_REACHED');
    const two = [candidate({ pid: 'pid-it-enforce-1', eventKey: KEY(7101) }), candidate({ pid: 'pid-it-enforce-2', eventKey: KEY(7102) })];
    await send(two);
    const got = await verdicts(8);
    const byKey = new Map(got.map((v) => [v.eventKey, v]));

    expect(byKey.get(KEY(7101))).toMatchObject({ action: 'CHALLENGE', shadow: false, source: 'REASSESS' });
    expect(byKey.get(KEY(7102))).toMatchObject({ action: 'NONE', shadow: true, source: 'REASSESS' });
    expect(queueCalls).toBe(2);
  });

  test('ST-T13 같은 후보를 다시 보내도 eventKey 10분 기억이 한 번만 처리한다', async () => {
    mode = 'SHADOW';
    const c = candidate({ pid: 'pid-it-dupe', eventKey: KEY(7201) });
    await send([c]);
    await verdicts(9);
    const before = collector.records.length;

    await send([c]);
    // 같은 그룹이 같은 레코드를 다시 읽어도 판정이 늘지 않는다(중복 표시)
    await until(async () => {
      const offs = await kafka.groupOffsets(GROUP, CANDIDATES);
      return (offs.get(0) ?? -1) >= base + 10;
    }, '중복 후보 커밋');
    expect(collector.records.length).toBe(before);
    expect(queueCalls).toBe(2);
  });

  test('ST-T13 [ASVS v5.0.0-16.3.3] 소비자를 다시 띄운 뒤에도 같은 eventKey는 다시 처리하지 않고 커밋 위치가 이어진다', async () => {
    // RV-03: 같은 그룹으로 소비자를 다시 띄운다. 커밋 위치(base + 10) 뒤의 레코드를 새 소비자가 다시 읽고,
    // 이미 처리한 eventKey는 tr:rc 기억이 막아 판정·격리가 늘지 않는다.
    await need(consumer, '첫 소비자').stop();
    const start = need(startConsumer, '소비자 시작 함수');
    consumer = start('it-f0421-2');
    await consumer.started;

    const fresh = candidate({ pid: 'pid-it-restart', eventKey: KEY(7301) });
    const old = candidate({ pid: 'pid-it-dupe', eventKey: KEY(7201) });
    await send([fresh, old]);

    const got = await verdicts(10);
    expect(got.filter((v) => v.eventKey === fresh.eventKey)).toHaveLength(1);
    expect(got.filter((v) => v.eventKey === old.eventKey)).toHaveLength(1);
    expect(queueCalls).toBe(2);

    // 새 소비자가 두 레코드(오프셋 base + 10·11)를 읽고 커밋해야 base + 12가 된다. 같은 그룹이라 처음부터 다시 읽지 않는다
    await until(async () => {
      const offs = await kafka.groupOffsets(GROUP, CANDIDATES);
      return (offs.get(0) ?? -1) >= base + 12;
    }, '재시작 뒤 후보 커밋');
    expect(collector.records.length).toBe(10);
  });
});
