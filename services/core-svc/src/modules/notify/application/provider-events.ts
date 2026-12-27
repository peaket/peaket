// F-06-6 GAT-250 대행사 결과 웹훅 유스케이스와 지표. F-06-9가 notification_provider_event 적재와 원장 반영을 더했다.
// 서명 검증은 domain/provider-webhook.ts가 정본이다. 본문·이메일·전화번호·본문 해시는 저장하지 않는다(ADR-0388).
import { Counter, type Registry } from '@peaket/platform';
import {
  ProviderWebhookError,
  PROVIDER_EVENTS_METRIC,
  PROVIDER_EVENTS_LABELS,
  PROVIDER_REJECTED_METRIC,
  PROVIDER_REJECTED_LABELS,
  isPermanentBounce,
  sesEventOf,
  sesProviderEventOf,
  SOLAPI_BALANCE_CODES,
  solapiEventsOf,
  solapiProviderEventsOf,
  verifyProviderWebhook,
  verifySnsNotification,
  type ProviderResultEvent,
} from '../domain/provider-webhook.js';
import { subscriptionKindOf } from '../domain/fan-notify.js';
import { NotifyCsCaseUnavailable, type FanNotifyStore, type NotifyCsCaseSink, type NotifySignals } from '../domain/fan-notify-ports.js';
import type { NotificationDeliveryRecord } from '../domain/fan-notify-records.js';
import type { NotificationWorkerSignals } from './fan-notification-worker.js';

export interface ProviderEventsWiring {
  ses?: {
    allowedTopicArn: string;
    certHost: string;
    certResolver: (url: string) => Promise<string>;
    now?: () => number;
    maxAgeMs?: number;
    maxBytes?: number;
  };
  sms?: { secret: string; now?: () => number; toleranceMs?: number; maxBytes?: number; templateRejectCodes?: ReadonlySet<string> };
}

export interface ProviderEventSignals {
  event(provider: 'ses' | 'solapi', kind: string, result: 'accepted' | 'ignored' | 'duplicate'): void;
  rejected(provider: 'ses' | 'solapi', reason: string): void;
  /** 원장에 없는 메시지의 늦은 사건(notify §4.9.3). 이벤트 표에만 적는다 */
  orphan?(provider: 'ses' | 'solapi'): void;
}

type HeaderValue = string | string[] | undefined;
const headerOf = (headers: Record<string, HeaderValue>, name: string): string | undefined => {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== name) continue;
    return Array.isArray(v) ? v[0] : v;
  }
  return undefined;
};

type ProviderStore = Pick<FanNotifyStore, 'insertProviderEvent' | 'markProviderEventApplied' | 'findDeliveryByProviderMessageId' | 'applyProviderResult' | 'applySmsFallbackChannel'>;

export class ProviderEvents {
  constructor(
    private readonly o: {
      wiring?: ProviderEventsWiring;
      store?: ProviderStore;
      csCases?: NotifyCsCaseSink;
      /** 스팸 신고가 온 신청을 지우는 저장소. 발송기 역할(core_notify)은 신청을 지울 권한이 없어 팬 경로(core_app) 연결을 넘긴다 */
      subscriptions?: Pick<FanNotifyStore, 'deleteSubscription'>;
      signals?: ProviderEventSignals;
      /** 결과 보고로 확정된 알림톡 → 문자 대체를 notify_sms_fallback_total에 센다(워커의 동기 대체와 같은 지표, notify §11) */
      notifySignals?: Pick<NotifySignals, 'smsFallback'> & Partial<NotifySignals>;
      clock?: () => number;
      log?: (line: Record<string, unknown>) => void;
    } = {},
  ) {}

