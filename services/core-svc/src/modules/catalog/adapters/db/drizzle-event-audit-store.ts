// 관제가 회차를 바꾼 기록의 감사 보내기 저장소(event_scale_change 0127, event_open_delay 0185, event_extra_open_change 0187). 관제 역할(core_ops) 연결로 쓴다.
// 세 표는 보내기 칸(audit_sent_at, audit_refused_count, audit_failed_at)과 바꾼 시각(changed_at)이 같다.
import type { Database } from '@peaket/platform';
import { and, asc, count, eq, isNotNull, isNull, min } from 'drizzle-orm';
import type { EventAuditRow, EventAuditStore } from '../../domain/event-audit.js';
import type { ExtraOpenChangeRow } from '../../domain/extra-open.js';
import type { OpenDelayRow } from '../../domain/open-delay.js';
import type { ScaleChangeRow } from '../../domain/scale-change-audit.js';
import { nextSellerChangeAuditRefusal } from '../../domain/seller-change-audit.js';
import { eventExtraOpenChange, eventOpenDelay, eventScaleChange } from './schema.js';

type AuditTable = typeof eventScaleChange | typeof eventOpenDelay | typeof eventExtraOpenChange;

class DrizzleEventAuditStore<T extends AuditTable, Row extends EventAuditRow> implements EventAuditStore<Row> {
  constructor(
    private readonly db: Database,
    private readonly table: T,
    private readonly rowOf: (r: T['$inferSelect']) => Row,
  ) {}

  async unsent(limit: number): Promise<Row[]> {
    const t: AuditTable = this.table;
    const rows = await this.db.db.select().from(t).where(and(isNull(t.auditSentAt), isNull(t.auditFailedAt))).orderBy(asc(t.changedAt), asc(t.id)).limit(limit);
    return rows.map((r) => this.rowOf(r as T['$inferSelect']));
  }

  async markSent(id: string, at: Date): Promise<void> {
    const t: AuditTable = this.table;
    await this.db.db.update(t).set({ auditSentAt: at }).where(and(eq(t.id, id), isNull(t.auditSentAt)));
  }

  async refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }> {
    const t: AuditTable = this.table;
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ count: t.auditRefusedCount, sentAt: t.auditSentAt, failedAt: t.auditFailedAt }).from(t).where(eq(t.id, id)).for('update');
      if (!row || row.sentAt !== null || row.failedAt !== null) return { refusedCount: row?.count ?? 0, failed: row?.failedAt != null };
      const next = nextSellerChangeAuditRefusal(row.count);
      await tx.update(t).set({ auditRefusedCount: next.refusedCount, auditFailedAt: next.failed ? at : null }).where(eq(t.id, id));
      return next;
    });
  }

  async backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }> {
    const t: AuditTable = this.table;
    const [failed] = await this.db.db.select({ n: count() }).from(t).where(isNotNull(t.auditFailedAt));
    const [oldest] = await this.db.db.select({ at: min(t.changedAt) }).from(t).where(and(isNull(t.auditSentAt), isNull(t.auditFailedAt)));
    return { failed: failed?.n ?? 0, oldestUnsentAt: oldest?.at ? new Date(oldest.at) : null };
  }
}

export class DrizzleScaleChangeAuditStore extends DrizzleEventAuditStore<typeof eventScaleChange, ScaleChangeRow> {
  constructor(db: Database) {
    super(db, eventScaleChange, ({ id, eventId, promoterId, fromScale, toScale, reason, intervalException, changedBy, changedByRole, changedAt }) => ({
      id,
      eventId,
      promoterId,
      fromScale: fromScale as ScaleChangeRow['fromScale'],
      toScale: toScale as ScaleChangeRow['toScale'],
      reason,
      intervalException,
      changedBy,
      changedByRole: changedByRole as ScaleChangeRow['changedByRole'],
      changedAt,
    }));
  }
}

export class DrizzleOpenDelayAuditStore extends DrizzleEventAuditStore<typeof eventOpenDelay, OpenDelayRow> {
  constructor(db: Database) {
    super(db, eventOpenDelay, ({ id, eventId, promoterId, fromOpenAt, toOpenAt, reason, partnerConfirmation, changedBy, changedAt }) => ({ id, eventId, promoterId, fromOpenAt, toOpenAt, reason, partnerConfirmation, changedBy, changedAt }));
  }
}

export class DrizzleExtraOpenAuditStore extends DrizzleEventAuditStore<typeof eventExtraOpenChange, ExtraOpenChangeRow> {
  constructor(db: Database) {
    super(db, eventExtraOpenChange, ({ id, extraOpenId, eventId, promoterId, change, opensAt, reason, changedBy, changedByRole, changedAt }) => ({
      id,
      extraOpenId,
      eventId,
      promoterId,
      change: change as ExtraOpenChangeRow['change'],
      opensAt,
      reason,
      changedBy,
      changedByRole: changedByRole as ExtraOpenChangeRow['changedByRole'],
      changedAt,
    }));
  }
}
