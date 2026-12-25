// 표본 후보 원장 끝에서 끝 통합 시험(F-11-2-t2, BOT-080 T2, FR-049, ADR-0406, 계획 docs/review/plans/F-11-2-t2.md §6).
// 실제 Kafka 3.9.2 → 빌드한 dist/bot-sample-ingest.js(자식 프로세스) → 실제 ClickHouse 24.12의 사본 두 표
// → 빌드한 dist/bot-review-assign.js --due(자식 프로세스, CronJob deploy/jobs/bot-review-assign.yaml과 같은 명령·환경 이름)
// → 원장 trust.bot_sample_review → 실제 PostgreSQL 18의 bot_review_batch·bot_review_sample.
// 앞 시험 bot-sample-ledger.int.test.ts(①~⑨)가 싱크를 바로 불러 빠뜨린 Kafka·Avro 풀기·실행 파일 조립·실제 배치 저장소를 본다.
// 시험은 적힌 차례(⑩ → ⑭ → ⑬ → ⑪ → ⑫ → F112M ⑦)로 돌고 앞 시험이 만든 상태를 뒤 시험이 쓴다(계획 §6).
// F112M ⑦(F-11-2-bot-sample-metrics, INT-02)은 같은 실행 파일의 관리 HTTP(/ready·/livez·/metrics)와 소비 밀림 지표를 실제 포트에서 본다.
// 단언 값은 정본(ADR-0406 결정 1~5, docs/features/bot-defense.md §13·§14)에서 손셈했다. 코드 상수를 가져오지 않는다.
// Docker가 필요하다. 잠금은 바깥에서 잡고, 컨테이너는 끝나면 rm -f -v로 지운다(도우미의 stop()).
import { type ChildProcess, execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createAvroEncoder } from '@peaket/platform/avro';
import { createKafkaProducer, type KafkaProducer } from '@peaket/platform/stream-worker';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type KafkaContainer, startKafka } from '../../../packages/platform/test-int/containers.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const SVC = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(SVC, '..', '..');
const PREFIX = process.env.PEAKET_TEST_CONTAINER_PREFIX ?? 'f112t2-';
const tag = () => Math.random().toString(36).slice(2, 8);
// 비밀번호는 실행 중에 만든다(글자 그대로 두지 않는다)
const secret = () => randomBytes(18).toString('base64url');
const WRITER_PASSWORD = secret();
const READER_PASSWORD = secret();
const WRONG_PASSWORD = secret();

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// 시험 값은 코드 상수 24시간·7일·30일과 겹치지 않게 골랐다(계획 §6 '자료')
const NOW = Date.now();
const OPEN_A = NOW - 2 * DAY;
const OPEN_B = NOW - HOUR;
const OPEN_C = NOW - 8 * DAY;
const OPEN_D = NOW - 3 * DAY;

const VERDICTS = 'telemetry.trust-verdicts';
const QUEUE = 'telemetry.queue';
const GROUP = 'peaket.ops-svc-bot-sample.ci';
const WORKER = 'ops-svc-bot-sample';
const UNKNOWN_SCHEMA_ID = 99_999;