  async ses(rawBody: string, headers: Record<string, HeaderValue>): Promise<{ accepted: true; kind: string | null }> {
    const cfg = this.o.wiring?.ses;
    if (!cfg) throw new ProviderWebhookError('MALFORMED', 'SES 결과 웹훅이 설정되지 않았습니다');
    try {
      const verified = await verifySnsNotification(rawBody, {
        allowedTopicArn: cfg.allowedTopicArn,
        certHost: cfg.certHost,
        certResolver: cfg.certResolver,
        nowMs: cfg.now?.() ?? this.#now(),
        ...(cfg.maxAgeMs !== undefined ? { maxAgeMs: cfg.maxAgeMs } : {}),
        ...(cfg.maxBytes !== undefined ? { maxBytes: cfg.maxBytes } : {}),
      });
      const legacy = sesEventOf(verified.message);
      const event = sesProviderEventOf(verified.message, snsMessageIdOf(rawBody), new Date(this.#now()));
      if (!event) {
        this.o.signals?.event('ses', 'UNKNOWN', 'ignored');
        return { accepted: true, kind: legacy?.kind ?? null };
      }
      const result = await this.#ingest(event);
      this.o.signals?.event('ses', event.kind, result);
      this.o.log?.({ provider: 'ses', kind: event.kind, messageId: event.providerMessageId, result });
      return { accepted: true, kind: event.kind };
    } catch (e) {
      // CS 건 sink가 닿지 않은 것은 서명·모양 거절이 아니다. 제공자가 다시 보내도록 503으로 돌려준다
      if (e instanceof NotifyCsCaseUnavailable) {
        this.o.log?.({ level: 'warn', kind: 'notify-cs-case-unavailable', provider: 'ses', status: e.status });
        throw e;
      }
      const reason = e instanceof ProviderWebhookError ? e.code : e instanceof Error ? e.name : 'unknown';
      // 검증된 구독 확인만 운영자가 `aws sns confirm-subscription`에 쓸 토픽·토큰을 한 줄 남긴다(ADR-0420 결정 5).
      // subscription은 토픽·인증서·시각·서명이 모두 맞았을 때만 있다. SubscribeURL은 부르지 않는다
      if (e instanceof ProviderWebhookError && e.code === 'SUBSCRIPTION_CONFIRMATION' && e.subscription) {
        this.o.log?.({ level: 'warn', kind: 'notify-sns-subscription-pending', topicArn: e.subscription.topicArn, token: e.subscription.token });
      }
      this.#securityLog('ses', reason);
      this.o.signals?.rejected('ses', reason);
      throw e;
    }
  }

  async sms(rawBody: Buffer, headers: Record<string, HeaderValue>): Promise<{ accepted: true; kind: string | null }> {
    const cfg = this.o.wiring?.sms;
    if (!cfg) throw new ProviderWebhookError('MALFORMED', '문자 결과 웹훅이 설정되지 않았습니다');
    try {
      verifyProviderWebhook(
        {
          rawBody,
          signature: headerOf(headers, 'x-solapi-signature'),
          eventName: headerOf(headers, 'x-solapi-event-name'),
        },
        {
          secret: cfg.secret,
          nowMs: cfg.now?.() ?? this.#now(),
          ...(cfg.toleranceMs !== undefined ? { toleranceMs: cfg.toleranceMs } : {}),
          ...(cfg.maxBytes !== undefined ? { maxBytes: cfg.maxBytes } : {}),
        },
      );
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new ProviderWebhookError('MALFORMED', '문자 결과 본문이 JSON이 아닙니다');
      }
      const legacy = solapiEventsOf(parsed);
      const events = solapiProviderEventsOf(parsed, new Date(this.#now()));
      if (events.length === 0) {
        this.o.signals?.event('solapi', 'UNKNOWN', 'ignored');
        return { accepted: true, kind: legacy[0]?.kind ?? null };
      }
      for (const event of events) {
        const result = await this.#ingest(event);
        this.o.signals?.event('solapi', event.kind, result);
        this.o.log?.({ provider: 'solapi', kind: event.kind, messageId: event.providerMessageId, result });
      }
      return { accepted: true, kind: events[0]!.kind };
    } catch (e) {
      if (e instanceof NotifyCsCaseUnavailable) {
        this.o.log?.({ level: 'warn', kind: 'notify-cs-case-unavailable', provider: 'solapi', status: e.status });
        throw e;
      }
      const reason = e instanceof ProviderWebhookError ? e.code : e instanceof Error ? e.name : 'unknown';
      this.#securityLog('solapi', reason);
      this.o.signals?.rejected('solapi', reason);
      throw e;
    }
  }

  /** 이벤트 표에 멱등하게 적고, 원장에 붙는다. 같은 사건은 표·원장을 늘리지 않는다 */
  async #ingest(event: ProviderResultEvent): Promise<'accepted' | 'duplicate'> {
    if (!this.o.store) return 'accepted';
    const receivedAt = new Date(this.#now());
    const created = await this.o.store.insertProviderEvent({
      provider: event.provider,
      providerEventId: event.providerEventId,
      providerMessageId: event.providerMessageId,
      eventType: event.eventType,
      resultCode: event.resultCode,
      occurredAt: event.occurredAt,
      receivedAt,
      appliedAt: null,
    });
    if (created) this.#countSolapiReject(event);
    if (!event.providerMessageId) return created ? 'accepted' : 'duplicate';
    const delivery = await this.o.store.findDeliveryByProviderMessageId(event.providerMessageId);
    if (!delivery) {
      if (created) this.o.signals?.orphan?.(event.provider);
      return created ? 'accepted' : 'duplicate';
    }
    let applied = false;
    if (created) {
      applied = await this.o.store.applyProviderResult({
        dedupKey: delivery.dedupKey,
        sentAt: delivery.sentAt,
        providerStatus: event.providerStatus,
        providerResultCode: event.resultCode,
        providerEventId: event.providerEventId,
        occurredAt: event.occurredAt,
      });
      if (applied) await this.o.store.markProviderEventApplied(event.provider, event.providerEventId, receivedAt);
    }
    await this.#confirmSmsFallback(event, delivery);
    // 신청 알림에 온 스팸 신고는 수신 거부로 본다(notify §10). 같은 신고가 다시 와도 이미 지운 신청이라 달라지는 것이 없다
    const subscriptionKind = subscriptionKindOf(delivery.kind);
    if (event.providerStatus === 'COMPLAINED' && subscriptionKind) {
      await this.o.subscriptions?.deleteSubscription(delivery.accountId, delivery.targetId, subscriptionKind);
    }
    await this.#openUndeliveredCase(event, delivery, applied);
    return created ? 'accepted' : 'duplicate';
  }

  /** 새로 적은 Solapi 사건의 거절 코드를 센다. 같은 보고의 재수신은 사건 표가 멱등이라 세지 않는다. 표에 있는 Solapi 코드만 템플릿 반려로 센다 */
  #countSolapiReject(event: ProviderResultEvent): void {
    if (event.provider !== 'solapi' || !event.resultCode) return;
    if (this.o.wiring?.sms?.templateRejectCodes?.has(event.resultCode)) this.o.notifySignals?.solapiReject?.('template');
    else if (SOLAPI_BALANCE_CODES.has(event.resultCode)) this.o.notifySignals?.solapiReject?.('balance');
  }

  /**
   * 영구 반송·스팸 신고는 CS 건을 연다(notify §4.10.1). 같은 주소로 자동 재발송하지 않는다.
   * 같은 사건이 다시 오거나(중복) 앞선 요청이 CS 건 sink에서 503을 받았으면 원장이 이미 BOUNCED·COMPLAINED이므로 여기서 다시 보장한다.
   * 늦게 온 옛 사건(원장이 DELIVERED)은 건을 열지 않는다.
   */
  async #openUndeliveredCase(event: ProviderResultEvent, delivery: NotificationDeliveryRecord, applied: boolean): Promise<void> {
    if (event.provider !== 'ses' || !delivery.deliveryId) return;
    const complained = event.providerStatus === 'COMPLAINED';
    const bounced = event.providerStatus === 'BOUNCED' && isPermanentBounce(event.resultCode);
    if (!complained && !bounced) return;
    const alreadyUndelivered = delivery.providerStatus === 'BOUNCED' || delivery.providerStatus === 'COMPLAINED';
    if (!applied && !alreadyUndelivered) return;
    await this.o.csCases?.open({
      deliveryId: delivery.resendOf ?? delivery.deliveryId,
      reason: complained ? 'COMPLAINED' : 'BOUNCED',
      provider: event.provider,
      resultCode: event.resultCode,
      occurredAt: event.occurredAt,
    });
  }

  /**
   * Solapi 결과 보고의 실제 채널이 문자(SMS·LMS)이고 원장이 아직 알림톡이면 channel을 SMS로 고치고 대체를 한 번 센다(notify §4.4 결과 조회·§4.9.3, N-T29 ⑥).
   * 저장소의 조건부 갱신이 ALIMTALK → SMS를 바꾼 때만 세므로, 같은 보고를 다시 받거나 워커가 동기 응답에서 이미 SMS로 적은(그때 센) 대체는 다시 세지 않는다.
   * 사건이 새것이 아니어도(앞 요청이 원장 반영 전에 실패해 제공자가 다시 보낸 경우) 바꾸지 않은 대체는 여기서 마저 붙는다. 비용·알림톡 응답 수는 바꾸지 않는다
   */
  async #confirmSmsFallback(event: ProviderResultEvent, delivery: NotificationDeliveryRecord): Promise<void> {
    if (!this.o.store || event.provider !== 'solapi') return;
    if (event.actualChannel !== 'SMS' && event.actualChannel !== 'LMS') return;
    if (delivery.channel !== 'ALIMTALK' || (delivery.requestedChannel ?? delivery.channel) !== 'ALIMTALK') return;
    if (!(await this.o.store.applySmsFallbackChannel({ dedupKey: delivery.dedupKey, sentAt: delivery.sentAt, channel: event.actualChannel }))) return;
    this.o.notifySignals?.smsFallback?.();
    // 워커가 동기 응답에서 이미 알림톡 13원을 셌다. 확정된 실제 채널과의 차액만 더해 채널 단가와 같아지게 한다
    this.o.notifySignals?.costFallback?.('ALIMTALK', event.actualChannel);
    this.o.log?.({ kind: 'notify-alimtalk-sms-fallback-confirmed', provider: event.provider, messageId: event.providerMessageId, channel: event.actualChannel });
  }

