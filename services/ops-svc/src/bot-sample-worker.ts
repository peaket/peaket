// 표본 후보 원장 사본 적재 작업자의 조립(F-11-2-bot-sample-metrics, BOT-080, FR-049, ADR-0406 결정 2).
// 실행기에 넘길 값과 관리 HTTP를 만든다. Kafka 네이티브 모듈(@peaket/platform/stream-worker)은 형으로만 가져와 단위 시험이 바로 읽는다.
// 실행 파일은 bot-sample-ingest.ts다. 지표 이름·라벨은 docs/streaming.md §2.7, 경보는 docs/observability.md §5 '스트림 작업자 신호'다.
import type { BatchSink, KafkaAuth } from '@peaket/platform';
import type { BatchWorkerOptions } from '@peaket/platform/stream-worker';
import type { Registry } from '@prometheus-io/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { BOT_SAMPLE_TOPICS, type DecodedBotSampleEvent } from './modules/bot-review/index.js';

export const BOT_SAMPLE_WORKER = 'ops-svc-bot-sample';
export const botSampleGroupId = (env: string): string => `peaket.ops-svc-bot-sample.${env}`;
/** 묶음 5,000건 또는 1초 [가정](docs/streaming.md §2.4의 묶음 세부와 같은 꼴) */
const BATCH = { maxRecords: 5_000, maxWaitMs: 1_000 } as const;

export interface BotSampleWorkerInput {
  env: string;
  pod: string;
  brokers: string[];
  decode: BatchWorkerOptions<DecodedBotSampleEvent>['decode'];
  sink: BatchSink<DecodedBotSampleEvent>;
  /** 필수다. 빠지면 소비 밀림 지표가 생기지 않아 경보가 조용히 죽는다 */
  registry: Registry;
  auth?: KafkaAuth;
  logger?: { warn(o: object, msg?: string): void };
}

/** runBatchWorker에 넘길 값 전부 */
export function botSampleWorkerOptions(o: BotSampleWorkerInput): BatchWorkerOptions<DecodedBotSampleEvent> {
  return {
    worker: BOT_SAMPLE_WORKER,
    env: o.env,
    pod: o.pod,
    groupId: botSampleGroupId(o.env),
    brokers: o.brokers,
    topics: [...BOT_SAMPLE_TOPICS],
    decode: o.decode,
    sink: o.sink,
    maxRecords: BATCH.maxRecords,
    maxWaitMs: BATCH.maxWaitMs,
    startAt: 'earliest',
    registry: o.registry,
    ...(o.auth ? { auth: o.auth } : {}),
    ...(o.logger ? { logger: o.logger } : {}),
  };
}

/** 관리 HTTP. 상태 확인 둘과 지표 하나뿐이다(작업자에는 관리 API가 없다, docs/streaming.md §2.3) */
export function createBotSampleAdminApp(o: { registry: Registry; isReady(): boolean }): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/livez', async (_req, reply) => reply.send('ok'));
  app.get('/ready', async (_req, reply) => {
    const ready = o.isReady();
    return reply.code(ready ? 200 : 503).send(ready ? 'ok' : 'not ready');
  });
  app.get('/metrics', async (_req, reply) => reply.type(o.registry.contentType).send(await o.registry.metrics()));
  return app;
}