const EVENT_A = '0194f112-000a-7000-8000-00000000000a';
const EVENT_B = '0194f112-000b-7000-8000-00000000000b';
const EVENT_C = '0194f112-000c-7000-8000-00000000000c';
const EVENT_D = '0194f112-000d-7000-8000-00000000000d';
const key = (n: number) => `0194f112-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const pidOf = (q: string) => `pid-e2e-${q}`;

// 파티션은 키(회차 ID)와 함께 정해 보낸다: 두 토픽의 두 파티션에 모두 레코드가 가고, 파티션마다 보낸 수를 시험이 안다
const VERDICT_PARTITION: Record<string, number> = { [EVENT_A]: 0, [EVENT_B]: 1, [EVENT_C]: 1, [EVENT_D]: 0 };
const QUEUE_PARTITION: Record<string, number> = { [EVENT_A]: 1, [EVENT_B]: 0, [EVENT_C]: 0, [EVENT_D]: 1 };

const encoder = createAvroEncoder({
  schemaIds: localSchemaIds,
  schemas: avroSchemas,
  produces: [
    { topic: VERDICTS, record: 'peaket.telemetry.TrustVerdict' },
    { topic: VERDICTS, record: 'peaket.telemetry.PipelinePulse' },
    { topic: QUEUE, record: 'peaket.telemetry.QueueEntryRecord' },
    { topic: QUEUE, record: 'peaket.telemetry.PipelinePulse' },
    { topic: QUEUE, record: 'peaket.telemetry.QueueAggregate' },
  ],
});

interface Verdict {
  readonly eventId: string;
  readonly queueEntryId: string;
  readonly eventKey: string;
  readonly category: 'PASS' | 'CHALLENGED' | 'CHALLENGE_FAILED' | 'CHALLENGE_PASSED';
  readonly action: 'ALLOW' | 'CHALLENGE' | 'BLOCK' | 'NONE';
  readonly shadow: boolean;
  readonly pairedEventKey: string | null;
  readonly occurredAt: number;
}
interface QueueEntry {
  readonly eventId: string;
  readonly queueEntryId: string;
  readonly pid: string;
  readonly enteredAt: number;
  readonly eventKey: string;
}

const applied = (eventId: string, q: string, k: number, at: number, category: Verdict['category'] = 'PASS'): Verdict => ({
  eventId,
  queueEntryId: q,
  eventKey: key(k),
  category,
  action: category === 'PASS' || category === 'CHALLENGE_PASSED' ? 'ALLOW' : category === 'CHALLENGED' ? 'CHALLENGE' : 'BLOCK',
  shadow: false,
  pairedEventKey: null,
  occurredAt: at,
});
const shadowOf = (v: Verdict, k: number, category: 'PASS' | 'CHALLENGED'): Verdict => ({ ...v, eventKey: key(k), category, action: 'NONE', shadow: true, pairedEventKey: v.eventKey });
const entry = (eventId: string, q: string, at: number, k: number): QueueEntry => ({ eventId, queueEntryId: q, pid: pidOf(q), enteredAt: at, eventKey: key(k) });

// 회차 A(오픈 NOW − 2일): a1 적용 통과 두 번(늦은 것이 후보), a2 적용·그림자 통과, a3 적용 통과·그림자 추가 검증,
// a4 적용·그림자 추가 검증 + 근거(추가 검증 실패), a5 적용 추가 검증만(+ 싣지 않는 추가 검증 통과), a6 적용 통과인데 대기 기록 없음
const a1First = applied(EVENT_A, 'a1', 0xa10, OPEN_A);
const a1Late = applied(EVENT_A, 'a1', 0xa11, OPEN_A + 2 * MIN);
const a2 = applied(EVENT_A, 'a2', 0xa20, OPEN_A + 3 * MIN);
const a2Shadow = shadowOf(a2, 0xb20, 'PASS');
const a3 = applied(EVENT_A, 'a3', 0xa30, OPEN_A + 4 * MIN);
const a3Shadow = shadowOf(a3, 0xb30, 'CHALLENGED');
const a4 = applied(EVENT_A, 'a4', 0xa40, OPEN_A + 5 * MIN, 'CHALLENGED');
const a4Shadow = shadowOf(a4, 0xb40, 'CHALLENGED');
const a4Failed = applied(EVENT_A, 'a4', 0xc40, OPEN_A + 6 * MIN, 'CHALLENGE_FAILED');
const a5 = applied(EVENT_A, 'a5', 0xa50, OPEN_A + 7 * MIN, 'CHALLENGED');
const a5Passed = applied(EVENT_A, 'a5', 0xc50, OPEN_A + 9 * MIN, 'CHALLENGE_PASSED');
const a6 = applied(EVENT_A, 'a6', 0xa60, OPEN_A + 8 * MIN);
const b1 = applied(EVENT_B, 'b1', 0xab1, OPEN_B);
const c1 = applied(EVENT_C, 'c1', 0xac1, OPEN_C);
const d1 = applied(EVENT_D, 'd1', 0xad1, OPEN_D);
const d2 = applied(EVENT_D, 'd2', 0xad2, OPEN_D + MIN);
const qA = ['a1', 'a2', 'a3', 'a4', 'a5'].map((q, i) => entry(EVENT_A, q, OPEN_A + (10 + i) * MIN, 0xe00 + i));
const qB = entry(EVENT_B, 'b1', OPEN_B + MIN, 0xeb1);
const qC = entry(EVENT_C, 'c1', OPEN_C + MIN, 0xec1);
const qD = [entry(EVENT_D, 'd1', OPEN_D + 2 * MIN, 0xed1), entry(EVENT_D, 'd2', OPEN_D + 3 * MIN, 0xed2)];
const qA7 = entry(EVENT_A, 'a7', OPEN_A + 20 * MIN, 0xea7);

// R2(ADR-0406 결정 1)로 손셈한 판정 사본: 실시간 적용 판정, 짝 키가 있는 그림자 판정, 근거 판정. 추가 검증 통과(a5Passed)는 싣지 않는다
const LOADED_VERDICTS_ABC = [a1First, a1Late, a2, a2Shadow, a3, a3Shadow, a4, a4Shadow, a4Failed, a5, a6, b1, c1];

let kafka: KafkaContainer;
let ch: ClickHouseContainer;
let pgc: PostgresContainer;
let producer: KafkaProducer;
const children: ChildProcess[] = [];
/** 토픽 → 파티션 → 보낸 레코드 수(읽지 못하는 값 포함) */
const sent: Record<string, Record<number, number>> = { [VERDICTS]: {}, [QUEUE]: {} };

const send = async (topic: string, partition: number, messageKey: string | undefined, value: Buffer) => {
  await producer.send({ topic, messages: [{ ...(messageKey ? { key: messageKey } : {}), partition, value }] });
  sent[topic]![partition] = (sent[topic]![partition] ?? 0) + 1;
};
const sendVerdict = (v: Verdict) =>
  send(
    VERDICTS,
    VERDICT_PARTITION[v.eventId]!,
    v.eventId,
    encoder.encode(VERDICTS, 'peaket.telemetry.TrustVerdict', {
      ...v,
      source: 'REALTIME',
      // 조사 칸: 사본에 실리지 않아야 한다(R1)
      journeyId: key(0xf000),
      deviceRef: 'k1.e2e-device-ref-must-not-load',
    }),
  );
const sendQueue = (q: QueueEntry) =>
  send(
    QUEUE,
    QUEUE_PARTITION[q.eventId]!,
    q.eventId,
    encoder.encode(QUEUE, 'peaket.telemetry.QueueEntryRecord', { ...q, journeyId: key(0xf100), number: 1, entryMode: 'LOBBY', verifyRoute: 'DIRECT' }),
  );

const statementsOf = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
/** 운영 모양(ON CLUSTER·ReplicatedMergeTree) 파일을 한 대짜리 ClickHouse에 맞춘다(services/trust-reassess/src/migrate.ts forTopology와 같은 규칙) */
const single = (s: string) => {
  let out = s.replace(/\s+ON CLUSTER '\{cluster\}'/g, '');
  if (/ENGINE = ReplicatedMergeTree/.test(out)) out = `${out.replace(/ENGINE = ReplicatedMergeTree/, 'ENGINE = MergeTree')}\nSETTINGS non_replicated_deduplication_window = 1000`;
  return out;
};
const rowsOf = async <T>(sql: string): Promise<T[]> => (JSON.parse(await ch.exec(`${sql} FORMAT JSON`)) as { data: T[] }).data;
const countOf = async (sql: string) => Number((await rowsOf<{ n: string }>(sql))[0]!.n);

/** 조건이 맞을 때까지 다시 본다(0.5초 간격). 한도를 넘으면 마지막 값과 함께 실패한다 */
async function until<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  let last: T | undefined;
  let lastErr: unknown;
  for (;;) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch (err) {
      lastErr = err;
    }
    if (Date.now() > end) throw new Error(`${what}: ${ms}ms 안에 오지 않았다. 마지막 값 ${JSON.stringify(last)}${lastErr ? `, 마지막 오류 ${String(lastErr)}` : ''}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** 시험 실행기의 PEAKET_*·OTEL_*·NODE_OPTIONS를 물려주지 않는 바탕 환경 */
function baseEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(PEAKET_|OTEL_|NODE_OPTIONS$|VITEST)/.test(k)) out[k] = v;
  return out;
}

