// F-06-1 notify Kafka 처리기: identity 두 사건과 trade.orders 가운데 팬에게 알릴 것만 NotificationIntake로 넘긴다(notify §4.20).
// 업무 키는 주문 orderId, 병합 mergeId, 로그인 수단 accountId다(docs/streaming.md §2.6).
// 계약에 맞지 않는 값은 던져 플랫폼이 5회 뒤 held_event에 보류하게 한다. 나머지 OrderEvent.type은 인테이크를 부르지 않는다.
// trade.orders는 purchase-svc가 Confluent 꼴 Avro로 낸다. Kafka 조립(main.ts)은 주문 읽개(orderReader, consumers/order-event-reader.ts)를 주고
// 이 처리기는 trade.orders만 그 읽개로 푼다(F-06-8 §15.3 ①·§15.4). 읽개가 없으면 JSON으로 읽는다(시험 조립 전용). identity 두 사건은 그대로 JSON이다.
import { AccountMerged, AdConsentChanged, LoginMethodChanged, NewDeviceLogin, OrderEvent, SessionTerminated, VerificationExpiring, type AccountMergedOutput, type AdConsentChangedOutput, type LoginMethodChangedOutput, type NewDeviceLoginOutput, type OrderEventOutput, type SessionTerminatedOutput, type VerificationExpiringOutput } from '@peaket/contracts/asyncapi';
import type { ConsumedMessage, KeyedHandler } from '@peaket/platform';
import type { NotificationIntake, TradeNoticeEvent } from '../application/notification-intake.js';
import type { WebhookSources } from '../application/webhook-sources.js';

export type NotifyKafkaEvent =
  | { topic: 'trade.orders'; order: OrderEventOutput }
  | { topic: 'identity.accounts-merged'; merged: AccountMergedOutput }
  | { topic: 'identity.login-methods-changed'; login: LoginMethodChangedOutput }
  | { topic: 'identity.new-device-logins'; device: NewDeviceLoginOutput }
  | { topic: 'identity.ad-consents-changed'; consent: AdConsentChangedOutput }
  | { topic: 'identity.verifications-expiring'; verification: VerificationExpiringOutput }
  | { topic: 'control.sessions-terminated'; session: SessionTerminatedOutput };

/** 이름이 다른 사건 → 알림. 여기에도 아래 목록에도 없는 사건은 팬에게 알리지 않는다(REFUNDED는 표마다 나는 REFUND_COMPLETED와 겹쳐 뺀다) */
const RENAMED: Partial<Record<OrderEventOutput['type'], TradeNoticeEvent['type']>> = {
  AWAITING_DEPOSIT: 'DEPOSIT_REQUESTED',
  COMPENSATED: 'ORDER_COMPENSATED',
  REFUND_COMPLETED: 'REFUNDED',
};
const SAME_NAME: ReadonlySet<string> = new Set<TradeNoticeEvent['type']>([
  'EVENT_CANCELLATION_CONFIRMED',
  'EVENT_POSTPONED',
  'DEPOSIT_REVERSED',
  'ISSUE_DELAYED',
  'CANCELLATION_REQUESTED',
  'CANCELLATION_VOIDED',
  'REFUND_FAILED',
  'REFUND_ACCOUNT_REQUESTED',
  'COMPENSATION_ACCOUNT_REQUESTED',
  'COMPENSATION_PAID',
  'COMPENSATION_FAILED',
]);

/** 결제창을 보고 있던 실패는 화면이 바로 알리므로, 결과를 기다리게 했거나 입금을 기다리던 주문의 실패만 알린다 */
function noticeTypeOf(o: OrderEventOutput): TradeNoticeEvent['type'] | undefined {
  if (o.type === 'FAILED') return o.failedFrom === 'UNKNOWN' ? 'PAYMENT_FAILED' : o.failedFrom === 'AWAITING_DEPOSIT' ? 'DEPOSIT_EXPIRED' : undefined;
  return RENAMED[o.type] ?? (SAME_NAME.has(o.type) ? (o.type as TradeNoticeEvent['type']) : undefined);
}

