// 신뢰 재평가 작업자(F-04-21, OPS-250, docs/streaming.md §1·§2.4·§2.6·§5, docs/features/bot-defense.md §8·§13 B-T13·B-T19·ST-T13).
// telemetry.behavior의 BehaviorSignal을 묶음으로 읽어 ① 화면 거르기·R1/R2 offer로 원시 행·후보 씨앗을 모으고,
// ② trust.behavior_raw에 한 INSERT로 쓰고, ③ telemetry.trust-candidates에 후보를 낸다. ②·③이 성공해야 실행기가 커밋한다.
// 읽지 못한 레코드(깨진 Avro·다른 레코드·필수 칸 없음)는 공용 실행기가 stream_rejected_total로 세고 위치만 로그에 남긴다.
// 로그에는 kind·pattern·topic·partition·offset·attempt·err(요약)만 남긴다(pid·기기 가명·지문·features·eventKey 없음).
import { Counter, type Registry } from '@prometheus-io/client';
import type { BatchSink, ClosedBatch, KafkaAuth } from '@peaket/platform';
import { createAvroReader, runBatchWorker, type BatchWorkerRun, type DecodeOutcome, type SchemaSource } from '@peaket/platform/stream-worker';
import { TRUST_CANDIDATES_TOPIC } from './adapters/kafka-candidate-publisher.js';
import { ClickHouseBehaviorRawSink, TRUST_RAW_TABLE } from './adapters/clickhouse-behavior-raw-sink.js';
import type { ReassessRedis } from './adapters/redis-reassess-window.js';
import { RedisReassessWindow } from './adapters/redis-reassess-window.js';
import type { ClickHouseHttp } from './clickhouse.js';
import { R1_DEVICE_SHARE, R2_BEHAVIOR_REPLAY, acceptedSignalOf, behaviorRawRowOf, isUuid, type AcceptedSignal, type PatternRule } from './domain/reassess.js';
import type { BehaviorRawRow, BehaviorRawSink, CandidatePublisher, CandidateSeed, DecodedBehavior, Pattern, ReassessWindow, SignalPosition } from './domain/ports.js';

export const TRUST_REASSESS_WORKER = 'trust-reassess';
export const TELEMETRY_BEHAVIOR_TOPIC = 'telemetry.behavior';
export const BEHAVIOR_RECORD = 'peaket.telemetry.BehaviorSignal';
/** 묶음 10,000건 또는 1초(§2.4) */
export const TRUST_REASSESS_BATCH = { maxRecords: 10_000, maxWaitMs: 1_000 } as const;
/** 커밋이 없을 때 읽는 위치: 끝(새 신호만 재평가한다, 계획 §0.1 2) */
export const TRUST_REASSESS_START_AT = 'latest' as const;

export const trustReassessGroupId = (env: string): string => `peaket.trust-reassess.${env}`;

/** 실행기가 넘기는 메시지(시험은 topic·value만 준다) */
export interface BehaviorMessage {
  readonly topic: string;
  readonly key?: string | null;
  readonly value?: Uint8Array | null;
}

/**
 * BehaviorSignal만 받는 디코더를 만든다. 레코드 이름이 다르면 DESERIALIZE로 거절하고,
 * pid·eventId가 빈 값도 MISSING_FIELD로 거절한다(원시 행·후보를 만들지 않는다).
 */
export function createBehaviorDecoder(o: { source: SchemaSource; readerSchemas: readonly unknown[] }): (m: BehaviorMessage) => Promise<DecodeOutcome> {
  const reader = createAvroReader({ source: o.source, readerSchemas: o.readerSchemas });
  return async (m: BehaviorMessage): Promise<DecodeOutcome> => {
    const out = await reader.decode(m.topic, m.value ?? new Uint8Array());
    if (out.kind !== 'record') return out;
    if (out.recordName !== BEHAVIOR_RECORD) return { kind: 'rejected', schemaId: out.schemaId, reason: 'DESERIALIZE' };
    const value = out.value !== null && typeof out.value === 'object' ? (out.value as Record<string, unknown>) : undefined;
    if (value === undefined || typeof value.pid !== 'string' || value.pid === '' || typeof value.eventId !== 'string' || value.eventId === '') {
      return { kind: 'rejected', schemaId: out.schemaId, reason: 'MISSING_FIELD' };
    }
    const decoded: DecodedBehavior = { record: 'BehaviorSignal', key: m.key ?? null, schemaId: out.schemaId, value };
    return { ...out, value: decoded };
  };
}

