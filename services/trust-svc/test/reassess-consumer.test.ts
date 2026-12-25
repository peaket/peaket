// trust-svc 후보 소비 실행기(F-04-21-consume, 계획 §3.3·§3.5·§6.1).
// 실제 Kafka에 붙지 않고 runBatchWorker 경계만 가짜로 바꿔 조립(LATEST·전용 그룹·묶음 크기·sink가 처리기를 기다림)을 본다.
// decode는 실제 공용 Avro 리더로 계약 판 바이트를 읽어, 깨진 바이트·모르는 스키마·계약 위반을 거절로 돌리는지 본다.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { UnknownSchemaError, createAvroEncoder } from '@peaket/platform/avro';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { telemetryEncoder } from './avro-telemetry.js';
import { AT_MS, candidate, KEY, load, member, need } from './reassess-support.js';

const TOPIC = 'telemetry.trust-candidates';
const RECORD = 'peaket.telemetry.TrustCandidate';
const BATCH_KEY = `${TOPIC}-${RECORD}`;

const worker = vi.hoisted(() => ({
  calls: [] as unknown[],
  run: { started: Promise.resolve(), stop: async () => undefined },
}));

vi.mock(import('@peaket/platform/stream-worker'), async (importOriginal) => {
  // 실제 모듈의 reader·schema source는 그대로 쓰고 실행기만 바꾼다(Kafka 경계, 계획 §6.1).
  // 실행기 자체는 packages/platform 시험이 진짜로 덮는다(batch-consumer.test.ts).
  const actual = await importOriginal();
  return {
    ...actual,
    runBatchWorker: (o: unknown) => {
      worker.calls.push(o);
      return worker.run;
    },
  };
});

interface ConsumedMessage {
  topic: string;
  partition: number;
  offset: bigint;
  key: string | null;
  value: Buffer;
  headers: Record<string, string>;
  timestamp: number;
}

type DecodeOutcome =
  | { kind: 'record'; recordName: string; schemaId: number; value: unknown; unrecognized: unknown[] }
  | { kind: 'rejected'; schemaId: number | null; reason: string };

interface ClosedBatch {
  topic: string;
  partition: number;
  firstOffset: string;
  lastOffset: string;
  dedupToken: string;
  records: { topic: string; partition: number; offset: string; timestamp: string; value: unknown }[];
  rejected: unknown[];
}

interface WorkerOptions {
  worker: string;
  env: string;
  pod: string;
  groupId: string;
  topics: string[];
  decode(m: ConsumedMessage): Promise<DecodeOutcome>;
  sink: { table: string; write(b: ClosedBatch): Promise<void> };
  maxRecords: number;
  maxWaitMs: number;
  startAt?: 'earliest' | 'latest';
}

interface SchemaSource {
  byId(id: number): Promise<unknown>;
}

interface ConsumerModule {
  TRUST_CANDIDATES_TOPIC: string;
  TRUST_CANDIDATE_RECORD: string;
  TRUST_CANDIDATE_BATCH: { maxRecords: number; maxWaitMs: number };
  trustCandidateGroupId(env: string): string;
  startTrustCandidateConsumer(o: {
    env: string;
    pod: string;
    brokers: string[];
    schemas: SchemaSource;
    readerSchemas: readonly unknown[];
    handler: { run(c: unknown): Promise<void> };
    logger?: { warn(o: object, msg?: string): void };
    maxRecords?: number;
    maxWaitMs?: number;
  }): { started: Promise<void>; stop(): Promise<void> };
}

const schemaIds = {
  [BATCH_KEY]: 14,
} as const;
const candidateEncoder = createAvroEncoder({ schemaIds, schemas: avroSchemas, produces: [{ topic: TOPIC, record: RECORD }] });

function payload(o: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: 'ev-f0421-consume',
    pid: 'pid-contract-1',
    pattern: 'DEVICE_SHARE',
    evidenceCount: 5,
    windowStart: AT_MS - 60_000,
    detectedAt: AT_MS,
    eventKey: KEY(4001),
    ...o,
  };
}