/** 계약의 빈 칸(null·없음)은 알림 사건에서 없는 칸이다 */
function tradeNoticeOf(o: OrderEventOutput, type: TradeNoticeEvent['type']): TradeNoticeEvent {
  const { orderId, eventId, accountId, eventKey, amount } = o;
  const facts = {
    fanNoticeReason: o.fanNoticeReason,
    refundAmount: o.refundAmount,
    compensationAmount: o.compensationAmount,
    depositDueAt: o.depositDueAt,
    cancellationId: o.cancellationId,
    compensationId: o.compensationId,
    postponedTo: o.postponedTo,
    originalStartsAt: o.originalStartsAt,
    refundWindowClosesAt: o.refundWindowClosesAt,
    refundDueAt: o.refundDueAt,
    refundAccountRequired: o.refundAccountRequired,
  };
  const occurredAtMs = Date.parse(o.occurredAt);
  return {
    type,
    orderId,
    eventId,
    accountId,
    eventKey,
    amount,
    ...(Number.isFinite(occurredAtMs) ? { occurredAtMs } : {}),
    tickets: o.items.map((i) => ({ seatId: i.seatId, price: i.price })),
    ...(Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== null)) as Partial<TradeNoticeEvent>),
  };
}

type Intake = Pick<NotificationIntake, 'tradeEvent' | 'loginMethodChanged' | 'newDeviceLogin' | 'adConsentChanged' | 'verificationExpiring' | 'accountMerged' | 'securitySignedOut'>;

/** trade.orders 값 하나를 asyncapi OrderEvent 모양으로 푸는 읽개(consumers/order-event-reader.ts의 OrderEventReader와 같은 모양) */
export interface NotifyOrderReader {
  read(value: Buffer): Promise<Record<string, unknown>>;
}

export class NotifyEventHandler implements KeyedHandler<NotifyKafkaEvent> {
  constructor(private readonly d: { intake: Intake; logger?: { warn(o: object, msg?: string): void }; orderReader?: NotifyOrderReader; /** 파트너 웹훅(ADR-0564). 없으면 만들지 않는다 */ webhooks?: Pick<WebhookSources, 'orderConfirmed' | 'orderCancelled'> }) {}

  /**
   * Kafka 값 바이트를 계약 Zod로 해독한다. null·JSON 아님·Avro로 읽지 못함·계약 위반은 던져 보류로 간다.
   * 읽개가 있으면 trade.orders는 비동기로 푼다(레지스트리에 닿지 못하면 다시 시도할 장애를 그대로 던진다)
   */
  decode(m: ConsumedMessage): NotifyKafkaEvent | Promise<NotifyKafkaEvent> {
    if (m.value === null) throw new Error('알림 사건의 값이 없다');
    if (m.topic === 'trade.orders' && this.d.orderReader) return this.#decodeOrder(this.d.orderReader, m.value);
    let raw: unknown;
    try {
      raw = JSON.parse(m.value.toString('utf8'));
    } catch {
      throw new Error('알림 사건의 값을 해독하지 못했다');
    }
    switch (m.topic) {
      case 'trade.orders':
        return { topic: 'trade.orders', order: OrderEvent.parse(raw) };
      case 'identity.accounts-merged':
        return { topic: 'identity.accounts-merged', merged: AccountMerged.parse(raw) };
      case 'identity.login-methods-changed':
        return { topic: 'identity.login-methods-changed', login: LoginMethodChanged.parse(raw) };
      case 'identity.new-device-logins':
        return { topic: 'identity.new-device-logins', device: NewDeviceLogin.parse(raw) };
      case 'identity.ad-consents-changed':
        return { topic: 'identity.ad-consents-changed', consent: AdConsentChanged.parse(raw) };
      case 'identity.verifications-expiring':
        return { topic: 'identity.verifications-expiring', verification: VerificationExpiring.parse(raw) };
      case 'control.sessions-terminated':
        return { topic: 'control.sessions-terminated', session: SessionTerminated.parse(raw) };
      default:
        throw new Error(`알림 처리기가 모르는 주제다: ${m.topic}`);
    }
  }

