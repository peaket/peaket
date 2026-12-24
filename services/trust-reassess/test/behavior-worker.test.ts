// F-04-21-trust 작업자 단위 시험 — 화면 거르기(B-T19), 원시 행, 재발행, 로그 개인정보, 지표, 설정.
// 정본: docs/streaming.md §2.4·§2.6·§5.4, docs/features/bot-defense.md §4.1·§8·§13(B-T19·F-04-21),
//       docs/security/asvs/bot-defense.md 2.4.1·16.3.3·16.3.4.
// 구현이 아직 없으면 need가 '파일이 아직 없다' 단언으로 실패한다(모듈을 못 찾는 수집 실패로 묶이지 않게).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { PlatformMetrics } from '../../../packages/platform/src/metrics.js';
import { createAvroEncoder } from '../../../packages/platform/src/avro-encoder.js';
import { avroSchemas, localSchemaIds } from '../../../packages/contracts/src/gen/avro/index.js';
import { describe, expect, test } from 'vitest';
import { need, needFn, needValue } from './support.js';

const T0 = Date.UTC(2026, 10, 23, 1, 0, 0);
const EVENT = '0b8f6f3e-1111-4c2a-9d0e-000000000001';
const EVENT_KEY = 'b2d9544b-ea3f-88ae-93f9-40e8920e4384';
const TOPIC = 'telemetry.behavior';
const FEATURES = {
  v: 1,
  windowMs: 60_000,
  pointerMoves: 12,
  pointerEntropy: 2.5,
  inputIntervalMeanMs: 120.123456,
  inputIntervalStdMs: 33.5,
  scrollEvents: 3,
  scrollDistancePx: 100,
} as const;

interface Decoded {
  record: string;
  key: string | null;
  schemaId: number | null;
  value: Record<string, unknown>;
}

interface BatchRecord {
  topic: string;
  partition: number;
  offset: string;
  timestamp: string;
  value: Decoded;
}

interface ClosedBatch {
  topic: string;
  partition: number;
  firstOffset: string;
  lastOffset: string;
  dedupToken: string;
  records: BatchRecord[];
  rejected: { topic: string; partition: number; offset: string; kafkaTs: string; schemaId: number | null; reason: string }[];
}

interface Seed {
  eventId: string;
  pid: string;
  pattern: string;
  evidenceCount: number;
  windowStartMs: number;
  detectedAtMs: number;
}

class FakeWindow {
  readonly offers: any[] = [];
  constructor(private readonly answer: (i: any) => readonly Seed[] = () => []) {}
  async offer(i: any): Promise<readonly Seed[]> {
    this.offers.push({ ...i });
    return this.answer(i);
  }
}

class FakeRaw {
  readonly inserts: { rows: Record<string, unknown>[]; token: string }[] = [];
  fail: unknown;
  async insert(rows: readonly Record<string, unknown>[], token: string): Promise<void> {
    if (this.fail) {
      const e = this.fail;
      this.fail = undefined;
      throw e;
    }
    this.inserts.push({ rows: rows.map((r) => ({ ...r })), token });
  }
  get rows(): Record<string, unknown>[] {
    return this.inserts.flatMap((i) => i.rows);
  }
}

class FakePublisher {
  readonly calls: Seed[][] = [];
  fail: unknown;
  async publish(candidates: readonly Seed[]): Promise<void> {
    this.calls.push(candidates.map((c) => ({ ...c })));
    if (this.fail) {
      const e = this.fail;
      this.fail = undefined;
      throw e;
    }
  }
  get candidates(): Seed[] {
    return this.calls.flat();
  }
}

class RecordingLogger {
  /** 첫째·둘째 인자를 모두 버리지 않고 기록한다(로그 누출을 놓치지 않게). */
  readonly calls: unknown[][] = [];
  warn(...args: unknown[]): void {
    this.calls.push(args);
  }
  info(...args: unknown[]): void {
    this.calls.push(args);
  }
}

/** 로그 인자·Error.message·중첩 객체 안의 글을 모두 펼친다. Error는 inspect가 message와 stack을 함께 보여 준다. */
const inspectLogs = (calls: readonly unknown[][]): string =>
  calls
    .map((args) => args.map((a) => inspect(a, { depth: 12, breakLength: Infinity, maxStringLength: 10_000 })).join(' '))
    .join('\n');