  /** 서명·토픽·시각이 틀린 웹훅은 흉내 낸 호출일 수 있다. 본문·머리 값은 싣지 않는다(ASVS 16.3.3) */
  #securityLog(provider: 'ses' | 'solapi', reason: string): void {
    if (reason !== 'SUBSCRIPTION_CONFIRMATION') this.o.log?.({ level: 'warn', security: 'notify_provider_webhook_rejected', provider, reason });
  }

  #now(): number {
    return this.o.clock?.() ?? Date.now();
  }
}

/** SNS 원문에서 MessageId만 읽는다(서명 검증을 마친 뒤에만 쓴다). 실패하면 빈 글자 */
function snsMessageIdOf(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { MessageId?: unknown };
    return typeof parsed.MessageId === 'string' ? parsed.MessageId : '';
  } catch {
    return '';
  }
}

/** 대행사 웹훅 지표. 라벨은 다섯 이름만 쓰고 계정·주소·전화번호·메시지 ID를 넣지 않는다 */
export class ProviderEventsMetrics implements ProviderEventSignals {
  #events: Counter<string> | undefined;
  #rejected: Counter<string> | undefined;
  #orphan: Counter<string> | undefined;

  register(registry: Registry): void {
    if (!this.#events) {
      this.#events = new Counter({ name: PROVIDER_EVENTS_METRIC, help: '대행사 결과 웹훅 사건', labelNames: [...PROVIDER_EVENTS_LABELS], registers: [registry] });
      this.#rejected = new Counter({ name: PROVIDER_REJECTED_METRIC, help: '대행사 결과 웹훅 거절', labelNames: [...PROVIDER_REJECTED_LABELS], registers: [registry] });
      this.#orphan = new Counter({ name: 'notify_provider_event_orphan_total', help: '원장에 없는 메시지의 늦은 제공자 사건', registers: [registry] });
    }
  }

  event(provider: 'ses' | 'solapi', kind: string, result: 'accepted' | 'ignored' | 'duplicate'): void {
    this.#events?.inc({ provider, kind, result });
  }

  rejected(provider: 'ses' | 'solapi', reason: string): void {
    this.#rejected?.inc({ provider, reason });
  }

  orphan(): void {
    this.#orphan?.inc();
  }
}

/** 워커가 보내지 않고 건너뛴 수(밤 웹 푸시 night, 광고 밤 금지 quiet_ad) */
export class NotifyWorkerMetrics implements NotificationWorkerSignals {
  #suppressed: Counter<string> | undefined;

  register(registry: Registry): void {
    if (!this.#suppressed) this.#suppressed = new Counter({ name: 'notify_suppressed_total', help: '보내지 않고 건너뛴 알림', labelNames: ['reason'], registers: [registry] });
  }

  suppressed(reason: 'night' | 'quiet_ad' | 'unsubscribed' | 'expired'): void {
    this.#suppressed?.inc({ reason });
  }
}
