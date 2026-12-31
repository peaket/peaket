// 조사 저장소의 보존 끝 파기(docs/features/forensic-replay.md §6.7.1, ADR-0173 결정 7, ADR-0668 결정 4, ST-T24).
// 파기 작업 inv-partition-purge가 retain_until이 지난 회차를 찾아 그 회차 파티션을 DROP PARTITION으로 지운다.
// TTL은 보조라 백그라운드 병합을 기다리지 않는다. 결과는 표마다 행 수와 함께 ops_event 줄(INV_PARTITION_PURGE)로 남긴다.
// 회차마다 지우기 전에 ops DB에 파기 기록을 적는다(purge-job.ts, 역할 ops_purge_writer). 적지 못하면 그 회차는 지우지 않는다.
// 지울 회차를 고르기 전에 core-svc의 지금 공연일로 기한을 맞춘다(ADR-0627). 연기된 회차를 처음 날짜로 지우지 않게 한다.
import { retainUntilOf, type RetentionMode } from './retention.js';
import { STORED_TABLES, type StoredTable } from './tables.js';

export interface PurgeLogLine {
  kind: 'ops_event';
  opsEvent: 'INV_PARTITION_PURGE';
  eventId: string;
  table: StoredTable;
  rows: number;
  result: 'DROPPED' | 'FAILED';
  at: string;
}

export interface DuePartition {
  eventId: string;
  retainUntil: string;
  counts: Partial<Record<StoredTable, number>>;
}

export interface PurgeReader {
  rows<T>(sql: string, params?: Record<string, string>): Promise<T[]>;
}

export interface PurgeExec {
  exec(sql: string, params?: Record<string, string>): Promise<unknown>;
}