/** 객체·배열·Error를 재귀로 훑어 속성 이름을 모은다. 금지 필드가 로그에 붙었는지 본다. */
function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (value instanceof Error) {
    out.add('name');
    out.add('message');
    out.add('stack');
    if (value.cause !== undefined) keysDeep(value.cause, out);
    return out;
  }
  if (Array.isArray(value)) {
    for (const v of value) keysDeep(v, out);
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out.add(k);
      keysDeep(v, out);
    }
  }
  return out;
}

const signal = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  pid: 'pid-1',
  eventId: EVENT,
  journeyId: '0b8f6f3e-1111-4c2a-9d0e-0000000000aa',
  screen: 'LOBBY',
  deviceRef: 'dev-1',
  refMissing: false,
  netClass: 'HOSTING',
  asn: 64500,
  features: { ...FEATURES },
  ts: '2026-11-23T01:00:00.000Z',
  eventKey: EVENT_KEY,
  ...o,
});

const rec = (value: Record<string, unknown>, offset: string, record = 'BehaviorSignal'): BatchRecord => ({
  topic: TOPIC,
  partition: 0,
  offset,
  timestamp: String(T0),
  value: { record, key: String(value.pid ?? ''), schemaId: 8, value },
});

const batch = (records: BatchRecord[], rejected: ClosedBatch['rejected'] = []): ClosedBatch => {
  const first = records[0]?.offset ?? rejected[0]?.offset ?? '0';
  const last = records.at(-1)?.offset ?? rejected.at(-1)?.offset ?? '0';
  return { topic: TOPIC, partition: 0, firstOffset: first, lastOffset: last, dedupToken: `${TOPIC}:0:${first}:${last}`, records, rejected };
};

async function workerModule(): Promise<Record<string, any>> {
  return need('../src/worker.js');
}

async function makeSink(o: {
  window?: any;
  raw?: FakeRaw;
  publisher?: FakePublisher;
  logger?: RecordingLogger;
  registry?: unknown;
  now?: () => number;
} = {}) {
  const m = await workerModule();
  const ReassessSink = needValue<new (o: any) => { write(batch: ClosedBatch): Promise<void> }>(m, 'ReassessSink');
  const raw = o.raw ?? new FakeRaw();
  const publisher = o.publisher ?? new FakePublisher();
  const window = o.window ?? new FakeWindow();
  const sink = new ReassessSink({
    window,
    raw,
    publisher,
    now: o.now ?? (() => T0),
    ...(o.logger ? { logger: o.logger } : {}),
    ...(o.registry ? { registry: o.registry } : {}),
  });
  return { sink, raw, publisher, window };
}

