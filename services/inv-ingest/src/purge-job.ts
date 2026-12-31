// 파기 작업 inv-partition-purge의 진입점(docs/features/forensic-replay.md §6.7.1, ADR-0173 결정 7, ADR-0555, ST-T24).
// 하루 한 번 CronJob(deploy/jobs/inv-partition-purge.yaml)이 ops-svc 이미지 안의 이 파일을 띄운다. 적재 작업자의 설정(Kafka 등)은 받지 않는다.
// 공연일 + 30일이 지난 회차는 원래 IP와 행동 요약을 없애 줄이고(reduce.ts, ADR-0668), + 1년이 지난 회차는 남은 표를 지운다. 보존 설정을 끄면 30일에 모두 지운다.
// 회차마다 ops DB에 파기 기록을 적고(역할 ops_purge_writer) 파티션을 지운 뒤, 남은 것이 있는지 다시 본다.
// 지우기 전에 core-svc의 지금 공연일로 기한을 맞추고, 공연일을 확인하지 못한 회차는 지우지 않는다(ADR-0627).
// 끝 코드: 0 성공(지울 것 없음 포함), 2 설정 오류, 3 공연일을 확인하지 못한 회차가 있거나, 줄이거나 지우지 못했거나, 지운 뒤에도 남은 회차가 있거나, 지표를 보내지 못함.
// ClickHouse 백업을 되살려도 기한(retain_until)은 행에 있으므로 다음 날 이 작업이 다시 지운다. 그래서 다시 지우기 목록(ERASURE_TARGETS)에는 넣지 않는다.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDatabase, createExternalHttpClient, createPlatformLogger, type Database, type ExternalHttpClient, systemClock } from '@peaket/platform';
import { ClickHouseHttp } from './clickhouse.js';
import { type DuePartition, followPerformanceDates, partitionsToPurge, type PerformanceDateOf, type PurgeExec, purgeExpired, type PurgeLogLine, type PurgeReader } from './purge.js';
import { asPurgeWriter } from './purge-writer.js';
import { InvestigationReducer, type ReduceLogLine, type ReduceResult } from './reduce.js';
import { retentionModeOf, type RetentionMode, retainUntilOf } from './retention.js';
import { CliSnapshotHasher, nodeCli } from './snapshot-hasher.js';
import { PgSnapshotLedger } from './snapshot-ledger.js';
import { KEPT_TABLES, RAW_TABLES, REDUCED_TABLE, STORED_TABLES, type StoredTable } from './tables.js';

type Env = Record<string, string | undefined>;

export interface PurgeConfig {
  env: string;
  clickhouseUrl: string;
  user: string;
  password: string;
  opsDatabaseUrl?: string;
  pushgatewayUrl?: string;
  coreUrl?: string;
  internalToken?: string;
  mode: RetentionMode;
  /** 줄이는 사용자 inv_reducer와 판 해시를 계산할 CLI. 30일에 모두 지우는 설정에서는 쓰지 않는다 */
  reducer: { user: string; password: string; forensicsCli: string };
}

/** ops-svc 이미지 안의 조사 계산기(services/ops-svc/Dockerfile) */
const FORENSICS_CLI = '/opt/inv-forensics/dist/main.js';

