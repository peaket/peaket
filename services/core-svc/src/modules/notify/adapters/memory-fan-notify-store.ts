// BAT-455 메모리 저장소(단위·HTTP 시험). Drizzle 저장소와 같은 규칙을 지킨다.
// 신청·푸시 구독·중복 키·작업·원장·제공자 사건·CS 대기열을 Map과 배열로 들고, 조건부 UPDATE·유일 제약 같은 DB 규칙을 흉내 낸다.
// 시험이 내부 Map을 직접 읽어 상태를 확인하므로 필드 이름과 키 모양을 Drizzle 저장소와 맞춰 둔다.
import { systemClock, uuidv7 } from '@peaket/platform';
import type { NotificationDeliveryRecord, NotificationJob, NotificationProviderEventRecord, NotificationSubscription, NotifyCsCaseJob, NotifyCsCaseJobStatus, PushSubscriptionRecord } from '../domain/fan-notify-records.js';
import type { DeliveryListQuery, EnqueueResult, FanNotifyStore, NotifyCsCaseQueueStats, NotifyCsCaseRequeueResult } from '../domain/fan-notify-ports.js';
import { notifyCsCaseEventKey } from '../domain/fan-notify.js';
import { isBalanceRejected } from '../domain/provider-webhook.js';

export const subscriptionKeyOfRow = (r: { accountId: string; eventId: string; kind: string }): string => `${r.accountId}:${r.eventId}:${r.kind}`;
const cursorOf = (r: NotificationSubscription): string => Buffer.from(`v1:${r.createdAt.getTime()}:${r.id}`, 'utf8').toString('base64url');
const readCursor = (c: string | null): { at: number; id: string } | null => {
  if (!c) return null;
  try {
    const s = Buffer.from(c, 'base64url').toString('utf8');
    const m = /^v1:(\d+):([0-9a-f-]{36})$/i.exec(s);
    return m ? { at: Number(m[1]), id: m[2]! } : null;
  } catch {
    return null;
  }
};

export class MemoryFanNotifyStore implements FanNotifyStore {
  readonly subscriptions = new Map<string, NotificationSubscription>();
  readonly push = new Map<string, PushSubscriptionRecord>();
  readonly dedup = new Map<string, Date>();
  readonly jobs = new Map<string, NotificationJob>();
  readonly deliveries: NotificationDeliveryRecord[] = [];
  readonly providerEvents: NotificationProviderEventRecord[] = [];
  /** CS 건 열기 대기열(event_key 기준). 시험이 행을 읽는다 */
  readonly csCases = new Map<string, NotifyCsCaseJob>();

