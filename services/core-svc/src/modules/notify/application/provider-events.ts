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
  solapiEventsOf,
  solapiProviderEventsOf,
  verifyProviderWebhook,
  verifySnsNotification,
  type ProviderResultEvent,
} from '../domain/provider-webhook.js';
import { NotifyCsCaseUnavailable, type FanNotifyStore, type NotifyCsCaseSink } from '../domain/fan-notify-ports.js';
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
  sms?: { secret: string; now?: () => number; toleranceMs?: number; maxBytes?: number };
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

type ProviderStore = Pick<FanNotifyStore, 'insertProviderEvent' | 'markProviderEventApplied' | 'findDeliveryByProviderMessageId' | 'applyProviderResult'>;

export class ProviderEvents {
  constructor(
    private readonly o: {
      wiring?: ProviderEventsWiring;
      store?: ProviderStore;
      csCases?: NotifyCsCaseSink;
      signals?: ProviderEventSignals;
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
    // 영구 반송·스팸 신고는 CS 건을 연다(notify §4.10.1). 같은 주소로 자동 재발송하지 않는다.
    // 같은 사건이 다시 오거나(중복) 앞선 요청이 CS 건 sink에서 503을 받았으면 원장이 이미 BOUNCED·COMPLAINED이므로 여기서 다시 보장한다.
    // 늦게 온 옛 사건(원장이 DELIVERED)은 건을 열지 않는다.
    if (event.provider === 'ses' && delivery.deliveryId) {
      const complained = event.providerStatus === 'COMPLAINED';
      const bounced = event.providerStatus === 'BOUNCED' && isPermanentBounce(event.resultCode);
      const alreadyUndelivered = delivery.providerStatus === 'BOUNCED' || delivery.providerStatus === 'COMPLAINED';
      if ((complained || bounced) && (applied || alreadyUndelivered)) {
        await this.o.csCases?.open({
          deliveryId: delivery.resendOf ?? delivery.deliveryId,
          reason: complained ? 'COMPLAINED' : 'BOUNCED',
          provider: event.provider,
          resultCode: event.resultCode,
          occurredAt: event.occurredAt,
        });
      }
    }
    return created ? 'accepted' : 'duplicate';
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
