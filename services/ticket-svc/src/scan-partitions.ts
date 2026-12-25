// 입장 스캔 기록(scan_event)과 스캐너 변경분(scanner_change)의 월 파티션 정비(ADR-0588, docs/data.md §2 '파티션 표 규칙').
// - 만들기: 지난 12개월부터 3개월 앞까지. 기본(DEFAULT) 파티션에 든 더 옛 달의 행도 그 달 파티션을 만들어 옮긴다.
// - 지우기: 파티션에 든 모든 회차의 기한이 지났으면 통째로 뗀다. 분쟁·수사로 남길 회차가 섞였으면 나머지 회차의 행만 지운다.
// 저장이 이 일을 기다리지 않는다: 맞는 달이 없으면 기본 파티션에 저장되고, 일은 새벽 정비 시간에만 돈다. 정비 역할로 돌고 무엇을 지울지는 DB 함수가 정한다(migrations/0041).
import {
  addKstMonths,
  analyzeTable,
  type Clock,
  type Database,
  type DbTransaction,
  describeDropFailures,
  type DropResult,
  dropMonthlyPartitions,
  eraseAndRecord,
  ensureMonthlyPartitions,
  kstMonthStart,
  type MaintenanceMetrics,
  type MaintenanceTask,
  type MonthlyPartition,
  type MonthlyPartitionSpec,
  monthlyPartitionsAhead,
  recordDropFailure,
  recordErasure,
  uuidv7Time,
} from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { lockEntryRecordHolds } from './modules/scanner/index.js';

const FUNCTIONS = { attach: 'peaket_scan_partition_attach', drop: 'peaket_scan_partition_drop' } as const;
/** 값은 scripts/migrate.mjs의 훅과 같다 */
const common = { monthsBack: 12, functions: FUNCTIONS } as const;
const SCAN = { table: 'scan_event', key: 'uuidv7', ...common } as const;
const CHANGE = { table: 'scanner_change', key: 'uuidv7', ...common } as const;
/** 회차를 만든 달이 이만큼 지나기 전에는 그 파티션을 보지 않는다(5년·1년 [가정], 기한의 시작은 0041의 함수가 회차마다 본다) */
const KEEP_MONTHS = { scan_event: 60, scanner_change: 12 } as const;
/** 한 트랜잭션에 행을 지우는 회차 수 [가정]. 큰 회차는 5만 행이라 작게 둔다 */
const EVENTS_PER_BATCH = 5;

type Table = keyof typeof KEEP_MONTHS;

