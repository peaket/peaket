// 알림 intake 저장소(운영 core_notify): 중복 키·작업·알림함 한 행을 한 트랜잭션에 쓴다(ADR-0390 결정 3).
// 알림함 쓰기가 실패하면 작업도 남기지 않고 롤백해, 사건을 다시 처리할 때 같이 다시 쓴다.
import type { Database } from '@peaket/platform';
import type { EnqueueResult } from '../../domain/fan-notify-ports.js';
import type { NotificationJob } from '../../domain/fan-notify-records.js';
import type { NotificationInboxRecord } from '../../domain/notification-inbox.js';
import type { NotificationIntakeWriter } from '../../domain/notification-inbox-ports.js';
import { enqueueNotificationJob } from './notification-enqueue.js';
import { notificationInbox } from './schema.js';

export class DrizzleNotificationIntakeWriter implements NotificationIntakeWriter {
  constructor(private readonly db: Database) {}

  async enqueueWithInbox(job: NotificationJob, inbox: NotificationInboxRecord, now: Date): Promise<EnqueueResult> {
    return this.db.transaction(async (tx) => {
      const made = await enqueueNotificationJob(tx, job, now);
      if (!made.created) return made;
      // 채널이 여럿이면 두 번째부터 같은 논리 키가 겹친다. 작업은 남기고 알림함 행만 한 번만 둔다
      await tx.insert(notificationInbox).values({ ...inbox }).onConflictDoNothing();
      return made;
    });
  }

  async enqueueManyWithInbox(items: readonly { job: NotificationJob; inbox: NotificationInboxRecord }[], now: Date): Promise<EnqueueResult[]> {
    return this.db.transaction(async (tx) => {
      const results: EnqueueResult[] = [];
      for (const { job, inbox } of items) {
        const made = await enqueueNotificationJob(tx, job, now);
        results.push(made);
        if (made.created) await tx.insert(notificationInbox).values({ ...inbox }).onConflictDoNothing();
      }
      return results;
    });
  }
}
