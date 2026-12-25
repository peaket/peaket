// BAT-455 Drizzle 저장소(0045): 신청·푸시 구독·발송 원장(core_app·core_notify, docs/data.md §2 ⑥).
// 원장은 중복 키를 먼저 넣고 들어갔을 때만 작업을 적는다(ADR-0109). 임대는 짧은 트랜잭션에서 FOR UPDATE SKIP LOCKED로 건다.
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { type Database, systemClock, uuidv7 } from '@peaket/platform';
import type { DeliveryListQuery, EnqueueResult, FanNotifyStore, NotifyCsCaseQueueStats, NotifyCsCaseRequeueResult } from '../../domain/fan-notify-ports.js';
import type { NotificationDeliveryRecord, NotificationJob, NotificationProviderEventRecord, NotificationSubscription, NotifyCsCaseJob, NotifyCsCaseJobStatus, PushSubscriptionRecord } from '../../domain/fan-notify-records.js';
import { notifyCsCaseEventKey } from '../../domain/fan-notify.js';
import { SOLAPI_BALANCE_CODES } from '../../domain/provider-webhook.js';
import { notificationCsCaseJob, notificationDedup, notificationDelivery, notificationJob, notificationProviderEvent, notificationSubscription, pushSubscription } from './schema.js';
import { enqueueNotificationJob } from './notification-enqueue.js';

const sub = (r: typeof notificationSubscription.$inferSelect): NotificationSubscription => ({
  id: r.id,
  accountId: r.accountId,
  eventId: r.eventId,
  kind: r.kind as NotificationSubscription['kind'],
  nightPush: r.nightPush,
  channels: r.channels as NonNullable<NotificationSubscription['channels']>,
  sentCount: r.sentCount,
  status: r.status as NotificationSubscription['status'],
  endReason: r.endReason as NotificationSubscription['endReason'],
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});
const push = (r: typeof pushSubscription.$inferSelect): PushSubscriptionRecord => ({
  id: r.id,
  accountId: r.accountId,
  endpoint: r.endpoint,
  endpointHash: r.endpointHash,
  service: r.service as PushSubscriptionRecord['service'],
  p256dh: r.p256dh,
  auth: r.auth,
  expiresAt: r.expiresAt,
  boundAt: r.boundAt,
  createdAt: r.createdAt,
});
const job = (r: typeof notificationJob.$inferSelect): NotificationJob => ({
  dedupKey: r.dedupKey,
  kind: r.kind,
  targetId: r.targetId,
  accountId: r.accountId,
  channel: r.channel as NotificationJob['channel'],
  ...(r.channel ? { requestedChannel: r.channel as NotificationJob['channel'] } : {}),
  vars: r.vars,
  ...(r.templateVersion ? { templateVersion: r.templateVersion } : {}),
  ...(r.resendOf ? { resendOf: r.resendOf } : {}),
  resendNo: r.resendNo,
  status: r.status as NotificationJob['status'],
  attempts: r.attempts,
  nextAttemptAt: r.nextAttemptAt,
  leaseUntil: r.leaseUntil,
  expiresAt: r.expiresAt,
  createdAt: r.createdAt,
});
const csCase = (r: typeof notificationCsCaseJob.$inferSelect): NotifyCsCaseJob => ({
  eventKey: r.eventKey,
  deliveryId: r.deliveryId,
  reason: r.reason as NotifyCsCaseJob['reason'],
  provider: r.provider as NotifyCsCaseJob['provider'],
  resultCode: r.resultCode,
  occurredAt: r.occurredAt,
  status: r.status as NotifyCsCaseJob['status'],
  attempts: r.attempts,
  nextAttemptAt: r.nextAttemptAt,
  leaseUntil: r.leaseUntil,
  lastError: r.lastError,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  completedAt: r.completedAt,
});
const deliveryValues = (r: NotificationDeliveryRecord) => ({
  dedupKey: r.dedupKey,
  deliveryId: r.deliveryId ?? uuidv7(systemClock),
  sentAt: r.sentAt,
  kind: r.kind,
  targetId: r.targetId,
  accountId: r.accountId,
  channel: r.channel,
  requestedChannel: r.requestedChannel ?? r.channel,
  resendOf: r.resendOf ?? null,
  resendNo: r.resendNo ?? 0,
  status: r.status,
  providerMessageId: r.providerMessageId,
  providerStatus: r.providerStatus ?? null,
  providerResultCode: r.providerResultCode ?? null,
  providerEventId: r.providerEventId ?? null,
  providerUpdatedAt: r.providerUpdatedAt ?? null,
  templateVersion: r.templateVersion ?? null,
  createdAt: r.createdAt,
});
const csCaseValues = (r: NotifyCsCaseJob) => ({
  eventKey: r.eventKey,
  deliveryId: r.deliveryId,
  reason: r.reason,
  provider: r.provider,
  resultCode: r.resultCode,
  occurredAt: r.occurredAt,
  status: r.status,
  attempts: r.attempts,
  nextAttemptAt: r.nextAttemptAt,
  leaseUntil: r.leaseUntil,
  lastError: r.lastError,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  completedAt: r.completedAt,
});
const delivery = (r: typeof notificationDelivery.$inferSelect): NotificationDeliveryRecord => ({
  dedupKey: r.dedupKey,
  ...(r.deliveryId ? { deliveryId: r.deliveryId } : {}),
  sentAt: r.sentAt,
  kind: r.kind,
  targetId: r.targetId,
  accountId: r.accountId,
  channel: r.channel as NotificationDeliveryRecord['channel'],
  ...(r.requestedChannel ? { requestedChannel: r.requestedChannel as NotificationDeliveryRecord['channel'] } : {}),
  ...(r.resendOf ? { resendOf: r.resendOf } : {}),
  resendNo: r.resendNo,
  status: r.status as NotificationDeliveryRecord['status'],
  providerMessageId: r.providerMessageId,
  providerStatus: r.providerStatus as NotificationDeliveryRecord['providerStatus'],
  providerResultCode: r.providerResultCode,
  providerEventId: r.providerEventId,
  providerUpdatedAt: r.providerUpdatedAt,
  ...(r.templateVersion ? { templateVersion: r.templateVersion } : {}),
  createdAt: r.createdAt,
});

