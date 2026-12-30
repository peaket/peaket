// ops-rt 시작 파일(docs/streaming.md §1·§2.2·§2.7, OPS-160, F-04-1). HTTP는 상태 확인과 지표에만 연다.
// 명령: (없음) 작업자 · `migrate` rt 표·뷰 이전 · `backfill <끝말>` 다시 채우기(버리는 그룹, §4.7 1)
import { Registry } from '@prometheus-io/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { createReportingLogger, kafkaAuthFromEnv, onSigterm, systemClock } from '@peaket/platform';
import { readSchemaIdsFile, type SchemaSource } from '@peaket/platform/avro';
import { CLICKHOUSE_WRITER, ClickHouseHttp } from './clickhouse.js';
import { migrateRt, type Topology } from './migrate.js';
import { loadReaderSchemas, localSchemaSource } from './schemas.js';
import { OPS_RT_WORKER, schemaRegistrySource, startOpsRt } from './worker.js';

type Env = Record<string, string | undefined>;

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export interface OpsRtConfig {
  env: string;
  pod: string;
  tradeBrokers: string[];
  telemetryBrokers: string[];
  /** 없으면 고정 스키마 ID 파일(PEAKET_SCHEMA_IDS_FILE)로 읽는다(local·ci만) */
  registryUrl?: string;
  registryAuth?: { user: string; password: string };
  clickhouseUrl: string;
  clickhouseUser: string;
  clickhousePassword: string;
  topology: Topology;
  probeEvents: Set<string>;
  avroDir: string;
  migrationsDir: string;
  port: number;
}

/** 빠진 값은 이름을 모두 적어 한 번에 던진다(시작하지 않는다) */
export function loadOpsRtConfig(env: Env): OpsRtConfig {
  const need = ['PEAKET_ENV', 'PEAKET_KAFKA_BROKERS', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_RT_CLICKHOUSE_URL'];
  const fixedSchemaIds = (env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci') && Boolean(env.PEAKET_SCHEMA_IDS_FILE);
  if (!fixedSchemaIds) need.push('PEAKET_SCHEMA_REGISTRY_URL');
  const missing = need.filter((k) => !env[k]);
  if (missing.length) throw new Error(`ops-rt 설정이 비었다: ${missing.join(', ')}`);
  const topology = (env.PEAKET_RT_CLICKHOUSE_TOPOLOGY ?? 'cluster') as Topology;
  if (topology !== 'single' && topology !== 'cluster') throw new Error(`PEAKET_RT_CLICKHOUSE_TOPOLOGY는 single·cluster만 받는다: ${topology}`);
  return {
    env: env.PEAKET_ENV!,
    pod: env.PEAKET_POD || 'ops-rt-0',
    tradeBrokers: list(env.PEAKET_KAFKA_BROKERS),
    telemetryBrokers: list(env.PEAKET_TELEMETRY_KAFKA_BROKERS),
    ...(env.PEAKET_SCHEMA_REGISTRY_URL ? { registryUrl: env.PEAKET_SCHEMA_REGISTRY_URL } : {}),
    ...(env.PEAKET_SCHEMA_REGISTRY_USER ? { registryAuth: { user: env.PEAKET_SCHEMA_REGISTRY_USER, password: env.PEAKET_SCHEMA_REGISTRY_PASSWORD ?? '' } } : {}),
    clickhouseUrl: env.PEAKET_RT_CLICKHOUSE_URL!,
    clickhouseUser: env.PEAKET_RT_CLICKHOUSE_USER || CLICKHOUSE_WRITER,
    clickhousePassword: env.PEAKET_RT_CLICKHOUSE_PASSWORD ?? '',
    topology,
    probeEvents: new Set(list(env.PEAKET_PROBE_EVENT_IDS).map((s) => s.toLowerCase())),
    avroDir: env.PEAKET_AVRO_DIR || here('../../../docs/api/avro'),
    migrationsDir: env.PEAKET_RT_MIGRATIONS_DIR || here('../../../data/clickhouse/rt'),
    port: Number(env.PEAKET_ADMIN_PORT || 9464),
  };
}

/** 쓴 쪽 스키마를 찾는 곳. 레지스트리 주소가 없으면 고정 스키마 ID 파일이다(loadOpsRtConfig가 local·ci인지 이미 봤다) */
function schemaSourceOf(c: OpsRtConfig, env: Env, readerSchemas: readonly unknown[]): SchemaSource {
  if (!c.registryUrl) return localSchemaSource(readSchemaIdsFile(env), readerSchemas);
  return schemaRegistrySource({ url: c.registryUrl, env: c.env, ...(c.registryAuth ? { auth: c.registryAuth } : {}) });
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
  const c = loadOpsRtConfig(env);
  const { logger, errorReporting } = createReportingLogger({ service: OPS_RT_WORKER, env: c.env, version: env.PEAKET_VERSION ?? '0.0.0', pod: c.pod, clock: systemClock, level: 'info' }, env);
  const ch = new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user: c.clickhouseUser, password: c.clickhousePassword, topology: c.topology });
  if (argv[0] === 'migrate') {
    const n = await migrateRt((sql) => ch.exec(sql), c.migrationsDir, c.topology);
    logger.info({ kind: 'rt-migrate', statements: n }, 'rt 표·뷰 이전 끝');
    return;
  }
  const registry = new Registry();
  const readerSchemas = loadReaderSchemas(c.avroDir);
  const run = startOpsRt({
    env: c.env,
    pod: c.pod,
    tradeBrokers: c.tradeBrokers,
    telemetryBrokers: c.telemetryBrokers,
    ...(() => {
      const auth = kafkaAuthFromEnv(OPS_RT_WORKER, env);
      return auth ? { auth } : {};
    })(),
    schemas: schemaSourceOf(c, env, readerSchemas),
    readerSchemas,
    clickhouse: ch,
    probeEvents: c.probeEvents,
    registry,
    logger,
    ...(argv[0] === 'backfill' ? { backfillTag: argv[1] || String(Date.now()) } : {}),
  });
  let ready = false;
  const app = createAdminApp({ registry, isReady: () => ready });
  await app.listen({ host: '0.0.0.0', port: c.port });
  await run.started;
  ready = true;
  logger.info({ kind: 'ops-rt-started', backfill: argv[0] === 'backfill' }, 'ops-rt 시작');
  onSigterm(async () => {
    ready = false;
    await run.stop();
    await app.close();
    await errorReporting.close();
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env).catch((err: unknown) => {
    process.stderr.write(`ops-rt 시작 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
