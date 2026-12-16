// F-04-15 support 화면용 사본 메모리 저장소(local·ci·시험).
import type { FraudAppealViewRecord } from '../domain/appeal.js';
import type { FraudAppealViews } from '../domain/ports.js';

export class MemoryFraudAppealViews implements FraudAppealViews {
  readonly rows = new Map<string, FraudAppealViewRecord>();
  private readonly keyOf = (v: { accountId: string; caseId: string }): string => `${v.accountId}:${v.caseId}`;

  /** 같은 사건의 사본은 판이 더 높을 때만 덮는다(늦게 온 옛 사본이 새 사본을 되돌리지 않게). updatedAtMs가 없으면 지금 시각을 쓴다 */
  async set(v: FraudAppealViewRecord): Promise<void> {
    const k = this.keyOf(v);
    const prev = this.rows.get(k);
    if (prev && prev.version >= v.version) return;
    this.rows.set(k, { ...v, updatedAtMs: v.updatedAtMs ?? Date.now() });
  }

  async list(accountId: string): Promise<readonly FraudAppealViewRecord[]> {
    return [...this.rows.values()].filter((v) => v.accountId === accountId).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }
}
