// 알림 작업 적재 한 트랜잭션의 공통 부분: 중복 키를 먼저 넣고 들어갔을 때만 작업을 적는다(ADR-0109).
// 알림함까지 함께 쓰는 intake writer는 같은 tx에서 이어서 notification_inbox를 넣는다.
import type { DbTransaction } from '@peaket/platform';
import type { EnqueueResult } from '../../domain/fan-notify-ports.js';
import type { NotificationJob } from '../../domain/fan-notify-records.js';
import { notificationDedup, notificationJob } from './schema.js';

export async function enqueueNotificationJob(tx: DbTransaction, r: NotificationJob, now: Date): Promise<EnqueueResult> {
  const inserted = await tx.insert(notificationDedup).values({ dedupKey: r.dedupKey, createdAt: now }).onConflictDoNothing().returning({ key: notificationDedup.dedupKey });
  if (inserted.length === 0) return { created: false };
  await tx.insert(notificationJob).values({
    dedupKey: r.dedupKey,
    kind: r.kind,
    targetId: r.targetId,
    accountId: r.accountId,
    channel: r.channel,
    vars: r.vars,
    templateVersion: r.templateVersion ?? null,
    resendOf: r.resendOf ?? null,
    resendNo: r.resendNo ?? 0,
    status: r.status,
    attempts: r.attempts,
    nextAttemptAt: r.nextAttemptAt,
    leaseUntil: r.leaseUntil,
    expiresAt: r.expiresAt,
    createdAt: r.createdAt,
  });
  return { created: true };
}
