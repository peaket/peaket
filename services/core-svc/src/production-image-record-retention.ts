// 공연 그림을 내린 기록과 열어 본 기록을 3년 뒤 지운다(D25-28, ADR-0582 결정 7, docs/data.md §6). 기간을 세는 법은 후기를 가린 기록(review-takedown-retention)과 같다.
import { type Database, eraseAndRecord, systemClock } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';

/** 한 트랜잭션에 지우는 줄 수 [가정]. 파기 기록 한 건이 담는 ID 수의 상한과 같다 */
export const IMAGE_RECORD_PURGE_BATCH = 1_000;

/** 달력으로 3년이 지났는가. 1,095일은 색인으로 좁히는 조건이고, 날짜는 달력이 정한다 */
const passed = (at: SQL, now: Date) => sql`(${at} at time zone 'UTC' + interval '3 years') at time zone 'UTC' <= ${now}::timestamptz`;
const idsOf = (r: { rows: unknown[] }): string[] => r.rows.map((x) => (x as { id: string }).id);

/** 조치가 끝난 때(되돌린 때, 내려간 채로 그림이 지워진 때)부터 센다. 아직 내려가 있는 그림의 기록은 근거와 되돌릴 대상이라 남긴다 */
export function purgeImageTakedowns(database: Database, nowMs: number, limit: number): Promise<number> {
  const now = new Date(nowMs);
  return database.transaction(async (tx) => {
    const refs = idsOf(
      await tx.execute(sql`
        select id::text as id from production_image_takedown
         where taken_down_at <= ${now}::timestamptz - interval '1095 days' and ${passed(sql`greatest(taken_down_at, coalesce(restored_at, image_removed_at, 'infinity'))`, now)}
         order by taken_down_at, id limit ${limit}`),
    );
    if (refs.length > 0) await eraseAndRecord(tx, systemClock, { service: 'core-svc', target: 'production-image-takedown', basis: 'RETENTION_EXPIRED', refs, erasedAt: nowMs }, 'function');
    return refs.length;
  });
}

/** 연 때부터 센다 */
export function purgeImageViews(database: Database, nowMs: number, limit: number): Promise<number> {
  const now = new Date(nowMs);
  return database.transaction(async (tx) => {
    const refs = idsOf(
      await tx.execute(sql`
        select id::text as id from production_image_view
         where viewed_at <= ${now}::timestamptz - interval '1095 days' and ${passed(sql`viewed_at`, now)}
         order by viewed_at, id limit ${limit}`),
    );
    if (refs.length > 0) await eraseAndRecord(tx, systemClock, { service: 'core-svc', target: 'production-image-view', basis: 'RETENTION_EXPIRED', refs, erasedAt: nowMs }, 'function');
    return refs.length;
  });
}
