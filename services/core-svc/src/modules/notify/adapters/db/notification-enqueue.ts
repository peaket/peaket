// 알림 작업 적재 한 트랜잭션의 공통 부분: 중복 키를 먼저 넣고 들어갔을 때만 작업을 적는다(ADR-0109).
// 알림함까지 함께 쓰는 intake writer는 같은 tx에서 이어서 notification_inbox를 넣는다.
import type { DbTransaction } from '@peaket/platform';
import type { EnqueueResult } from '../../domain/fan-notify-ports.js';
import type { NotificationJob } from '../../domain/fan-notify-records.js';
import { notificationDedup, notificationJob } from './schema.js';

export async function enqueueNotificationJob(tx: DbTransaction, r: NotificationJob, now: Date): Promise<EnqueueResult> {
  const inserted = await tx.insert(notificationDedup).values({ dedupKey: r.dedupKey, createdAt: now }).onConflictDoNothing().returning({ key: notificationDedup.dedupKey });
  if (inserted.length === 0) return { created: false };
  await tx.insert(notificationJob).values({ ...r, templateVersion: r.templateVersion ?? null });
  return { created: true };
}
