// 자료 요청 행에 적힌 대상자 값(계정·주문번호·전화·이메일)의 보존 끝 파기(ops 0109·0120, ADR-0579, FR-034).
// - 요청 행은 남기고 subjects만 빈 목록으로 바꾼다. 기한·보전 표시는 기관이 보낸 원본(request-file-purge.ts)과 같다. 처리 중인 요청은 건드리지 않는다.
// - 파기 역할은 subjects를 읽지 못한다. 체인과 파기 기록에도 요청 ID와 시각만 남는다.
import { type SQL, sql } from 'drizzle-orm';
import { type DbTransaction, recordErasure } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { openHoldOn } from '../../../retention-holds/index.js';
import { requestDeadline } from './agency-record-deadline.js';
import { assertNotHeld, iso, LegalRecordPurger } from './legal-record-purger.js';

export const REQUEST_SUBJECT_PURGE_RECORD_TYPE = 'REQUEST_SUBJECT_ERASED';

export class RequestSubjectPurger extends LegalRecordPurger {
  protected readonly batch = 500;
  protected readonly maxBatches = 100;

  protected due(now: Date): SQL {
    return sql`
      select r.id, ${requestDeadline} as retain_until
      from data_request r
      left join provision_ledger l on l.request_id = r.id
      where r.status in ('SUBMITTED', 'REFUSED') and r.subjects_erased_at is null
        and not ${openHoldOn('DATA_REQUEST', sql`r.id`)} and ${requestDeadline} < ${now}::timestamptz`;
  }

  protected async purge(tx: DbTransaction, now: Date, batchId: string, limit: number): Promise<number> {
    const rows = (
      await tx.execute(sql`
        update data_request r set subjects = '[]'::jsonb, subjects_erased_at = ${now}::timestamptz
        from (${this.due(now)} order by 2, 1 limit ${limit}) as x
        where r.id = x.id and r.subjects_erased_at is null
        returning r.id::text as id, x.retain_until`)
    ).rows as unknown as { id: string; retain_until: Date | string }[];
    if (rows.length === 0) return 0;
    const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    const ids = sorted.map((r) => r.id);
    await assertNotHeld(tx, 'DATA_REQUEST', ids);
    for (const r of sorted)
      await appendAuditIn(tx, { recordType: REQUEST_SUBJECT_PURGE_RECORD_TYPE, recordId: r.id, payload: { purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) }, nowMs: now.getTime() });
    await recordErasure(tx, this.clock, { service: 'ops-svc', target: 'request-subject', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: now.getTime() }, 'function');
    return rows.length;
  }
}