/** 표마다의 파기 기록(ADR-0555). 회차의 행 지우기는 기록과 한 문장 묶음이고, 파티션은 떼는 트랜잭션에서 기록을 적는다 */
const ERASE: Record<Table, { events(tx: DbTransaction, clock: Clock, refs: readonly string[]): Promise<number>; partition(tx: DbTransaction, clock: Clock, name: string): Promise<void> }> = {
  scan_event: {
    events: (tx, clock, refs) => eraseAndRecord(tx, clock, { service: 'ticket-svc', target: 'scan-event-rows', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function'),
    partition: (tx, clock, name) => recordErasure(tx, clock, { service: 'ticket-svc', target: 'scan-event', basis: 'RETENTION_EXPIRED', refs: [name], erasedAt: clock.now() }, 'function'),
  },
  scanner_change: {
    events: (tx, clock, refs) => eraseAndRecord(tx, clock, { service: 'ticket-svc', target: 'scanner-change-rows', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function'),
    partition: (tx, clock, name) => recordErasure(tx, clock, { service: 'ticket-svc', target: 'scanner-change', basis: 'RETENTION_EXPIRED', refs: [name], erasedAt: clock.now() }, 'function'),
  },
};

interface PartitionEvent {
  event_id: string;
  state: 'KEEP' | 'HELD' | 'EXPIRED';
  row_count: string;
}
/** 파티션 하나에 든 회차와 지울 수 있는지. 정비 역할은 표를 바로 읽지 않고 이 함수로만 본다 */
const eventsOf = async (database: Database, partition: string): Promise<PartitionEvent[]> =>
  (await database.db.execute(sql`select event_id, state, row_count from public.peaket_scan_partition_events(${partition})`)).rows as unknown as PartitionEvent[];
const expiredIn = (events: readonly PartitionEvent[]): string[] => events.filter((e) => e.state === 'EXPIRED').map((e) => e.event_id);

/** 기본 파티션에 행이 있는 달들의 파티션을 만든다. 만드는 함수가 그 달의 행을 함께 옮긴다. 회차 ID가 UUIDv7이 아닌 행은 남는다 */
async function moveFromDefault(database: Database, clock: Clock, table: Table): Promise<string[]> {
  const from = Date.parse('2020-01-01T00:00:00+09:00');
  const until = addKstMonths(kstMonthStart(clock.now()), 7);
  const createdAt = (await eventsOf(database, `${table}_default`)).map((e) => uuidv7Time(e.event_id));
  const months = new Set(createdAt.filter((ms) => ms >= from && ms < until).map(kstMonthStart));
  const moved: string[] = [];
  for (const month of [...months].sort((a, b) => a - b)) {
    const day = new Date(month + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const r = await database.db.execute(sql`select public.peaket_scan_partition_attach(${table}, ${day}::date) as result`);
    if ((r.rows[0] as { result?: unknown } | undefined)?.result === 'created') moved.push(day.slice(0, 7));
  }
  return moved;
}

async function ensure(database: Database, clock: Clock, spec: MonthlyPartitionSpec & { table: Table }, metrics?: MaintenanceMetrics) {
  const labels = { service: metrics?.service ?? '', table: spec.table };
  try {
    const { created } = await ensureMonthlyPartitions(database, clock, spec);
    const moved = await moveFromDefault(database, clock, spec.table);
    await analyzeTable(database, spec.table);
    return { created, moved };
  } finally {
    // 만들기가 실패해도 지금 값을 낸다. 미리 만든 달이 줄거나 기본 파티션에 행이 쌓이는 것을 경보가 본다
    metrics?.partitionsAhead.set(labels, await monthlyPartitionsAhead(database, clock, spec));
    metrics?.partitionDefaultRows.set(labels, (await eventsOf(database, `${spec.table}_default`)).reduce((n, e) => n + Number(e.row_count), 0));
  }
}

async function deleteEvents(database: Database, clock: Clock, table: Table, events: readonly string[], signal?: AbortSignal): Promise<number> {
  let rows = 0;
  for (let at = 0; at < events.length && !signal?.aborted; at += EVENTS_PER_BATCH) {
    const ids = events.slice(at, at + EVENTS_PER_BATCH);
    rows += await database.transaction(async (tx) => {
      // 회차를 고른 뒤에 보전 표시가 걸렸을 수 있다. 표시를 거는 쪽과 같은 잠금 안에서 다시 본다
      await lockEntryRecordHolds(tx);
      const { rows: held } = await tx.execute(sql`select event_id::text as id from entry_record_hold where event_id = any(${sql.param(ids)}::uuid[])`);
      const free = ids.filter((id) => !held.some((h) => h.id === id));
      return free.length > 0 ? ERASE[table].events(tx, clock, free) : 0;
    });
  }
  return rows;
}

/**
 * 떼기와 파기 기록이 한 트랜잭션이다. 고른 뒤에 보전 표시가 걸려 함수가 떼지 않으면(blocked) 기록도 남기지 않는다:
 * 떼지 않은 파티션을 지웠다고 적으면, 백업을 되살린 뒤 남겨야 할 회차까지 지운다
 */
async function dropAndRecord(database: Database, clock: Clock, table: Table, p: MonthlyPartition): Promise<'dropped' | 'blocked' | 'missing'> {
  const day = new Date(p.month + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return database.transaction(async (tx) => {
    await lockEntryRecordHolds(tx);
    const r = await tx.execute(sql`select public.peaket_scan_partition_drop(${table}, ${day}::date) as result`);
    const result = (r.rows[0] as { result: 'dropped' | 'blocked' | 'missing' }).result;
    if (result === 'dropped') await ERASE[table].partition(tx, clock, p.name);
    return result;
  });
}

async function purge(database: Database, clock: Clock, spec: MonthlyPartitionSpec & { table: Table }, signal?: AbortSignal) {
  const oldest = addKstMonths(kstMonthStart(clock.now()), -KEEP_MONTHS[spec.table]);
  const result: DropResult = { dropped: [], blocked: [], failed: [] };
  let deletedRows = 0;
  let held = 0;
  // 파티션을 차례로 고르는 일만 공용 함수에 맡긴다. 떼기는 기록과 한 트랜잭션이라 여기서 하고 늘 false를 돌려준다
  const { skipped } = await dropMonthlyPartitions(database, clock, spec, async (p) => {
    if (signal?.aborted || p.month >= oldest) return false;
    const events = await eventsOf(database, p.name);
    const heldHere = events.filter((e) => e.state === 'HELD').length;
    held += heldHere;
    if (events.some((e) => e.state === 'KEEP')) return false;
    if (heldHere > 0) {
      deletedRows += await deleteEvents(database, clock, spec.table, expiredIn(events), signal);
      return false;
    }
    try {
      const answer = await dropAndRecord(database, clock, spec.table, p);
      if (answer !== 'missing') result[answer].push(p.name);
    } catch (err) {
      recordDropFailure(result, p.name, err);
    }
    return false;
  });
  if (skipped === undefined) deletedRows += await deleteEvents(database, clock, spec.table, expiredIn(await eventsOf(database, `${spec.table}_default`)), signal);
  if (result.failed.length > 0) throw new Error(`${spec.table} 파티션을 지우지 못했다: ${describeDropFailures(result)}`);
  return { dropped: result.dropped, deletedRows, held };
}

/** 두 표의 만들기·지우기 일 넷. 모두 새벽 정비 시간에만 돈다: 파티션을 붙이고 떼는 순간에는 스캔 저장이 최대 0.3초 기다린다 */
export function scanPartitionTasks(database: Database, clock: Clock, metrics?: MaintenanceMetrics): MaintenanceTask[] {
  return [SCAN, CHANGE].flatMap((spec): MaintenanceTask[] => [
    { name: `${spec.table}-partitions-ensure`, when: 'window', run: () => ensure(database, clock, spec, metrics) },
    { name: `${spec.table}-partitions-drop`, when: 'window', run: (signal) => purge(database, clock, spec, signal) },
  ]);
}
