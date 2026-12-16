// trust-svc 후보 소비 실행기(F-04-21-consume, OPS-250, 계획 §3.3·§3.5).
// telemetry.trust-candidates를 전용 그룹으로 읽고, 묶음 쓰기가 성공한 뒤에만 오프셋을 커밋한다(runBatchWorker).
// 계약을 벗어난 레코드는 stream_rejected_total로 세고 그 레코드만 지나간다(독 사건이 파티션을 영원히 막지 않게).
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { TrustCandidate as TrustCandidateSchema } from '@peaket/contracts/asyncapi';
import type { BatchSink, ClosedBatch, ConsumedMessage, KafkaAuth, Registry } from '@peaket/platform';
import { UnknownSchemaError, schemaRegistrySource } from '@peaket/platform/avro';
import type { BatchWorkerRun, DecodeOutcome, SchemaSource } from '@peaket/platform/stream-worker';
import type { ConsumeTrustCandidate } from '../application/consume-trust-candidate.js';
import { isCandidateRecord, isReassessPattern } from '../domain/reassess.js';
import type { TrustCandidate } from '../domain/reassess-ports.js';

// Kafka 클라이언트(네이티브 모듈)를 싣는 진입점은 정적으로 가져오지 않는다: 싣지 못해도 trust-svc는 시작하고
// 소비만 꺼진다(ADR-0249 결정 4, ADR-0334 결정 2). 싣지 못했으면 startTrustCandidateConsumer가 던지고 main이 경고 한 줄로 끈다
let streamWorkerLoadError: unknown;
const streamWorker = await import('@peaket/platform/stream-worker').catch((err: unknown) => {
  streamWorkerLoadError = err;
  return undefined;
});

export const TRUST_CANDIDATES_TOPIC = 'telemetry.trust-candidates';
export const TRUST_CANDIDATE_RECORD = 'peaket.telemetry.TrustCandidate';
/** 묶음 상한 [가정]: 1,000건이나 1초 중 먼저 닿는 쪽까지 모아 처리해 지연과 커밋 크기를 함께 묶는다 */
export const TRUST_CANDIDATE_BATCH = { maxRecords: 1_000, maxWaitMs: 1_000 } as const;

