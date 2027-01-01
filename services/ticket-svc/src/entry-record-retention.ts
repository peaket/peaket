// 입장에 딸린 계정 ID의 보존 기한 정비(docs/data.md §6, FR-044). 정비 역할로 돌고 파기 기록(ADR-0555)을 같은 트랜잭션에 적는다.
// - 스캔 기록 속 스태프 계정 ID: 회차가 끝난 뒤 1년(ADR-0051). 스캔 기록 자체는 5년이라 칸만 비운다. 비울 회차는 DB 함수가 정한다(migrations/0070).
// - 종이 교환 기록 속 스태프 계정 ID: 같은 1년(ADR-0719 결정 10). 바꾼 시각·기기·표는 남기고 칸만 비운다(migrations/0073).
// - 부정 예매 양도 잠금: 풀린 잠금을 공연일 + 30일 [가정]에 지운다(ADR-0173).
// 관제가 보전 표시(entry_record_hold)를 건 회차는 모두 남긴다(ADR-0586).
import { type BatchDeleteOptions, type Clock, type Database, type DbTransaction, deleteInBatches, eraseAndRecord, type MaintenanceTask } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { lockEntryRecordHolds } from './modules/scanner/index.js';

/** 한 트랜잭션에 비우는 회차 수 [가정]. 큰 회차는 5만 행이라 작게 둔다(scan-partitions.ts와 같다) */
const EVENTS_PER_BATCH = 5;
/** 한 트랜잭션에 지우는 (사건, 회차) 수 [가정] */
const LOCKS_PER_BATCH = 500;
/** 공연일 뒤에 양도 잠금을 두는 날 [가정](docs/data.md §6) */
const LOCK_KEEP_DAYS = 30;

const idsOf = async (tx: DbTransaction, query: ReturnType<typeof sql>): Promise<string[]> => ((await tx.execute(query)).rows as { id: string }[]).map((r) => r.id);

/** 고르기부터 기록까지 보전 표시를 거는 쪽과 같은 잠금 안이다. 고른 뒤에 표시가 걸리는 틈이 없다 */
const eraseUnderHoldLock = (database: Database, pick: (tx: DbTransaction) => Promise<string[]>, erase: (tx: DbTransaction, refs: string[]) => Promise<number>): Promise<number> =>
  database.transaction(async (tx) => {
    await lockEntryRecordHolds(tx);
    const refs = await pick(tx);
    if (refs.length > 0) await erase(tx, refs);
    return refs.length;
  });

/** 스태프 계정 ID를 비운 회차 수를 돌려준다 */
const clearScanStaff = (database: Database, clock: Clock, limit: number): Promise<number> =>
  eraseUnderHoldLock(
    database,
    (tx) => idsOf(tx, sql`select d.event_id::text as id from public.peaket_scan_staff_due() as d(event_id) limit ${limit}`),
    (tx, refs) => eraseAndRecord(tx, clock, { service: 'ticket-svc', target: 'scan-event-staff', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function'),
  );

/** 종이 교환 기록의 스태프 계정 ID를 비운 회차 수를 돌려준다 */
const clearPaperExchangeStaff = (database: Database, clock: Clock, limit: number): Promise<number> =>
  eraseUnderHoldLock(
    database,
    (tx) => idsOf(tx, sql`select d.event_id::text as id from public.peaket_paper_exchange_staff_due() as d(event_id) limit ${limit}`),
    (tx, refs) => eraseAndRecord(tx, clock, { service: 'ticket-svc', target: 'paper-exchange-staff', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function'),
  );

/**
 * 잠금을 지운 (사건, 회차) 수를 돌려준다. 한 사건·회차의 잠금이 모두 풀렸을 때만 지운다.
 * 사건이 끝난 때는 관제(ops) DB에 있어 여기서 모른다. 공연 시작 뒤에는 잠금이 저절로 풀리고 양도도 없으므로 공연일만 본다 [가정].
 * 공연 시작을 모르는 회차는 잠금 기한을 공연일로 본다
 */
const purgeFraudLocks = (database: Database, clock: Clock, limit: number): Promise<number> => {
  const startedBefore = new Date(clock.now() - LOCK_KEEP_DAYS * 24 * 60 * 60_000).toISOString();
  return eraseUnderHoldLock(
    database,
    (tx) =>
      idsOf(
        tx,
        sql`select l.case_id::text || ':' || l.event_id::text as id
            from fraud_transfer_lock l
            left join event_entry_time e on e.event_id = l.event_id
            left join ticket_event_start s on s.event_id = l.event_id
            where not exists (select 1 from entry_record_hold h where h.event_id = l.event_id)
            group by l.case_id, l.event_id
            having not bool_or(l.locked) and max(coalesce(e.starts_at, s.starts_at, l.expires_at)) <= ${startedBefore}::timestamptz
            limit ${limit}`,
      ),
    (tx, refs) => eraseAndRecord(tx, clock, { service: 'ticket-svc', target: 'fraud-transfer-lock', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function'),
  );
};

export function entryRecordRetentionTasks(database: Database, clock: Clock): MaintenanceTask[] {
  const batches = (o: BatchDeleteOptions, signal?: AbortSignal): BatchDeleteOptions => ({ ...o, ...(signal ? { signal } : {}) });
  return [
    { name: 'scan-staff-retention', when: 'window', run: (signal) => deleteInBatches(clock, (n) => clearScanStaff(database, clock, n), batches({ batchSize: EVENTS_PER_BATCH }, signal)) },
    { name: 'paper-exchange-staff-retention', when: 'window', run: (signal) => deleteInBatches(clock, (n) => clearPaperExchangeStaff(database, clock, n), batches({ batchSize: EVENTS_PER_BATCH }, signal)) },
    { name: 'fraud-transfer-lock-purge', when: 'daily', run: (signal) => deleteInBatches(clock, (n) => purgeFraudLocks(database, clock, n), batches({ batchSize: LOCKS_PER_BATCH, ignoreWindow: true }, signal)) },
  ];
}
