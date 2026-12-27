// F-06-9 CS 다시 보내기(notify §4.10.1, ADR-0389). core-svc 내부 입구의 유스케이스다.
// 권한·감사·CS 건은 public 관제 API(ops-svc) 몫이고, 여기서는 상태·상한·멱등·vars 재조립·작업 적기만 한다.
import { type Clock } from '@peaket/platform';
import { assertVars, type NotificationChannel } from '../domain/fan-notify.js';
import type { BookingNoticeReader, FanNotifyStore, NoticeCatalogView, NotifySignals } from '../domain/fan-notify-ports.js';
import { isBalanceRejected } from '../domain/provider-webhook.js';
import type { NotificationInboxRecord } from '../domain/notification-inbox.js';
import { notificationInboxLogicalKeyFromDedupKey } from '../domain/notification-inbox.js';
import type { NotificationJob } from '../domain/fan-notify-records.js';

export type NotifyResendCode = 'FORBIDDEN' | 'NOT_FOUND' | 'NOT_ALLOWED' | 'INVALID' | 'RATE_LIMITED' | 'UNAVAILABLE';

export class NotifyResendProblem extends Error {
  constructor(
    readonly code: NotifyResendCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'NotifyResendProblem';
  }
}

export interface NotificationResendsDeps {
  readonly store: FanNotifyStore;
  readonly noticeReader?: BookingNoticeReader;
  readonly catalog?: NoticeCatalogView;
  /** 알림함 vars로 재조립을 보완한다. core_app 읽기 포트다 */
  readonly inbox?: { find?(accountId: string, logicalKey: string): Promise<NotificationInboxRecord | undefined> };
  readonly clock: Clock;
  readonly signals?: Pick<NotifySignals, 'resend' | 'cost'>;
  readonly log?: (line: Record<string, unknown>) => void;
  /** cs_lead 한 명이 분당 부를 수 있는 횟수 [가정]. public 관제 API의 한도와 같은 값이다 */
  readonly ratePerMinute?: number;
}

export interface ResendInput {
  deliveryId: string;
  reason: string;
  idempotencyKey: string;
  actorId: string;
  actorRole: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESENDS_PER_DELIVERY = 3;
const MAX_RESENDS_PER_ORDER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1_000;
const RESEND_EXPIRES_MS = DAY_MS;

type StoredDelivery = NonNullable<Awaited<ReturnType<FanNotifyStore['findDeliveryById']>>>;

/** 다시 보내기를 거절하는 까닭 */
interface Refusal {
  readonly code: NotifyResendCode;
  readonly message: string;
}
const notAllowed = (message: string): Refusal => ({ code: 'NOT_ALLOWED', message });

const trimmedText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isWithin200 = (text: string): boolean => text.length >= 1 && text.length <= 200;

const inputRefusalOf = (input: ResendInput, reason: string, key: string): Refusal | undefined => {
  if (input.actorRole !== 'cs_lead') return { code: 'FORBIDDEN', message: 'CS 책임자만 다시 보낼 수 있습니다' };
  if (!isWithin200(reason)) return { code: 'INVALID', message: '다시 보내는 사유가 필요합니다' };
  if (!UUID.test(input.deliveryId)) return { code: 'NOT_FOUND', message: '알림 배송을 찾을 수 없습니다' };
  if (!isWithin200(key)) return { code: 'INVALID', message: '멱등 키가 필요합니다' };
  return undefined;
};

/** 배송 자체의 종류·상태로 보아 다시 보낼 수 없는 까닭 */
const deliveryRefusalOf = (delivery: StoredDelivery): Refusal | undefined => {
  if (delivery.kind !== 'BOOKING_CONFIRMED') return notAllowed('예매 확정 알림만 다시 보낼 수 있습니다');
  const isUndelivered = delivery.status === 'FAILED' || delivery.status === 'DEAD' || delivery.status === 'EXPIRED';
  if (!isUndelivered && !isBalanceRejected(delivery)) return notAllowed('실패·기한 지남 배송만 다시 보낼 수 있습니다');
  if (delivery.providerStatus === 'BOUNCED' || delivery.providerStatus === 'COMPLAINED') return notAllowed('반송·스팸 신고된 주소로는 다시 보내지 않습니다');
  return undefined;
};

export class NotificationResends {
  readonly #idempotency = new Map<string, { deliveryId: string; at: number }>();
  readonly #calls = new Map<string, number[]>();

  constructor(private readonly d: NotificationResendsDeps) {}