interface Proc {
  readonly child: ChildProcess;
  /** 표준 출력 전체 */
  stdout(): string;
  stderr(): string;
  /** 표준 출력의 JSON 줄 */
  lines(): Record<string, unknown>[];
}
function launch(args: string[], env: Record<string, string>): Proc {
  // 운영의 `node …`와 같은 실행 파일(시험 실행기의 실행 인자는 물려주지 않는다)
  const child = spawn(process.execPath, args, { cwd: SVC, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  let err = '';
  child.stdout!.setEncoding('utf8').on('data', (c: string) => (out += c));
  child.stderr!.setEncoding('utf8').on('data', (c: string) => (err += c));
  return {
    child,
    stdout: () => out,
    stderr: () => err,
    lines: () =>
      out.split('\n').flatMap((l) => {
        try {
          const v: unknown = JSON.parse(l);
          return v !== null && typeof v === 'object' ? [v as Record<string, unknown>] : [];
        } catch {
          return [];
        }
      }),
  };
}
const kinds = (p: Proc, kind: string) => p.lines().filter((l) => l.kind === kind);
/** 정리 없는 죽음(Windows·Linux 같게 SIGKILL, 계획 §11 '강제 종료의 뜻') */
async function kill(p: Proc): Promise<void> {
  if (p.child.exitCode !== null || p.child.signalCode !== null) return;
  const gone = new Promise((r) => p.child.once('exit', r));
  p.child.kill('SIGKILL');
  await gone;
}
async function exited(p: Proc, ms: number): Promise<number | null> {
  if (p.child.exitCode !== null) return p.child.exitCode;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${ms}ms 안에 끝나지 않았다. 표준 오류: ${p.stderr().slice(-2000)}`)), ms);
    p.child.once('exit', (code) => {
      clearTimeout(t);
      resolve(code);
    });
  });
}

/** 비어 있는 포트 하나(관리 포트의 기본값 9464를 이 PC의 다른 프로세스가 쓰고 있어도 시험이 흔들리지 않게) */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
/**
 * 이 PC의 바깥쪽 IPv4 주소 전부(파드 IP 자리. kubelet과 Prometheus는 이런 주소로 부른다).
 * 어댑터 이름으로 하나를 고르지 않는다. VPN·WSL 어댑터는 켜지고 꺼지며 이름도 PC마다 다르다. 부르는 쪽이 하나라도 닿는지를 본다.
 * DHCP를 받지 못한 어댑터가 스스로 붙인 주소(169.254.0.0/16)는 뺀다.
 */
const outerIpv4 = () =>
  Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address);
interface Ingest extends Proc {
  /** 관리 HTTP 한 번(주소를 주지 않으면 127.0.0.1). 닿지 않으면 던진다 */
  admin(path: string, method?: string, host?: string): Promise<{ status: number; body: string }>;
}
async function launchIngest(pod: string, password: string, brokers: string): Promise<Ingest> {
  const port = await freePort();
  const p = launch(['dist/bot-sample-ingest.js'], {
    ...baseEnv(),
    PEAKET_ENV: 'ci',
    PEAKET_POD: pod,
    PEAKET_TELEMETRY_KAFKA_BROKERS: brokers,
    PEAKET_ANALYTICS_CLICKHOUSE_URL: ch.url,
    PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD: password,
    PEAKET_ADMIN_PORT: String(port),
  });
  return {
    ...p,
    async admin(path, method = 'GET', host = '127.0.0.1') {
      const res = await fetch(`http://${host}:${port}${path}`, { method, signal: AbortSignal.timeout(5_000) });
      return { status: res.status, body: await res.text() };
    },
  };
}
/** 사본 적재 작업자(dist/bot-sample-ingest.js). 비밀번호를 바꿔 쓰기 실패를 만든다 */
async function startIngest(pod: string, password: string, ms = 30_000): Promise<Ingest> {
  const p = await launchIngest(pod, password, kafka.brokers.join(','));
  await until(`${pod} 시작 로그`, async () => kinds(p, 'bot-sample-ingest-started').length, (n) => n === 1 || p.child.exitCode !== null, ms);
  expect(p.child.exitCode, p.stderr()).toBeNull();
  return p;
}

// CronJob(deploy/jobs/bot-review-assign.yaml)과 같은 명령·인자·환경 이름. 값은 무대에 맞춘다(PEAKET_ENV만 ci)
const ASSIGN_COMMAND = ['node', '--import', '@peaket/platform/telemetry/register', 'dist/bot-review-assign.js'];
const ASSIGN_ARGS = ['--due'];
const assignEnv = (): Record<string, string> => ({
  PEAKET_ENV: 'ci',
  // 배포 CronJob(deploy/jobs/bot-review-assign.yaml)의 plain env와 같은 이름이어야 한다(⑪의 글자 대조, R-978)
  OTEL_SERVICE_NAME: 'ops-svc',
  NODE_OPTIONS: '--disable-sigusr1',
  // 저장소용 사설 CA(ADR-0577). 시험의 ClickHouse는 TLS가 없는 http라 쓰이지 않는다. 파일이 없으면 Node는 경고만 낸다
  NODE_EXTRA_CA_CERTS: '/etc/peaket/store-ca/ca.crt',
  PEAKET_BOT_REVIEW_SOURCE: 'clickhouse',
  PEAKET_ANALYTICS_CLICKHOUSE_URL: ch.url,
  PEAKET_ANALYTICS_CLICKHOUSE_USER: 'an_ops_reader',
  PEAKET_BOT_SAMPLE_CLICKHOUSE_USER: 'bot_sample_writer',
  PEAKET_DATABASE_URL: pgc.url,
  PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: READER_PASSWORD,
  PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD: WRITER_PASSWORD,
});
/** 시험 무대에만 더하는 이름: 계측 등록(telemetry/register)이 서비스 이름을 요구하고, 내보낼 수집기가 없다 */
const TEST_ONLY_ENV = { OTEL_SERVICE_NAME: 'ops-svc-bot-review-assign', OTEL_TRACES_EXPORTER: 'none' };
async function runAssign(): Promise<{ code: number | null; lines: Record<string, unknown>[]; stderr: string }> {
  const p = launch([...ASSIGN_COMMAND.slice(1), ...ASSIGN_ARGS], { ...baseEnv(), ...assignEnv(), ...TEST_ONLY_ENV });
  const code = await exited(p, 90_000);
  return { code, lines: p.lines().filter((l) => l.kind === 'bot-review-assign'), stderr: p.stderr() };
}

const verdictCopy = async () =>
  rowsOf<Record<string, unknown>>(
    `SELECT toString(event_id) AS e, queue_entry_id AS q, toString(event_key) AS k, category, source, shadow, paired_event_key AS paired, pid, toUnixTimestamp64Milli(occurred_at) AS at
     FROM trust.bot_sample_verdict FINAL ORDER BY e, q, k`,
  );
const queueCopy = async () =>
  rowsOf<Record<string, unknown>>(
    `SELECT toString(event_id) AS e, queue_entry_id AS q, pid, toUnixTimestamp64Milli(entered_at) AS at, toString(event_key) AS k
     FROM trust.bot_sample_queue FINAL ORDER BY e, q`,
  );
/** 회차별 행 수. final이 거짓이면 접기 전 행(겹친 행 포함)을 센다 */
const perEvent = async (table: string, final = true) =>
  Object.fromEntries(
    (await rowsOf<{ e: string; n: string }>(`SELECT toString(event_id) AS e, count() AS n FROM ${table}${final ? ' FINAL' : ''} GROUP BY e ORDER BY e`)).map((r) => [r.e, Number(r.n)]),
  );
/** 쓰기 사용자로 문장 하나(시험이 사본에 바로 넣을 때) */
async function asWriter(sql: string, body = ''): Promise<void> {
  const res = await fetch(`${ch.url}/?query=${encodeURIComponent(sql)}`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`bot_sample_writer:${WRITER_PASSWORD}`).toString('base64')}` },
    body,
  });
  if (!res.ok) throw new Error(`bot_sample_writer ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
