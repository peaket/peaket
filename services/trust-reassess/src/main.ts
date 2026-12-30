// trust-reassess 시작 파일(docs/streaming.md §1·§2.2·§2.7, F-04-21, OPS-250). HTTP는 상태 확인과 지표에만 연다.
// 명령: (없음) 작업자 · `migrate` trust 원시 표 이전(0002 권한은 사용자 생성 뒤 따로 적용한다).
// ClickHouse 주소가 없으면 시작하지 않는다(로컬 kind·demo에 ClickHouse가 없다, 계획 §4.3).
import { Registry } from '@prometheus-io/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { createHotRedis, createReportingLogger, kafkaAuthFromEnv, onSigterm, systemClock } from '@peaket/platform';
import { checkProducerSchemas, createAvroEncoder, readSchemaIdsFile } from '@peaket/platform/avro';
import { createKafkaProducer, schemaRegistrySource, UnknownSchemaError, type SchemaSource } from '@peaket/platform/stream-worker';
import { avroSchemas } from '@peaket/contracts/avro';
import { CLICKHOUSE_WRITER, ClickHouseHttp } from './clickhouse.js';
import { TRUST_CANDIDATE_RECORD, TRUST_CANDIDATES_TOPIC, KafkaCandidatePublisher } from './adapters/kafka-candidate-publisher.js';
import { migrateTrust, type Topology } from './migrate.js';
import { TRUST_REASSESS_WORKER, startTrustReassess, trustReassessGroupId } from './worker.js';

type Env = Record<string, string | undefined>;
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export interface TrustReassessConfig {
  env: string;
  pod: string;
  telemetryBrokers: string[];
  redisUrl?: string;
  redisClusterUrls?: string[];
  clickhouseUrl: string;
  clickhouseUser: string;
  clickhousePassword: string;
  topology: Topology;
  schemaIdsFile: string;
  registryUrl?: string;
  registryAuth?: { user: string; password: string };
  migrationsDir: string;
  port: number;
}

/**
 * 환경 값을 읽는다. 없는 필수 값은 이름을 모두 적어 한 번에 던진다(시작하지 않는다).
 * PEAKET_TRUST_CLICKHOUSE_URL·PEAKET_TRUST_REDIS_URL(또는 _CLUSTER_URLS)이 없으면 fail-closed다(계획 §4.3·§5).
 */
