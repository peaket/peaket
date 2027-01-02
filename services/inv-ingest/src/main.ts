// inv-ingest 시작 파일(docs/streaming.md §6.4, LCH-240, F-04-10). HTTP는 상태 확인과 지표에만 연다.
// 명령: (없음) 작업자 · `migrate` 표·사용자 이전 · `purge` 보존이 지난 회차 파티션 지우기
import { Gauge, Registry } from '@prometheus-io/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createReportingLogger, kafkaAuthFromEnv, onSigterm, systemClock } from '@peaket/platform';
import { schemaRegistrySource } from '@peaket/platform/stream-worker';
import { CLICKHOUSE_WRITER, ClickHouseHttp } from './clickhouse.js';
import { eventDatesFromEnv, watchEventDates } from './events.js';
import { retentionModeOf } from './retention.js';
import { INGEST_LAG_SQL, lagSamples, type LagRow } from './lag.js';
import { migrateInv, type Topology } from './migrate.js';
import { purgeMain } from './purge-job.js';
import { IdentityRefSource } from './identity-refs.js';
import { BatchRefResolver, type AccountRefSource } from './refs.js';
import { createInvSignals } from './signals.js';
import { INV_INGEST_WORKER, localSchemaSource, startInvIngest } from './worker.js';

type Env = Record<string, string | undefined>;
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * 환경 값을 읽는다. 필수 값이 없거나 local·ci 밖에서 스키마 레지스트리 주소가 없으면 던진다(시작하지 않는다).
 * 공연일은 PEAKET_INV_EVENT_DATES(JSON 글)나 PEAKET_INV_EVENT_DATES_FILE 가운데 하나로 받는다.
 */
