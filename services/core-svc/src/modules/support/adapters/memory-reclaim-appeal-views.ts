// 양도 회수 예고의 화면용 사본, 메모리(local·ci·시험)
import type { ReclaimAppealViews } from '../domain/ports.js';
import type { ReclaimAppealViewRecord } from '../domain/reclaim-appeal.js';

export class MemoryReclaimAppealViews implements ReclaimAppealViews {
  readonly rows = new Map<string, ReclaimAppealViewRecord>();

  async set(v: ReclaimAppealViewRecord): Promise<void> {
    if (v.outcome === null && this.rows.get(v.approvalId)?.outcome) return;
    this.rows.set(v.approvalId, v);
  }

  async list(accountId: string): Promise<readonly ReclaimAppealViewRecord[]> {
    return [...this.rows.values()].filter((v) => v.accountId === accountId);
  }
}
