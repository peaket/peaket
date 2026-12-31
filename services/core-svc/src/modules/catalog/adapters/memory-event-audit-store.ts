// 관제가 회차를 바꾼 기록의 감사 보내기 저장소(메모리, 단위 시험). DB 저장소와 같은 답을 낸다.
import type { EventAuditRow, EventAuditStore } from '../domain/event-audit.js';
import type { ExtraOpenChangeRow } from '../domain/extra-open.js';
import type { OpenDelayRow } from '../domain/open-delay.js';
import type { ScaleChangeRow } from '../domain/scale-change-audit.js';
import { nextSellerChangeAuditRefusal } from '../domain/seller-change-audit.js';
import type { MemoryCatalogRepository } from './memory-catalog-repository.js';

/** 감사 보내기 칸을 단 줄 */
export type WithAudit<Row> = Row & { auditSentAt: Date | null; auditRefusedCount: number; auditFailedAt: Date | null };
export const unsentAudit = <Row>(row: Row): WithAudit<Row> => ({ ...row, auditSentAt: null, auditRefusedCount: 0, auditFailedAt: null });

class MemoryEventAuditStore<Row extends EventAuditRow> implements EventAuditStore<Row> {
  constructor(private readonly rows: WithAudit<Row>[]) {}

  async unsent(limit: number): Promise<Row[]> {
    return this.rows
      .filter((r) => r.auditSentAt === null && r.auditFailedAt === null)
      .sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map(({ auditSentAt: _s, auditFailedAt: _f, auditRefusedCount: _c, ...row }) => row as unknown as Row);
  }

  async markSent(id: string, at: Date): Promise<void> {
    const r = this.rows.find((x) => x.id === id);
    if (r && r.auditSentAt === null) r.auditSentAt = at;
  }

  async refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }> {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.auditSentAt !== null || r.auditFailedAt !== null) return { refusedCount: r?.auditRefusedCount ?? 0, failed: r?.auditFailedAt != null };
    const next = nextSellerChangeAuditRefusal(r.auditRefusedCount);
    r.auditRefusedCount = next.refusedCount;
    if (next.failed) r.auditFailedAt = at;
    return next;
  }

  async backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }> {
    const [oldest] = await this.unsent(1);
    return { failed: this.rows.filter((r) => r.auditFailedAt !== null).length, oldestUnsentAt: oldest?.changedAt ?? null };
  }
}

export class MemoryScaleChangeAuditStore extends MemoryEventAuditStore<ScaleChangeRow> {
  constructor(repo: MemoryCatalogRepository) {
    super(repo.scaleChanges);
  }
}

export class MemoryOpenDelayAuditStore extends MemoryEventAuditStore<OpenDelayRow> {
  constructor(repo: MemoryCatalogRepository) {
    super(repo.openDelays);
  }
}

export class MemoryExtraOpenAuditStore extends MemoryEventAuditStore<ExtraOpenChangeRow> {
  constructor(repo: MemoryCatalogRepository) {
    super(repo.extraOpenChanges);
  }
}