export function loadInvConfig(env: Env) {
  const need = ['PEAKET_ENV', 'PEAKET_KAFKA_BROKERS', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_INV_CLICKHOUSE_URL', 'PEAKET_INV_EVENT_DATES_FILE'];
  const missing = need.filter((k) => !env[k] && !(k === 'PEAKET_INV_EVENT_DATES_FILE' && env.PEAKET_INV_EVENT_DATES));
  if (missing.length) throw new Error(`inv-ingest 설정이 비었다: ${missing.join(', ')}`);
  const local = env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  if (!env.PEAKET_SCHEMA_REGISTRY_URL && !local) throw new Error('PEAKET_SCHEMA_REGISTRY_URL이 없다(레지스트리 없이 고정 스키마 ID로 읽는 것은 local·ci만)');
  const topology = (env.PEAKET_INV_CLICKHOUSE_TOPOLOGY ?? 'cluster') as Topology;
  if (topology !== 'single' && topology !== 'cluster') throw new Error(`PEAKET_INV_CLICKHOUSE_TOPOLOGY는 single·cluster만 받는다: ${topology}`);
  const passwords: Record<string, string> = {};
  if (env.PEAKET_INV_INGEST_PASSWORD) passwords.inv_ingest_password = env.PEAKET_INV_INGEST_PASSWORD;
  if (env.PEAKET_INV_READER_PASSWORD) passwords.inv_reader_password = env.PEAKET_INV_READER_PASSWORD;
  if (env.PEAKET_INV_PURGER_PASSWORD) passwords.inv_purger_password = env.PEAKET_INV_PURGER_PASSWORD;
  if (env.PEAKET_INV_REDUCER_PASSWORD) passwords.inv_reducer_password = env.PEAKET_INV_REDUCER_PASSWORD;
  return {
    env: env.PEAKET_ENV!,
    pod: env.PEAKET_POD || 'inv-ingest-0',
    tradeBrokers: list(env.PEAKET_KAFKA_BROKERS),
    telemetryBrokers: list(env.PEAKET_TELEMETRY_KAFKA_BROKERS),
    identityUrl: env.PEAKET_IDENTITY_GRPC_URL,
    registryUrl: env.PEAKET_SCHEMA_REGISTRY_URL,
    clickhouseUrl: env.PEAKET_INV_CLICKHOUSE_URL!,
    clickhouseUser: env.PEAKET_INV_CLICKHOUSE_USER || CLICKHOUSE_WRITER,
    clickhousePassword: env.PEAKET_INV_CLICKHOUSE_PASSWORD ?? '',
    readerUrl: env.PEAKET_INV_READER_CLICKHOUSE_URL,
    readerUser: env.PEAKET_INV_READER_CLICKHOUSE_USER || 'inv_reader',
    readerPassword: env.PEAKET_INV_READER_CLICKHOUSE_PASSWORD ?? '',
    topology,
    migrationsDir: env.PEAKET_INV_MIGRATIONS_DIR || here('../../../data/clickhouse/inv'),
    asnTablePath: env.PEAKET_INV_ASN_TABLE,
    eventDates: eventDatesFromEnv(env),
    /** 글로 준 목록은 바뀌지 않으므로 파일일 때만 다시 읽는다 */
    eventDatesFile: env.PEAKET_INV_EVENT_DATES ? undefined : env.PEAKET_INV_EVENT_DATES_FILE,
    retention: retentionModeOf(env),
    passwords,
    port: Number(env.PEAKET_ADMIN_PORT || 9465),
  };
}

/** 계정의 연결 값 원천. 주소 없이 돌면 계정 사이의 강한 연결이 조용히 빠지므로(ADR-0395) local·ci만 없이 띄운다 */
export function identityRefsOf(c: { env: string; identityUrl: string | undefined }): IdentityRefSource | undefined {
  if (c.identityUrl) return new IdentityRefSource(c.identityUrl);
  if (c.env !== 'local' && c.env !== 'ci') throw new Error('PEAKET_IDENTITY_GRPC_URL이 없다(계정의 연결 값을 읽는 identity-svc 주소)');
  return undefined;
}

/** 관리 HTTP. 상태 확인 둘(/ready·/livez)과 지표 하나뿐이다(작업자에는 관리 API가 없다, docs/streaming.md §2.3) */
export function createAdminApp(o: { registry: Registry; isReady(): boolean }): FastifyInstance {
  const app = Fastify({ logger: false });
  // 생존 프로브: 이벤트 루프가 답하는지만 본다. 준비 상태·의존성과 상관없다(docs/architecture.md §5 '프로브 규칙', ADR-0070)
  app.get('/livez', async () => ({ status: 'live' }));
  app.get('/ready', async (_req, reply) => {
    const ready = o.isReady();
    return reply.code(ready ? 200 : 503).send(ready ? 'ok' : 'starting');
  });
  app.get('/metrics', async (_req, reply) => reply.type(o.registry.contentType).send(await o.registry.metrics()));
  return app;
}

async function main(argv: string[], env: Env): Promise<void> {
  // 파기는 적재 설정 없이 돈다(purge-job.ts)
  if (argv[0] === 'purge') {
    process.exitCode = await purgeMain(env);
    return;
  }
  const c = loadInvConfig(env);
  const { logger, errorReporting } = createReportingLogger({ service: INV_INGEST_WORKER, env: c.env, version: env.PEAKET_VERSION ?? '0.0.0', pod: c.pod, clock: systemClock, level: 'info' }, env);
  if (argv[0] === 'migrate') {
    const ch = new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user: env.PEAKET_INV_MIGRATION_USER || c.clickhouseUser, password: env.PEAKET_INV_MIGRATION_PASSWORD ?? c.clickhousePassword });
    const n = await migrateInv((sql) => ch.exec(sql), c.migrationsDir, c.topology, c.passwords);
    logger.info({ kind: 'inv-migrate', statements: n }, 'inv 표·사용자 이전 끝');
    return;
  }
  const registry = new Registry();
  // (topic, partition)마다 표본을 낸다. 토픽 경보는 max by (topic)으로 파티션 라벨을 지우므로 그대로 동작하고,
  // 파티션 경보(inv_ingest_lag_partition_high)가 10분 넘게 밀린 파티션을 지목한다(ADR-0440 결정 1, ADR-0450).
  const lag = new Gauge({
    name: 'inv_ingest_lag_seconds',
    help: '조사 적재 진행 표시와 지금 시각의 차(topic, partition)',
    labelNames: ['topic', 'partition'],
    registers: [registry],
  });
  const identity = identityRefsOf(c);
  if (!identity) logger.warn({ kind: 'inv-refs-off' }, 'PEAKET_IDENTITY_GRPC_URL이 없어 계정의 연락처·기기·본인확인 연결을 싣지 않는다');
  const refSource: AccountRefSource = identity ?? { get: async () => [] };
  const auth = kafkaAuthFromEnv(INV_INGEST_WORKER, env);
  const watched = c.eventDatesFile ? watchEventDates({ path: c.eventDatesFile, onError: (err) => logger.warn({ kind: 'inv-event-dates-stale', err }, '공연일 목록을 다시 읽지 못해 마지막 판을 쓴다') }) : undefined;
  const run = startInvIngest({
    env: c.env,
    pod: c.pod,
    tradeBrokers: c.tradeBrokers,
    telemetryBrokers: c.telemetryBrokers,
    ...(auth ? { auth } : {}),
    schemas: c.registryUrl ? schemaRegistrySource({ url: c.registryUrl, env: c.env }) : localSchemaSource(),
    clickhouse: new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user: c.clickhouseUser, password: c.clickhousePassword, topology: c.topology }),
    eventDates: watched?.dates ?? c.eventDates,
    retention: c.retention,
    asnTable: c.asnTablePath ? JSON.parse(readFileSync(c.asnTablePath, 'utf8')) : { version: 0, hosting: [], proxy: [] },
    signals: createInvSignals(registry),
    refs: new BatchRefResolver(refSource),
    clock: () => Date.now(),
    registry,
    logger,
  });
  if (c.readerUrl) {
    const reader = new ClickHouseHttp({ baseUrl: c.readerUrl, user: c.readerUser, password: c.readerPassword });
    const timer = setInterval(() => {
      void (async () => {
        const rows = await reader.rows<LagRow>(INGEST_LAG_SQL);
        for (const sample of lagSamples(rows, Date.now())) {
          lag.set({ topic: sample.topic, partition: sample.partition }, sample.seconds);
        }
      })().catch(() => undefined);
    }, 15_000);
    timer.unref?.();
  }
  let ready = false;
  const app = createAdminApp({ registry, isReady: () => ready });
  await app.listen({ host: '0.0.0.0', port: c.port });
  await run.started;
  ready = true;
  logger.info({ kind: 'inv-ingest-started' }, 'inv-ingest 시작');
  onSigterm(async () => {
    ready = false;
    watched?.stop();
    await run.stop();
    identity?.close();
    await app.close();
    await errorReporting.close();
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env).catch((err: unknown) => {
    process.stderr.write(`inv-ingest 시작 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
