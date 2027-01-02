// 확정한 회차 집계의 오랜 보관(docs/features/analytics.md §4.2 '동결'·§5.5 '아카이브', ADR-0115·0726). 골드는 2년 뒤 사라진다.
// 공연 뒤 마감(R3)까지 끝나고 7일이 지난 회차의 현재 판을 표마다 Parquet 파일 하나로 쓰고, 마지막에 목록(manifest)을 쓴다.
// - 목록이 있는 회차만 보관된 것이다. 중간에 멈추면 다음 실행이 이어 쓴다.
// - 한 번 쓴 파일은 덮지 않는다. 이미 있는데 내용이 다르면 그 회차를 실패로 알린다.
// - 사람 단위 행이 없는 골드만 옮긴다. 읽을 때는 loadArchivedEvent가 파일을 목록의 해시와 맞춰 보고 archive DB에 싣는다.
import { createHash } from 'node:crypto';
import type { ArchiveStore } from './archive-store.js';
import type { ClickHouse, ParquetSink, ParquetSource } from './clickhouse.js';
import type { Current } from './runner.js';
import { type EventRef, kstDateKey, stageTimes } from './schedule.js';

const DAY_MS = 24 * 60 * 60_000;
/** R2와 R3 가운데 늦은 때부터 이만큼 지나야 굳힌다(analytics §4.2) */
const FREEZE_AFTER_MS = 7 * DAY_MS;
/** 판 칸이 있지만 집계가 아니라 마감 실행기의 기록인 표 */
const RUNNER_TABLES = ['current_run', 'close_run_log', 'archive_manifest'];
const TABLE_NAME = /^[a-z][a-z0-9_]*$/;

export interface ArchivedFile {
  table: string;
  path: string;
  rows: number;
  bytes: number;
  sha256: string;
}

export interface ArchiveManifest {
  eventId: string;
  runId: string;
  archivedAt: string;
  files: ArchivedFile[];
}

/** 파일이나 목록이 앞서 쓴 것과 다르다. 사람이 까닭을 봐야 한다 */
export class ArchiveMismatch extends Error {
  constructor(readonly path: string) {
    super(`보관한 파일이 다르다: ${path}`);
    this.name = 'ArchiveMismatch';
  }
}

const sha256 = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex');
export const manifestKey = (eventId: string): string => `manifest/event_id=${eventId}/manifest.json`;

const MANIFEST_DDL =
  'CREATE TABLE IF NOT EXISTS gold.archive_manifest (event_id String, run_id String, table_name String, path String, rows UInt64, bytes UInt64, sha256 String, archived_at DateTime64(3)) ENGINE = MergeTree ORDER BY (event_id, table_name)';

/** 한 판의 줄 수. 표 이름도 매개변수(Identifier)로 넘긴다 */
const COUNT_RUN = 'SELECT count() AS n FROM {db:Identifier}.{table:Identifier} WHERE run_id = {run:String}';

/**
 * 보관할 표: 판 칸이 있는 골드 표 전부(판 번호는 회차마다 다르다). 표를 더하면 여기를 고치지 않아도 함께 보관된다.
 * 결과 칸의 별칭을 name으로 짓지 않는다. ClickHouse는 WHERE의 name도 그 별칭으로 읽어 한 줄도 나오지 않는다
 */
async function goldTables(ch: ClickHouse): Promise<string[]> {
  const rows = await ch.query<{ gold_table: string }>(
    `SELECT table AS gold_table FROM system.columns WHERE database = 'gold' AND name = 'run_id' AND table IN (SELECT name FROM system.tables WHERE database = 'gold' AND engine LIKE '%MergeTree') ORDER BY table`,
  );
  const tables = rows.map((r) => r.gold_table).filter((name) => TABLE_NAME.test(name) && !RUNNER_TABLES.includes(name));
  // 빈 목록으로 보관하면 아무것도 남지 않았는데 보관된 것으로 보인다
  if (tables.length === 0) throw new Error('보관할 골드 표를 찾지 못했다');
  return tables;
}

/** 굳힐 때가 된 회차. 공연 뒤 마감까지 끝나야 한다 */
export function freezable(refs: readonly EventRef[], current: ReadonlyMap<string, Current>, now: Date, holidays: ReadonlySet<string>): { ref: EventRef; runId: string }[] {
  return refs.flatMap((ref) => {
    const run = current.get(ref.eventId);
    if (run?.stage !== 'R3') return [];
    const { R2, R3 } = stageTimes(ref, holidays);
    const isSettled = now.getTime() >= Math.max(R2.getTime(), R3.getTime()) + FREEZE_AFTER_MS;
    return isSettled ? [{ ref, runId: run.runId }] : [];
  });
}

/** 있으면 같은지 보고, 없으면 쓴다 */
async function writeOnce(store: ArchiveStore, path: string, body: Uint8Array): Promise<void> {
  const existing = await store.get(path);
  if (existing === undefined) return store.put(path, body);
  if (sha256(existing) !== sha256(body)) throw new ArchiveMismatch(path);
}