/** 글자 코드 차례(ClickHouse ORDER BY와 같다, 로캘을 타지 않는다) */
const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
const order = (a: Record<string, unknown>, b: Record<string, unknown>) => cmp(`${String(a.e)}|${String(a.q)}|${String(a.k)}`, `${String(b.e)}|${String(b.q)}|${String(b.k)}`);
const verdictRow = (v: Verdict) => ({
  e: v.eventId,
  q: v.queueEntryId,
  k: v.eventKey,
  category: v.category,
  source: 'REALTIME',
  shadow: v.shadow ? 1 : 0,
  paired: v.pairedEventKey ?? '',
  // 실시간 판정의 pid는 싣지 않는다(대기 기록의 pid를 쓴다)
  pid: '',
  at: String(v.occurredAt),
});
const queueRow = (q: QueueEntry) => ({ e: q.eventId, q: q.queueEntryId, pid: q.pid, at: String(q.enteredAt), k: q.eventKey });
const offsetsOf = async (topic: string) => Object.fromEntries(await kafka.groupOffsets(GROUP, topic));
const sentOf = (topic: string) => Object.fromEntries(Object.entries(sent[topic]!).map(([p, n]) => [p, n]));
const committedAll = async () => ({ [VERDICTS]: await offsetsOf(VERDICTS), [QUEUE]: await offsetsOf(QUEUE) });
const sentAll = () => ({ [VERDICTS]: sentOf(VERDICTS), [QUEUE]: sentOf(QUEUE) });

beforeAll(async () => {
  try {
    execSync('npx --no-install tsc -p tsconfig.build.json', { cwd: SVC, stdio: 'pipe', encoding: 'utf8' });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    throw new Error(`ops-svc 빌드 실패:
${e.stdout ?? ''}${e.stderr ?? ''}`.slice(0, 4000));
  }
  // 하나가 실패해도 먼저 뜬 컨테이너를 afterAll이 지우도록 뜨는 대로 변수에 넣는다
  const started = await Promise.allSettled([
    startKafka().then((k) => (kafka = k)),
    startClickHouse({ name: `${PREFIX}ch-${tag()}` }).then((c) => (ch = c)),
    startPostgres({ name: `${PREFIX}pg-${tag()}` }).then((c) => (pgc = c)),
  ]);
  for (const r of started) if (r.status === 'rejected') throw r.reason;
  // Kafka 컨테이너는 이름 접두어가 없다. 정리 확인은 이 포트로 한다(docker ps -a --filter publish=<포트>)
  console.log(`[F-11-2-t2] Kafka 브로커 ${kafka.brokers[0]}`);
  // 토픽 두 개, 파티션 둘(자동 생성은 꺼져 있다)
  await kafka.createTopic(VERDICTS, 2);
  await kafka.createTopic(QUEUE, 2);
  // 권한 파일은 배포 차례로 적용한다(R9, docs/features/analytics.md §13 A-T27): analytics/0001 → trust/0001 → trust/0002 → analytics/0004
  const users = readFileSync(join(ROOT, 'data/clickhouse/analytics/0001_users.sql'), 'utf8').replace(/\$\{(PEAKET_ANALYTICS_[A-Z_]+_PASSWORD)\}/g, (_, name: string) =>
    name === 'PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD' ? READER_PASSWORD : secret(),
  );
  for (const s of statementsOf(users)) await ch.exec(s);
  for (const s of statementsOf(readFileSync(join(ROOT, 'data/clickhouse/trust/0001_behavior_raw.sql'), 'utf8'))) await ch.exec(single(s));
  for (const s of statementsOf(readFileSync(join(ROOT, 'data/clickhouse/trust/0002_trust_raw_grants.sql'), 'utf8'))) await ch.exec(s);
  const ledger = readFileSync(join(ROOT, 'data/clickhouse/analytics/0004_bot_sample_review.sql'), 'utf8').replace('${PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD}', WRITER_PASSWORD);
  for (const s of statementsOf(ledger)) await ch.exec(s);
  await migrateOps(pgc.url);
  producer = createKafkaProducer({ brokers: kafka.brokers, clientId: 'f112t2-producer', kind: 'default' });
  await producer.connect();
}, 300_000);

afterAll(async () => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
  await producer?.disconnect().catch(() => {});
  kafka?.stop();
  ch?.stop();
  pgc?.stop();
}, 120_000);

