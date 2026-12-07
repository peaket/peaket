// F-04-21-trust 통합 시험 — 실제 Kafka 3.9.2·Valkey 8.1·ClickHouse 24.12에서 R1/R2·화면 거르기·재읽기.
//
// 실행: Docker 엔진을 잡은 뒤 `corepack pnpm --filter @peaket/trust-reassess test:integration`
// (2026-12-07 합치기 게이트 MQ-01에서 처음 실제로 돌려 시험 조립 결함 셋을 고쳤다. 계획 '리뷰'의 합치기 게이트 지적 절)
// 필요한 것: Kafka `apache/kafka:3.9.2`, Valkey `valkey/valkey:8.1-alpine`, ClickHouse `clickhouse/clickhouse-server:24.12`.
// 한계: ClickHouse 24.12는 운영 대상 26.8 LTS와 다르고, local kind에는 ClickHouse가 없어 여기서만 컨테이너로 띄운다.
// 이 파일은 `startTrustReassess`를 같은 프로세스에서 띄운다(발행기 교체로 '발행 전 정지'를 결정적으로 만든다).
// 전체 `dist/main.js` 자식 프로세스 기동·SIGTERM 배수는 다음 Docker 게이트에서 더한다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { avroSchemas, localSchemaIds } from '../../../packages/contracts/src/gen/avro/index.js';
import { telemetryTrustCandidate } from '../../../packages/contracts/src/gen/avro/peaket-telemetry-TrustCandidate.js';
import { createAvroEncoder } from '../../../packages/platform/src/avro-encoder.js';
import { createAvroReader } from '../../../packages/platform/src/avro-reader.js';
import { PlatformMetrics } from '../../../packages/platform/src/metrics.js';
import { createHotRedis, type HotRedis } from '../../../packages/platform/src/redis.js';
import { createKafkaAdmin, createKafkaConsumer, createKafkaProducer, type KafkaProducer } from '../../../packages/platform/src/stream-worker.js';
import { startKafka, startValkey, type KafkaContainer, type ValkeyContainer } from '../../../packages/platform/test-int/containers.js';
import { KafkaCandidatePublisher } from '../src/adapters/kafka-candidate-publisher.js';
import { ClickHouseHttp } from '../src/clickhouse.js';
import { candidateEventKey } from '../src/domain/reassess.js';
import { migrateTrust } from '../src/migrate.js';
import { startTrustReassess } from '../src/worker.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WRITER_PASSWORD = 'It-Trust-Writer-1';
const BEHAVIOR = 'peaket.telemetry.BehaviorSignal';
const CANDIDATE = 'peaket.telemetry.TrustCandidate';
const BEHAVIOR_TOPIC = 'telemetry.behavior';
const CANDIDATE_TOPIC = 'telemetry.trust-candidates';
const FEATURES = { v: 1, windowMs: 60_000, pointerMoves: 12, pointerEntropy: 2.5, inputIntervalMeanMs: 120.123, inputIntervalStdMs: 33.5, scrollEvents: 3, scrollDistancePx: 100 };

let kafka: KafkaContainer;
let valkey: ValkeyContainer;
let ch: ClickHouseContainer;
let admin: ClickHouseHttp;
let writer: ClickHouseHttp;
let redis: HotRedis;
let producer: KafkaProducer;
let encoder: ReturnType<typeof createAvroEncoder>;
let candidateReader: ReturnType<typeof createAvroReader>;
let registry: PlatformMetrics['registry'];

/** 주석 줄을 지우고 문장 단위로 나눈다(analytics/0001의 ${...} 치환 뒤 실행). */
const sqlStatements = (sql: string): string[] =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

const signal = (o: Record<string, unknown> = {}) => ({
  pid: 'pid-1',
  eventId: randomUUID(),
  journeyId: randomUUID(),
  screen: 'LOBBY',
  deviceRef: 'dev-1',
  refMissing: false,
  netClass: 'HOSTING',
  asn: 64500,
  features: { ...FEATURES },
  ts: new Date().toISOString(),
  eventKey: randomUUID(),
  ...o,
});