describe('F-04-21-trust 작업자', () => {
  test('B-T19 ④ [ASVS v5.0.0-2.4.1] [ASVS v5.0.0-16.3.3] SEAT·PAYMENT 신호는 원시 표와 후보 수를 늘리지 않는다', async () => {
    const window = new FakeWindow();
    const { sink, raw, publisher } = await makeSink({ window });
    await sink.write(
      batch([
        rec(signal({ screen: 'LOBBY', pid: 'p-lobby' }), '1'),
        rec(signal({ screen: 'SEAT', pid: 'p-seat' }), '2'),
        rec(signal({ screen: 'PAYMENT', pid: 'p-pay' }), '3'),
        rec(signal({ screen: 'EVENT_DETAIL', pid: 'p-detail' }), '4'),
        rec(signal({ screen: 'UNRECOGNIZED', pid: 'p-unknown' }), '5'),
        rec(signal({ screen: 'LOBBY', pid: '' }), '6'),
        rec(signal({ screen: 'LOBBY', pid: 'p-no-event', eventId: '' }), '7'),
      ]),
    );

    // 원시 표에는 LOBBY·EVENT_DETAIL만, pid·eventId가 빈 신호는 없다.
    expect(raw.rows.map((r) => r.screen)).toEqual(['LOBBY', 'EVENT_DETAIL']);
    expect(raw.rows.map((r) => r.pid)).toEqual(['p-lobby', 'p-detail']);
    // 받아들인 두 신호는 deviceRef·features가 모두 있어 R1·R2를 각각 부른다(합 4회).
    expect(window.offers.map((o) => `${o.pid}:${o.pattern}`).sort()).toEqual([
      'p-detail:BEHAVIOR_REPLAY',
      'p-detail:DEVICE_SHARE',
      'p-lobby:BEHAVIOR_REPLAY',
      'p-lobby:DEVICE_SHARE',
    ]);
    // SEAT·PAYMENT·UNRECOGNIZED·빈 pid는 Redis(창)에도 닿지 않는다.
    for (const pid of ['p-seat', 'p-pay', 'p-unknown', 'p-no-event', '']) {
      expect(window.offers.some((o) => o.pid === pid), `창에 닿으면 안 되는 pid ${pid}`).toBe(false);
    }
    expect(publisher.calls).toEqual([]);

    // refMissing이면 R1(기기 공유)만 건너뛰고 R2는 계속 본다. 원시 행은 남는다.
    const w2 = new FakeWindow();
    const second = await makeSink({ window: w2 });
    await second.sink.write(batch([rec(signal({ pid: 'p-ref', refMissing: true, deviceRef: 'dev-x' }), '10')]));
    expect(w2.offers.map((o) => o.pattern)).toEqual(['BEHAVIOR_REPLAY']);
    expect(second.raw.rows).toHaveLength(1);
  });

  test('F-04-21 ③ [ASVS v5.0.0-16.3.3] 깨진 Avro·다른 레코드·필수 칸 없음은 원시 행과 후보를 만들지 않는다', async () => {
    const worker = await workerModule();
    const createBehaviorDecoder = needFn(worker, 'createBehaviorDecoder');
    const behaviorSchema = avroSchemas['peaket.telemetry.BehaviorSignal'];
    const PULSE_ID = 900;
    const decode = createBehaviorDecoder({
      source: {
        byId: async (id: number) => {
          if (id === localSchemaIds[`${TOPIC}-peaket.telemetry.BehaviorSignal`]) return behaviorSchema;
          if (id === PULSE_ID) return avroSchemas['peaket.telemetry.PipelinePulse'];
          throw new Error(`모르는 스키마 ${id}`);
        },
      },
      readerSchemas: [behaviorSchema],
    }) as (m: { topic: string; value: Uint8Array }) => Promise<any>;

    // 깨진 Avro(Confluent 머리 없음)
    const broken = await decode({ topic: TOPIC, value: Uint8Array.of(1, 2, 3) });
    expect(broken.kind, '깨진 Avro는 거절').toBe('rejected');

    // 다른 레코드(PipelinePulse)는 BehaviorSignal 작업자가 받지 않는다.
    const wrongEncoder = createAvroEncoder({
      schemaIds: { 'telemetry.behavior-peaket.telemetry.PipelinePulse': PULSE_ID },
      schemas: avroSchemas,
      produces: [{ topic: TOPIC, record: 'peaket.telemetry.PipelinePulse' }],
    });
    const wrong = wrongEncoder.encode(TOPIC, 'peaket.telemetry.PipelinePulse', { kind: 'PULSE', topic: 'telemetry.queue', partition: 0, producedAt: '2026-11-23T01:00:00.000Z' });
    expect((await decode({ topic: TOPIC, value: wrong })).kind, '다른 레코드는 거절').toBe('rejected');

    // 계약을 채운 BehaviorSignal은 받는다(위 거절이 '무엇이든 거절'로 통과하지 않게).
    const encoder = createAvroEncoder({
      schemaIds: localSchemaIds,
      schemas: avroSchemas,
      produces: [{ topic: TOPIC, record: 'peaket.telemetry.BehaviorSignal' }],
    });
    const ok = encoder.encode(TOPIC, 'peaket.telemetry.BehaviorSignal', signal());
    const decoded = await decode({ topic: TOPIC, value: ok });
    expect(decoded.kind).toBe('record');
    expect(decoded.recordName).toBe('peaket.telemetry.BehaviorSignal');

    // 실행기가 넘긴 거절 위치는 싱크를 부르지 않는다. 필수 칸(pid·eventId)이 빈 디코드 값도 버린다.
    const { sink, raw, publisher } = await makeSink();
    await sink.write(
      batch([], [{ topic: TOPIC, partition: 0, offset: '1', kafkaTs: String(T0), schemaId: null, reason: 'DESERIALIZE' }]),
    );
    expect(raw.inserts).toEqual([]);
    expect(publisher.calls).toEqual([]);
    await sink.write(batch([rec(signal({ pid: '' }), '2'), rec(signal({ eventId: '' }), '3')]));
    expect(raw.inserts).toEqual([]);
    expect(publisher.calls).toEqual([]);
  });

  test('F-04-21 ④ [ASVS v5.0.0-16.3.3] 원시 행에는 journeyId가 없고 features는 계약 칸만 있다', async () => {
    const { sink, raw } = await makeSink();
    await sink.write(
      batch([
        rec(
          signal({
            journeyId: 'journey-secret-value',
            features: { ...FEATURES, mouseSpeed: 9, extra: 'not-contract' },
            screen: 'EVENT_DETAIL',
            pid: 'pid-raw',
            deviceRef: 'dev-raw',
            netClass: 'PROXY',
            asn: 64501,
          }),
          '7',
        ),
      ]),
    );
    const row = raw.rows[0]!;
    expect(Object.keys(row).sort()).toEqual(
      ['asn', 'deviceRef', 'eventId', 'eventKey', 'featuresJson', 'netClass', 'offset', 'partition', 'pid', 'receivedAtMs', 'refMissing', 'screen', 'tsMs'],
    );
    expect(row).not.toHaveProperty('journeyId');
    expect(JSON.stringify(row)).not.toContain('journey-secret-value');
    expect(JSON.parse(String(row.featuresJson))).toEqual(FEATURES);
    expect(row).toMatchObject({
      eventId: EVENT,
      eventKey: EVENT_KEY,
      pid: 'pid-raw',
      deviceRef: 'dev-raw',
      refMissing: false,
      screen: 'EVENT_DETAIL',
      netClass: 'PROXY',
      asn: 64501,
      tsMs: Date.parse('2026-11-23T01:00:00.000Z'),
      receivedAtMs: T0,
      partition: 0,
      offset: '7',
    });

    // 소스 정적 검사: 원시 행을 만드는 두 파일이 journeyId를 이름으로 꺼내지 않는다.
    const src = fileURLToPath(new URL('../src', import.meta.url));
    expect(existsSync(src), 'services/trust-reassess/src가 아직 없다').toBe(true);
    if (!existsSync(src)) return;
    const files = ['domain/reassess.ts', 'adapters/clickhouse-behavior-raw-sink.ts'];
    expect(readdirSync(src, { recursive: true }).length).toBeGreaterThan(0);
    for (const f of files) {
      const file = join(src, f);
      expect(existsSync(file), `${f}가 아직 없다`).toBe(true);
      if (existsSync(file)) expect(readFileSync(file, 'utf8'), f).not.toContain('journeyId');
    }
  });

  test('F-04-21 ⑤ [ASVS v5.0.0-16.3.4] 후보 발행 실패는 같은 묶음을 다시 쓰고 같은 eventKey를 다시 낸다', async () => {
    const domain = await need('../src/domain/reassess.js');
    const memory = await need('../src/adapters/memory-reassess-window.js');
    const R1 = needValue<any>(domain, 'R1_DEVICE_SHARE');
    const candidateEventKey = needFn(domain, 'candidateEventKey');
    const MemoryWindow = needValue<new () => any>(memory, 'MemoryReassessWindow');
    const window = new MemoryWindow();
    const publisher = new FakePublisher();
    const raw = new FakeRaw();
    const { sink } = await makeSink({ window, publisher, raw });

    const records = ['pid-1', 'pid-2', 'pid-3', 'pid-4', 'pid-5'].map((pid, i) =>
      rec(signal({ pid, deviceRef: 'dev-1' }), String(10 + i)),
    );
    publisher.fail = new Error('publish down');
    await expect(sink.write(batch(records))).rejects.toThrow('publish down');
    expect(raw.inserts).toHaveLength(1);
    expect(publisher.calls).toHaveLength(1);

    // 같은 묶음을 다시 쓴다: 원시 행은 같은 중복 거르기 표시, 후보는 같은 windowStart·detectedAt.
    await sink.write(batch(records));
    expect(raw.inserts).toHaveLength(2);
    expect(raw.inserts[0]!.token).toBe(raw.inserts[1]!.token);
    expect(publisher.calls).toHaveLength(2);
    const keys = publisher.calls.map((call) =>
      call.map((s) => candidateEventKey({ eventId: s.eventId, pid: s.pid, pattern: s.pattern, windowStartMs: s.windowStartMs })).sort(),
    );
    expect(keys[1]).toEqual(keys[0]);
    expect(publisher.candidates).toHaveLength(10);
    expect(new Set(publisher.candidates.map((s) => s.windowStartMs))).toEqual(new Set([T0]));
    expect(new Set(publisher.candidates.map((s) => s.detectedAtMs))).toEqual(new Set([T0]));
  });

  test('F-04-21 ⑥ [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.3.4] 실패 로그에 pid·deviceRef·지문·features 원문이 없다', async () => {
    const exact = JSON.stringify(FEATURES);
    const secrets = {
      pid: 'pid-secret-111',
      deviceRef: 'dev-secret-222',
      eventId: 'event-secret-333',
      eventKey: 'event-key-secret-444',
      fingerprint: 'e51995697257720dfbe02231097ed4c009c78eaa34abb5a4fc9efa895a00b7de',
      features: exact,
      featuresJson: exact,
      redisKey: 'tr:ra:dev:{dev-secret-222}:event-secret-333',
    };
    const secretValues = Object.values(secrets);
    const boom = (where: string) => new Error(`${where} ${secretValues.join(' ')}`);
    // 스캐너 자체 점검: Error.message·둘째 인자·중첩 문자열이 secretValues 전체를 실제로 찾아내는지 먼저 확인한다.
    const probe = inspectLogs([
      [
        { featuresJson: exact, eventKey: secrets.eventKey, fingerprint: secrets.fingerprint, pid: secrets.pid, err: new Error(`probe ${secretValues.join(' ')}`) },
        `msg ${secrets.redisKey}`,
      ],
    ]);
    for (const value of secretValues) expect(probe, '로그 스캐너').toContain(value);
    expect(keysDeep([{ featuresJson: exact, redisKey: secrets.redisKey }]).has('featuresJson')).toBe(true);
    expect(keysDeep([{ featuresJson: exact, redisKey: secrets.redisKey }]).has('redisKey')).toBe(true);
    const logger = new RecordingLogger();

    // ① Error를 던지는 Redis 실패: Error.message·stack까지 로그에 실리면 안 된다.
    const failWindow = {
      async offer() {
        throw boom('redis');
      },
    };
    const first = await makeSink({ window: failWindow, logger });
    await expect(first.sink.write(batch([rec(signal({ pid: secrets.pid, deviceRef: secrets.deviceRef, eventId: secrets.eventId }), '1')]))).rejects.toThrow();

    // ② 중첩 fieldsJson·redisKey를 담은 객체를 던지는 ClickHouse 실패: JSON.stringify만 보면 놓친다.
    const raw = new FakeRaw();
    raw.fail = { kind: 'clickhouse', featuresJson: exact, redisKey: secrets.redisKey, pid: secrets.pid };
    const second = await makeSink({ raw, logger });
    await expect(second.sink.write(batch([rec(signal({ pid: secrets.pid, deviceRef: secrets.deviceRef, eventId: secrets.eventId }), '2')]))).rejects.toBeDefined();

    // ③ 문자열을 던지는 발행 실패: 실제 후보가 있어 발행기가 불려야 한다(빈 목록 발행을 요구하지 않는다).
    const seed: Seed = { eventId: secrets.eventId, pid: secrets.pid, pattern: 'DEVICE_SHARE', evidenceCount: 5, windowStartMs: T0, detectedAtMs: T0 };
    const publishWindow = new FakeWindow((i) => (i.pattern === 'DEVICE_SHARE' ? [seed] : []));
    const publisher = new FakePublisher();
    publisher.fail = `publish ${secretValues.join(' ')}`;
    const third = await makeSink({ window: publishWindow, publisher, logger });
    await expect(third.sink.write(batch([rec(signal({ pid: secrets.pid, deviceRef: secrets.deviceRef, eventId: secrets.eventId }), '3')]))).rejects.toBeDefined();
    expect(publisher.calls).toHaveLength(1);
    expect(publisher.calls[0]).toHaveLength(1);

    // 로거의 모든 인자(객체·메시지)·Error.message·중첩 문자열을 펼쳐서 비밀값을 찾는다.
    const text = `${inspectLogs(logger.calls)}\n${JSON.stringify(logger.calls)}`;
    for (const [name, value] of Object.entries(secrets)) expect(text, name).not.toContain(value);

    // 금지 필드가 로그 객체에 붙으면 안 된다(featuresJson·redisKey 포함).
    const keys = keysDeep(logger.calls);
    for (const field of ['pid', 'deviceRef', 'eventId', 'eventKey', 'fingerprint', 'features', 'featuresJson', 'key', 'redisKey']) {
      expect(keys.has(field), `금지 필드 ${field}`).toBe(false);
    }

    // 위치·종류는 남고, err은 짧은 요약 글이어야 한다.
    const logs = logger.calls.flatMap((args) => args.filter((a): a is Record<string, unknown> => a !== null && typeof a === 'object' && !(a instanceof Error)));
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.some((log) => Object.keys(log).some((k) => ['kind', 'pattern', 'topic', 'partition', 'offset', 'attempt', 'err'].includes(k)))).toBe(true);
    const errs = logs.filter((log) => 'err' in log).map((log) => log.err);
    expect(errs.length).toBeGreaterThan(0);
    for (const err of errs) {
      const summary = inspect(err, { depth: 6, breakLength: Infinity, maxStringLength: 10_000 });
      expect(summary.length).toBeLessThan(300);
      for (const value of secretValues) expect(summary, 'err 요약').not.toContain(value);
    }
  });

  test('F-04-21 ⑦ [ASVS v5.0.0-16.3.4] trust_reassess_candidates_total{pattern}이 발행한 후보만 센다', async () => {
    const registry = new PlatformMetrics('trust-reassess').registry;
    const seed = (pattern: string): Seed => ({ eventId: EVENT, pid: 'pid-1', pattern, evidenceCount: 5, windowStartMs: T0, detectedAtMs: T0 });
    const window = new FakeWindow((i) => (i.pattern === 'DEVICE_SHARE' ? [seed('DEVICE_SHARE')] : []));
    const publisher = new FakePublisher();
    publisher.fail = new Error('publish down');
    const { sink } = await makeSink({ window, publisher, registry });

    await expect(sink.write(batch([rec(signal({ pid: 'pid-1' }), '1')]))).rejects.toThrow('publish down');
    let text = await registry.metrics();
    expect(text).not.toMatch(/trust_reassess_candidates_total\{pattern="DEVICE_SHARE"\} [1-9]/);

    await sink.write(batch([rec(signal({ pid: 'pid-1' }), '1')]));
    text = await registry.metrics();
    expect(text).toMatch(/trust_reassess_candidates_total\{pattern="DEVICE_SHARE"\} 1/);
    // 지표에 pid·기기 가명이 붙지 않는다(라벨은 pattern 하나).
    expect(text).not.toContain('pid-1');
  });

  test('F-04-21 ⑪ 설정: ClickHouse·Redis 주소가 없으면 시작하지 않는다', async () => {
    const main = await need('../src/main.js');
    const load = needFn(main, 'loadTrustReassessConfig');
    const base = {
      PEAKET_ENV: 'ci',
      PEAKET_TELEMETRY_KAFKA_BROKERS: '127.0.0.1:9092',
      PEAKET_TRUST_REDIS_URL: 'redis://127.0.0.1:6379',
      PEAKET_SCHEMA_IDS_FILE: fileURLToPath(new URL('../../../packages/contracts/src/gen/avro/local-schema-ids.json', import.meta.url)),
    };
    expect(() => load(base)).toThrow(/PEAKET_TRUST_CLICKHOUSE_URL/);
    expect(() => load({ ...base, PEAKET_TRUST_CLICKHOUSE_URL: 'http://127.0.0.1:8123', PEAKET_TRUST_REDIS_URL: '' })).toThrow(/PEAKET_TRUST_REDIS/);
    expect(() => load({ ...base, PEAKET_TRUST_CLICKHOUSE_URL: 'http://127.0.0.1:8123' })).not.toThrow();
  });

  test('F-04-21 ⑫ 작업자 상수: 그룹·묶음·시작 위치가 정본과 같다', async () => {
    const worker = await workerModule();
    expect(worker.TRUST_REASSESS_WORKER).toBe('trust-reassess');
    const groupOf = needFn(worker, 'trustReassessGroupId');
    expect(groupOf('ci')).toBe('peaket.trust-reassess.ci');
    expect(worker.TRUST_REASSESS_BATCH).toEqual({ maxRecords: 10_000, maxWaitMs: 1_000 });
    expect(worker.TRUST_REASSESS_START_AT).toBe('latest');
  });
});