export function loadTrustReassessConfig(env: Env): TrustReassessConfig {
  const missing = ['PEAKET_ENV', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_TRUST_CLICKHOUSE_URL', 'PEAKET_SCHEMA_IDS_FILE'].filter((k) => !env[k]?.trim());
  const redisUrl = env.PEAKET_TRUST_REDIS_URL?.trim() || undefined;
  const redisClusterUrls = list(env.PEAKET_TRUST_REDIS_CLUSTER_URLS);
  if (redisUrl === undefined && redisClusterUrls.length === 0) missing.push('PEAKET_TRUST_REDIS_URL 또는 PEAKET_TRUST_REDIS_CLUSTER_URLS');
  if (missing.length > 0) throw new Error(`trust-reassess 설정이 비었다: ${missing.join(', ')}`);

  const envName = env.PEAKET_ENV!;
  const local = envName === 'local' || envName === 'ci';
  if (!env.PEAKET_SCHEMA_REGISTRY_URL && !local) throw new Error('PEAKET_SCHEMA_REGISTRY_URL이 없다(레지스트리 없이 고정 스키마 ID로 읽는 것은 local·ci만)');
  const topology = (env.PEAKET_TRUST_CLICKHOUSE_TOPOLOGY ?? 'cluster') as Topology;
  if (topology !== 'single' && topology !== 'cluster') throw new Error(`PEAKET_TRUST_CLICKHOUSE_TOPOLOGY는 single·cluster만 받는다: ${topology}`);
  return {
    env: envName,
    pod: env.PEAKET_POD || 'trust-reassess-0',
    telemetryBrokers: list(env.PEAKET_TELEMETRY_KAFKA_BROKERS),
    ...(redisUrl !== undefined ? { redisUrl } : {}),
    ...(redisClusterUrls.length > 0 ? { redisClusterUrls } : {}),
    clickhouseUrl: env.PEAKET_TRUST_CLICKHOUSE_URL!,
    clickhouseUser: env.PEAKET_TRUST_CLICKHOUSE_USER || CLICKHOUSE_WRITER,
    clickhousePassword: env.PEAKET_TRUST_CLICKHOUSE_PASSWORD ?? '',
    topology,
    schemaIdsFile: env.PEAKET_SCHEMA_IDS_FILE!,
    ...(env.PEAKET_SCHEMA_REGISTRY_URL ? { registryUrl: env.PEAKET_SCHEMA_REGISTRY_URL } : {}),
    ...(env.PEAKET_SCHEMA_REGISTRY_USER ? { registryAuth: { user: env.PEAKET_SCHEMA_REGISTRY_USER, password: env.PEAKET_SCHEMA_REGISTRY_PASSWORD ?? '' } } : {}),
    migrationsDir: env.PEAKET_TRUST_MIGRATIONS_DIR || here('../../../data/clickhouse/trust'),
    port: Number(env.PEAKET_ADMIN_PORT || 9464),
  };
}

/** 레지스트리 없이 고정 스키마 ID로 읽는 local·ci 원천(analytics-ingest localSchemaSource와 같은 꼴) */
export function localSchemaSource(ids: Readonly<Record<string, number>> = readSchemaIdsFile(process.env)): SchemaSource {
  const byId = new Map<number, unknown>();
  for (const [subject, id] of Object.entries(ids)) {
    const record = subject.slice(subject.lastIndexOf('-') + 1);
    const schema = avroSchemas[record];
    if (schema !== undefined) byId.set(id, schema);
  }
  return {
    async byId(id: number) {
      const schema = byId.get(id);
      if (schema === undefined) throw new UnknownSchemaError(`모르는 스키마 ID ${id}`);
      return schema;
    },
  };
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
  const c = loadTrustReassessConfig(env);
  const { logger, errorReporting } = createReportingLogger({ service: TRUST_REASSESS_WORKER, env: c.env, version: env.PEAKET_VERSION ?? '0.0.0', pod: c.pod, clock: systemClock, level: 'info' }, env);
  const ch = new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user: c.clickhouseUser, password: c.clickhousePassword, topology: c.topology });
  if (argv[0] === 'migrate') {
    const n = await migrateTrust((sql) => ch.exec(sql), c.migrationsDir, c.topology);
    logger.info({ kind: 'trust-migrate', statements: n }, 'trust 원시 표 이전 끝');
    return;
  }

  const registry = new Registry();
  const ids = readSchemaIdsFile(env);
  const encoder = createAvroEncoder({ schemaIds: ids, schemas: avroSchemas, produces: [{ topic: TRUST_CANDIDATES_TOPIC, record: TRUST_CANDIDATE_RECORD }] });
  await checkProducerSchemas({
    env,
    encoder,
    schemas: avroSchemas,
    metrics: registry,
    logger: { info: (x) => logger.info(x, '레지스트리 시작 확인을 건너뛴다(주소 없음, local·ci)'), warn: (x) => logger.warn(x, '레지스트리에 닿지 못해 설정의 스키마 ID로 계속한다') },
  });
  const auth = kafkaAuthFromEnv(TRUST_REASSESS_WORKER, env);
  const producer = createKafkaProducer({ brokers: c.telemetryBrokers, clientId: `trust-reassess-${c.env}-${c.pod}-candidates`, kind: 'default', ...(auth ? { auth } : {}) });
  await producer.connect();
  const redis = await createHotRedis(c.redisClusterUrls?.length ? { clusterUrls: c.redisClusterUrls, cluster: 'trust' } : { url: c.redisUrl!, cluster: 'trust' });
  const schemas: SchemaSource = c.registryUrl
    ? schemaRegistrySource({ url: c.registryUrl, env: c.env, ...(c.registryAuth ? { auth: c.registryAuth } : {}) })
    : localSchemaSource(ids);
  const readerSchemas = [avroSchemas['peaket.telemetry.BehaviorSignal']];
  const run = startTrustReassess({
    env: c.env,
    pod: c.pod,
    brokers: c.telemetryBrokers,
    groupId: trustReassessGroupId(c.env),
    ...(auth ? { auth } : {}),
    schemas,
    readerSchemas,
    redis,
    clickhouse: ch,
    publisher: new KafkaCandidatePublisher({ producer, encoder }),
    registry,
    logger,
  });

  let ready = false;
  const app = createAdminApp({ registry, isReady: () => ready });
  await app.listen({ host: '0.0.0.0', port: c.port });
  await run.started;
  ready = true;
  logger.info({ kind: 'trust-reassess-started' }, 'trust-reassess 시작');
  onSigterm(async () => {
    ready = false;
    await run.stop();
    await producer.disconnect().catch(() => undefined);
    await redis.close().catch(() => undefined);
    await app.close();
    await errorReporting.close();
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env).catch((err: unknown) => {
    process.stderr.write(`trust-reassess 시작 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