const until = async (cond: () => Promise<boolean>, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms;
  for (;;) {
    if (await cond().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`기다리던 ${what}이(가) ${ms}ms 안에 오지 않았다`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

const rawCount = async (eventId: string): Promise<number> => {
  const rows = await ch.rows<{ c: string }>('SELECT count() c FROM trust.behavior_raw WHERE event_id = {eventId:String}', { eventId });
  return Number(rows[0]!.c);
};

const send = async (messages: Record<string, unknown>[]): Promise<void> => {
  await producer.send({
    topic: BEHAVIOR_TOPIC,
    messages: messages.map((m) => ({ key: String(m.pid), value: encoder.encode(BEHAVIOR_TOPIC, BEHAVIOR, m) })),
  });
};

/** 토픽 파티션 0의 높은 물표(끝 오프셋 + 1) */
async function highWater(topic: string): Promise<number> {
  const admin = createKafkaAdmin({ brokers: kafka.brokers, clientId: `it-admin-${randomUUID()}` });
  await admin.connect();
  try {
    const rows = await admin.fetchTopicOffsets(topic);
    return Number(rows.find((r) => r.partition === 0)?.high ?? 0);
  } finally {
    await admin.disconnect();
  }
}

/**
 * 후보 토픽을 처음부터 읽어 eventId가 맞는 후보를 모으고, done(모은 후보, 방금 읽은 오프셋)이 참이면 끝낸다.
 * Confluent 클라이언트는 subscribe의 fromBeginning을 받지 않는다(KafkaJSError). 작업자와 같이 auto.offset.reset으로 처음부터 읽는다(MQ-01).
 */
async function readCandidates(eventId: string, done: (found: readonly Record<string, unknown>[], offset: number) => boolean, what: string, timeoutMs = 30_000): Promise<Record<string, unknown>[]> {
  const consumer = createKafkaConsumer({ brokers: kafka.brokers, clientId: `it-cand-${randomUUID()}`, groupId: `it-cand-${randomUUID()}`, extra: { 'auto.offset.reset': 'earliest' } });
  await consumer.connect();
  await consumer.subscribe({ topics: [CANDIDATE_TOPIC] });
  const found: Record<string, unknown>[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${what}이(가) ${timeoutMs}ms 안에 끝나지 않았다(모은 후보 ${found.length}건)`)), timeoutMs);
      void consumer
        .run({
          eachMessage: async ({ message }) => {
            const out = await candidateReader.decode(CANDIDATE_TOPIC, message.value ?? new Uint8Array());
            if (out.kind === 'record' && (out.value as Record<string, unknown>).eventId === eventId) found.push(out.value as Record<string, unknown>);
            if (done(found, Number(message.offset))) {
              clearTimeout(timer);
              resolve();
            }
          },
        })
        .catch((err: unknown) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  } finally {
    await consumer.disconnect();
  }
  return found;
}

/** eventId의 후보가 count건 모이면 바로 끝낸다 */
const candidatesOf = (eventId: string, count: number): Promise<Record<string, unknown>[]> =>
  readCandidates(eventId, (found) => found.length >= count, `후보 ${count}건 읽기`);

/**
 * 없음을 보는 시험: 후보 토픽을 지금 끝까지 다 읽고 eventId의 후보를 돌려준다(시간 창으로 '안 왔다'를 단정하지 않는다).
 * 예전 candidatesInWindow는 모든 오류와 시간 끝을 []로 바꿔, 소비자가 시작조차 못 해도 B-T19 ④가 통과했다(MQ-01).
 */
async function candidatesToEnd(eventId: string): Promise<Record<string, unknown>[]> {
  const end = await highWater(CANDIDATE_TOPIC);
  if (end === 0) return [];
  return readCandidates(eventId, (_, offset) => offset >= end - 1, `후보 토픽 끝(${end})까지 읽기`);
}

/**
 * 새 그룹(startAt 'latest')의 작업자가 실제로 읽기 시작할 때까지 기다린다(MQ-01).
 * `started`는 '연결하고 구독했다'까지라 파티션을 받아 끝 위치를 정하기 전에 보낸 신호는 'latest'로 건너뛴다.
 * 준비 신호(따로 둔 회차, 문턱 아래 1명)를 원시 표에 닿을 때까지 1초마다 다시 보내고, 그 위치가 커밋된 것까지 본다.
 * 그래서 뒤에 보내는 시험 신호는 모두 읽히고, 같은 그룹으로 다시 띄운 작업자는 커밋 위치부터 이어 읽는다.
 */
async function ready(env: string): Promise<void> {
  const warmEventId = randomUUID();
  let sentAt = 0;
  await until(async () => {
    if ((await rawCount(warmEventId)) >= 1) return true;
    if (Date.now() - sentAt >= 1_000) {
      sentAt = Date.now();
      await send([signal({ eventId: warmEventId, pid: 'p-ready', deviceRef: `dev-ready-${env}` })]);
    }
    return false;
  }, '준비 신호 원시 행', 60_000);
  await until(async () => ((await kafka.groupOffsets(`peaket.trust-reassess.${env}`, BEHAVIOR_TOPIC)).get(0) ?? 0) >= 1, '준비 신호 커밋', 60_000);
}

const start = (env: string, publisher?: unknown) => {
  const behaviorSchema = avroSchemas[BEHAVIOR];
  return startTrustReassess({
    env,
    pod: `it-${env}`,
    brokers: kafka.brokers,
    groupId: `peaket.trust-reassess.${env}`,
    schemas: { byId: async (id: number) => (id === 8 ? behaviorSchema : Promise.reject(new Error(`모르는 스키마 ${id}`))) },
    readerSchemas: [behaviorSchema],
    redis,
    clickhouse: writer,
    registry,
    startAt: 'latest',
    maxRecords: 100,
    maxWaitMs: 100,
    ...(publisher ? { publisher } : {}),
  });
};

beforeAll(async () => {
  [kafka, valkey, ch] = await Promise.all([startKafka(), startValkey(), startClickHouse()]);
  await kafka.createTopic(BEHAVIOR_TOPIC, 1);
  await kafka.createTopic(CANDIDATE_TOPIC, 1);

  // 적용 차례: analytics/0001(trust DB·trust_raw_writer) → trust/0001(표) → trust/0002(표 단위 INSERT).
  const users = readFileSync(`${ROOT}data/clickhouse/analytics/0001_users.sql`, 'utf8').replace(/\$\{[A-Z_]+\}/g, WRITER_PASSWORD);
  for (const stmt of sqlStatements(users)) await ch.query(stmt);
  await migrateTrust((sql) => ch.query(sql), `${ROOT}data/clickhouse/trust`, 'single');
  // migrateTrust가 0002까지 적용하더라도, 계획 §4.2의 '사용자 생성 뒤 0002'를 시험 조립에서 명시적으로 다시 적용한다.
  const grants0002 = sqlStatements(readFileSync(`${ROOT}data/clickhouse/trust/0002_trust_raw_grants.sql`, 'utf8'));
  for (const stmt of grants0002) await ch.query(stmt);
  const writerGrants = () =>
    ch.rows<{ access_type: string; database: string | null; table: string | null; column: string | null; is_partial_revoke: number }>(
      "SELECT access_type, database, `table`, `column`, is_partial_revoke FROM system.grants WHERE user_name = 'trust_raw_writer' ORDER BY database, `table`",
    );
  // ① 배포 차례 그대로: ClickHouse는 이미 있는 데이터베이스 단위 grant(analytics/0001의 INSERT ON trust.*)가 덮는 표 단위 grant를
  //    따로 행으로 남기지 않는다(24.12.6.70에서 확인: 두 GRANT 뒤 system.grants는 (INSERT, trust, NULL) 한 줄, MQ-01).
  //    그래서 행 모양이 아니라 writer 권한 전체가 'trust 안의 behavior_raw를 덮는 INSERT뿐'인지 본다(SELECT·다른 DB 없음).
  const deployed = await writerGrants();
  expect(deployed.length, '배포 차례 뒤 trust_raw_writer 권한 행').toBeGreaterThan(0);
  expect(
    deployed.filter((g) => !(g.access_type === 'INSERT' && g.database === 'trust' && (g.table === null || g.table === 'behavior_raw') && g.column === null && g.is_partial_revoke === 0)),
    '배포 차례 뒤 trust_raw_writer에는 trust의 behavior_raw를 덮는 INSERT만 있어야 한다',
  ).toEqual([]);
  // ② 0002 단독의 효과: 데이터베이스 단위 grant를 걷으면 덮여 있던 표 단위 grant도 함께 사라진다(빈 목록으로 확인).
  //    그 위에 0002만 다시 적용해 '표 단위 INSERT 한 줄'이 정확히 생기는지 본다. 아래 시험은 모두 이 최소 권한(0002만)으로 돈다.
  await ch.query('REVOKE INSERT ON trust.* FROM trust_raw_writer');
  expect(await writerGrants(), '데이터베이스 단위 grant를 걷은 뒤 권한이 비어야 0002를 따로 볼 수 있다').toEqual([]);
  for (const stmt of grants0002) await ch.query(stmt);
  expect(await writerGrants(), '0002만으로 trust.behavior_raw 표 단위 INSERT 한 줄').toEqual([
    { access_type: 'INSERT', database: 'trust', table: 'behavior_raw', column: null, is_partial_revoke: 0 },
  ]);

  admin = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
  writer = new ClickHouseHttp({ baseUrl: ch.url, user: 'trust_raw_writer', password: WRITER_PASSWORD });
  // createHotRedis는 연결을 마친 뒤 푸는 약속이다. await이 빠지면 작업자에 Promise가 넘어가 재평가 창이 돌지 않는다(MQ-01).
  redis = await createHotRedis({ url: valkey.url });
  producer = createKafkaProducer({ brokers: kafka.brokers, clientId: `it-producer-${randomUUID()}`, kind: 'default' });
  await producer.connect();
  encoder = createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: BEHAVIOR_TOPIC, record: BEHAVIOR }] });
  candidateReader = createAvroReader({
    source: { byId: async (id: number) => (id === 14 ? telemetryTrustCandidate : Promise.reject(new Error(`모르는 스키마 ${id}`))) },
    readerSchemas: [telemetryTrustCandidate],
  });
  registry = new PlatformMetrics('trust-reassess').registry;
}, 300_000);

afterAll(async () => {
  // 닫기가 실패해도 컨테이너는 반드시 지운다(남은 컨테이너가 다음 실행과 다른 세션을 막지 않게)
  try {
    await producer?.disconnect().catch(() => {});
    await redis?.close().catch(() => {});
  } finally {
    kafka?.stop();
    valkey?.stop();
    ch?.stop();
  }
});

describe('F-04-21-trust 실제 Kafka·Valkey·ClickHouse', () => {
  test('B-T13 [ASVS v5.0.0-2.4.1] 실제 Kafka·Valkey·ClickHouse에서 R1 후보 6건과 원시 6행', async () => {
    const eventId = randomUUID();
    const publisher = new KafkaCandidatePublisher({ producer, encoder: createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: CANDIDATE_TOPIC, record: CANDIDATE }] }), topic: CANDIDATE_TOPIC });
    const env = `b13-${randomUUID().slice(0, 8)}`;
    const run = start(env, publisher);
    try {
      await run.started;
      await ready(env);
      await send(Array.from({ length: 6 }, (_, i) => signal({ eventId, pid: `pid-${i + 1}`, deviceRef: 'dev-b13' })));
      await until(async () => (await rawCount(eventId)) === 6, '원시 6행');
      const candidates = await candidatesOf(eventId, 6);
      expect(candidates).toHaveLength(6);
      expect(new Set(candidates.map((c) => c.eventKey)).size).toBe(6);
      expect(new Set(candidates.map((c) => c.pattern))).toEqual(new Set(['DEVICE_SHARE']));
      // 원시 표에 journey_id 열이 없고, 같은 eventKey를 다시 내도 같다(후보 6건의 eventKey가 모두 UUIDv8).
      const columns = await ch.rows<{ name: string }>('DESCRIBE trust.behavior_raw');
      expect(columns.map((c) => c.name)).not.toContain('journey_id');
      for (const c of candidates) expect(String(c.eventKey)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      await run.stop();
    }
  }, 120_000);

  test('B-T19 ④ [ASVS v5.0.0-2.4.1] [ASVS v5.0.0-16.3.3] 실제 Kafka에서 SEAT·PAYMENT는 원시 0행·후보 0건', async () => {
    const eventId = randomUUID();
    const publisher = new KafkaCandidatePublisher({ producer, encoder: createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: CANDIDATE_TOPIC, record: CANDIDATE }] }), topic: CANDIDATE_TOPIC });
    const env = `b19-${randomUUID().slice(0, 8)}`;
    const run = start(env, publisher);
    try {
      await run.started;
      await ready(env);
      await send([
        signal({ eventId, pid: 'p-seat', screen: 'SEAT' }),
        signal({ eventId, pid: 'p-pay', screen: 'PAYMENT' }),
        signal({ eventId, pid: 'p-lobby', screen: 'LOBBY' }),
      ]);
      await until(async () => (await rawCount(eventId)) === 1, 'LOBBY 원시 1행');
      const rows = await ch.rows<{ pid: string; screen: string }>('SELECT pid, screen FROM trust.behavior_raw WHERE event_id = {eventId:String}', { eventId });
      expect(rows).toEqual([{ pid: 'p-lobby', screen: 'LOBBY' }]);
      // 세 신호 묶음의 쓰기(원시 적재 → 후보 발행)가 끝나 커밋된 뒤에 후보 토픽을 끝까지 읽는다(그래야 '0건'이 확정이다)
      const behaviorEnd = await highWater(BEHAVIOR_TOPIC);
      await until(async () => ((await kafka.groupOffsets(`peaket.trust-reassess.${env}`, BEHAVIOR_TOPIC)).get(0) ?? 0) >= behaviorEnd, '세 신호 커밋');
      expect(await candidatesToEnd(eventId)).toEqual([]);
    } finally {
      await run.stop();
    }
  }, 120_000);

  test('ST-T13 [ASVS v5.0.0-2.4.1] 실제 Kafka·Valkey에서 후보 발행 전에 멈추면 다시 읽어 같은 eventKey 전체를 다시 낸다', async () => {
    const eventId = randomUUID();
    const env = `st13-${randomUUID().slice(0, 8)}`;
    const failing = {
      calls: [] as Record<string, unknown>[][],
      fail: true,
      async publish(candidates: readonly Record<string, unknown>[]) {
        this.calls.push(candidates.map((c) => ({ ...c })));
        if (this.fail) throw new Error('발행 전 정지(시험)');
      },
    };
    const first = start(env, failing);
    await first.started;
    // 준비 신호 1건을 먼저 커밋해 그룹 위치를 만든다. 그래야 재시작이 LATEST로 건너뛰지 않고 실패 묶음을 다시 읽는다.
    // (준비 신호는 따로 둔 회차라 이 회차의 원시 행은 아래 5건뿐이다)
    await ready(env);
    await send(Array.from({ length: 5 }, (_, i) => signal({ eventId, pid: `pid-${i + 1}`, deviceRef: 'dev-st13' })));
    await until(async () => (await rawCount(eventId)) === 5, '원시 5행');
    // 원시 INSERT만으로는 publish 시도를 증명하지 못한다. 발행기가 첫 호출(5건)을 기록한 뒤에 멈춘다.
    await until(async () => failing.calls.some((call) => call.length >= 5), '후보 5건 발행 시도');
    await first.stop();
    const firstSeeds = failing.calls.find((call) => call.length >= 5) ?? [];
    expect(firstSeeds.length).toBeGreaterThanOrEqual(5);

    failing.fail = false;
    failing.calls = [];
    const second = start(env, failing);
    try {
      await second.started;
      await until(async () => failing.calls.length > 0, '재읽기 후보 발행');
      const again = failing.calls.flat();
      expect(again.length).toBeGreaterThanOrEqual(5);
      const keys = (seeds: readonly Record<string, unknown>[]) =>
        seeds
          .map((s) => candidateEventKey({ eventId: String(s.eventId), pid: String(s.pid), pattern: s.pattern as 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY', windowStartMs: Number(s.windowStartMs) }))
          .sort();
      expect(keys(again)).toEqual(keys(firstSeeds));
      expect(new Set(again.map((s) => s.windowStartMs))).toEqual(new Set(firstSeeds.map((s) => s.windowStartMs)));
    } finally {
      await second.stop();
    }
  }, 180_000);

  test('F-04-21 ⑩ [ASVS v5.0.0-16.3.3] 통합: trust_raw_writer는 INSERT만 되고 SELECT는 거절된다', async () => {
    // 0002 표 단위 INSERT grant를 실제로 행 하나를 넣어 확인한다.
    const eventId = randomUUID();
    const row = {
      event_id: eventId,
      event_key: randomUUID(),
      pid: 'p-grant',
      device_ref: 'dev-grant',
      ref_missing: false,
      screen: 'LOBBY',
      net_class: 'HOSTING',
      asn: 64500,
      features_json: '{}',
      ts: '2026-11-23 01:00:00.000',
      received_at: '2026-11-23 01:00:00.000',
      kafka_partition: 0,
      kafka_offset: '0',
    };
    await writer.exec('INSERT INTO trust.behavior_raw FORMAT JSONEachRow', {}, `${JSON.stringify(row)}\n`);
    const inserted = await admin.rows<{ c: string }>('SELECT count() c FROM trust.behavior_raw WHERE event_id = {eventId:String}', { eventId });
    expect(Number(inserted[0]!.c)).toBe(1);
    await expect(writer.exec('SELECT count() FROM trust.behavior_raw')).rejects.toThrow();
  });
});
