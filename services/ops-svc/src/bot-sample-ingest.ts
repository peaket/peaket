// 표본 후보 원장 사본 적재 작업자 실행 파일(BOT-080 잔여, FR-049, ADR-0406 결정 2).
// 실행: PEAKET_ENV=... PEAKET_TELEMETRY_KAFKA_BROKERS=... PEAKET_ANALYTICS_CLICKHOUSE_URL=... PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD=... node dist/bot-sample-ingest.js
// telemetry.trust-verdicts·telemetry.queue를 묶음 소비자(그룹 peaket.ops-svc-bot-sample.<환경>)로 읽어 trust 사본 두 표에 넣는다.
// 가명으로 바꾸지 않고 조사 칸은 싣지 않는다. 원장 만들기와 배정은 bot-review-assign --due가 한다.
// 관리 포트(PEAKET_ADMIN_PORT, 기본 9464)에 /ready·/livez·/metrics만 연다(docs/streaming.md §2.3). 조립은 bot-sample-worker.ts에 있다.
// 이 파일은 Kafka 네이티브 모듈(@peaket/platform/stream-worker)을 싣는다. 실제 배포·Kafka 읽기 권한은 T4다.
import { fileURLToPath } from 'node:url';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createPlatformLogger, kafkaAuthFromEnv, onSigterm, systemClock } from '@peaket/platform';
import { UnknownSchemaError, createAvroReader, runBatchWorker, schemaRegistrySource, type DecodeOutcome, type SchemaSource } from '@peaket/platform/stream-worker';
import type { ConsumedMessage } from '@peaket/platform';
import { Registry } from '@prometheus-io/client';
import { BOT_SAMPLE_WORKER, botSampleWorkerOptions, createBotSampleAdminApp } from './bot-sample-worker.js';
import { BotSampleSink, ClickHouseBotSampleLedger, CLICKHOUSE_BOT_SAMPLE_WRITER, type DecodedBotSampleEvent } from './modules/bot-review/index.js';

export { BOT_SAMPLE_WORKER, botSampleGroupId } from './bot-sample-worker.js';

type Env = Record<string, string | undefined>;
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** 환경 값을 검사하고 기본값을 채운다. local·ci만 레지스트리 주소·ClickHouse 비밀 없이 돈다(그 밖은 시작하지 않는다) */
export function loadBotSampleIngestConfig(env: Env) {
  const missing = ['PEAKET_ENV', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_ANALYTICS_CLICKHOUSE_URL'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`bot-sample-ingest 설정이 비었다: ${missing.join(', ')}`);
  const local = env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  if (!env.PEAKET_SCHEMA_REGISTRY_URL && !local) throw new Error('PEAKET_SCHEMA_REGISTRY_URL이 없다(레지스트리 없이 고정 스키마 ID로 읽는 것은 local·ci만)');
  if (!env.PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD && !local) throw new Error('PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD가 없다(Secret ops-svc-secrets에서 넣는다)');
  return {
    env: env.PEAKET_ENV!,
    pod: env.PEAKET_POD || `${BOT_SAMPLE_WORKER}-0`,
    brokers: list(env.PEAKET_TELEMETRY_KAFKA_BROKERS),
    registryUrl: env.PEAKET_SCHEMA_REGISTRY_URL,
    clickhouseUrl: env.PEAKET_BOT_SAMPLE_CLICKHOUSE_URL || env.PEAKET_ANALYTICS_CLICKHOUSE_URL!,
    clickhouseUser: env.PEAKET_BOT_SAMPLE_CLICKHOUSE_USER || CLICKHOUSE_BOT_SAMPLE_WRITER,
    clickhousePassword: env.PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD ?? '',
    port: Number(env.PEAKET_ADMIN_PORT || 9464),
  };
}

/** 레지스트리가 없는 local·ci 무대: 고정 스키마 ID(ADR-0357 결정 4)를 거꾸로 찾아 계약 판 스키마를 준다 */
function localSchemaSource(): SchemaSource {
  const byId = new Map<number, unknown>();
  for (const [subject, id] of Object.entries(localSchemaIds as Record<string, number>)) {
    const full = Object.keys(avroSchemas).find((name) => subject.endsWith(`-${name}`));
    if (full) byId.set(id, (avroSchemas as Record<string, unknown>)[full]);
  }
  return {
    async byId(id: number) {
      const s = byId.get(id);
      if (s === undefined) throw new UnknownSchemaError(`모르는 스키마 ID ${id}`);
      return s;
    },
  };
}

async function main(env: Env): Promise<void> {
  const c = loadBotSampleIngestConfig(env);
  const logger = createPlatformLogger({ service: BOT_SAMPLE_WORKER, env: c.env, version: env.PEAKET_VERSION ?? '0.0.0', pod: c.pod, clock: systemClock, level: 'info' });
  const reader = createAvroReader({
    source: c.registryUrl ? schemaRegistrySource({ url: c.registryUrl, env: c.env }) : localSchemaSource(),
    readerSchemas: Object.values(avroSchemas),
    keepUnknownSymbols: true,
  });
  const decode = async (m: ConsumedMessage): Promise<DecodeOutcome> => {
    const out = await reader.decode(m.topic, m.value ?? new Uint8Array());
    if (out.kind !== 'record') return out;
    const value: DecodedBotSampleEvent = {
      record: out.recordName.slice(out.recordName.lastIndexOf('.') + 1),
      value: (out.value ?? {}) as Record<string, unknown>,
    };
    return { ...out, value };
  };
  const auth = kafkaAuthFromEnv(BOT_SAMPLE_WORKER, env);
  const registry = new Registry();
  let ready = false;
  const admin = createBotSampleAdminApp({ registry, isReady: () => ready });
  // 프로브(kubelet)와 Prometheus는 파드 IP로 부른다. 주소를 주지 않으면 localhost에만 붙어 닿지 않는다
  await admin.listen({ host: '0.0.0.0', port: c.port });
  const run = runBatchWorker<DecodedBotSampleEvent>(
    botSampleWorkerOptions({
      env: c.env,
      pod: c.pod,
      brokers: c.brokers,
      decode,
      sink: new BotSampleSink({ ledger: new ClickHouseBotSampleLedger({ baseUrl: c.clickhouseUrl, user: c.clickhouseUser, password: c.clickhousePassword, timeoutCapMs: 10_000 }) }),
      registry,
      ...(auth ? { auth } : {}),
      logger,
    }),
  );
  await run.started;
  ready = true;
  logger.info({ kind: 'bot-sample-ingest-started' }, '표본 후보 원장 사본 적재 시작');
  // 멈추기가 실패해도 HTTP는 닫는다. 열린 서버가 프로세스를 붙잡아 종료 유예를 다 쓰게 하지 않는다
  onSigterm(async () => {
    ready = false;
    try {
      await run.stop();
    } finally {
      await admin.close();
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.env).catch((err: unknown) => {
    process.stderr.write(`bot-sample-ingest 시작 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
