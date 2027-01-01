// 매표소 기록 속 직원 계정 ID의 보존 기한 정비(docs/data.md §6, ADR-0719 결정 6, FR-044). 정비 역할로 돌고 파기 기록(ADR-0555)을 같은 트랜잭션에 적는다.
// 비울 회차와 남길 조건(끝나지 않은 환불·배상·회차 취소, 보전 표시)은 DB 함수가 정한다(migrations/0073).
import { type Clock, type Database, deleteInBatches, eraseAndRecord, type MaintenanceTask } from '@peaket/platform';
import { sql } from 'drizzle-orm';

/** 한 트랜잭션에 비우는 회차 수 [가정] */
const EVENTS_PER_BATCH = 20;

/** 직원 계정 ID를 비운 회차 수를 돌려준다 */
const clearStaff = (database: Database, clock: Clock, limit: number): Promise<number> =>
  database.transaction(async (tx) => {
    const due = await tx.execute(sql`select d.event_id::text as id from public.peaket_box_office_staff_due() as d(event_id) limit ${limit}`);
    const refs = (due.rows as { id: string }[]).map((r) => r.id);
    if (refs.length > 0) await eraseAndRecord(tx, clock, { service: 'purchase-svc', target: 'box-office-staff', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function');
    return refs.length;
  });

export const boxOfficeStaffRetentionTask = (database: Database, clock: Clock): MaintenanceTask => ({
  name: 'box-office-staff-retention',
  when: 'window',
  run: (signal) => deleteInBatches(clock, (limit) => clearStaff(database, clock, limit), { batchSize: EVENTS_PER_BATCH, ...(signal ? { signal } : {}) }),
});
