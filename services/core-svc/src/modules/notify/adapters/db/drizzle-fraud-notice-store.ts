// 부정 예매 소명 알림을 마지막으로 보낸 상태(0099, docs/data.md fraud_appeal_notice). 발송기 연결(core_notify)로만 쓴다.
import type { Database } from '@peaket/platform';
import { and, eq, sql } from 'drizzle-orm';
import type { NotificationJob } from '../../domain/fan-notify-records.js';
import type { FraudNoticeStore, FraudNoticeWrite } from '../../domain/fraud-notice-ports.js';
import type { FraudNoticeState } from '../../domain/fraud-notices.js';
import { enqueueNotificationJob } from './notification-enqueue.js';
import { fraudAppealNotice, notificationInbox } from './schema.js';

export class DrizzleFraudNoticeStore implements FraudNoticeStore {
  constructor(private readonly db: Database) {}

  async apply(key: { accountId: string; caseId: string }, now: Date, plan: (prev: FraudNoticeState | undefined) => FraudNoticeWrite | null): Promise<FraudNoticeState | undefined> {
    return this.db.transaction(async (tx) => {
      // 첫 판은 잠글 행이 없어 이름 잠금으로 줄을 세운다. 두 판이 함께 와도 요청 알림이 두 번 적히지 않는다
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`fraud-appeal-notice:${key.accountId}:${key.caseId}`}, 0))`);
      const [prev] = await tx.select().from(fraudAppealNotice).where(and(eq(fraudAppealNotice.accountId, key.accountId), eq(fraudAppealNotice.caseId, key.caseId)));
      const w = plan(prev);
      if (!w) return prev;
      for (const { job, inbox } of w.items) {
        const made = await enqueueNotificationJob(tx, job, now);
        if (made.created) await tx.insert(notificationInbox).values({ ...inbox }).onConflictDoNothing();
      }
      const values = { ...w.next, notifiedGrantIds: [...w.next.notifiedGrantIds] };
      await tx.insert(fraudAppealNotice).values(values).onConflictDoUpdate({ target: [fraudAppealNotice.accountId, fraudAppealNotice.caseId], set: values });
      return w.next;
    });
  }

  async enqueue(job: NotificationJob, now: Date): Promise<void> {
    await this.db.transaction((tx) => enqueueNotificationJob(tx, job, now));
  }

  async markViewed(key: { accountId: string; caseId: string }, now: Date): Promise<boolean> {
    const rows = await this.db.db
      .update(fraudAppealNotice)
      .set({ firstViewedAt: sql`coalesce(${fraudAppealNotice.firstViewedAt}, ${now})` })
      .where(and(eq(fraudAppealNotice.accountId, key.accountId), eq(fraudAppealNotice.caseId, key.caseId)))
      .returning({ caseId: fraudAppealNotice.caseId });
    return rows.length > 0;
  }
}