  async findSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION') {
    return this.subscriptions.get(`${accountId}:${eventId}:${kind}`);
  }
  async findSubscriptionById(id: string) {
    return [...this.subscriptions.values()].find((s) => s.id === id);
  }
  async listSubscriptions(accountId: string, eventIds: readonly string[] | undefined, cursor: string | null, limit: number) {
    const rows = [...this.subscriptions.values()]
      .filter((s) => s.accountId === accountId && (!eventIds || eventIds.includes(s.eventId)))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    if (eventIds) return rows;
    const c = readCursor(cursor);
    const after = c ? rows.filter((r) => r.createdAt.getTime() < c.at || (r.createdAt.getTime() === c.at && r.id < c.id)) : rows;
    return after.slice(0, limit);
  }
  async countActiveSubscriptions(accountId: string) {
    return [...this.subscriptions.values()].filter((s) => s.accountId === accountId && s.status === 'ACTIVE').length;
  }
  async insertSubscription(record: NotificationSubscription) {
    const key = subscriptionKeyOfRow(record);
    if (this.subscriptions.has(key)) throw new Error('이미 있는 신청입니다');
    this.subscriptions.set(key, { ...record });
  }
  async saveSubscription(record: NotificationSubscription) {
    this.subscriptions.set(subscriptionKeyOfRow(record), { ...record });
  }
  async deleteSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION') {
    return this.subscriptions.delete(`${accountId}:${eventId}:${kind}`);
  }
  async deleteSubscriptionById(id: string) {
    for (const [k, v] of this.subscriptions) {
      if (v.id === id) {
        this.subscriptions.delete(k);
        return true;
      }
    }
    return false;
  }
  /** 흡수 계정 신청을 대표 계정으로 옮긴다. 같은 회차·종류가 이미 있으면 하나로 합치고(보낸 수는 큰 값, 밤 푸시는 OR, 살아 있으면 ACTIVE), 없으면 옮긴다 */
  async mergeSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date) {
    let moved = 0;
    let deduped = 0;
    for (const [key, row] of [...this.subscriptions]) {
      if (row.accountId !== absorbedAccountId) continue;
      const existing = this.subscriptions.get(`${primaryAccountId}:${row.eventId}:${row.kind}`);
      if (existing) {
        this.subscriptions.set(`${primaryAccountId}:${row.eventId}:${row.kind}`, {
          ...existing,
          sentCount: Math.max(existing.sentCount, row.sentCount),
          nightPush: existing.nightPush || row.nightPush,
          status: existing.status === 'ACTIVE' || row.status === 'ACTIVE' ? 'ACTIVE' : 'ENDED',
          endReason: existing.status === 'ACTIVE' ? existing.endReason : row.endReason,
          updatedAt: now,
        });
        this.subscriptions.delete(key);
        deduped += 1;
      } else {
        this.subscriptions.delete(key);
        this.subscriptions.set(`${primaryAccountId}:${row.eventId}:${row.kind}`, { ...row, accountId: primaryAccountId, updatedAt: now });
        moved += 1;
      }
    }
    return { moved, deduped };
  }

  /** 알림함은 따로 든 메모리 저장소(MemoryNotificationInboxStore)에 있어 여기서 옮길 것이 없다. 옮기는 규칙은 test-int/notify-inbox가 본다 */
  async mergeInbox() {
    return { moved: 0, deduped: 0 };
  }

  async listPushSubscriptions(accountId: string) {
    return [...this.push.values()].filter((p) => p.accountId === accountId).sort((a, b) => a.boundAt.getTime() - b.boundAt.getTime());
  }
  async findPushSubscriptionByEndpoint(endpoint: string) {
    return [...this.push.values()].find((p) => p.endpoint === endpoint);
  }
  /** 구독을 넣고 상한을 넘은 오래된 것(먼저 묶인 순)을 밀어낸다. 밀려난 ID를 돌려준다 */
  async insertPushSubscription(record: PushSubscriptionRecord, limit: number) {
    this.push.set(record.id, { ...record });
    const mine = await this.listPushSubscriptions(record.accountId);
    const evicted: string[] = [];
    for (const old of mine.slice(0, Math.max(0, mine.length - limit))) {
      this.push.delete(old.id);
      evicted.push(old.id);
    }
    return evicted;
  }
  async savePushSubscription(record: PushSubscriptionRecord) {
    this.push.set(record.id, { ...record });
  }
  async trimPushSubscriptions(accountId: string, limit: number) {
    const mine = await this.listPushSubscriptions(accountId);
    const evicted = mine.slice(0, Math.max(0, mine.length - limit)).map((p) => p.id);
    for (const id of evicted) this.push.delete(id);
    return evicted;
  }
  async deletePushSubscription(accountId: string, subscriptionKey: string) {
    for (const [id, p] of this.push) {
      if (p.accountId === accountId && p.endpointHash === subscriptionKey) {
        this.push.delete(id);
        return true;
      }
    }
    return false;
  }
  async deletePushSubscriptionById(id: string) {
    this.push.delete(id);
  }
  /** 흡수 계정 구독을 대표 계정으로 옮긴다. 같은 주소(endpoint)가 이미 있으면 옮기지 않고 하나만 남긴다 */
  async mergePushSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date) {
    let moved = 0;
    let deduped = 0;
    for (const [id, row] of [...this.push]) {
      if (row.accountId !== absorbedAccountId) continue;
      const existing = [...this.push.values()].find((p) => p.id !== id && p.accountId === primaryAccountId && p.endpoint === row.endpoint);
      if (existing) {
        this.push.delete(id);
        deduped += 1;
      } else {
        this.push.set(id, { ...row, accountId: primaryAccountId, boundAt: now });
        moved += 1;
      }
    }
    return { moved, deduped };
  }

  async enqueue(record: NotificationJob, now: Date): Promise<EnqueueResult> {
    if (this.dedup.has(record.dedupKey)) return { created: false };
    this.dedup.set(record.dedupKey, now);
    this.jobs.set(record.dedupKey, { ...record });
    return { created: true };
  }
  async findJob(dedupKey: string) {
    return this.jobs.get(dedupKey);
  }
  /** 보낼 때가 되고 임대가 풀린 작업을 앞선 순서로 집어 임대를 건다. 검사와 임대 사이에 await가 없어 같은 순간의 두 호출도 한 행을 한 번만 집는다 */
  async leaseDueJobs(now: Date, limit: number, leaseMs: number) {
    const due = [...this.jobs.values()]
      .filter((j) => j.status !== 'DEAD' && j.nextAttemptAt.getTime() <= now.getTime() && (j.leaseUntil === null || j.leaseUntil.getTime() < now.getTime()))
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
      .slice(0, limit);
    return due.map((j) => {
      const leased = { ...j, leaseUntil: new Date(now.getTime() + leaseMs) };
      this.jobs.set(j.dedupKey, leased);
      return { ...leased };
    });
  }
  /** 살아 있는 작업만 고친다. 끝나 지운 작업은 되살리지 않는다(진짜 어댑터의 UPDATE … WHERE dedup_key와 같은 뜻, 계약 시험 N-T19 ⑲) */
  async saveJob(record: NotificationJob) {
    if (!this.jobs.has(record.dedupKey)) return;
    this.jobs.set(record.dedupKey, { ...record });
  }
  async deleteJob(dedupKey: string) {
    this.jobs.delete(dedupKey);
  }
  async insertDelivery(record: NotificationDeliveryRecord) {
    this.deliveries.push({ ...record, deliveryId: record.deliveryId ?? uuidv7(systemClock), requestedChannel: record.requestedChannel ?? record.channel, resendNo: record.resendNo ?? 0 });
  }
  async findDelivery(dedupKey: string) {
    return this.deliveries.find((d) => d.dedupKey === dedupKey);
  }
  async findDeliveryById(deliveryId: string) {
    return this.deliveries.find((d) => d.deliveryId === deliveryId);
  }
  async findDeliveryByProviderMessageId(providerMessageId: string) {
    return [...this.deliveries].reverse().find((d) => d.providerMessageId === providerMessageId);
  }
  async listDeliveries(accountId: string, limit: number) {
    return this.deliveries.filter((d) => d.accountId === accountId).sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime()).slice(0, limit);
  }
  async listDeliveriesForOps(q: DeliveryListQuery) {
    const rows = this.deliveries
      .filter((d) => d.deliveryId !== undefined && (!q.statuses || q.statuses.includes(d.status) || (q.includeBalanceRejected === true && isBalanceRejected(d))))
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime() || ((b.deliveryId ?? '') > (a.deliveryId ?? '') ? 1 : (b.deliveryId ?? '') < (a.deliveryId ?? '') ? -1 : 0));
    const after = q.after
      ? rows.filter((r) => {
          const at = r.sentAt.getTime();
          return at < q.after!.sentAtMs || (at === q.after!.sentAtMs && (r.deliveryId ?? '') < q.after!.deliveryId);
        })
      : rows;
    return after.slice(0, q.limit);
  }
  async purgeDedupBefore(cutoff: Date) {
    let n = 0;
    for (const [k, t] of this.dedup) {
      if (t.getTime() < cutoff.getTime()) {
        this.dedup.delete(k);
        n += 1;
      }
    }
    return n;
  }

  /**
   * 원장 기록·작업 삭제·CS 대기열 넣기를 한 호출로 끝낸다(진짜 어댑터의 db.transaction과 같은 뜻).
   * 기존 시험의 하위 클래스 갈고리(insertDelivery 덮어쓰기)를 지키려고 this.insertDelivery·this.deleteJob을 쓴다.
   */
  async finishJob(record: { job: NotificationJob; delivery: NotificationDeliveryRecord; csCase?: NotifyCsCaseJob }) {
    await this.insertDelivery(record.delivery);
    await this.deleteJob(record.job.dedupKey);
    // 이미 있는 event_key는 새 행으로 바꾸지 않는다(INSERT … ON CONFLICT DO NOTHING). DONE·DEAD도 되돌리지 않는다
    if (record.csCase && !this.csCases.has(record.csCase.eventKey)) this.csCases.set(record.csCase.eventKey, { ...record.csCase });
  }
  async leaseDueCsCases(now: Date, limit: number, leaseMs: number) {
    // check-then-set 사이에 await를 두지 않는다. 같은 순간의 두 호출도 한 행을 한 번만 임대한다
    const due = [...this.csCases.values()]
      .filter((j) => (j.status === 'PENDING' || j.status === 'RETRYING') && j.nextAttemptAt.getTime() <= now.getTime() && (j.leaseUntil === null || j.leaseUntil.getTime() < now.getTime()))
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() || a.eventKey.localeCompare(b.eventKey))
      .slice(0, limit);
    const leaseUntil = new Date(now.getTime() + leaseMs);
    return due.map((j) => {
      const leased = { ...j, leaseUntil };
      this.csCases.set(j.eventKey, leased);
      return { ...leased };
    });
  }
  /** 임대를 쥔 살아 있는 행만 고친다. DONE·DEAD를 되돌리지 않는다(진짜 어댑터의 조건부 UPDATE와 같은 뜻) */
  async saveCsCase(record: NotifyCsCaseJob) {
    const current = this.csCases.get(record.eventKey);
    if (!current || (current.status !== 'PENDING' && current.status !== 'RETRYING')) return;
    this.csCases.set(record.eventKey, { ...record });
  }
  async csCaseQueueStates(deliveryIds: readonly string[]) {
    const wanted = new Set(deliveryIds);
    const out = new Map<string, NotifyCsCaseJobStatus>();
    for (const j of this.csCases.values()) if (wanted.has(j.deliveryId)) out.set(j.deliveryId, j.status);
    return out;
  }
  /** 진짜 어댑터의 조건부 UPDATE(where status='DEAD')와 같은 뜻. 검사와 바꾸기 사이에 await가 없다 */
  async requeueCsCase(deliveryId: string, now: Date): Promise<NotifyCsCaseRequeueResult> {
    const key = notifyCsCaseEventKey(deliveryId);
    const current = this.csCases.get(key);
    if (!current) return 'NOT_FOUND';
    if (current.status === 'DONE') return 'ALREADY_DONE';
    if (current.status !== 'DEAD') return 'ALREADY_PENDING';
    this.csCases.set(key, { ...current, status: 'PENDING', attempts: 0, nextAttemptAt: now, leaseUntil: null, lastError: null, completedAt: null, updatedAt: now });
    return 'REQUEUED';
  }
  async csCaseQueueStats(_now: Date): Promise<NotifyCsCaseQueueStats> {
    let open = 0;
    let oldest: Date | null = null;
    for (const j of this.csCases.values()) {
      if (j.status !== 'PENDING' && j.status !== 'RETRYING') continue;
      open += 1;
      if (oldest === null || j.createdAt.getTime() < oldest.getTime()) oldest = j.createdAt;
    }
    return { open, oldestOpenCreatedAt: oldest };
  }

  async insertProviderEvent(record: NotificationProviderEventRecord): Promise<boolean> {
    if (this.providerEvents.some((e) => e.provider === record.provider && e.providerEventId === record.providerEventId)) return false;
    this.providerEvents.push({ ...record });
    return true;
  }
  async markProviderEventApplied(provider: 'ses' | 'solapi', providerEventId: string, appliedAt: Date) {
    const event = this.providerEvents.find((e) => e.provider === provider && e.providerEventId === providerEventId);
    if (event) event.appliedAt = appliedAt;
  }
  async applyProviderResult(o: { dedupKey: string; sentAt: Date; providerStatus: NonNullable<NotificationDeliveryRecord['providerStatus']>; providerResultCode: string | null; providerEventId: string; occurredAt: Date }): Promise<boolean> {
    const d = this.deliveries.find((x) => x.dedupKey === o.dedupKey && x.sentAt.getTime() === o.sentAt.getTime());
    if (!d) return false;
    if (d.providerUpdatedAt && d.providerUpdatedAt.getTime() >= o.occurredAt.getTime()) return false;
    d.providerStatus = o.providerStatus;
    d.providerResultCode = o.providerResultCode;
    d.providerEventId = o.providerEventId;
    d.providerUpdatedAt = o.occurredAt;
    return true;
  }
  async applySmsFallbackChannel(o: { dedupKey: string; sentAt: Date; channel: 'SMS' | 'LMS' }): Promise<boolean> {
    // 진짜 어댑터의 조건부 UPDATE와 같다: channel·requested_channel이 둘 다 ALIMTALK인 행만 실제 채널로 바꾸고 바꿨을 때만 true
    const d = this.deliveries.find((x) => x.dedupKey === o.dedupKey && x.sentAt.getTime() === o.sentAt.getTime());
    if (!d || d.channel !== 'ALIMTALK' || d.requestedChannel !== 'ALIMTALK') return false;
    d.channel = o.channel;
    return true;
  }
  async countResendsForDelivery(deliveryId: string): Promise<number> {
    const jobs = [...this.jobs.values()].filter((j) => j.resendOf === deliveryId).length;
    const deliveries = this.deliveries.filter((d) => d.resendOf === deliveryId).length;
    return jobs + deliveries;
  }
  async countResendsForOrderSince(orderId: string, since: Date): Promise<number> {
    const jobs = [...this.jobs.values()].filter((j) => j.targetId === orderId && (j.resendNo ?? 0) > 0 && j.createdAt.getTime() >= since.getTime()).length;
    const deliveries = this.deliveries.filter((d) => d.targetId === orderId && (d.resendNo ?? 0) > 0 && d.createdAt.getTime() >= since.getTime()).length;
    return jobs + deliveries;
  }
  async hasPendingResendForDelivery(deliveryId: string): Promise<boolean> {
    return [...this.jobs.values()].some((j) => j.resendOf === deliveryId && (j.status === 'PENDING' || j.status === 'RETRYING'));
  }
}

export { cursorOf as subscriptionCursorOf };
