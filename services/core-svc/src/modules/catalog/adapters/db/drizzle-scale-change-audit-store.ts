// 회차 규모 올리기의 감사 보내기 저장소(event_scale_change, 0127). 관제 역할(core_ops) 연결로 쓴다.
import type { Database } from '@peaket/platform';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { ScaleChangeAuditStore, ScaleChangeRow } from '../../domain/scale-change-audit.js';
import { nextSellerChangeAuditRefusal } from '../../domain/seller-change-audit.js';
import { eventScaleChange as t } from './schema.js';

const unsent = and(isNull(t.auditSentAt), isNull(t.auditFailedAt));

export class DrizzleScaleChangeAuditStore implements ScaleChangeAuditStore {
  constructor(private readonly db: Database) {}

  async unsent(limit: number): Promise<ScaleChangeRow[]> {
    const rows = await this.db.db.select().from(t).where(unsent).orderBy(asc(t.changedAt), asc(t.id)).limit(limit);
    return rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      promoterId: r.promoterId,
      fromScale: r.fromScale as ScaleChangeRow['fromScale'],
      toScale: r.toScale as ScaleChangeRow['toScale'],
      reason: r.reason,
      intervalException: r.intervalException,
      changedBy: r.changedBy,
      changedByRole: r.changedByRole as ScaleChangeRow['changedByRole'],
      changedAt: r.changedAt,
    }));
  }

  async markSent(id: string, at: Date): Promise<void> {
    await this.db.db.update(t).set({ auditSentAt: at }).where(and(eq(t.id, id), isNull(t.auditSentAt)));
  }

  async refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ count: t.auditRefusedCount, sentAt: t.auditSentAt, failedAt: t.auditFailedAt }).from(t).where(eq(t.id, id)).for('update');
      if (!row || row.sentAt !== null || row.failedAt !== null) return { refusedCount: row?.count ?? 0, failed: row?.failedAt != null };
      const next = nextSellerChangeAuditRefusal(row.count);
      await tx.update(t).set({ auditRefusedCount: next.refusedCount, auditFailedAt: next.failed ? at : null }).where(eq(t.id, id));
      return next;
    });
  }

  async backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }> {
    const r = await this.db.db.execute(sql`
      select (select count(*)::int from event_scale_change where audit_failed_at is not null) as failed,
             (select min(changed_at) from event_scale_change where audit_sent_at is null and audit_failed_at is null) as oldest`);
    const row = (r.rows as { failed: number; oldest: Date | string | null }[])[0];
    return { failed: row?.failed ?? 0, oldestUnsentAt: row?.oldest ? new Date(row.oldest) : null };
  }
}