  /** 성공은 202 `{status:"PENDING"}` 하나다. 같은 Idempotency-Key는 작업을 더 만들지 않는다 */
  async run(input: ResendInput): Promise<{ status: 'PENDING' }> {
    const now = new Date(this.d.clock.now());
    const reason = trimmedText(input.reason);
    const key = trimmedText(input.idempotencyKey);
    const inputRefusal = inputRefusalOf(input, reason, key);
    if (inputRefusal) return this.#reject(input, now, inputRefusal.code, inputRefusal.message);

    // 같은 키는 같은 배송에만 쓸 수 있고, 두 번째부터는 작업을 만들지 않는다
    const seen = this.#idempotency.get(key);
    if (seen) {
      if (seen.deliveryId !== input.deliveryId) return this.#reject(input, now, 'NOT_ALLOWED', '멱등 키가 다른 배송에 쓰였습니다');
      this.d.signals?.resend?.('duplicate');
      this.#audit(input, now, { result: 'duplicate' });
      return { status: 'PENDING' };
    }
    if (!this.#take(input.actorId, now.getTime())) return this.#reject(input, now, 'RATE_LIMITED', '다시 보내기 한도를 넘었습니다', 60);

    const delivery = await this.d.store.findDeliveryById(input.deliveryId);
    if (!delivery || !delivery.deliveryId) return this.#reject(input, now, 'NOT_FOUND', '알림 배송을 찾을 수 없습니다');
    const originalId = delivery.resendOf ?? delivery.deliveryId;
    const refusal = deliveryRefusalOf(delivery) ?? (await this.#limitRefusalOf(delivery, originalId, now));
    if (refusal) return this.#reject(input, now, refusal.code, refusal.message);

    let job: NotificationJob;
    try {
      job = await this.#jobOf(delivery, originalId, now);
    } catch (e) {
      if (e instanceof NotifyResendProblem) return this.#reject(input, now, e.code, e.message, e.retryAfterSeconds);
      throw e;
    }
    try {
      const made = await this.d.store.enqueue(job, now);
      // 같은 중복 키가 이미 있으면(동시 요청) 새 작업은 없고 202다
      this.#idempotency.set(key, { deliveryId: input.deliveryId, at: now.getTime() });
      this.d.signals?.resend?.(made.created ? 'created' : 'duplicate');
      this.#audit(input, now, { result: made.created ? 'created' : 'duplicate', resendNo: job.resendNo ?? 0, resendOf: originalId });
      return { status: 'PENDING' };
    } catch (e) {
      this.d.log?.({ kind: 'notify-resend-unavailable', deliveryId: input.deliveryId, error: e instanceof Error ? e.name : 'unknown' });
      throw new NotifyResendProblem('UNAVAILABLE', '알림 발송기에 닿지 못했습니다');
    }
  }

  /** 배송·주문마다의 다시 보내기 상한과 진행 중인 다시 보내기(notify §4.10.1) */
  async #limitRefusalOf(delivery: StoredDelivery, originalId: string, now: Date): Promise<Refusal | undefined> {
    if ((await this.d.store.countResendsForDelivery(originalId)) >= MAX_RESENDS_PER_DELIVERY) return notAllowed('같은 배송은 3번까지만 다시 보낼 수 있습니다');
    const resentToday = await this.d.store.countResendsForOrderSince(delivery.targetId, new Date(now.getTime() - DAY_MS));
    if (resentToday >= MAX_RESENDS_PER_ORDER_DAY) return notAllowed('같은 주문은 하루에 3번까지만 다시 보낼 수 있습니다');
    if (await this.d.store.hasPendingResendForDelivery(originalId)) return notAllowed('이미 다시 보내는 중입니다');
    return undefined;
  }

  async #jobOf(delivery: StoredDelivery, originalId: string, now: Date): Promise<NotificationJob> {
    const count = await this.d.store.countResendsForDelivery(originalId);
    const resendNo = count + 1;
    const baseDedup = delivery.dedupKey.replace(/:resend:\d+$/, '');
    const logicalKey = notificationInboxLogicalKeyFromDedupKey(baseDedup);
    let saved: NotificationInboxRecord | undefined;
    try {
      saved = logicalKey && this.d.inbox?.find ? await this.d.inbox.find(delivery.accountId, logicalKey) : undefined;
    } catch {
      saved = undefined;
    }
    let notice: Awaited<ReturnType<BookingNoticeReader['get']>>;
    try {
      notice = this.d.noticeReader ? await this.d.noticeReader.get(delivery.targetId) : undefined;
    } catch {
      throw new NotifyResendProblem('UNAVAILABLE', '예매 정보를 읽지 못했습니다');
    }
    if (!notice || !notice.noticeAllowed) throw new NotifyResendProblem('NOT_ALLOWED', '지금은 이 예매의 알림을 보낼 수 없습니다');
    if (!notice.bookingNo) throw new NotifyResendProblem('UNAVAILABLE', '예매번호를 읽지 못했습니다');
    let catalog: Awaited<ReturnType<NoticeCatalogView['getBookingNotice']>>;
    try {
      catalog = this.d.catalog ? await this.d.catalog.getBookingNotice(notice.eventId, notice.tierIds) : undefined;
    } catch {
      throw new NotifyResendProblem('UNAVAILABLE', '공연 정보를 읽지 못했습니다');
    }
    if (!catalog) throw new NotifyResendProblem('UNAVAILABLE', '공연 정보를 읽지 못했습니다');

    const savedVars = saved?.vars ?? {};
    const items = notice.items;
    let seatSummary: string;
    if (items && items.length > 0) {
      seatSummary = items
        .map((i) => `${catalog.tierNames[i.tierId] ?? `좌석`} ${i.count}매`)
        .join(', ');
    } else if (typeof savedVars.seatSummary === 'string') {
      seatSummary = savedVars.seatSummary;
    } else {
      throw new NotifyResendProblem('UNAVAILABLE', '좌석 정보를 다시 만들지 못했습니다');
    }
    const amount = typeof notice.amount === 'number' ? notice.amount : typeof savedVars.amount === 'number' ? savedVars.amount : undefined;
    if (amount === undefined) throw new NotifyResendProblem('UNAVAILABLE', '결제 금액을 다시 만들지 못했습니다');
    const vars = assertVars('BOOKING_CONFIRMED', {
      productionName: catalog.productionName,
      eventStartsAt: catalog.eventStartsAt,
      venueName: catalog.venueName,
      seatSummary,
      amount,
      bookingNoLast4: notice.bookingNo.slice(-4),
      orderId: delivery.targetId,
    });

    const requested = delivery.requestedChannel ?? delivery.channel;
    // 원장은 LMS를 실제 채널로 적지만 작업 채널에는 LMS가 없다(90바이트 초과는 보낼 때 SMS 작업으로 다시 나간다)
    const channel: NotificationChannel = requested === 'LMS' ? 'SMS' : requested;
    return {
      dedupKey: `${baseDedup}:resend:${resendNo}`,
      kind: 'BOOKING_CONFIRMED',
      targetId: delivery.targetId,
      accountId: delivery.accountId,
      channel,
      requestedChannel: channel,
      vars,
      ...(delivery.templateVersion ? { templateVersion: delivery.templateVersion } : {}),
      resendOf: originalId,
      resendNo,
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      expiresAt: new Date(now.getTime() + RESEND_EXPIRES_MS),
      createdAt: now,
    };
  }

