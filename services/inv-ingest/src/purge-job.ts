// 파기 작업 inv-partition-purge의 진입점(docs/features/forensic-replay.md §6.7.1, ADR-0173 결정 7, ADR-0555, ST-T24).
// 하루 한 번 CronJob(deploy/jobs/inv-partition-purge.yaml)이 ops-svc 이미지 안의 이 파일을 띄운다. 적재 작업자의 설정(Kafka 등)은 받지 않는다.
// 회차마다 ops DB에 파기 기록을 적고(역할 ops_purge_writer, 넣기만) 네 표의 파티션을 지운 뒤, 남은 것이 있는지 다시 본다.
// 끝 코드: 0 성공(지울 것 없음 포함), 2 설정 오류, 3 지우지 못했거나, 지운 뒤에도 남은 회차가 있거나, 지표를 보내지 못함.
// ClickHouse 백업을 되살려도 기한(retain_until)은 행에 있으므로 다음 날 이 작업이 다시 지운다. 그래서 다시 지우기 목록(ERASURE_TARGETS)에는 넣지 않는다.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDatabase, createExternalHttpClient, createPlatformLogger, type Database, systemClock } from '@peaket/platform';
import { ClickHouseHttp } from './clickhouse.js';
import { type DuePartition, partitionsToPurge, type PurgeExec, purgeExpired, type PurgeLogLine, type PurgeReader } from './purge.js';
import { INV_TABLES, type InvTable } from './records.js';

type Env = Record<string, string | undefined>;

export interface PurgeConfig {
  env: string;
  clickhouseUrl: string;
  user: string;
  password: string;
  opsDatabaseUrl?: string;
  pushgatewayUrl?: string;
}

/** 필수 값이 없으면 던진다. 파기 기록 없이 지우는 것은 local·ci만 된다 */
export function loadPurgeConfig(env: Env): PurgeConfig {
  const clickhouseUrl = env.PEAKET_INV_PURGE_CLICKHOUSE_URL || env.PEAKET_INV_CLICKHOUSE_URL;
  const local = env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  const missing = [
    ...(env.PEAKET_ENV ? [] : ['PEAKET_ENV']),
    ...(clickhouseUrl ? [] : ['PEAKET_INV_PURGE_CLICKHOUSE_URL']),
    ...(local || env.PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD ? [] : ['PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD']),
    ...(local || env.PEAKET_INV_PURGE_OPS_DATABASE_URL ? [] : ['PEAKET_INV_PURGE_OPS_DATABASE_URL']),
    ...(local || env.PEAKET_PUSHGATEWAY_URL ? [] : ['PEAKET_PUSHGATEWAY_URL']),
  ];
  if (missing.length > 0) throw new Error(`inv-partition-purge 설정이 비었다: ${missing.join(', ')}`);
  return {
    env: env.PEAKET_ENV!,
    clickhouseUrl: clickhouseUrl!,
    user: env.PEAKET_INV_PURGE_CLICKHOUSE_USER || 'inv_purger',
    password: env.PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD ?? '',
    ...(env.PEAKET_INV_PURGE_OPS_DATABASE_URL ? { opsDatabaseUrl: env.PEAKET_INV_PURGE_OPS_DATABASE_URL } : {}),
    ...(env.PEAKET_PUSHGATEWAY_URL ? { pushgatewayUrl: env.PEAKET_PUSHGATEWAY_URL } : {}),
  };
}

/** 같은 회차·같은 기한이면 같은 키라, 지우기가 실패해 다음 날 다시 적어도 기록은 하나다 */
function eventKeyOf(d: DuePartition): string {
  const h = createHash('sha256').update(['inv-ingest', 'inv-partition', d.eventId, d.retainUntil].join('\0')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 파기 기록 한 줄. 개인정보는 없고 회차 ID와 표 이름뿐이다 */
export async function recordPartition(database: Database, d: DuePartition, nowMs: number): Promise<void> {
  const at = new Date(nowMs).toISOString();
  const tables = JSON.stringify(INV_TABLES.map((table) => ({ table, method: 'DROP_PARTITION' })));
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query('set local role ops_purge_writer');
    await client.query(
      `insert into erasure_record (event_key, service, target, basis, ref_kind, refs, ref_count, tables, erased_at, recorded_at)
       values ($1::uuid, 'inv-ingest', 'inv-partition', 'RETENTION_EXPIRED', 'PARTITION', array[$2::text], 1, $3::jsonb, $4::timestamptz, $4::timestamptz)
       on conflict (event_key) do nothing`,
      [eventKeyOf(d), d.eventId, tables, at],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** 한 번 돈다. left는 지운 뒤에도 기한이 지난 채 남은 회차 수, overdue는 표마다의 수다 */
export async function runPurge(o: { clickhouse: PurgeReader & PurgeExec; database?: Database; now: () => number; log: (line: PurgeLogLine) => void }): Promise<{ events: number; failed: number; left: number; overdue: Record<InvTable, number> }> {
  const now = o.now();
  const { database } = o;
  const results = await purgeExpired({ clickhouse: o.clickhouse, now, log: o.log, ...(database ? { record: (d: DuePartition) => recordPartition(database, d, now) } : {}) });
  const left = await partitionsToPurge(o.clickhouse, now);
  const overdue = Object.fromEntries(INV_TABLES.map((t) => [t, left.filter((d) => (d.counts[t] ?? 0) > 0).length])) as Record<InvTable, number>;
  return { events: results.length, failed: results.filter((r) => r.result === 'FAILED').length, left: left.length, overdue };
}

/** 경보가 읽는 지표(docs/observability.md §5). 마지막 성공 시각은 성공했을 때만 넣고, 넣지 않으면 앞 값이 남는다(POST) */
export function purgeMetrics(r: { failed: number; left: number; overdue: Record<InvTable, number> }, nowMs: number): string {
  const lines = ['# TYPE inv_partition_overdue gauge', ...INV_TABLES.map((t) => `inv_partition_overdue{table="${t}"} ${r.overdue[t]}`)];
  if (r.failed === 0 && r.left === 0) lines.push('# TYPE inv_partition_purge_last_success_timestamp_seconds gauge', `inv_partition_purge_last_success_timestamp_seconds ${Math.floor(nowMs / 1000)}`);
  return `${lines.join('\n')}\n`;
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
    const r = await runPurge({ clickhouse, ...(database ? { database } : {}), now: () => systemClock.now(), log: (line) => process.stdout.write(`${JSON.stringify(line)}\n`) });
    logger.info({ kind: 'inv-purge', ...r }, '조사 저장소 보존 파기 끝');
    if (c.pushgatewayUrl) {
      const gateway = createExternalHttpClient({ provider: 'pushgateway', baseUrl: c.pushgatewayUrl, timeoutCapMs: 10_000 });
      const res = await gateway.request({ method: 'POST', path: '/metrics/job/inv-partition-purge', headers: { 'content-type': 'text/plain; version=0.0.4' }, body: purgeMetrics(r, systemClock.now()) });
      if (!res.ok) throw new Error(`Pushgateway가 ${res.status}로 답했다`);
    }
    return r.failed > 0 || r.left > 0 ? 3 : 0;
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