function bytesOf(o: Record<string, unknown> = {}): Buffer {
  return candidateEncoder.encode(TOPIC, RECORD, payload(o));
}

// 공용 인코더는 빈 글자를 계약 위반으로 먼저 막는다. 디코더의 계약 검증을 보려면 avsc로 직접 만든 바이트가 필요하다
const platformRequire = createRequire(new URL('../../../packages/platform/package.json', import.meta.url));
const avsc = platformRequire('avsc') as { Type: { forSchema(schema: unknown): { toBuffer(v: unknown): Buffer } } };
const rawCandidate = avsc.Type.forSchema(avroSchemas['peaket.telemetry.TrustCandidate']);

/** Confluent 머리(매직 0 + 스키마 ID 14) + avsc 본문. 빈 값·0 같은 계약 위반을 그대로 싣는다 */
function rawBytesOf(o: Record<string, unknown> = {}): Buffer {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(14, 1);
  return Buffer.concat([head, rawCandidate.toBuffer(payload(o))]);
}

function msg(value: Buffer): ConsumedMessage {
  return { topic: TOPIC, partition: 0, offset: 1n, key: 'pid-contract-1', value, headers: {}, timestamp: AT_MS };
}

/** 두 레코드(후보·판정)의 스키마를 모두 아는 원천. 모르는 ID는 UnknownSchemaError로 거절된다 */
function schemas(): SchemaSource {
  const byName = avroSchemas as Readonly<Record<string, unknown>>;
  return {
    async byId(id: number) {
      if (id === 14) return byName['peaket.telemetry.TrustCandidate'];
      if (id === 55) return byName['peaket.telemetry.TrustVerdict'];
      throw new UnknownSchemaError(`모르는 스키마 ID ${id}`);
    },
  };
}

function batch(records: ClosedBatch['records']): ClosedBatch {
  return { topic: TOPIC, partition: 0, firstOffset: '0', lastOffset: String(Math.max(0, records.length - 1)), dedupToken: `${TOPIC}:0:0:0`, records, rejected: [] };
}

let mod: ConsumerModule | null = null;

async function consumer(): Promise<ConsumerModule> {
  return need(mod, 'reassess-consumer 모듈');
}

beforeAll(async () => {
  mod = await load<ConsumerModule>('../src/modules/scoring/consumer/reassess-consumer.js');
}, 30_000);

beforeEach(() => {
  worker.calls.length = 0;
});