const iso = (ms: number) => new Date(ms).toISOString();
/** ClickHouse 문자열 상수로 감싼다. 역슬래시와 작은따옴표를 이스케이프한다 */
const quote = (s: string) => `'${s.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

/** 함께 지우는 표 묶음에서 보존이 지난 회차와 표마다의 행 수. retain_until과 같은 시각은 아직 남긴다(그날까지 보존) */
export async function partitionsToPurge(ch: PurgeReader, now: number, tables: readonly StoredTable[] = STORED_TABLES): Promise<DuePartition[]> {
  const found = new Map<string, { until: number; counts: DuePartition['counts'] }>();
  for (const table of tables) {
    // DateTime64를 문자열로 받아 Date.parse하면 서버와 프로세스의 시간대에 따라 경계가 몇 시간 흔들린다.
    // 밀리초 정수로 받아 비교한다(정본 §6.7.1 'retain_until이 지난 회차').
    const rows = await ch.rows<{ event_id: string; rows: string | number; until_ms: string | number }>(
      `SELECT event_id, count() AS rows, toUnixTimestamp64Milli(max(retain_until)) AS until_ms FROM ${table} GROUP BY event_id`,
    );
    for (const r of rows) {
      const until = Number(r.until_ms);
      const item = found.get(r.event_id) ?? { until, counts: {} };
      item.counts[table] = Number(r.rows);
      item.until = Math.max(item.until, until);
      found.set(r.event_id, item);
    }
  }
  // 표 하나라도 보존이 남았거나 기한을 읽지 못하면 그 회차는 남긴다. 표마다 따로 보면 공연 날짜를 고치는 중인 회차의 남은 표까지 지운다
  return [...found]
    .filter(([, f]) => Number.isFinite(f.until) && f.until < now)
    .map(([eventId, f]) => ({ eventId, retainUntil: iso(f.until), counts: f.counts }))
    .sort((a, b) => a.eventId.localeCompare(b.eventId));
}

export interface PurgeResult {
  eventId: string;
  result: 'DROPPED' | 'FAILED';
  tables: { table: StoredTable; rows: number; result: 'DROPPED' | 'FAILED' }[];
}

/** 표 하나에서 그 회차 파티션을 지운다. 없는 파티션을 지워도 성공이라 되풀이해도 결과가 같다 */
export async function dropPartition(ch: PurgeExec, table: StoredTable, eventId: string): Promise<void> {
  await ch.exec(`ALTER TABLE ${table} DROP PARTITION ${quote(eventId)}`);
}

/**
 * 보존이 지난 회차마다 표 묶음의 파티션을 지운다. 한 표가 실패해도 나머지 표는 계속 지우고 표별 결과를 남긴다.
 * 결과 줄은 넘겨받은 log로 내보낸다.
 */
export async function purgeExpired(o: {
  clickhouse: PurgeReader & PurgeExec;
  now: number;
  /** 보존 끝이 같은 표. 표 하나라도 기한이 남은 회차는 지우지 않는다 */
  tables?: readonly StoredTable[];
  log?: (line: PurgeLogLine) => void;
  /** 지우기 전에 부른다. 던지면 그 회차는 지우지 않고 FAILED로 남긴다(다음 날 다시 한다) */
  record?: (d: DuePartition, tables: readonly StoredTable[]) => Promise<void>;
  /** 지금 공연일을 확인하지 못한 회차. 기한이 지나 보여도 지우지 않는다 */
  undated?: ReadonlySet<string>;
}): Promise<PurgeResult[]> {
  const group = o.tables ?? STORED_TABLES;
  const due = (await partitionsToPurge(o.clickhouse, o.now, group)).filter((d) => !o.undated?.has(d.eventId));
  const out: PurgeResult[] = [];
  for (const d of due) {
    const tables: PurgeResult['tables'] = [];
    const recorded = await (o.record?.(d, group) ?? Promise.resolve()).then(() => true, () => false);
    for (const table of group) {
      const rows = d.counts[table] ?? 0;
      // 파기 기록을 적지 못한 회차는 지우지 않는다
      const result = recorded ? await dropPartition(o.clickhouse, table, d.eventId).then(() => 'DROPPED' as const, () => 'FAILED' as const) : 'FAILED';
      tables.push({ table, rows, result });
      o.log?.({ kind: 'ops_event', opsEvent: 'INV_PARTITION_PURGE', eventId: d.eventId, table, rows, result, at: iso(o.now) });
    }
    out.push({ eventId: d.eventId, result: tables.every((t) => t.result === 'DROPPED') ? 'DROPPED' : 'FAILED', tables });
  }
  return out;
}

/** 그 회차의 지금 공연일(YYYY-MM-DD, 한국 날짜). core-svc에 없는 회차면 null, 읽지 못하면 던진다 */
export type PerformanceDateOf = (eventId: string) => Promise<string | null>;

function retainMsOf(performanceDate: string, table: StoredTable, mode: RetentionMode): number {
  const retain = retainUntilOf(performanceDate, table, mode);
  if (!retain) throw new Error(`공연일 모양이 틀렸다: ${performanceDate}`);
  return Date.parse(retain);
}

/** 그 회차의 retain_until을 고친다. 글자 시각은 서버 시간대와 꼴에 따라 읽지 못할 수 있어 밀리초로 준다 */
export function retainUntilUpdate(table: StoredTable, eventId: string, performanceDate: string, mode: RetentionMode): string {
  return `ALTER TABLE ${table} UPDATE retain_until = fromUnixTimestamp64Milli(toInt64(${retainMsOf(performanceDate, table, mode)})) WHERE event_id = ${quote(eventId)}`;
}

/**
 * 저장된 회차마다 지금 공연일과 지금 보존 설정으로 기한이 다른 표를 고친다. 적재는 처음 공연일로 싣기 때문에 표마다 가장 이른 기한과 가장 늦은 기한을 함께 견준다.
 * 보존 설정을 바꾸면 이미 실린 회차도 여기서 새 기한을 받는다.
 * 날짜를 읽지 못했거나 고치지 못한 회차는 undated로 돌려준다. core-svc가 모르는 회차는 행의 기한을 그대로 믿는다.
 */
export async function followPerformanceDates(o: { clickhouse: PurgeReader & PurgeExec; dateOf: PerformanceDateOf; mode: RetentionMode }): Promise<{ moved: string[]; undated: Set<string> }> {
  const stored = new Map<string, { table: StoredTable; min: number; max: number }[]>();
  for (const table of STORED_TABLES) {
    const rows = await o.clickhouse.rows<{ event_id: string; from_ms: string | number; until_ms: string | number }>(
      `SELECT event_id, toUnixTimestamp64Milli(min(retain_until)) AS from_ms, toUnixTimestamp64Milli(max(retain_until)) AS until_ms FROM ${table} GROUP BY event_id`,
    );
    for (const r of rows) stored.set(r.event_id, [...(stored.get(r.event_id) ?? []), { table, min: Number(r.from_ms), max: Number(r.until_ms) }]);
  }
  const moved: string[] = [];
  const undated = new Set<string>();
  for (const [eventId, tables] of stored) {
    try {
      const date = await o.dateOf(eventId);
      if (date === null) continue;
      const stale = tables.filter((t) => {
        const retain = retainMsOf(date, t.table, o.mode);
        return t.min !== retain || t.max !== retain;
      });
      // 다 고쳐진 뒤에 기한을 다시 읽어야 하므로 바꾸기가 끝날 때까지 기다린다
      for (const { table } of stale) await o.clickhouse.exec(retainUntilUpdate(table, eventId, date, o.mode), { mutations_sync: '2' });
      if (stale.length > 0) moved.push(eventId);
    } catch {
      undated.add(eventId);
    }
  }
  return { moved, undated };
}
