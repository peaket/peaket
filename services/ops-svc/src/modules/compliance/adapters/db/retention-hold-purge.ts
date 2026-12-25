// 끝난 보전 표시 기록의 파기(ops 0120, ADR-0586, FR-044). 풀렸거나 걸지 못한 지 3년이 지난 줄을 지운다. 걸려 있거나 푸는 중인 줄은 지우지 않는다.
// 걸고 푼 사실은 감사 체인에 그대로 남는다.
import { type SQL, sql } from 'drizzle-orm';
import { type DbTransaction, recordErasure } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { iso, LegalRecordPurger, yearsAfter } from './legal-record-purger.js';

export const RETENTION_HOLD_PURGE_RECORD_TYPE = 'RETENTION_HOLD_PURGED';

export class RetentionHoldPurger extends LegalRecordPurger {
  protected readonly batch = 500;
  protected readonly maxBatches = 100;

  protected due(now: Date): SQL {
    return sql`select h.id, h.ended_at from retention_hold h where h.status in ('RELEASED', 'REJECTED') and ${yearsAfter(sql`h.ended_at`, 3)} < ${now}::timestamptz`;
  }

  protected async purge(tx: DbTransaction, now: Date, batchId: string, limit: number): Promise<number> {
    const rows = (
      await tx.execute(sql`delete from retention_hold h using (${this.due(now)} order by 2, 1 limit ${limit}) as x where h.id = x.id returning h.id::text as id, h.ended_at`)
    ).rows as unknown as { id: string; ended_at: Date | string }[];
    if (rows.length === 0) return 0;
    const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const r of sorted) await appendAuditIn(tx, { recordType: RETENTION_HOLD_PURGE_RECORD_TYPE, recordId: r.id, payload: { purgeBatchId: batchId, purgedAt: now.toISOString(), endedAt: iso(r.ended_at) }, nowMs: now.getTime() });
    await recordErasure(tx, this.clock, { service: 'ops-svc', target: 'retention-hold', basis: 'RETENTION_EXPIRED', refs: sorted.map((r) => r.id), erasedAt: now.getTime() }, 'function');
    return rows.length;
  }
}