/** 필수 값이 없으면 던진다. 파기 기록이나 공연일 확인 없이 지우는 것은 local·ci만 된다 */
export function loadPurgeConfig(env: Env): PurgeConfig {
  const clickhouseUrl = env.PEAKET_INV_PURGE_CLICKHOUSE_URL || env.PEAKET_INV_CLICKHOUSE_URL;
  const local = env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  const mode = retentionModeOf(env);
  const missing = [
    ...(env.PEAKET_ENV ? [] : ['PEAKET_ENV']),
    ...(clickhouseUrl ? [] : ['PEAKET_INV_PURGE_CLICKHOUSE_URL']),
    ...(local || env.PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD ? [] : ['PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD']),
    ...(local || mode !== 'split' || env.PEAKET_INV_REDUCER_CLICKHOUSE_PASSWORD ? [] : ['PEAKET_INV_REDUCER_CLICKHOUSE_PASSWORD']),
    ...(local || env.PEAKET_INV_PURGE_OPS_DATABASE_URL ? [] : ['PEAKET_INV_PURGE_OPS_DATABASE_URL']),
    ...(local || env.PEAKET_PUSHGATEWAY_URL ? [] : ['PEAKET_PUSHGATEWAY_URL']),
    ...(local || env.PEAKET_CORE_HTTP_URL ? [] : ['PEAKET_CORE_HTTP_URL']),
    ...(local || env.PEAKET_INTERNAL_TOKEN ? [] : ['PEAKET_INTERNAL_TOKEN']),
  ];
  if (missing.length > 0) throw new Error(`inv-partition-purge 설정이 비었다: ${missing.join(', ')}`);
  return {
    env: env.PEAKET_ENV!,
    clickhouseUrl: clickhouseUrl!,
    user: env.PEAKET_INV_PURGE_CLICKHOUSE_USER || 'inv_purger',
    password: env.PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD ?? '',
    ...(env.PEAKET_INV_PURGE_OPS_DATABASE_URL ? { opsDatabaseUrl: env.PEAKET_INV_PURGE_OPS_DATABASE_URL } : {}),
    ...(env.PEAKET_PUSHGATEWAY_URL ? { pushgatewayUrl: env.PEAKET_PUSHGATEWAY_URL } : {}),
    ...(env.PEAKET_CORE_HTTP_URL ? { coreUrl: env.PEAKET_CORE_HTTP_URL } : {}),
    ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}),
    mode,
    reducer: {
      user: env.PEAKET_INV_REDUCER_CLICKHOUSE_USER || 'inv_reducer',
      password: env.PEAKET_INV_REDUCER_CLICKHOUSE_PASSWORD ?? '',
      forensicsCli: env.PEAKET_INV_FORENSICS_CLI || FORENSICS_CLI,
    },
  };
}

const KST_OFFSET_MS = 9 * 3_600_000;