export class DrizzleFanNotifyStore implements FanNotifyStore {
  constructor(private readonly db: Database) {}

  async findSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION') {
    const rows = await this.db.db.select().from(notificationSubscription).where(and(eq(notificationSubscription.accountId, accountId), eq(notificationSubscription.eventId, eventId), eq(notificationSubscription.kind, kind))).limit(1);
    return rows[0] ? sub(rows[0]) : undefined;
  }
  async findSubscriptionById(id: string) {
    const rows = await this.db.db.select().from(notificationSubscription).where(eq(notificationSubscription.id, id)).limit(1);
    return rows[0] ? sub(rows[0]) : undefined;
  }
  async listSubscriptions(accountId: string, eventIds: readonly string[] | undefined, cursor: string | null, limit: number) {
    const c = cursor ? readCursor(cursor) : null;
    const where = [eq(notificationSubscription.accountId, accountId)];
    if (eventIds) where.push(inArray(notificationSubscription.eventId, [...eventIds]));
    if (c) where.push(or(lt(notificationSubscription.createdAt, new Date(c.at)), and(eq(notificationSubscription.createdAt, new Date(c.at)), lt(notificationSubscription.id, c.id)))!);
    const rows = await this.db.db
      .select()
      .from(notificationSubscription)
      .where(and(...where))
      .orderBy(desc(notificationSubscription.createdAt), desc(notificationSubscription.id))
      .limit(limit);
    return rows.map(sub);
  }
  async countActiveSubscriptions(accountId: string) {
    const rows = await this.db.db.select({ n: sql<number>`count(*)::int` }).from(notificationSubscription).where(and(eq(notificationSubscription.accountId, accountId), eq(notificationSubscription.status, 'ACTIVE')));
    return rows[0]?.n ?? 0;
  }
  async insertSubscription(r: NotificationSubscription) {
    await this.db.db.insert(notificationSubscription).values({ ...r, channels: r.channels ?? ['WEB_PUSH', 'INBOX'] });
  }
  async saveSubscription(r: NotificationSubscription) {
    await this.db.db.update(notificationSubscription).set({ nightPush: r.nightPush, channels: r.channels ?? ['WEB_PUSH', 'INBOX'], sentCount: r.sentCount, status: r.status, endReason: r.endReason, updatedAt: r.updatedAt }).where(eq(notificationSubscription.id, r.id));
  }
  async deleteSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION') {
    const rows = await this.db.db.delete(notificationSubscription).where(and(eq(notificationSubscription.accountId, accountId), eq(notificationSubscription.eventId, eventId), eq(notificationSubscription.kind, kind))).returning({ id: notificationSubscription.id });
    return rows.length > 0;
  }
  async deleteSubscriptionById(id: string) {
    const rows = await this.db.db.delete(notificationSubscription).where(eq(notificationSubscription.id, id)).returning({ id: notificationSubscription.id });
    return rows.length > 0;
  }
  async mergeSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const rows = await tx.select().from(notificationSubscription).where(eq(notificationSubscription.accountId, absorbedAccountId));
      let moved = 0;
      let deduped = 0;
      for (const row of rows) {
        const existing = await tx.select().from(notificationSubscription).where(and(eq(notificationSubscription.accountId, primaryAccountId), eq(notificationSubscription.eventId, row.eventId), eq(notificationSubscription.kind, row.kind))).limit(1);
        if (existing[0]) {
          const x = existing[0];
          await tx.update(notificationSubscription).set({
            sentCount: Math.max(x.sentCount, row.sentCount),
            nightPush: x.nightPush || row.nightPush,
            channels: [...new Set([...(x.channels ?? []), ...(row.channels ?? [])])],
            status: x.status === 'ACTIVE' || row.status === 'ACTIVE' ? 'ACTIVE' : 'ENDED',
            endReason: x.status === 'ACTIVE' ? x.endReason : row.endReason,
            updatedAt: now,
          }).where(eq(notificationSubscription.id, x.id));
          await tx.delete(notificationSubscription).where(eq(notificationSubscription.id, row.id));
          deduped += 1;
        } else {
          await tx.update(notificationSubscription).set({ accountId: primaryAccountId, updatedAt: now }).where(eq(notificationSubscription.id, row.id));
          moved += 1;
        }
      }
      return { moved, deduped };
    });
  }

  async mergeInbox(primaryAccountId: string, absorbedAccountId: string) {
    // 논리 키의 끝은 계정 ID라(notificationInboxLogicalKey) 대표 계정 것으로 바꿔야 겹침이 보인다
    const key = sql`regexp_replace(a.logical_key, ${`:${absorbedAccountId}$`}, ${`:${primaryAccountId}`})`;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`
        update notification_inbox p set read_at = coalesce(p.read_at, a.read_at) from notification_inbox a
        where a.account_id = ${absorbedAccountId}::uuid and p.account_id = ${primaryAccountId}::uuid and p.logical_key = ${key} and p.read_at is null and a.read_at is not null`);
      const deduped = await tx.execute(sql`
        delete from notification_inbox a using notification_inbox p
        where a.account_id = ${absorbedAccountId}::uuid and p.account_id = ${primaryAccountId}::uuid and p.logical_key = ${key}`);
      const moved = await tx.execute(sql`update notification_inbox a set account_id = ${primaryAccountId}::uuid, logical_key = ${key} where a.account_id = ${absorbedAccountId}::uuid`);
      return { moved: moved.rowCount ?? 0, deduped: deduped.rowCount ?? 0 };
    });
  }

  async listPushSubscriptions(accountId: string) {
    const rows = await this.db.db.select().from(pushSubscription).where(eq(pushSubscription.accountId, accountId)).orderBy(asc(pushSubscription.boundAt));
    return rows.map(push);
  }
  async findPushSubscriptionByEndpoint(endpoint: string) {
    const rows = await this.db.db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, endpoint)).limit(1);
    return rows[0] ? push(rows[0]) : undefined;
  }
  async insertPushSubscription(r: PushSubscriptionRecord, limit: number) {
    return this.db.transaction(async (tx) => {
      await tx.insert(pushSubscription).values({ ...r });
      const rows = await tx.select({ id: pushSubscription.id }).from(pushSubscription).where(eq(pushSubscription.accountId, r.accountId)).orderBy(asc(pushSubscription.boundAt));
      const extra = rows.slice(0, Math.max(0, rows.length - limit)).map((x) => x.id);
      if (extra.length > 0) await tx.delete(pushSubscription).where(inArray(pushSubscription.id, extra));
      return extra;
    });
  }
  async savePushSubscription(r: PushSubscriptionRecord) {
    await this.db.db.update(pushSubscription).set({ accountId: r.accountId, endpointHash: r.endpointHash, service: r.service, p256dh: r.p256dh, auth: r.auth, expiresAt: r.expiresAt, boundAt: r.boundAt }).where(eq(pushSubscription.id, r.id));
  }
  async trimPushSubscriptions(accountId: string, limit: number) {
    return this.db.transaction(async (tx) => {
      const rows = await tx.select({ id: pushSubscription.id }).from(pushSubscription).where(eq(pushSubscription.accountId, accountId)).orderBy(asc(pushSubscription.boundAt));
      const extra = rows.slice(0, Math.max(0, rows.length - limit)).map((x) => x.id);
      if (extra.length > 0) await tx.delete(pushSubscription).where(inArray(pushSubscription.id, extra));
      return extra;
    });
  }
  async deletePushSubscription(accountId: string, subscriptionKey: string) {
    const rows = await this.db.db.delete(pushSubscription).where(and(eq(pushSubscription.accountId, accountId), eq(pushSubscription.endpointHash, subscriptionKey))).returning({ id: pushSubscription.id });
    return rows.length > 0;
  }
  async deletePushSubscriptionById(id: string) {
    await this.db.db.delete(pushSubscription).where(eq(pushSubscription.id, id));
  }
  async mergePushSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const rows = await tx.select().from(pushSubscription).where(eq(pushSubscription.accountId, absorbedAccountId));
      let moved = 0;
      let deduped = 0;
      for (const row of rows) {
        const existing = await tx.select({ id: pushSubscription.id }).from(pushSubscription).where(and(eq(pushSubscription.accountId, primaryAccountId), eq(pushSubscription.endpoint, row.endpoint))).limit(1);
        if (existing[0]) {
          await tx.delete(pushSubscription).where(eq(pushSubscription.id, row.id));
          deduped += 1;
        } else {
          await tx.update(pushSubscription).set({ accountId: primaryAccountId, boundAt: now }).where(eq(pushSubscription.id, row.id));
          moved += 1;
        }
      }
      return { moved, deduped };
    });
  }

  async enqueue(r: NotificationJob, now: Date): Promise<EnqueueResult> {
    return this.db.transaction((tx) => enqueueNotificationJob(tx, r, now));
  }
  async findJob(dedupKey: string) {
    const rows = await this.db.db.select().from(notificationJob).where(eq(notificationJob.dedupKey, dedupKey)).limit(1);
    return rows[0] ? job(rows[0]) : undefined;
  }
  async leaseDueJobs(now: Date, limit: number, leaseMs: number) {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(notificationJob)
        .where(and(inArray(notificationJob.status, ['PENDING', 'RETRYING']), lte(notificationJob.nextAttemptAt, now), or(isNull(notificationJob.leaseUntil), lt(notificationJob.leaseUntil, now))))
        .orderBy(asc(notificationJob.nextAttemptAt))
        .limit(limit)
        .for('update', { skipLocked: true });
      const lease = new Date(now.getTime() + leaseMs);
      for (const r of rows) await tx.update(notificationJob).set({ leaseUntil: lease }).where(eq(notificationJob.dedupKey, r.dedupKey));
      return rows.map((r) => ({ ...job(r), leaseUntil: lease }));
    });
  }
  async saveJob(r: NotificationJob) {
    await this.db.db.update(notificationJob).set({ status: r.status, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, leaseUntil: r.leaseUntil }).where(eq(notificationJob.dedupKey, r.dedupKey));
  }
  async deleteJob(dedupKey: string) {
    await this.db.db.delete(notificationJob).where(eq(notificationJob.dedupKey, dedupKey));
  }
  async insertDelivery(r: NotificationDeliveryRecord) {
    await this.db.db.insert(notificationDelivery).values(deliveryValues(r));
  }
  /**
   * 원장 기록·작업 삭제·CS 대기열 넣기를 한 트랜잭션으로 끝낸다(F-06-9 GAT-252-cs).
   * 중간에 하나라도 실패하면 전부 롤백되어 작업이 남고 다음 바퀴에 다시 집힌다.
   */
  async finishJob(o: { job: NotificationJob; delivery: NotificationDeliveryRecord; csCase?: NotifyCsCaseJob }) {
    await this.db.transaction(async (tx) => {
      await tx.insert(notificationDelivery).values(deliveryValues(o.delivery));
      await tx.delete(notificationJob).where(eq(notificationJob.dedupKey, o.job.dedupKey));
      if (o.csCase) await tx.insert(notificationCsCaseJob).values(csCaseValues(o.csCase)).onConflictDoNothing();
    });
  }
  async leaseDueCsCases(now: Date, limit: number, leaseMs: number) {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(notificationCsCaseJob)
        .where(
          and(
            inArray(notificationCsCaseJob.status, ['PENDING', 'RETRYING']),
            lte(notificationCsCaseJob.nextAttemptAt, now),
            or(isNull(notificationCsCaseJob.leaseUntil), lt(notificationCsCaseJob.leaseUntil, now)),
          ),
        )
        .orderBy(asc(notificationCsCaseJob.nextAttemptAt))
        .limit(limit)
        .for('update', { skipLocked: true });
      const leaseUntil = new Date(now.getTime() + leaseMs);
      for (const r of rows) await tx.update(notificationCsCaseJob).set({ leaseUntil }).where(eq(notificationCsCaseJob.eventKey, r.eventKey));
      return rows.map((r) => ({ ...csCase(r), leaseUntil }));
    });
  }
  /** 임대를 쥔 PENDING·RETRYING 행만 고친다. DONE·DEAD를 되돌리지 않는다 */
  async saveCsCase(r: NotifyCsCaseJob) {
    await this.db.db
      .update(notificationCsCaseJob)
      .set({ status: r.status, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, leaseUntil: r.leaseUntil, lastError: r.lastError, updatedAt: r.updatedAt, completedAt: r.completedAt })
      .where(and(eq(notificationCsCaseJob.eventKey, r.eventKey), inArray(notificationCsCaseJob.status, ['PENDING', 'RETRYING'])));
  }
  /** 한 쪽(최대 100개)의 배송 ID를 한 질의로 읽는다(notification_cs_case_job_delivery_idx). 행이 없는 배송은 담지 않는다 */
  async csCaseQueueStates(deliveryIds: readonly string[]) {
    const out = new Map<string, NotifyCsCaseJobStatus>();
    if (deliveryIds.length === 0) return out;
    const rows = await this.db.db
      .select({ deliveryId: notificationCsCaseJob.deliveryId, status: notificationCsCaseJob.status })
      .from(notificationCsCaseJob)
      .where(inArray(notificationCsCaseJob.deliveryId, [...new Set(deliveryIds)]));
    for (const r of rows) out.set(r.deliveryId, r.status as NotifyCsCaseJobStatus);
    return out;
  }
  /**
   * DEAD 행만 되돌리는 조건부 UPDATE 하나(where status='DEAD'). 두 연결이 동시에 눌러도 뒤의 것은 행 잠금을 기다린 뒤
   * 조건을 다시 보아 0행이 되므로 한 번만 바뀐다. 0행이면 지금 상태를 읽어 까닭을 가른다(바꾸지 않는 읽기라 트랜잭션이 필요 없다)
   */
  async requeueCsCase(deliveryId: string, now: Date): Promise<NotifyCsCaseRequeueResult> {
    const eventKey = notifyCsCaseEventKey(deliveryId);
    const updated = await this.db.db
      .update(notificationCsCaseJob)
      .set({ status: 'PENDING', attempts: 0, nextAttemptAt: now, leaseUntil: null, lastError: null, completedAt: null, updatedAt: now })
      .where(and(eq(notificationCsCaseJob.eventKey, eventKey), eq(notificationCsCaseJob.status, 'DEAD')))
      .returning({ eventKey: notificationCsCaseJob.eventKey });
    if (updated.length > 0) return 'REQUEUED';
    const rows = await this.db.db.select({ status: notificationCsCaseJob.status }).from(notificationCsCaseJob).where(eq(notificationCsCaseJob.eventKey, eventKey)).limit(1);
    const status = rows[0]?.status;
    if (status === undefined) return 'NOT_FOUND';
    return status === 'DONE' ? 'ALREADY_DONE' : 'ALREADY_PENDING';
  }
  /** 처리 중 행 수와 가장 오래된 만든 때. 부분 색인(notification_cs_case_job_due_idx)과 같은 조건이다 */
  async csCaseQueueStats(_now: Date): Promise<NotifyCsCaseQueueStats> {
    const rows = await this.db.db
      .select({ open: sql<number>`count(*)::int`, oldest: sql<Date | string | null>`min(${notificationCsCaseJob.createdAt})` })
      .from(notificationCsCaseJob)
      .where(inArray(notificationCsCaseJob.status, ['PENDING', 'RETRYING']));
    const row = rows[0];
    const oldest = row?.oldest ?? null;
    return { open: Number(row?.open ?? 0), oldestOpenCreatedAt: oldest === null ? null : new Date(oldest) };
  }
  async findDelivery(dedupKey: string) {
    const rows = await this.db.db.select().from(notificationDelivery).where(eq(notificationDelivery.dedupKey, dedupKey)).orderBy(desc(notificationDelivery.sentAt)).limit(1);
    return rows[0] ? delivery(rows[0]) : undefined;
  }
  async findDeliveryById(deliveryId: string) {
    const rows = await this.db.db.select().from(notificationDelivery).where(eq(notificationDelivery.deliveryId, deliveryId)).orderBy(desc(notificationDelivery.sentAt)).limit(1);
    return rows[0] ? delivery(rows[0]) : undefined;
  }
  async findDeliveryByProviderMessageId(providerMessageId: string) {
    const rows = await this.db.db.select().from(notificationDelivery).where(eq(notificationDelivery.providerMessageId, providerMessageId)).orderBy(desc(notificationDelivery.sentAt)).limit(1);
    return rows[0] ? delivery(rows[0]) : undefined;
  }
  async listDeliveries(accountId: string, limit: number) {
    const rows = await this.db.db.select().from(notificationDelivery).where(eq(notificationDelivery.accountId, accountId)).orderBy(desc(notificationDelivery.sentAt)).limit(limit);
    return rows.map(delivery);
  }
  async listDeliveriesForOps(q: DeliveryListQuery) {
    const conds = [isNotNull(notificationDelivery.deliveryId)];
    if (q.statuses && q.statuses.length > 0) {
      const inStatus = inArray(notificationDelivery.status, [...q.statuses]);
      const noBalance = and(eq(notificationDelivery.status, 'SENT'), eq(notificationDelivery.providerStatus, 'REJECTED'), inArray(notificationDelivery.providerResultCode, [...SOLAPI_BALANCE_CODES]));
      conds.push(q.includeBalanceRejected ? or(inStatus, noBalance)! : inStatus);
    }
    if (q.after) {
      const at = new Date(q.after.sentAtMs);
      const next = or(lt(notificationDelivery.sentAt, at), and(eq(notificationDelivery.sentAt, at), lt(notificationDelivery.deliveryId, q.after.deliveryId)));
      if (next) conds.push(next);
    }
    const rows = await this.db.db
      .select()
      .from(notificationDelivery)
      .where(and(...conds))
      .orderBy(desc(notificationDelivery.sentAt), desc(notificationDelivery.deliveryId))
      .limit(q.limit);
    return rows.map(delivery);
  }
  async purgeDedupBefore(cutoff: Date) {
    const rows = await this.db.db.delete(notificationDedup).where(lt(notificationDedup.createdAt, cutoff)).returning({ key: notificationDedup.dedupKey });
    return rows.length;
  }

  async insertProviderEvent(r: NotificationProviderEventRecord): Promise<boolean> {
    const rows = await this.db.db
      .insert(notificationProviderEvent)
      .values({ ...r })
      .onConflictDoNothing()
      .returning({ id: notificationProviderEvent.providerEventId });
    return rows.length > 0;
  }
  async markProviderEventApplied(provider: 'ses' | 'solapi', providerEventId: string, appliedAt: Date) {
    await this.db.db
      .update(notificationProviderEvent)
      .set({ appliedAt })
      .where(and(eq(notificationProviderEvent.provider, provider), eq(notificationProviderEvent.providerEventId, providerEventId)));
  }
  async applyProviderResult(o: { dedupKey: string; sentAt: Date; providerStatus: NonNullable<NotificationDeliveryRecord['providerStatus']>; providerResultCode: string | null; providerEventId: string; occurredAt: Date }): Promise<boolean> {
    // 같은 메시지의 늦은 사건은 occurred_at이 provider_updated_at보다 새로울 때만 반영한다(notify §4.9.3)
    const rows = await this.db.db
      .update(notificationDelivery)
      .set({
        providerStatus: o.providerStatus,
        providerResultCode: o.providerResultCode,
        providerEventId: o.providerEventId,
        providerUpdatedAt: o.occurredAt,
      })
      .where(
        and(
          eq(notificationDelivery.dedupKey, o.dedupKey),
          eq(notificationDelivery.sentAt, o.sentAt),
          or(isNull(notificationDelivery.providerUpdatedAt), lt(notificationDelivery.providerUpdatedAt, o.occurredAt))!,
        ),
      )
      .returning({ key: notificationDelivery.dedupKey });
    return rows.length > 0;
  }
  async applySmsFallbackChannel(o: { dedupKey: string; sentAt: Date; channel: 'SMS' | 'LMS' }): Promise<boolean> {
    // 조건부 한 문장이라 같은 메시지의 보고가 겹쳐 와도 ALIMTALK → SMS는 한 번만 바뀐다(0075가 core_notify에 channel 고치기를 준다)
    const rows = await this.db.db
      .update(notificationDelivery)
      .set({ channel: o.channel })
      .where(
        and(
          eq(notificationDelivery.dedupKey, o.dedupKey),
          eq(notificationDelivery.sentAt, o.sentAt),
          eq(notificationDelivery.channel, 'ALIMTALK'),
          eq(notificationDelivery.requestedChannel, 'ALIMTALK'),
        ),
      )
      .returning({ key: notificationDelivery.dedupKey });
    return rows.length > 0;
  }

  async countResendsForDelivery(deliveryId: string): Promise<number> {
    const [jobs, deliveries] = await Promise.all([
      this.db.db.select({ n: sql<number>`count(*)::int` }).from(notificationJob).where(eq(notificationJob.resendOf, deliveryId)),
      this.db.db.select({ n: sql<number>`count(*)::int` }).from(notificationDelivery).where(eq(notificationDelivery.resendOf, deliveryId)),
    ]);
    return (jobs[0]?.n ?? 0) + (deliveries[0]?.n ?? 0);
  }
  async countResendsForOrderSince(orderId: string, since: Date): Promise<number> {
    const [jobs, deliveries] = await Promise.all([
      this.db.db
        .select({ n: sql<number>`count(*)::int` })
        .from(notificationJob)
        .where(and(eq(notificationJob.targetId, orderId), gt(notificationJob.resendNo, 0), gte(notificationJob.createdAt, since))),
      this.db.db
        .select({ n: sql<number>`count(*)::int` })
        .from(notificationDelivery)
        .where(and(eq(notificationDelivery.targetId, orderId), gt(notificationDelivery.resendNo, 0), gte(notificationDelivery.createdAt, since))),
    ]);
    return (jobs[0]?.n ?? 0) + (deliveries[0]?.n ?? 0);
  }
  async hasPendingResendForDelivery(deliveryId: string): Promise<boolean> {
    const rows = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(notificationJob)
      .where(and(eq(notificationJob.resendOf, deliveryId), inArray(notificationJob.status, ['PENDING', 'RETRYING'])));
    return (rows[0]?.n ?? 0) > 0;
  }
}

const readCursor = (c: string): { at: number; id: string } | null => {
  try {
    const m = /^v1:(\d+):([0-9a-f-]{36})$/i.exec(Buffer.from(c, 'base64url').toString('utf8'));
    return m ? { at: Number(m[1]), id: m[2]! } : null;
  } catch {
    return null;
  }
};
