// 회차 규모 올리기의 감사 보내기 저장소(메모리, 단위 시험). DB 저장소와 같은 답을 낸다.
import type { ScaleChangeAuditStore, ScaleChangeRow } from '../domain/scale-change-audit.js';
import { nextSellerChangeAuditRefusal } from '../domain/seller-change-audit.js';
import type { MemoryCatalogRepository } from './memory-catalog-repository.js';

export class MemoryScaleChangeAuditStore implements ScaleChangeAuditStore {
  constructor(private readonly repo: MemoryCatalogRepository) {}

  async unsent(limit: number): Promise<ScaleChangeRow[]> {
    return this.repo.scaleChanges
      .filter((r) => r.auditSentAt === null && r.auditFailedAt === null)
      .sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map(({ auditSentAt: _s, auditFailedAt: _f, auditRefusedCount: _c, ...row }) => row);
  }

  async markSent(id: string, at: Date): Promise<void> {
    const r = this.repo.scaleChanges.find((x) => x.id === id);
    if (r && r.auditSentAt === null) r.auditSentAt = at;
  }

  async refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }> {
    const r = this.repo.scaleChanges.find((x) => x.id === id);
    if (!r || r.auditSentAt !== null || r.auditFailedAt !== null) return { refusedCount: r?.auditRefusedCount ?? 0, failed: r?.auditFailedAt != null };
    const next = nextSellerChangeAuditRefusal(r.auditRefusedCount);
    r.auditRefusedCount = next.refusedCount;
    if (next.failed) r.auditFailedAt = at;
    return next;
  }

  async backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }> {
    const [oldest] = await this.unsent(1);
    return { failed: this.repo.scaleChanges.filter((r) => r.auditFailedAt !== null).length, oldestUnsentAt: oldest?.changedAt ?? null };
  }
}