/** core-svc 판매 설정의 공연 시작 시각을 한국 날짜로 읽는다. 404는 core-svc가 모르는 회차다 */
export function corePerformanceDates(client: Pick<ExternalHttpClient, 'request'>, internalToken?: string): PerformanceDateOf {
  return async (eventId) => {
    const res = await client.request({
      method: 'GET',
      path: '/internal/v1/events/{eventId}/sale-config',
      params: { eventId },
      headers: internalToken ? { 'x-peaket-internal-token': internalToken } : {},
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`core-svc가 ${res.status}로 답했다`);
    const { startsAtMs } = (await res.json()) as { startsAtMs?: unknown };
    if (typeof startsAtMs !== 'number' || !Number.isFinite(startsAtMs)) throw new Error('core-svc 답에 공연 시작 시각이 없다');
    return new Date(startsAtMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  };
}

/** 같은 회차·같은 기한·같은 표 묶음이면 같은 키라, 지우기가 실패해 다음 날 다시 적어도 기록은 하나다 */
function eventKeyOf(d: DuePartition, tables: readonly StoredTable[]): string {
  const h = createHash('sha256').update(['inv-ingest', 'inv-partition', d.eventId, d.retainUntil, ...tables].join('\0')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 파기 기록 한 줄. 개인정보는 없고 회차 ID와 표 이름뿐이다 */
export async function recordPartition(database: Pick<Database, 'pool'>, d: DuePartition, dropped: readonly StoredTable[], nowMs: number): Promise<void> {
  const at = new Date(nowMs).toISOString();
  const tables = JSON.stringify(dropped.map((table) => ({ table, method: 'DROP_PARTITION' })));
  await asPurgeWriter(database, (client) =>
    client.query(
      `insert into erasure_record (event_key, service, target, basis, ref_kind, refs, ref_count, tables, erased_at, recorded_at)
       values ($1::uuid, 'inv-ingest', 'inv-partition', 'RETENTION_EXPIRED', 'PARTITION', array[$2::text], 1, $3::jsonb, $4::timestamptz, $4::timestamptz)
       on conflict (event_key) do nothing`,
      [eventKeyOf(d, dropped), d.eventId, tables, at],
    ),
  );
}

export interface PurgeRun {
  events: number;
  failed: number;
  /** 지운 뒤에도 기한이 지난 채 남은 회차 수 */
  left: number;
  /** 바뀐 공연일이나 보존 설정으로 기한을 고친 회차 수 */
  moved: number;
  /** 공연일을 확인하지 못해 지우지 않은 회차 수 */
  undated: number;
  /** 원래 IP를 없앤 회차 수 */
  reduced: number;
  /** 고정한 뒤 기록이 바뀌어 줄이지 않은 회차 수 */
  mismatched: number;
  /** 표마다 남은 회차 수 */
  overdue: Record<StoredTable, number>;
}

export interface PurgeRunDeps {
  readonly clickhouse: PurgeReader & PurgeExec;
  readonly mode: RetentionMode;
  /** split에서만 쓴다 */
  readonly reducer?: Pick<InvestigationReducer, 'reduce'>;
  readonly database?: Pick<Database, 'pool'>;
  /** 없으면(local·ci) 행의 기한만 본다 */
  readonly dateOf?: PerformanceDateOf;
  readonly now: () => number;
  readonly log: (line: PurgeLogLine) => void;
}

/** 줄인 기록을 언제까지 두는가. 단계 표의 기한을 그대로 따르고, 단계 기록이 없는 회차는 원래 기한에서 잰다 */
async function reducedRetainUntil(ch: PurgeReader, due: DuePartition): Promise<string> {
  const [kept] = await ch.rows<{ until_ms: string | number; n: string | number }>(
    `SELECT toUnixTimestamp64Milli(max(retain_until)) AS until_ms, count() AS n FROM inv.inv_step WHERE event_id = {eventId:String}`,
    { eventId: due.eventId },
  );
  if (kept && Number(kept.n) > 0) return new Date(Number(kept.until_ms)).toISOString();
  const performanceDate = new Date(Date.parse(due.retainUntil) - 30 * 86_400_000).toISOString().slice(0, 10);
  return retainUntilOf(performanceDate, REDUCED_TABLE, 'split')!;
}

async function reduceDue(o: PurgeRunDeps, now: number, undated: ReadonlySet<string>): Promise<ReduceResult[]> {
  const due = (await partitionsToPurge(o.clickhouse, now, RAW_TABLES)).filter((d) => !undated.has(d.eventId));
  const results: ReduceResult[] = [];
  for (const d of due) results.push(o.reducer ? await o.reducer.reduce(d, await reducedRetainUntil(o.clickhouse, d)) : 'FAILED');
  return results;
}

/** 한 번 돈다 */
export async function runPurge(o: PurgeRunDeps): Promise<PurgeRun> {
  const now = o.now();
  const { database, mode } = o;
  const { moved, undated } = o.dateOf ? await followPerformanceDates({ clickhouse: o.clickhouse, dateOf: o.dateOf, mode }) : { moved: [], undated: new Set<string>() };
  const reductions = mode === 'split' ? await reduceDue(o, now, undated) : [];
  // 보존 끝이 같은 표끼리만 함께 지운다. 나눠 두는 설정의 원래 표는 줄이는 일이 지운다
  const groups = mode === 'split' ? [KEPT_TABLES, RAW_TABLES] : [STORED_TABLES];
  const results = await purgeExpired({
    clickhouse: o.clickhouse,
    now,
    tables: groups[0]!,
    log: o.log,
    undated,
    ...(database ? { record: (d: DuePartition, tables: readonly StoredTable[]) => recordPartition(database, d, tables, now) } : {}),
  });
  const left = (await Promise.all(groups.map((tables) => partitionsToPurge(o.clickhouse, now, tables)))).flat();
  const overdue = Object.fromEntries(STORED_TABLES.map((t) => [t, left.filter((d) => (d.counts[t] ?? 0) > 0).length])) as Record<StoredTable, number>;
  const countOf = (r: ReduceResult) => reductions.filter((x) => x === r).length;
  return {
    events: results.length,
    failed: results.filter((r) => r.result === 'FAILED').length + countOf('FAILED'),
    left: left.length,
    moved: moved.length,
    undated: undated.size,
    reduced: countOf('REDUCED'),
    mismatched: countOf('HASH_MISMATCH'),
    overdue,
  };
}

/** 경보가 읽는 지표(docs/observability.md §5). 마지막 성공 시각은 성공했을 때만 넣고, 넣지 않으면 앞 값이 남는다(POST) */
export function purgeMetrics(r: Pick<PurgeRun, 'failed' | 'left' | 'undated' | 'mismatched' | 'overdue'>, nowMs: number): string {
  const lines = [
    '# TYPE inv_partition_overdue gauge',
    ...STORED_TABLES.map((t) => `inv_partition_overdue{table="${t}"} ${r.overdue[t]}`),
    '# TYPE inv_reduce_hash_mismatch gauge',
    `inv_reduce_hash_mismatch ${r.mismatched}`,
  ];
  if (r.failed === 0 && r.left === 0 && r.undated === 0 && r.mismatched === 0) {
    lines.push('# TYPE inv_partition_purge_last_success_timestamp_seconds gauge', `inv_partition_purge_last_success_timestamp_seconds ${Math.floor(nowMs / 1000)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** 줄이는 데 드는 것을 묶는다. ops DB가 없으면(local·ci) 견줄 판이 없는 것으로 보고 줄이기만 한다 */
function createReducer(c: PurgeConfig, purger: PurgeExec, database: Database | undefined, writeLine: (line: ReduceLogLine) => void): InvestigationReducer {
  const { user, password, forensicsCli } = c.reducer;
  return new InvestigationReducer({
    source: new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user, password, timeoutCapMs: 60_000 }),
    purger,
    ledger: database ? new PgSnapshotLedger(database) : { versionsOf: async () => [], markReduced: async () => {}, markMismatch: async () => {} },
    hasher: new CliSnapshotHasher(nodeCli({ scriptPath: forensicsCli, clickhouseUrl: c.clickhouseUrl, user, password })),
    record: async (d, tables) => {
      if (database) await recordPartition(database, d, tables, systemClock.now());
    },
    now: () => systemClock.now(),
    log: writeLine,
  });
}

export async function purgeMain(env: Env): Promise<number> {
  const logger = createPlatformLogger({ service: 'inv-ingest', env: env.PEAKET_ENV ?? 'local', version: env.PEAKET_VERSION ?? '0.0.0', clock: systemClock, level: 'info' }).child({ job: 'inv-partition-purge' });
  let c: PurgeConfig;
  try {
    c = loadPurgeConfig(env);
  } catch (err) {
    logger.error({ err }, '조사 저장소 보존 파기를 시작하지 못했다');
    return 2;
  }
  const database = c.opsDatabaseUrl ? createDatabase({ url: c.opsDatabaseUrl, applicationName: 'inv-partition-purge', max: 1 }) : undefined;
  try {
    const clickhouse = new ClickHouseHttp({ baseUrl: c.clickhouseUrl, user: c.user, password: c.password });
    const dateOf = c.coreUrl ? corePerformanceDates(createExternalHttpClient({ provider: 'core-svc', baseUrl: c.coreUrl, timeoutCapMs: 5_000 }), c.internalToken) : undefined;
    const writeLine = (line: PurgeLogLine | ReduceLogLine) => void process.stdout.write(`${JSON.stringify(line)}\n`);
    const r = await runPurge({
      clickhouse,
      mode: c.mode,
      ...(c.mode === 'split' ? { reducer: createReducer(c, clickhouse, database, writeLine) } : {}),
      ...(database ? { database } : {}),
      ...(dateOf ? { dateOf } : {}),
      now: () => systemClock.now(),
      log: writeLine,
    });
    logger.info({ kind: 'inv-purge', ...r }, '조사 저장소 보존 파기 끝');
    if (c.pushgatewayUrl) {
      const gateway = createExternalHttpClient({ provider: 'pushgateway', baseUrl: c.pushgatewayUrl, timeoutCapMs: 10_000 });
      const res = await gateway.request({ method: 'POST', path: '/metrics/job/inv-partition-purge', headers: { 'content-type': 'text/plain; version=0.0.4' }, body: purgeMetrics(r, systemClock.now()) });
      if (!res.ok) throw new Error(`Pushgateway가 ${res.status}로 답했다`);
    }
    return r.failed > 0 || r.left > 0 || r.undated > 0 || r.mismatched > 0 ? 3 : 0;
  } catch (err) {
    logger.error({ err }, '조사 저장소 보존 파기가 실패했다');
    return 3;
  } finally {
    await database?.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await purgeMain(process.env);
}