  // 한도는 이 인스턴스의 메모리에서만 센다. 서버가 여러 대면 합계가 한도를 넘을 수 있고,
  // 재시작하면 기록이 준다. public 관제 API의 한도와 같은 값으로 맞춘다.
  #take(actorId: string, nowMs: number): boolean {
    const limit = this.d.ratePerMinute ?? 10;
    const recent = (this.#calls.get(actorId) ?? []).filter((t) => t > nowMs - 60_000);
    if (recent.length >= limit) {
      this.#calls.set(actorId, recent);
      return false;
    }
    recent.push(nowMs);
    this.#calls.set(actorId, recent);
    return true;
  }

  #audit(input: ResendInput, now: Date, extra: Record<string, unknown>): void {
    // 사유에는 전화번호·이메일이 섞일 수 있어 글자 수만 남긴다. 원문은 ops-svc 감사 기록에 있다(notify §4.10.1)
    this.d.log?.({
      kind: 'notify-resend-audit',
      actorId: input.actorId.slice(0, 64),
      actorRole: input.actorRole,
      deliveryId: input.deliveryId,
      reasonLength: trimmedText(input.reason).length,
      at: now.toISOString(),
      ...extra,
    });
  }

  async #reject(input: ResendInput, now: Date, code: NotifyResendCode, message: string, retryAfterSeconds?: number): Promise<never> {
    const result = code === 'RATE_LIMITED' ? 'rate_limited' : 'rejected';
    this.d.signals?.resend?.(result);
    this.#audit(input, now, { result: 'rejected', code });
    throw new NotifyResendProblem(code, message, retryAfterSeconds);
  }
}

/** 시험·보고용 상한. 정본 값은 notify §4.10.1 */
export const RESEND_LIMITS = { perDelivery: MAX_RESENDS_PER_DELIVERY, perOrderDay: MAX_RESENDS_PER_ORDER_DAY } as const;