async function archiveTable(d: ArchiveDeps, table: string, ref: EventRef, runId: string): Promise<ArchivedFile> {
  const [counted] = await d.ch.query<{ n: string }>(COUNT_RUN, { db: 'gold', table, run: runId });
  // 다시 만들어도 같은 바이트가 나오게 차례와 스레드 수를 정한다
  const body = await d.ch.parquet('SELECT * FROM gold.{table:Identifier} WHERE run_id = {run:String} ORDER BY ALL SETTINGS max_threads = 1, output_format_parquet_parallel_encoding = 0', { table, run: runId });
  const path = `gold/${table}/open_month=${kstDateKey(ref.openAt).slice(0, 7)}/event_id=${ref.eventId}/run_id=${runId}.parquet`;
  await writeOnce(d.store, path, body);
  return { table, path, rows: Number(counted?.n ?? 0), bytes: body.byteLength, sha256: sha256(body) };
}

async function recordManifest(ch: ClickHouse, m: ArchiveManifest): Promise<void> {
  const lines = m.files.map((f) => JSON.stringify({ event_id: m.eventId, run_id: m.runId, table_name: f.table, path: f.path, rows: f.rows, bytes: f.bytes, sha256: f.sha256, archived_at: m.archivedAt }));
  await ch.insertJsonEachRow('gold.archive_manifest', `${lines.join('\n')}\n`, { date_time_input_format: 'best_effort' });
}

export async function readManifest(store: ArchiveStore, eventId: string): Promise<ArchiveManifest | undefined> {
  const body = await store.get(manifestKey(eventId));
  return body && (JSON.parse(new TextDecoder().decode(body)) as ArchiveManifest);
}

async function archiveEvent(d: ArchiveDeps, tables: readonly string[], ref: EventRef, runId: string): Promise<ArchiveManifest> {
  // 목록까지 썼는데 ClickHouse에 적지 못하고 멈춘 회차는 목록만 옮겨 적는다
  const written = await readManifest(d.store, ref.eventId);
  if (written) return written;
  const files: ArchivedFile[] = [];
  for (const table of tables) files.push(await archiveTable(d, table, ref, runId));
  const manifest: ArchiveManifest = { eventId: ref.eventId, runId, archivedAt: d.now.toISOString(), files };
  await d.store.put(manifestKey(ref.eventId), new TextEncoder().encode(`${JSON.stringify(manifest)}\n`));
  return manifest;
}

export interface ArchiveDeps {
  ch: ClickHouse & ParquetSource;
  store: ArchiveStore;
  now: Date;
  holidays: ReadonlySet<string>;
  refs: readonly EventRef[];
  current: ReadonlyMap<string, Current>;
  onError: (eventId: string, error: unknown) => void;
}

/** 굳힐 때가 됐고 아직 보관하지 않은 회차를 보관한다. 한 회차의 실패가 다른 회차를 막지 않는다 */
export async function archiveEvents(d: ArchiveDeps): Promise<{ archived: string[]; failed: number }> {
  const due = freezable(d.refs, d.current, d.now, d.holidays);
  if (due.length === 0) return { archived: [], failed: 0 };
  await d.ch.command(MANIFEST_DDL);
  const done = new Set((await d.ch.query<{ event_id: string }>('SELECT DISTINCT event_id FROM gold.archive_manifest')).map((r) => r.event_id));
  const tables = await goldTables(d.ch);
  const archived: string[] = [];
  let failed = 0;
  for (const { ref, runId } of due.filter((e) => !done.has(e.ref.eventId))) {
    try {
      await recordManifest(d.ch, await archiveEvent(d, tables, ref, runId));
      archived.push(ref.eventId);
    } catch (e) {
      failed += 1;
      d.onError(ref.eventId, e);
    }
  }
  return { archived, failed };
}

/**
 * 보관한 회차를 비교하려고 archive DB에 싣는다. 파일이 목록의 해시와 다르면 싣지 않는다.
 * 그 뒤 골드에 더한 칸은 기본값으로 채우고, 이미 실린 표는 건너뛴다.
 */
export async function loadArchivedEvent(d: { ch: ClickHouse & ParquetSink; store: ArchiveStore; eventId: string }): Promise<{ loaded: string[]; skipped: string[] } | undefined> {
  const manifest = await readManifest(d.store, d.eventId);
  if (!manifest) return undefined;
  const [loaded, skipped]: [string[], string[]] = [[], []];
  for (const file of manifest.files) {
    if (!TABLE_NAME.test(file.table)) throw new ArchiveMismatch(file.path);
    const body = await d.store.get(file.path);
    if (!body || sha256(body) !== file.sha256) throw new ArchiveMismatch(file.path);
    await d.ch.command(`CREATE TABLE IF NOT EXISTS archive.${file.table} AS gold.${file.table} ENGINE = MergeTree ORDER BY run_id`);
    const [counted] = await d.ch.query<{ n: string }>(COUNT_RUN, { db: 'archive', table: file.table, run: manifest.runId });
    if (file.rows === 0 || Number(counted?.n ?? 0) > 0) {
      skipped.push(file.table);
      continue;
    }
    await d.ch.insertParquet(`archive.${file.table}`, body);
    loaded.push(file.table);
  }
  return { loaded, skipped };
}