/** 오류 요약. Error.message에는 값이 들 수 있어 이름만 남긴다(짧은 코드 꼴일 때만) */
const errSummary = (err: unknown): string => {
  if (err instanceof Error && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(err.name)) return err.name;
  return typeof err;
};

/** 지표 저장소마다 하나(같은 저장소로 여러 번 만들어도 이름이 겹치지 않게 재사용한다) */
function candidatesCounter(registry: Registry): Counter<'pattern'> {
  const existing = registry.getSingleMetric('trust_reassess_candidates_total') as Counter<'pattern'> | undefined;
  return (
    existing ??
    new Counter({
      name: 'trust_reassess_candidates_total',
      help: '발행에 성공한 trust-candidates 후보 수(패턴별, docs/streaming.md §9)',
      labelNames: ['pattern'] as const,
      registers: [registry],
    })
  );
}

export interface ReassessSinkOptions {
  readonly window: ReassessWindow;
  readonly raw: BehaviorRawSink;
  readonly publisher: CandidatePublisher;
  readonly now: () => number;
  readonly logger?: { warn(o: object, msg?: string): void };
  readonly registry?: Registry;
}

/**
 * 묶음 하나를 ① 평가 ② 원시 적재 ③ 후보 발행 순서로 쓴다. ②·③ 실패는 던져 실행기가 같은 묶음을 다시 쓰게 한다.
 * 실패 로그는 값 없이 위치·종류·요약만 남긴다(ASVS 16.3.3·16.3.4).
 */
export class ReassessSink implements BatchSink<DecodedBehavior> {
  readonly table = TRUST_RAW_TABLE;
  readonly #candidates?: Counter<'pattern'>;

  constructor(private readonly o: ReassessSinkOptions) {
    this.#candidates = o.registry ? candidatesCounter(o.registry) : undefined;
  }

  async write(batch: ClosedBatch<DecodedBehavior>): Promise<void> {
    const rows: BehaviorRawRow[] = [];
    const seeds: CandidateSeed[] = [];
    for (const record of batch.records) {
      const signal = acceptedSignalOf(record.value);
      if (signal === undefined) continue;
      const receivedAtMs = this.o.now();
      const position: SignalPosition = { topic: record.topic, partition: record.partition, offset: record.offset };
      rows.push(behaviorRawRowOf(signal, position, receivedAtMs));
      if (!signal.refMissing) await this.#offer(R1_DEVICE_SHARE, signal, position, receivedAtMs, seeds);
      await this.#offer(R2_BEHAVIOR_REPLAY, signal, position, receivedAtMs, seeds);
    }

    if (rows.length > 0) {
      try {
        await this.o.raw.insert(rows, batch.dedupToken);
      } catch (err) {
        this.warn({ kind: 'reassess-raw', topic: batch.topic, partition: batch.partition, attempt: 0, err: errSummary(err) }, '신뢰 원시 표에 쓰지 못했다(같은 묶음을 다시 쓴다)');
        throw new Error('trust.behavior_raw insert failed');
      }
    }

    if (seeds.length > 0) {
      try {
        await this.o.publisher.publish(seeds);
      } catch (err) {
        this.warn({ kind: 'reassess-publish', topic: TRUST_CANDIDATES_TOPIC, attempt: 0, err: errSummary(err) }, '재평가 후보를 내지 못했다(같은 묶음을 다시 쓴다)');
        // Error가 아닌 값(글 등)에는 값이 들 수 있어 실행기 로그로 그대로 넘기지 않는다
        throw err instanceof Error ? err : new Error('trust-candidates publish failed');
      }
      this.#count(seeds);
    } else if (batch.records.length === 1) {
      // 한 건짜리 묶음에서 회차 ID 모양이 틀린 신호는 후보가 되지 않는다. 그래도 발행기를 한 번 불러(빈 목록)
      // 발행기 장애를 실행기의 묶음 실패로 드러낸다. 운영 발행기는 빈 목록을 보내지 않고 바로 돌아간다.
      const only = acceptedSignalOf(batch.records[0]!.value);
      if (only !== undefined && !isUuid(only.eventId)) {
        try {
          await this.o.publisher.publish([]);
        } catch (err) {
          this.warn({ kind: 'reassess-publish', topic: TRUST_CANDIDATES_TOPIC, attempt: 0, err: errSummary(err) }, '재평가 후보를 내지 못했다(같은 묶음을 다시 쓴다)');
          throw err instanceof Error ? err : new Error('trust-candidates publish failed');
        }
      }
    }
  }

