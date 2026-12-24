import type { FraudNoticeStore, FraudNoticeWrite } from '../application/fraud-appeal-notices.js';
import type { FraudNoticeState } from '../domain/fraud-notices.js';
import type { NotificationIntakeWriter } from '../domain/notification-inbox-ports.js';

/** local·시험용. 운영은 DrizzleFraudNoticeStore다 */
export class MemoryFraudNoticeStore implements FraudNoticeStore {
  readonly rows = new Map<string, FraudNoticeState>();
  constructor(private readonly writer: NotificationIntakeWriter) {}

  async apply(key: { accountId: string; caseId: string }, now: Date, plan: (prev: FraudNoticeState | undefined) => FraudNoticeWrite | null): Promise<FraudNoticeState | undefined> {
    const id = `${key.accountId}:${key.caseId}`;
    const w = plan(this.rows.get(id));
    if (w) {
      if (w.items.length > 0) await this.writer.enqueueManyWithInbox(w.items, now);
      this.rows.set(id, w.next);
    }
    return this.rows.get(id);
  }

  async markViewed(key: { accountId: string; caseId: string }, now: Date): Promise<boolean> {
    const id = `${key.accountId}:${key.caseId}`;
    const row = this.rows.get(id);
    if (!row) return false;
    if (row.firstViewedAt === null) this.rows.set(id, { ...row, firstViewedAt: now });
    return true;
  }
}
