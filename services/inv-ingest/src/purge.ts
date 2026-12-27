// 조사 저장소 보존 파기(docs/streaming.md §6.4 '보존', docs/features/forensic-replay.md §6.7.1, ADR-0173 결정 7, ST-T24, F-04-10).
// 파기 작업 inv-partition-purge는 retain_until이 지난 회차를 찾아 표 넷에서 그 회차 파티션을 DROP PARTITION으로 지운다.
// TTL은 보조라 백그라운드 병합을 기다리지 않는다. 결과는 표마다 행 수와 함께 ops_event 줄(INV_PARTITION_PURGE)로 남긴다.
// 회차마다 지우기 전에 ops DB에 파기 기록을 적는다(purge-job.ts, 역할 ops_purge_writer). 적지 못하면 그 회차는 지우지 않는다.
import { INV_TABLES, retainUntilOf, type InvTable } from './records.js';

export interface PurgeLogLine {
  kind: 'ops_event';
  opsEvent: 'INV_PARTITION_PURGE';
  eventId: string;
  table: InvTable;
  rows: number;
  result: 'DROPPED' | 'FAILED';
  at: string;
}

export interface DuePartition {
  eventId: string;
  retainUntil: string;
  counts: Partial<Record<InvTable, number>>;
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

/** 보존이 지난 회차와 표마다의 행 수. retain_until과 같은 시각은 아직 남긴다(그날까지 보존) */
export async function partitionsToPurge(ch: PurgeReader, now: number): Promise<DuePartition[]> {
  const found = new Map<string, { until: number; counts: DuePartition['counts'] }>();
  for (const table of INV_TABLES) {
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
  tables: { table: InvTable; rows: number; result: 'DROPPED' | 'FAILED' }[];
}

/** 표 하나에서 그 회차 파티션을 지운다. 실패는 던지지 않고 결과로 돌려준다 */
async function dropPartition(ch: PurgeExec, table: InvTable, eventId: string): Promise<'DROPPED' | 'FAILED'> {
  try {
    await ch.exec(`ALTER TABLE ${table} DROP PARTITION ${quote(eventId)}`);
    return 'DROPPED';
  } catch {
    return 'FAILED';
  }
}

/**
 * 보존이 지난 회차마다 표 넷의 파티션을 지운다. 한 표가 실패해도 나머지 표는 계속 지우고 표별 결과를 남긴다.
 * 결과 줄은 넘겨받은 log로 내보낸다.
 */
export async function purgeExpired(o: {
  clickhouse: PurgeReader & PurgeExec;
  now: number;
  log?: (line: PurgeLogLine) => void;
  /** 지우기 전에 부른다. 던지면 그 회차는 지우지 않고 FAILED로 남긴다(다음 날 다시 한다) */
  record?: (d: DuePartition) => Promise<void>;
}): Promise<PurgeResult[]> {
  const due = await partitionsToPurge(o.clickhouse, o.now);
  const out: PurgeResult[] = [];
  for (const d of due) {
    const tables: PurgeResult['tables'] = [];
    const recorded = await (o.record?.(d) ?? Promise.resolve()).then(() => true, () => false);
    for (const table of INV_TABLES) {
      const rows = d.counts[table] ?? 0;
      // 파기 기록을 적지 못한 회차는 지우지 않는다
      const result = recorded ? await dropPartition(o.clickhouse, table, d.eventId) : 'FAILED';
      tables.push({ table, rows, result });
      o.log?.({ kind: 'ops_event', opsEvent: 'INV_PARTITION_PURGE', eventId: d.eventId, table, rows, result, at: iso(o.now) });
    }
    out.push({ eventId: d.eventId, result: tables.every((t) => t.result === 'DROPPED') ? 'DROPPED' : 'FAILED', tables });
  }
  return out;
}

/** 공연 날짜가 바뀐 회차의 retain_until을 고친다(정비 잡). 표마다 같은 값을 쓴다 */
export function retainUntilUpdate(table: InvTable, eventId: string, performanceDate: string): string {
  const retain = retainUntilOf(performanceDate);
  if (!retain) throw new Error(`공연일 모양이 틀렸다: ${performanceDate}`);
  return `ALTER TABLE ${table} UPDATE retain_until = ${quote(retain)} WHERE event_id = ${quote(eventId)}`;
}
