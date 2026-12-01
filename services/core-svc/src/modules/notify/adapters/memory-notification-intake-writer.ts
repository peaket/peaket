// local·ci 알림 intake 저장소: 메모리 작업 원장과 알림함을 한 동작으로 쓴다.
// 알림함 쓰기가 실패하면 방금 넣은 작업·중복 키를 되돌려 Drizzle 트랜잭션과 같은 결과를 낸다.
import type { EnqueueResult } from '../domain/fan-notify-ports.js';
import type { NotificationJob } from '../domain/fan-notify-records.js';
import type { NotificationInboxRecord } from '../domain/notification-inbox.js';
import type { NotificationInboxWriter, NotificationIntakeWriter } from '../domain/notification-inbox-ports.js';
import type { MemoryFanNotifyStore } from './memory-fan-notify-store.js';

export class MemoryNotificationIntakeWriter implements NotificationIntakeWriter {
  constructor(
    private readonly jobs: MemoryFanNotifyStore,
    private readonly inbox: NotificationInboxWriter,
  ) {}

  async enqueueWithInbox(job: NotificationJob, inbox: NotificationInboxRecord, now: Date): Promise<EnqueueResult> {
    const hadJob = this.jobs.dedup.has(job.dedupKey) || this.jobs.jobs.has(job.dedupKey);
    try {
      const made = await this.jobs.enqueue(job, now);
      if (!made.created) return made;
      await this.inbox.insert(inbox);
      return made;
    } catch (e) {
      if (!hadJob) {
        this.jobs.jobs.delete(job.dedupKey);
        this.jobs.dedup.delete(job.dedupKey);
      }
      throw e;
    }
  }
}