describe('F-04-21-consume 후보 소비 실행기', () => {
  test('F-04-21-consume 소비자는 LATEST·전용 그룹·묶음 성공 뒤 커밋으로 조립된다', async () => {
    const m = await consumer();
    expect(m.TRUST_CANDIDATES_TOPIC, 'TRUST_CANDIDATES_TOPIC 공개 심볼').toBeDefined();
    expect(m.TRUST_CANDIDATE_RECORD, 'TRUST_CANDIDATE_RECORD 공개 심볼').toBeDefined();
    expect(m.TRUST_CANDIDATE_BATCH, 'TRUST_CANDIDATE_BATCH 공개 심볼').toBeDefined();
    expect(typeof m.trustCandidateGroupId).toBe('function');
    expect(typeof m.startTrustCandidateConsumer).toBe('function');
    const calls: unknown[] = [];
    const run = m.startTrustCandidateConsumer({
      env: 'ci',
      pod: 'pod-1',
      brokers: ['127.0.0.1:1'],
      schemas: schemas(),
      readerSchemas: [avroSchemas['peaket.telemetry.TrustCandidate'], avroSchemas['peaket.telemetry.TrustVerdict']],
      handler: { run: async (c) => void calls.push(c) },
    });
    expect(run.started).toBe(worker.run.started);
    expect(worker.calls).toHaveLength(1);
    const opts = worker.calls[0] as WorkerOptions;
    expect(opts.worker).toBe('trust-svc-reassess');
    expect(opts.groupId).toBe('peaket.trust-svc.reassess.ci');
    expect(m.trustCandidateGroupId('ci')).toBe('peaket.trust-svc.reassess.ci');
    expect(opts.topics).toEqual([m.TRUST_CANDIDATES_TOPIC]);
    expect(m.TRUST_CANDIDATES_TOPIC).toBe(TOPIC);
    expect(m.TRUST_CANDIDATE_RECORD).toBe(RECORD);
    expect(opts.startAt).toBe('latest');
    expect(opts.maxRecords).toBe(m.TRUST_CANDIDATE_BATCH.maxRecords);
    expect(opts.maxWaitMs).toBe(m.TRUST_CANDIDATE_BATCH.maxWaitMs);
    expect(opts.sink.table).toBe(TOPIC);

    // sink는 레코드를 차례로 처리기에 넘기고, 처리기가 끝날 때까지 기다린다
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = new Promise<void>((r) => (entered = r));
    let settled = false;
    m.startTrustCandidateConsumer({
      env: 'ci',
      pod: 'pod-2',
      brokers: ['127.0.0.1:1'],
      schemas: schemas(),
      readerSchemas: [],
      handler: {
        run: async (c) => {
          calls.push(c);
          entered();
          await gate;
        },
      },
    });
    const slowOpts = worker.calls.at(-1) as WorkerOptions;
    const c = candidate({ eventKey: KEY(4101) });
    const writing = slowOpts.sink.write(batch([{ topic: TOPIC, partition: 0, offset: '0', timestamp: '0', value: c }]));
    writing.then(() => (settled = true));
    await first;
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await writing;
    expect(settled).toBe(true);
    expect(calls).toEqual([c]);

    // 처리기가 던지면 sink도 거부한다. runBatchWorker가 같은 묶음을 다시 쓰고 오프셋을 커밋하지 않는다
    m.startTrustCandidateConsumer({
      env: 'ci',
      pod: 'pod-3',
      brokers: ['127.0.0.1:1'],
      schemas: schemas(),
      readerSchemas: [],
      handler: {
        run: async () => {
          throw new Error('handler failed');
        },
      },
    });
    const failingOpts = worker.calls.at(-1) as WorkerOptions;
    await expect(failingOpts.sink.write(batch([{ topic: TOPIC, partition: 0, offset: '0', timestamp: '0', value: c }]))).rejects.toThrow('handler failed');
  });

  test('F-04-21-consume 계약을 벗어난 후보는 거절로 세고 커밋한다', async () => {
    const m = await consumer();
    m.startTrustCandidateConsumer({
      env: 'ci',
      pod: 'pod-contract',
      brokers: ['127.0.0.1:1'],
      schemas: schemas(),
      readerSchemas: [avroSchemas['peaket.telemetry.TrustCandidate'], avroSchemas['peaket.telemetry.TrustVerdict']],
      handler: { run: async () => undefined },
    });
    const opts = worker.calls.at(-1) as WorkerOptions;

    // 정상: 계약 판을 도메인 후보로 푼다
    const ok = await opts.decode(msg(bytesOf()));
    expect(ok.kind).toBe('record');
    if (ok.kind !== 'record') throw new Error('정상 후보가 거절됐다');
    expect(ok.value).toEqual({
      eventId: 'ev-f0421-consume',
      pid: 'pid-contract-1',
      pattern: 'DEVICE_SHARE',
      evidenceCount: 5,
      windowStartMs: AT_MS - 60_000,
      detectedAtMs: AT_MS,
      eventKey: KEY(4001),
    });

    // 깨진 바이트·모르는 스키마 ID
    const broken = await opts.decode(msg(Buffer.from([0, 0, 0, 0, 14, 1, 2])));
    expect(broken).toMatchObject({ kind: 'rejected', reason: 'DESERIALIZE' });
    const unknown = Buffer.from(bytesOf());
    unknown.writeUInt32BE(999, 1);
    expect(await opts.decode(msg(unknown))).toMatchObject({ kind: 'rejected', reason: 'UNKNOWN_SCHEMA' });

    // 다른 레코드(TrustVerdict). IO-02: REALTIME PASS는 journeyId가 필요하므로, 계약을 지키는 REASSESS 판정으로 만든다
    const verdictBytes = telemetryEncoder().encode('telemetry.trust-verdicts', 'peaket.telemetry.TrustVerdict', {
      eventId: 'ev-f0421-consume',
      pid: 'pid-verdict-other',
      refMissing: false,
      category: 'CHALLENGED',
      action: 'NONE',
      source: 'REASSESS',
      shadow: true,
      occurredAt: new Date(AT_MS).toISOString(),
      eventKey: KEY(4002),
    });
    expect(await opts.decode(msg(verdictBytes))).toMatchObject({ kind: 'rejected', reason: 'DESERIALIZE' });

    // 계약 위반(빈 값·0 이하 근거 수·UUID가 아닌 eventKey)
    for (const bad of [rawBytesOf({ eventId: '' }), rawBytesOf({ pid: '' }), rawBytesOf({ evidenceCount: 0 }), rawBytesOf({ eventKey: 'not-a-uuid' })]) {
      expect(await opts.decode(msg(bad))).toMatchObject({ kind: 'rejected', reason: 'DESERIALIZE' });
    }
  });

  test('F-04-21-consume local·ci는 레지스트리 없이 계약 판으로 읽고, 그 밖은 주소 없이 시작하지 않는다', async () => {
    const m = await consumer();
    // type-escape: 동적 가져오기라 모듈 모양을 시험 쪽 타입으로 알 수 없다(계획 §6)
    const select = member<(env: string, registryUrl?: string) => SchemaSource>(m as unknown as Record<string, unknown>, 'trustCandidateSchemaSource', 'reassess-consumer.ts');

    for (const env of ['local', 'ci']) {
      const source = select(env);
      // 로컬 번호는 주제 이름 차례라 토픽이 늘면 밀린다(ADR-0357 결정 4)
      const schema = (await source.byId(localSchemaIds['telemetry.trust-candidates-peaket.telemetry.TrustCandidate']!)) as { name: string };
      expect(schema.name).toBe('TrustCandidate');
      await expect(source.byId(99)).rejects.toMatchObject({ name: 'UnknownSchemaError' });
    }
    expect(() => select('prod')).toThrow(/PEAKET_SCHEMA_REGISTRY_URL|스키마 레지스트리/);
    // 주소가 있으면 운영에서도 소비자를 조립할 수 있다(조회는 하지 않는다)
    expect(typeof select('prod', 'http://127.0.0.1:8081').byId).toBe('function');
  });

  test('F-04-21-consume 정적 검사: 소비자는 후보 토픽 밖의 Kafka 토픽과 tr:rc: 밖의 Redis 키를 새로 만들지 않는다', async () => {
    const m = await consumer();
    const dir = new URL('../src/modules/scoring/', import.meta.url);
    const consumerSrc = readFileSync(new URL('consumer/reassess-consumer.ts', dir), 'utf8');
    const dedupeSrc = readFileSync(new URL('adapters/redis-candidate-dedupe.ts', dir), 'utf8');
    const code = (s: string) =>
      s
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');

    const topics = new Set([...code(consumerSrc).matchAll(/['"](telemetry\.[a-z.-]+)['"]/g)].map((x) => x[1]));
    expect([...topics]).toEqual([m.TRUST_CANDIDATES_TOPIC]);

    const keys = [...code(dedupeSrc).matchAll(/['"](tr:[^'"]*)['"]/g)].map((x) => x[1]!);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k.startsWith('tr:rc:'), k).toBe(true);
  });
});