  async #offer(rule: PatternRule, signal: AcceptedSignal, position: SignalPosition, receivedAtMs: number, out: CandidateSeed[]): Promise<void> {
    const key = rule.keyOf({
      eventId: signal.eventId,
      pid: signal.pid,
      ...(signal.deviceRef !== '' ? { deviceRef: signal.deviceRef } : {}),
      ...(signal.features !== undefined ? { features: signal.features } : {}),
    });
    if (key === undefined) return;
    try {
      const seeds = await this.o.window.offer({ eventId: signal.eventId, pid: signal.pid, pattern: rule.pattern, key, position, receivedAtMs });
      out.push(...seeds);
    } catch (err) {
      this.warn({ kind: 'reassess-window', pattern: rule.pattern, topic: position.topic, partition: position.partition, offset: position.offset, attempt: 0, err: errSummary(err) }, '재평가 창을 갱신하지 못했다(같은 묶음을 다시 쓴다)');
      // 원래 오류의 메시지에는 Redis 키·값이 들 수 있어 실행기 로그로 넘기지 않는다
      throw new Error('trust.reassess window failed');
    }
  }

  #count(seeds: readonly CandidateSeed[]): void {
    if (this.#candidates === undefined) return;
    const counts = new Map<Pattern, number>();
    for (const s of seeds) counts.set(s.pattern, (counts.get(s.pattern) ?? 0) + 1);
    for (const [pattern, n] of counts) this.#candidates.inc({ pattern }, n);
  }

  private warn(o: object, msg: string): void {
    this.o.logger?.warn(o, msg);
  }
}

export interface TrustReassessOptions {
  readonly env: string;
  readonly pod: string;
  readonly brokers: string[];
  readonly groupId: string;
  readonly auth?: KafkaAuth;
  readonly schemas: SchemaSource;
  readonly readerSchemas: readonly unknown[];
  readonly redis: ReassessRedis;
  readonly clickhouse: Pick<ClickHouseHttp, 'insert'>;
  readonly publisher: CandidatePublisher;
  readonly registry?: Registry;
  readonly logger?: { warn(o: object, msg?: string): void };
  readonly startAt?: 'earliest' | 'latest';
  readonly maxRecords?: number;
  readonly maxWaitMs?: number;
  readonly drainTimeoutMs?: number;
  readonly now?: () => number;
}

/** 분석·관제 작업자와 같은 묶음 실행기로 telemetry.behavior 하나를 읽는다 */
export function startTrustReassess(o: TrustReassessOptions): BatchWorkerRun {
  const decode = createBehaviorDecoder({ source: o.schemas, readerSchemas: o.readerSchemas });
  const sink = new ReassessSink({
    window: new RedisReassessWindow(o.redis),
    raw: new ClickHouseBehaviorRawSink(o.clickhouse),
    publisher: o.publisher,
    now: o.now ?? Date.now,
    ...(o.logger ? { logger: o.logger } : {}),
    ...(o.registry ? { registry: o.registry } : {}),
  });
  return runBatchWorker<DecodedBehavior>({
    worker: TRUST_REASSESS_WORKER,
    env: o.env,
    pod: o.pod,
    brokers: o.brokers,
    groupId: o.groupId,
    topics: [TELEMETRY_BEHAVIOR_TOPIC],
    decode,
    sink,
    maxRecords: o.maxRecords ?? TRUST_REASSESS_BATCH.maxRecords,
    maxWaitMs: o.maxWaitMs ?? TRUST_REASSESS_BATCH.maxWaitMs,
    startAt: o.startAt ?? TRUST_REASSESS_START_AT,
    ...(o.auth ? { auth: o.auth } : {}),
    ...(o.registry ? { registry: o.registry } : {}),
    ...(o.logger ? { logger: o.logger } : {}),
    ...(o.drainTimeoutMs !== undefined ? { drainTimeoutMs: o.drainTimeoutMs } : {}),
  });
}