/** 서비스 소비자 그룹(docs/streaming.md §2.6 trust-svc 행) */
export const trustCandidateGroupId = (env: string): string => `peaket.trust-svc.reassess.${env}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 시각 칸을 밀리초로: Avro의 timestamp-millis는 Date, JSON 대역은 글·숫자로 온다 */
const msOf = (v: unknown): number => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') return Date.parse(v);
  return Number.NaN;
};

/**
 * Avro가 푼 값을 계약(TrustCandidate)으로 검증한다. timestamp-millis는 Date로 풀리므로 ISO 글로 바꿔 본다.
 * 빈 eventId·pid, 0 이하 근거 수, UUID가 아닌 eventKey, 모르는 패턴은 거절이다(계획 §3.3).
 */
function candidateOf(value: unknown): TrustCandidate | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const windowStartMs = msOf(v.windowStart);
  const detectedAtMs = msOf(v.detectedAt);
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(detectedAtMs)) return null;
  if (typeof v.eventId !== 'string' || v.eventId === '') return null;
  if (typeof v.pid !== 'string' || v.pid === '') return null;
  if (!isReassessPattern(v.pattern)) return null;
  if (typeof v.evidenceCount !== 'number' || !Number.isInteger(v.evidenceCount) || v.evidenceCount <= 0) return null;
  if (typeof v.eventKey !== 'string' || !UUID.test(v.eventKey)) return null;

  const parsed = TrustCandidateSchema.safeParse({
    eventId: v.eventId,
    pid: v.pid,
    pattern: v.pattern,
    evidenceCount: v.evidenceCount,
    windowStart: new Date(windowStartMs).toISOString(),
    detectedAt: new Date(detectedAtMs).toISOString(),
    eventKey: v.eventKey,
  });
  if (!parsed.success) return null;
  return {
    eventId: parsed.data.eventId,
    pid: parsed.data.pid,
    pattern: parsed.data.pattern,
    evidenceCount: parsed.data.evidenceCount,
    windowStartMs,
    detectedAtMs,
    eventKey: parsed.data.eventKey,
  };
}

export interface TrustCandidateConsumerOptions {
  env: string;
  pod: string;
  brokers: string[];
  auth?: KafkaAuth;
  schemas: SchemaSource;
  readerSchemas: readonly unknown[];
  handler: Pick<ConsumeTrustCandidate, 'run'>;
  registry?: Registry;
  logger?: { warn(o: object, msg?: string): void };
  maxRecords?: number;
  maxWaitMs?: number;
}

/**
 * 레지스트리가 없는 local·ci 무대의 스키마 원천(계약 고정 ID 14, ADR-0357 결정 4).
 * 그 밖의 환경에서 주소가 없으면 시작하지 않는다(analytics-ingest와 같은 규칙).
 */
export function trustCandidateSchemaSource(env: string, registryUrl?: string): SchemaSource {
  if (registryUrl) {
    // 주소는 조립할 때 검증하지 않고 처음 조회할 때 만든다(운영 https·자격 검사는 그때 한다). 소비자를 조립만 하는 시험이 있다
    let inner: SchemaSource | undefined;
    return {
      byId(id: number) {
        inner ??= schemaRegistrySource({ url: registryUrl, env });
        return inner.byId(id);
      },
    };
  }
  if (env !== 'local' && env !== 'ci') {
    throw new Error('PEAKET_SCHEMA_REGISTRY_URL이 없다(레지스트리 없이 고정 스키마 ID로 읽는 것은 local·ci만)');
  }
  const byId = new Map<number, unknown>();
  for (const [subject, id] of Object.entries(localSchemaIds as Readonly<Record<string, number>>)) {
    const full = Object.keys(avroSchemas).find((name) => subject.endsWith(`-${name}`));
    if (full) byId.set(id, (avroSchemas as Readonly<Record<string, unknown>>)[full]);
  }
  return {
    async byId(id: number) {
      const schema = byId.get(id);
      if (schema === undefined) throw new UnknownSchemaError(`모르는 스키마 ID ${id}`);
      return schema;
    },
  };
}

/** Kafka 클라이언트 모듈을 싣지 못했으면 던진다(부르는 쪽이 소비를 끈다) */
export function startTrustCandidateConsumer(o: TrustCandidateConsumerOptions): BatchWorkerRun {
  if (!streamWorker) throw new Error('Kafka 클라이언트 모듈을 싣지 못해 재평가 후보 소비를 켤 수 없다', { cause: streamWorkerLoadError });
  const { createAvroReader, runBatchWorker } = streamWorker;
  const reader = createAvroReader({ source: o.schemas, readerSchemas: o.readerSchemas });
  const decode = async (m: ConsumedMessage): Promise<DecodeOutcome> => {
    const out = await reader.decode(m.topic, m.value ?? new Uint8Array());
    if (out.kind !== 'record') return out;
    if (!isCandidateRecord(out.recordName)) return { kind: 'rejected', schemaId: out.schemaId, reason: 'DESERIALIZE' };
    const value: TrustCandidate | null = candidateOf(out.value);
    if (value === null) return { kind: 'rejected', schemaId: out.schemaId, reason: 'DESERIALIZE' };
    return { ...out, value };
  };
  const sink: BatchSink<TrustCandidate> = {
    table: TRUST_CANDIDATES_TOPIC,
    async write(batch: ClosedBatch<TrustCandidate>) {
      for (const record of batch.records) await o.handler.run(record.value);
    },
  };
  return runBatchWorker<TrustCandidate>({
    worker: 'trust-svc-reassess',
    env: o.env,
    pod: o.pod,
    groupId: trustCandidateGroupId(o.env),
    brokers: o.brokers,
    topics: [TRUST_CANDIDATES_TOPIC],
    decode,
    sink,
    maxRecords: o.maxRecords ?? TRUST_CANDIDATE_BATCH.maxRecords,
    maxWaitMs: o.maxWaitMs ?? TRUST_CANDIDATE_BATCH.maxWaitMs,
    startAt: 'latest',
    ...(o.auth ? { auth: o.auth } : {}),
    ...(o.registry ? { registry: o.registry } : {}),
    ...(o.logger ? { logger: o.logger } : {}),
  });
}