describe('FR-049 BOT-080 표본 후보 원장 끝에서 끝(실제 Kafka·ClickHouse·PostgreSQL, F-11-2-t2)', () => {
  let w1: Proc;
  /** ⑩·⑭ 뒤 회차별 사본 행 수(⑬이 견준다) */
  let afterW1: { verdict: Record<string, number>; queue: Record<string, number> };

  test('FR-049 BOT-080 ⑩ 실제 Kafka 두 토픽의 판정·대기 기록이 사본 적재 작업자(dist/bot-sample-ingest.js)를 거쳐 사본 두 표에 실리고 조사 칸·다른 레코드·재전송은 싣지 않는다', async () => {
    w1 = await startIngest('w1', WRITER_PASSWORD);
    for (const v of [a1First, a1Late, a2, a2Shadow, a3, a3Shadow, a4, a4Shadow, a4Failed, a5, a5Passed, a6, b1, c1]) await sendVerdict(v);
    for (const q of [...qA, qB, qC]) await sendQueue(q);
    // 같은 토픽의 다른 레코드(심장 박동·1초 대기 집계)는 싣지 않는다(R2)
    await send(QUEUE, 0, undefined, encoder.encode(QUEUE, 'peaket.telemetry.PipelinePulse', { kind: 'PULSE', topic: QUEUE, partition: 0, producedAt: NOW }));
    await send(QUEUE, 1, EVENT_A, encoder.encode(QUEUE, 'peaket.telemetry.QueueAggregate', { eventId: EVENT_A, second: NOW, entries: 3, removed: 0, admissions: 1, soonResponses: 0, eventKey: key(0xfa0) }));
    // 회차별 기대 수(R2 손셈): 판정 A 11·B 1·C 1, 대기 A 5·B 1·C 1
    const loaded = { v: { [EVENT_A]: 11, [EVENT_B]: 1, [EVENT_C]: 1 }, q: { [EVENT_A]: 5, [EVENT_B]: 1, [EVENT_C]: 1 } };
    const counts = async (final = true) => ({ v: await perEvent('trust.bot_sample_verdict', final), q: await perEvent('trust.bot_sample_queue', final) });
    await until('사본 두 표 회차별 행 수', () => counts(), (c) => JSON.stringify(c) === JSON.stringify(loaded), 40_000);
    expect(await until('원본 커밋 위치', committedAll, (c) => JSON.stringify(c) === JSON.stringify(sentAll()), 30_000)).toEqual({ [VERDICTS]: { 0: 12, 1: 2 }, [QUEUE]: { 0: 3, 1: 6 } });

    // 생산자 재전송 흉내: 원본이 커밋된 뒤 같은 값이 다른 오프셋으로 한 번 더 온다(다른 묶음·다른 삽입, R6).
    // 사본 표의 합치기를 멈춰 겹친 행이 실제로 남게 하고, 접어 읽은 값(FINAL)과 원장(⑪)이 그대로인지 본다
    await ch.exec('SYSTEM STOP MERGES trust.bot_sample_verdict');
    await ch.exec('SYSTEM STOP MERGES trust.bot_sample_queue');
    await sendVerdict(a1Late);
    await sendQueue(qA[0]!);
    expect(await until('재전송 커밋 위치', committedAll, (c) => JSON.stringify(c) === JSON.stringify(sentAll()), 30_000)).toEqual({ [VERDICTS]: { 0: 13, 1: 2 }, [QUEUE]: { 0: 3, 1: 7 } });
    // 겹침이 실제로 생겼다(접기 전 A가 하나씩 더 많다). 접어 읽으면 원본 수 그대로다
    expect(await counts(false)).toEqual({ v: { ...loaded.v, [EVENT_A]: 12 }, q: { ...loaded.q, [EVENT_A]: 6 } });
    expect(await counts()).toEqual(loaded);
    expect(await verdictCopy()).toEqual(LOADED_VERDICTS_ABC.map(verdictRow).sort(order));
    expect(await queueCopy()).toEqual([...qA, qB, qC].map(queueRow).sort(order));
    // a6 판정은 판정 사본엔 있고 대기 사본엔 없다(대기 기록이 없는 판정)
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_verdict FINAL WHERE queue_entry_id = 'a6'`)).toBe(1);
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_queue FINAL WHERE queue_entry_id = 'a6'`)).toBe(0);
    // 추가 검증 통과·1초 집계는 어느 표에도 없다. 조사 칸은 칸 자체가 없다(R1)
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_verdict WHERE event_key IN ('${a5Passed.eventKey}', '${key(0xfa0)}')`)).toBe(0);
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_queue WHERE event_key = '${key(0xfa0)}'`)).toBe(0);
    expect(await countOf(`SELECT count() AS n FROM system.columns WHERE database = 'trust' AND table LIKE 'bot_sample_%' AND name IN ('journey_id', 'device_ref')`)).toBe(0);
    // 쓰기 뒤 커밋: 그룹의 커밋 위치가 두 토픽 각 파티션에 보낸 레코드 수와 같다(판정 p0 13·p1 2, 대기 p0 3·p1 7)
    expect(sentAll()).toEqual({ [VERDICTS]: { 0: 13, 1: 2 }, [QUEUE]: { 0: 3, 1: 7 } });
    expect(await committedAll()).toEqual(sentAll());
  }, 180_000);

  test('FR-049 BOT-080 ⑭ 읽지 못한 레코드(모르는 스키마 ID)는 싣지 않고 위치만 로그에 남기며 같은 파티션의 뒤 레코드는 이어 싣는다 [ASVS v5.0.0-16.3.4]', async () => {
    // 매직 바이트 0 + 고정 목록에 없는 스키마 ID + 본문. 원문에 pid 꼴 글을 넣어 로그에 복사되지 않는지 본다
    const unknown = Buffer.concat([Buffer.from([0]), Buffer.from([0, 0, 0, 0]), Buffer.from(`${pidOf('rejected')}-body`, 'utf8')]);
    unknown.writeUInt32BE(UNKNOWN_SCHEMA_ID, 1);
    const badPartition = QUEUE_PARTITION[EVENT_A]!;
    const badOffset = sent[QUEUE]![badPartition]!;
    await send(QUEUE, badPartition, EVENT_A, unknown);
    await sendQueue(qA7);

    await until('a7 대기 사본', () => countOf(`SELECT count() AS n FROM trust.bot_sample_queue FINAL WHERE queue_entry_id = 'a7'`), (n) => n === 1, 40_000);
    expect((await queueCopy()).filter((r) => r.q === 'a7')).toEqual([queueRow(qA7)]);
    const rejected = await until('stream-rejected 로그 줄', async () => kinds(w1, 'stream-rejected'), (l) => l.length > 0, 20_000);
    expect(rejected.map((l) => ({ worker: l.worker, topic: l.topic, partition: l.partition, offset: l.offset, schemaId: l.schemaId, reason: l.reason }))).toEqual([
      { worker: WORKER, topic: QUEUE, partition: badPartition, offset: String(badOffset), schemaId: UNKNOWN_SCHEMA_ID, reason: 'UNKNOWN_SCHEMA' },
    ]);
    // 읽지 못한 레코드도 위치는 지나 커밋한다: 같은 파티션은 a7까지(7 + 2 = 9)
    expect(await until('대기 토픽 커밋 위치', () => offsetsOf(QUEUE), (o) => o[badPartition] === badOffset + 2, 30_000)).toEqual({ 0: 3, 1: 9 });
    // 로그에 값(pid 등)은 없다(R7). 표준 오류(예상하지 못한 오류의 스택 등)도 본다
    expect(w1.stdout()).not.toContain('pid-e2e-');
    expect(w1.stderr()).not.toContain('pid-e2e-');
    afterW1 = { verdict: await perEvent('trust.bot_sample_verdict'), queue: await perEvent('trust.bot_sample_queue') };
    expect(afterW1).toEqual({ verdict: { [EVENT_A]: 11, [EVENT_B]: 1, [EVENT_C]: 1 }, queue: { [EVENT_A]: 6, [EVENT_B]: 1, [EVENT_C]: 1 } });
    await kill(w1);
  }, 120_000);

  // 강제로 끝낸 소비자 둘(W1·W2)의 세션 만료(45초)를 그룹이 두 번 기다린다. 안쪽 기다림 한도의 합(30 + 100 + 30 + 100 + 30)이 시험 한도 안에 든다
  test('FR-049 BOT-080 ⑬ 쓰기 실패 중 작업자를 강제로 끝내도 다음 작업자가 빠짐없이·겹침 없이 싣는다(적어도 한 번 전달) [ASVS v5.0.0-16.3.4]', async () => {
    const w2 = await startIngest('w2', WRONG_PASSWORD);
    for (const v of [d1, d2]) await sendVerdict(v);
    for (const q of qD) await sendQueue(q);
    // 실제로 끊긴 사례가 있었다: 쓰기 실패 경고 줄이 나오고, 그때 D 행은 0이다
    const failures = await until('stream-insert 경고 줄', async () => kinds(w2, 'stream-insert'), (l) => l.length > 0, 100_000);
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_verdict WHERE event_id = '${EVENT_D}'`)).toBe(0);
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_queue WHERE event_id = '${EVENT_D}'`)).toBe(0);
    // 실패한 묶음은 D를 보낸 파티션뿐이고, ClickHouse 쓰기 오류다
    for (const l of failures) {
      expect(l.worker).toBe(WORKER);
      expect([`${VERDICTS}#${VERDICT_PARTITION[EVENT_D]}`, `${QUEUE}#${QUEUE_PARTITION[EVENT_D]}`]).toContain(`${String(l.topic)}#${String(l.partition)}`);
    }
    expect(failures.some((l) => /clickhouse \d{3}:/.test(String(l.err)))).toBe(true);
    expect(w2.stdout()).not.toContain('pid-e2e-');
    expect(w2.stderr()).not.toContain('pid-e2e-');
    // 커밋 위치는 D 앞에 머문다(쓰기가 성공해야 커밋한다)
    expect(await committedAll()).toEqual({ [VERDICTS]: { 0: 13, 1: 2 }, [QUEUE]: { 0: 3, 1: 9 } });
    await kill(w2);

    const w3 = await startIngest('w3', WRITER_PASSWORD);
    await until('D 판정·대기 사본', async () => ({ v: await perEvent('trust.bot_sample_verdict'), q: await perEvent('trust.bot_sample_queue') }), (s) => s.v[EVENT_D] === 2 && s.q[EVENT_D] === 2, 100_000);
    expect((await verdictCopy()).filter((r) => r.e === EVENT_D)).toEqual([d1, d2].map(verdictRow).sort(order));
    expect((await queueCopy()).filter((r) => r.e === EVENT_D)).toEqual(qD.map(queueRow).sort(order));
    // 앞 회차는 늘거나 줄지 않았다
    expect({ verdict: await perEvent('trust.bot_sample_verdict'), queue: await perEvent('trust.bot_sample_queue') }).toEqual({
      verdict: { ...afterW1.verdict, [EVENT_D]: 2 },
      queue: { ...afterW1.queue, [EVENT_D]: 2 },
    });
    // 접기 전에도 D는 판정 2·대기 2다: W2의 실패한 시도가 남긴 행도, W3이 겹쳐 쓴 행도 없다(⑩부터 합치기는 멈춰 있다)
    expect((await perEvent('trust.bot_sample_verdict', false))[EVENT_D]).toBe(2);
    expect((await perEvent('trust.bot_sample_queue', false))[EVENT_D]).toBe(2);
    expect(await until('그룹 커밋 위치(D 뒤)', committedAll, (c) => JSON.stringify(c) === JSON.stringify(sentAll()), 30_000)).toEqual({
      [VERDICTS]: { 0: 15, 1: 2 },
      [QUEUE]: { 0: 3, 1: 11 },
    });
    expect(w3.stdout()).not.toContain('pid-e2e-');
    expect(w3.stderr()).not.toContain('pid-e2e-');
    await kill(w3);
  }, 300_000);

  /** ⑪이 만든 배치·표본(⑫가 견준다) */
  let firstRun: { lines: Record<string, unknown>[]; batches: unknown[]; samples: unknown[]; ledger: unknown[] };
  const pgRows = async (sql: string) => {
    const c = new pg.Client({ connectionString: pgc.url });
    await c.connect();
    try {
      return (await c.query(sql)).rows as Record<string, unknown>[];
    } finally {
      await c.end();
    }
  };
  const batches = () =>
    pgRows(`SELECT id::text AS id, event_id::text AS event_id, review_kind, target_count, population_count, retention_until, r2_due_at FROM bot_review_batch ORDER BY event_id, review_kind`);
  const bySample = (x: Record<string, unknown>, y: Record<string, unknown>) =>
    cmp(`${String(x.event_id)}|${String(x.review_kind)}|${String(x.k)}`, `${String(y.event_id)}|${String(y.review_kind)}|${String(y.k)}`);
  const samples = () =>
    pgRows(`SELECT b.event_id::text AS event_id, b.review_kind, s.verdict_event_key::text AS k, s.review_batch, s.applied_verdict, s.evidence_available, s.timeline, s.status
      FROM bot_review_sample s JOIN bot_review_batch b ON b.id = s.batch_id`).then((rows) => rows.sort(bySample));
  const ledgerRows = () =>
    rowsOf<Record<string, unknown>>(
      `SELECT toString(event_id) AS e, review_batch, applied_verdict, toString(verdict_event_key) AS k, pid, toUnixTimestamp64Milli(open_at) AS open_at FROM trust.bot_sample_review ORDER BY e, k`,
    );

  test('FR-049 BOT-080 ⑪ 배정 작업(dist/bot-review-assign.js --due, CronJob과 같은 명령·환경 이름)이 기한 안 회차만 원장을 만들고 PostgreSQL에 배치와 표본을 만든다', async () => {
    // 시험이 부르는 명령·인자·환경 이름이 CronJob 글과 같다(글자 대조)
    const job = readFileSync(join(ROOT, 'deploy/jobs/bot-review-assign.yaml'), 'utf8').replace(/\r\n/g, '\n');
    expect(JSON.parse(/^\s*command:\s*(\[.*\])\s*$/m.exec(job)![1]!)).toEqual(ASSIGN_COMMAND);
    expect(JSON.parse(/^\s*args:\s*(\[.*\])\s*$/m.exec(job)![1]!)).toEqual(ASSIGN_ARGS);
    const plain = Object.fromEntries([...job.matchAll(/^\s*- \{ name: (\w+), value: "?([^"}]*?)"? \}\s*$/gm)].map((m) => [m[1]!, m[2]!]));
    const secretNames = [...job.matchAll(/^\s*- name: (\w+)\n\s*valueFrom:\n\s*secretKeyRef: \{ name: ops-svc-secrets, key: (\w+), optional: false \}/gm)].map((m) => {
      expect(m[2]).toBe(m[1]);
      return m[1]!;
    });
    const env = assignEnv();
    expect([...Object.keys(plain), ...secretNames].sort()).toEqual(Object.keys(env).sort());
    expect(secretNames.sort()).toEqual(['PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD', 'PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD', 'PEAKET_DATABASE_URL']);
    for (const name of ['NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'PEAKET_BOT_REVIEW_SOURCE', 'PEAKET_ANALYTICS_CLICKHOUSE_USER', 'PEAKET_BOT_SAMPLE_CLICKHOUSE_USER']) expect(plain[name], name).toBe(env[name]);
    // CA 파일은 그 자리에 실제로 붙는다(이름만 맞고 붙지 않으면 운영에서 TLS가 실패한다)
    expect(job).toMatch(/- \{ name: store-ca, mountPath: \/etc\/peaket\/store-ca, readOnly: true \}/);
    expect(job).toMatch(/- name: store-ca\n\s*configMap: \{ name: peaket-store-ca \}/);

    const run = await runAssign();
    expect(run.code, run.stderr.slice(-2000)).toBe(0);
    // 회차 줄은 오픈 시각 차례(D NOW − 3일, A NOW − 2일). B(배정 시점 전)·C(R2 지남)는 줄이 없다
    expect(run.lines).toEqual([
      {
        kind: 'bot-review-assign',
        mode: 'due',
        eventId: EVENT_D,
        built: true,
        ledgerRows: 2,
        assignments: [{ reviewKind: 'PASSED_SAMPLE', batchId: expect.any(String), created: true, sampleCount: 2, populationCount: 2 }],
      },
      {
        kind: 'bot-review-assign',
        mode: 'due',
        eventId: EVENT_A,
        built: true,
        ledgerRows: 4,
        // 묶음마다 200건 [가정] 이하라 전수 검토한다(bot-defense §13)
        assignments: [
          { reviewKind: 'PASSED_SAMPLE', batchId: expect.any(String), created: true, sampleCount: 2, populationCount: 2 },
          { reviewKind: 'HUMAN_BASELINE', batchId: expect.any(String), created: true, sampleCount: 4, populationCount: 4 },
        ],
      },
      { kind: 'bot-review-assign', mode: 'due', events: 2 },
    ]);

    // 원장: 대기 번호마다 가장 늦은 실시간 적용 판정 하나(R3). pid는 대기 기록의 pid. B·C는 행이 없다
    const ledger = await ledgerRows();
    expect(ledger).toEqual(
      [
        { e: EVENT_A, review_batch: 'PASSED', applied_verdict: 'ALLOW', k: a1Late.eventKey, pid: pidOf('a1'), open_at: String(OPEN_A) },
        { e: EVENT_A, review_batch: 'PASSED', applied_verdict: 'ALLOW', k: a2.eventKey, pid: pidOf('a2'), open_at: String(OPEN_A) },
        { e: EVENT_A, review_batch: 'SHADOW_CHALLENGED', applied_verdict: 'ALLOW', k: a3.eventKey, pid: pidOf('a3'), open_at: String(OPEN_A) },
        { e: EVENT_A, review_batch: 'SHADOW_CHALLENGED', applied_verdict: 'CHALLENGE', k: a4.eventKey, pid: pidOf('a4'), open_at: String(OPEN_A) },
        { e: EVENT_D, review_batch: 'PASSED', applied_verdict: 'ALLOW', k: d1.eventKey, pid: pidOf('d1'), open_at: String(OPEN_D) },
        { e: EVENT_D, review_batch: 'PASSED', applied_verdict: 'ALLOW', k: d2.eventKey, pid: pidOf('d2'), open_at: String(OPEN_D) },
      ].sort((x, y) => cmp(`${x.e}|${x.k}`, `${y.e}|${y.k}`)),
    );
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_review WHERE event_id IN ('${EVENT_B}', '${EVENT_C}')`)).toBe(0);

    // 배치: A 두 종류·D 하나뿐. 보존 기한 = 오픈 + 30일, R2 기한 = 오픈 + 7일(밀리초까지, bot-defense §14)
    const b = await batches();
    const ms = (v: unknown) => (v as Date).getTime();
    expect(b.map((r) => ({ event_id: r.event_id, review_kind: r.review_kind, target: r.target_count, population: r.population_count, retention: ms(r.retention_until), r2: ms(r.r2_due_at) }))).toEqual([
      { event_id: EVENT_A, review_kind: 'HUMAN_BASELINE', target: 4, population: 4, retention: OPEN_A + 30 * DAY, r2: OPEN_A + 7 * DAY },
      { event_id: EVENT_A, review_kind: 'PASSED_SAMPLE', target: 2, population: 2, retention: OPEN_A + 30 * DAY, r2: OPEN_A + 7 * DAY },
      { event_id: EVENT_D, review_kind: 'PASSED_SAMPLE', target: 2, population: 2, retention: OPEN_D + 30 * DAY, r2: OPEN_D + 7 * DAY },
    ]);
    // 표준 출력의 배치 ID가 저장된 배치다
    const idOf = (eventId: string, kind: string) => b.find((r) => r.event_id === eventId && r.review_kind === kind)!.id;
    expect(run.lines.slice(0, 2).flatMap((l) => (l.assignments as { batchId: string }[]).map((a) => a.batchId))).toEqual([
      idOf(EVENT_D, 'PASSED_SAMPLE'),
      idOf(EVENT_A, 'PASSED_SAMPLE'),
      idOf(EVENT_A, 'HUMAN_BASELINE'),
    ]);

    // 표본: 판정 키·묶음·적용 판정·근거·타임라인(대기 진입 한 단계)
    const entryOf = (q: QueueEntry) => [{ step: 'ENTRY', atMs: q.enteredAt }];
    const s = (eventId: string, kind: string, v: Verdict, batch: string, verdict: string, q: QueueEntry, evidence: string[] = []) => ({
      event_id: eventId,
      review_kind: kind,
      k: v.eventKey,
      review_batch: batch,
      applied_verdict: verdict,
      evidence_available: evidence,
      timeline: entryOf(q),
      status: 'PENDING',
    });
    expect(await samples()).toEqual(
      [
        s(EVENT_A, 'PASSED_SAMPLE', a1Late, 'PASSED', 'ALLOW', qA[0]!),
        s(EVENT_A, 'PASSED_SAMPLE', a2, 'PASSED', 'ALLOW', qA[1]!),
        s(EVENT_A, 'HUMAN_BASELINE', a1Late, 'PASSED', 'ALLOW', qA[0]!),
        s(EVENT_A, 'HUMAN_BASELINE', a2, 'PASSED', 'ALLOW', qA[1]!),
        s(EVENT_A, 'HUMAN_BASELINE', a3, 'SHADOW_CHALLENGED', 'ALLOW', qA[2]!),
        s(EVENT_A, 'HUMAN_BASELINE', a4, 'SHADOW_CHALLENGED', 'CHALLENGE', qA[3]!, ['VERIFICATION_FAILED']),
        s(EVENT_D, 'PASSED_SAMPLE', d1, 'PASSED', 'ALLOW', qD[0]!),
        s(EVENT_D, 'PASSED_SAMPLE', d2, 'PASSED', 'ALLOW', qD[1]!),
      ].sort(bySample),
    );
    // R8(ADR-0406 결정 6): 원장 후보는 an_ops_reader로 읽고, 원장은 bot_sample_writer로 만든다(이름만이 아니라 실제 질의 사용자)
    await ch.exec('SYSTEM FLUSH LOGS');
    const ledgerLog = (where: string) =>
      rowsOf<Record<string, unknown>>(
        `SELECT DISTINCT user, query_kind AS kind FROM system.query_log
         WHERE type = 'QueryFinish' AND has(tables, 'trust.bot_sample_review') AND user != '${ch.user}'${where} ORDER BY user, kind`,
      );
    expect(await ledgerLog('')).toEqual([
      { user: 'an_ops_reader', kind: 'Select' },
      { user: 'bot_sample_writer', kind: 'Insert' },
      { user: 'bot_sample_writer', kind: 'Select' },
    ]);
    // 후보 칸(session_ref)을 읽는 질의는 읽기 사용자뿐이다(쓰기 사용자의 Select는 원장 행 수 세기뿐)
    expect(await ledgerLog(` AND query_kind = 'Select' AND positionCaseInsensitive(query, 'session_ref') > 0`)).toEqual([{ user: 'an_ops_reader', kind: 'Select' }]);
    firstRun = { lines: run.lines, batches: b, samples: await samples(), ledger };
  }, 120_000);

  test('FR-049 BOT-080 ⑫ 배정 작업을 다시 돌려도 원장·배치·표본이 늘지 않는다', async () => {
    // 원장은 회차마다 한 번 만든다(ADR-0406 결정 2): 원장을 만든 뒤 A에 늦게 온 후보(대기 기록이 있는 실시간 통과 판정)가 사본에 들어와도
    // 다시 만들지 않는다(계획 §11 '원장 한 번 만들기의 시차'). 작업자 대신 쓰기 사용자로 사본에 바로 넣는다
    const late = applied(EVENT_A, 'a8', 0xa80, OPEN_A + 30 * MIN);
    const lateEntry = entry(EVENT_A, 'a8', OPEN_A + 31 * MIN, 0xea8);
    const iso = (ms: number) => new Date(ms).toISOString();
    await asWriter(
      "INSERT INTO trust.bot_sample_verdict SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow",
      JSON.stringify({ event_id: late.eventId, event_key: late.eventKey, queue_entry_id: 'a8', pid: '', category: 'PASS', source: 'REALTIME', shadow: 0, paired_event_key: '', occurred_at: iso(late.occurredAt) }),
    );
    await asWriter(
      "INSERT INTO trust.bot_sample_queue SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow",
      JSON.stringify({ event_id: lateEntry.eventId, queue_entry_id: 'a8', pid: lateEntry.pid, entered_at: iso(lateEntry.enteredAt), event_key: lateEntry.eventKey }),
    );
    expect((await verdictCopy()).filter((r) => r.q === 'a8')).toEqual([verdictRow(late)]);
    expect((await queueCopy()).filter((r) => r.q === 'a8')).toEqual([queueRow(lateEntry)]);

    const run = await runAssign();
    expect(run.code, run.stderr.slice(-2000)).toBe(0);
    const again = (l: Record<string, unknown>) => ({
      ...l,
      ...(Array.isArray(l.assignments) ? { built: false, assignments: (l.assignments as Record<string, unknown>[]).map((a) => ({ ...a, created: false })) } : {}),
    });
    // 같은 줄에서 built·created만 false로 바뀐다(배치 ID·원장 행 수·표본 수는 ⑪과 같다)
    expect(run.lines).toEqual(firstRun.lines.map(again));
    expect(await ledgerRows()).toEqual(firstRun.ledger);
    expect(await batches()).toEqual(firstRun.batches);
    expect(await samples()).toEqual(firstRun.samples);
    expect(await countOf(`SELECT count() AS n FROM trust.bot_sample_review WHERE verdict_event_key = '${late.eventKey}'`)).toBe(0);
  }, 120_000);

  /** /metrics의 소비 밀림: `<토픽>#<파티션>` → 값. 이 작업자 이름이 아닌 줄이 있으면 실패한다 */
  const lagOf = async (p: Ingest): Promise<Record<string, number>> => {
    const res = await p.admin('/metrics');
    expect(res.status).toBe(200);
    const out: Record<string, number> = {};
    for (const [, labels, value] of res.body.matchAll(/^stream_consumer_lag_records\{([^}]*)\} (\S+)$/gm)) {
      const l = Object.fromEntries([...labels!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
      expect(l.worker).toBe(WORKER);
      out[`${l.topic}#${l.partition}`] = Number(value);
    }
    return out;
  };
  /** 심장 박동 하나(사본에 싣지 않는 레코드, 운영에서는 rt-pulse가 파티션마다 1초에 하나 넣는다, docs/streaming.md §3) */
  const sendPulse = (topic: string, partition: number) =>
    send(topic, partition, undefined, encoder.encode(topic, 'peaket.telemetry.PipelinePulse', { kind: 'PULSE', topic, partition, producedAt: Date.now() }));

  test('F112M ⑦ Kafka에 붙기 전의 작업자는 /livez 200·/ready 503이고(구독을 마쳐야 준비된다) 관리 포트는 바깥쪽 주소로도 닿는다', async () => {
    // 아무도 듣지 않는 브로커 주소라 구독이 끝나지 않는다
    const p = await launchIngest('w4', WRITER_PASSWORD, `127.0.0.1:${await freePort()}`);
    const states = await until('관리 HTTP', async () => [(await p.admin('/livez')).status, (await p.admin('/ready')).status], () => true, 20_000);
    expect(states, p.stderr().slice(-2000)).toEqual([200, 503]);
    // localhost에만 붙으면 프로브와 긁기가 파드 IP로 닿지 못한다. 모든 주소에 붙은 서버는 켜져 있는 어느 어댑터로든 답하고,
    // localhost에만 붙은 서버는 어느 쪽으로도 답하지 않는다. 그래서 하나라도 200이면 된다(꺼져 가는 가상 어댑터 하나에 흔들리지 않는다)
    const hosts = outerIpv4();
    expect(hosts, '이 PC에 바깥쪽 IPv4 주소가 없어 확인할 수 없다(건너뛰지 않는다)').not.toEqual([]);
    const reached = await Promise.all(hosts.map((host) => p.admin('/livez', 'GET', host).then((r) => r.status, (err: Error) => String((err.cause as { code?: string } | undefined)?.code ?? err.name))));
    expect(reached, `바깥쪽 주소 ${hosts.length}개의 답: ${reached.join(', ')}`).toContain(200);
    expect(kinds(p, 'bot-sample-ingest-started')).toHaveLength(0);
    await kill(p);
  }, 60_000);

  // 강제로 끝낸 W5의 세션 만료(45초)를 W6이 한 번 기다린다
  test('F112M ⑦ 작업자가 /metrics에 두 토픽 네 파티션의 밀림을 내고, 다 읽으면 0이며, 쓰지 못하는 동안 쌓인 만큼 그 파티션만 커진다', async () => {
    const all = [0, 1].flatMap((partition) => [VERDICTS, QUEUE].map((topic) => ({ topic, partition })));
    const zero = Object.fromEntries(all.map((a) => [`${a.topic}#${a.partition}`, 0]));
    const same = (want: Record<string, number>) => (got: Record<string, number>) => JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort());
    const w5 = await startIngest('w5', WRITER_PASSWORD);
    expect((await w5.admin('/ready')).status).toBe(200);
    expect((await w5.admin('/livez')).status).toBe(200);
    expect((await w5.admin('/metrics', 'POST')).status).toBe(404);
    for (const a of all) await sendPulse(a.topic, a.partition);
    await until('네 파티션 밀림 0', () => lagOf(w5), same(zero), 60_000);
    await until('커밋 위치', committedAll, (c) => JSON.stringify(c) === JSON.stringify(sentAll()), 30_000);
    await kill(w5);

    const w6 = await startIngest('w6', WRONG_PASSWORD);
    const stuck = VERDICT_PARTITION[EVENT_A]!;
    await sendVerdict(applied(EVENT_A, 'a9', 0xa90, OPEN_A + 40 * MIN));
    await until('stream-insert 경고 줄', async () => kinds(w6, 'stream-insert').length, (n) => n > 0, 100_000);
    // 쓰기가 막힌 파티션에 셋, 이어서 넷을 더 보낸다. 다른 파티션은 계속 읽는다
    const at = `${VERDICTS}#${stuck}`;
    for (let i = 0; i < 3; i += 1) await sendPulse(VERDICTS, stuck);
    for (const a of all.filter((x) => `${x.topic}#${x.partition}` !== at)) await sendPulse(a.topic, a.partition);
    await until('막힌 파티션 밀림 3', () => lagOf(w6), same({ ...zero, [at]: 3 }), 30_000);
    for (let i = 0; i < 4; i += 1) await sendPulse(VERDICTS, stuck);
    await until('막힌 파티션 밀림 7', () => lagOf(w6), same({ ...zero, [at]: 7 }), 30_000);
    // 쓰기 실패는 준비 상태를 바꾸지 않는다(작업자는 살아서 다시 시도한다)
    expect((await w6.admin('/ready')).status).toBe(200);
    await kill(w6);
  }, 300_000);
});