  async #decodeOrder(reader: NotifyOrderReader, value: Buffer): Promise<NotifyKafkaEvent> {
    return { topic: 'trade.orders', order: OrderEvent.parse(await reader.read(value)) };
  }

  keyOf(e: NotifyKafkaEvent): string {
    switch (e.topic) {
      case 'trade.orders':
        return e.order.orderId;
      case 'identity.accounts-merged':
        return e.merged.mergeId;
      case 'identity.login-methods-changed':
        return e.login.accountId;
      case 'identity.new-device-logins':
        return e.device.accountId;
      case 'identity.ad-consents-changed':
        return e.consent.accountId;
      case 'identity.verifications-expiring':
        return e.verification.accountId;
      case 'control.sessions-terminated':
        return e.session.accountId;
    }
  }

  async handle(e: NotifyKafkaEvent): Promise<void> {
    switch (e.topic) {
      case 'trade.orders': {
        const type = noticeTypeOf(e.order);
        if (type) await this.d.intake.tradeEvent(tradeNoticeOf(e.order, type));
        await this.#webhook(e.order);
        return;
      }
      case 'identity.accounts-merged': {
        const occurredAtMs = Date.parse(e.merged.confirmedAt);
        await this.d.intake.accountMerged({
          eventKey: e.merged.mergeId,
          primaryAccountId: e.merged.primaryAccountId,
          mergedAccountId: e.merged.mergedAccountId,
          ...(Number.isFinite(occurredAtMs) ? { occurredAtMs } : {}),
        });
        return;
      }
      case 'identity.login-methods-changed': {
        const occurredAtMs = Date.parse(e.login.occurredAt);
        await this.d.intake.loginMethodChanged({
          eventKey: e.login.eventKey,
          accountId: e.login.accountId,
          change: e.login.change,
          provider: e.login.provider,
          ...(Number.isFinite(occurredAtMs) ? { occurredAtMs } : {}),
        });
        return;
      }
      case 'identity.new-device-logins': {
        await this.d.intake.newDeviceLogin(e.device);
        return;
      }
      case 'identity.ad-consents-changed': {
        await this.d.intake.adConsentChanged(e.consent);
        return;
      }
      case 'identity.verifications-expiring': {
        await this.d.intake.verificationExpiring(e.verification);
        return;
      }
      case 'control.sessions-terminated': {
        // 로그아웃·기기 한도 같은 나머지 까닭은 본인이 한 일이라 알리지 않는다
        if (e.session.reason === 'REFRESH_REUSE') await this.d.intake.securitySignedOut({ accountId: e.session.accountId, sessionId: e.session.sessionId, occurredAt: e.session.terminatedAt });
      }
    }
  }

  /** 확정은 처음 한 번만, 취소는 일부·전부 환급 사건마다 본다(취소가 생길 때와 환급이 끝날 때 모두 이 둘이 온다) */
  async #webhook(o: OrderEventOutput): Promise<void> {
    const { webhooks } = this.d;
    if (!webhooks) return;
    const { eventId, orderId } = o;
    const occurredAt = new Date(o.occurredAt);
    if (o.type === 'CONFIRMED' && o.firstInStage) await webhooks.orderConfirmed({ eventId, orderId, amount: o.amount, tierIds: o.items.map((i) => i.tierId), occurredAt });
    else if (o.type === 'PARTIALLY_REFUNDED' || o.type === 'REFUNDED') await webhooks.orderCancelled({ eventId, orderId, occurredAt });
  }
}
