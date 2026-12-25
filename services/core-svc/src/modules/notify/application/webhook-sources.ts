// 파트너 웹훅에 넣을 사건을 만든다(ADR-0564, docs/features/notify.md §9 '사건을 만드는 곳', openapi PartnerWebhookEvent 8종).
// 거래·정산 사건(Kafka)과 회차 취소 확정(ops-svc 내부 호출)을 받아, 그 판매자의 구독한 주소마다 발송 행을 하나씩 넣는다.
// 본문에는 개인정보·계정 ID·좌석 번호·결제사 참조가 없다. 사건 키가 같으면 webhook-id도 같아 다시 받아도 한 번만 간다.
import type { Clock } from '@peaket/platform';
import type { OrderCancellationReader } from '../domain/ports.js';
import type { WebhookEventType } from '../domain/webhook.js';
import type { EnqueueInput } from './dispatcher.js';

/** 이보다 오래된 사건은 보내지 않는다 [가정]. 소비자가 처음부터 다시 읽을 때 지난 사건이 쏟아지는 것을 막는다 */
export const WEBHOOK_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export interface WebhookSourcesDeps {
  readonly dispatcher: { enqueue(i: EnqueueInput): Promise<unknown>; hasSubscriber(promoterId: string, eventType: WebhookEventType): Promise<boolean> };
  /** 회차의 판매자. 없는 회차면 undefined */
  readonly owners: { findRound(eventId: string): Promise<{ readonly promoterId: string } | undefined> };
  readonly clock: Pick<Clock, 'now'>;
  readonly cancellations?: OrderCancellationReader;
  readonly logger?: { warn(o: object, msg?: string): void };
}

export interface ConfirmedOrder {
  readonly eventId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly tierIds: readonly string[];
  readonly occurredAt: Date;
}

export type EventFault = 'ORGANIZER' | 'FORCE_MAJEURE' | 'CONTENT_CHANGE';
export type ConfirmedEventCancellation = { readonly requestId: string; readonly eventId: string; readonly promoterId: string; readonly fault: EventFault; readonly confirmedAt: Date } & (
  | { readonly kind: 'CANCEL' }
  | { readonly kind: 'POSTPONE'; readonly newStartsAt: Date; readonly refundRequestDeadline: Date }
);

interface StatementRef {
  readonly promoterId: string;
  readonly statementId: string;
  readonly pg: string;
  readonly pgStore?: string;
  readonly eventKey: string;
  readonly occurredAt: Date;
  readonly statement: { readonly kind: 'EVENT'; readonly eventId: string } | { readonly kind: 'PRODUCT'; readonly periodStart: string; readonly periodEnd: string };
}
export type SettlementWebhook = StatementRef &
  ({ readonly type: 'STATEMENT_NOTIFIED'; readonly payoutAmount: number; readonly disputeDueAt: string } | { readonly type: 'PAYOUT_COMPLETED' | 'PAYOUT_FAILED'; readonly amount: number });

export class WebhookSources {
  constructor(private readonly d: WebhookSourcesDeps) {}

  /** 발권까지 끝난 주문. 입금 되돌림 뒤 다시 확정된 것은 부르는 쪽이 거른다 */
  async orderConfirmed(o: ConfirmedOrder): Promise<void> {
    if (this.#tooOld(o.occurredAt)) return;
    const promoterId = await this.#subscriberOf(o.eventId, 'order.confirmed');
    if (!promoterId) return;
    const counts = new Map<string, number>();
    for (const t of o.tierIds) counts.set(t, (counts.get(t) ?? 0) + 1);
    await this.#send(promoterId, 'order.confirmed', `order-confirmed:${o.orderId}`, o.occurredAt, {
      eventId: o.eventId,
      orderId: o.orderId,
      ticketCount: o.tierIds.length,
      amount: o.amount,
      tiers: [...counts].map(([tierId, count]) => ({ tierId, count })),
      confirmedAt: o.occurredAt.toISOString(),
    });
  }

  /**
   * 주문의 취소가 바뀌었다. 취소는 표마다 하나이고 주문 사건에는 어느 취소인지 없으므로 purchase-svc에 물어 취소마다 한 건을 넣는다.
   * 같은 취소는 취소 ID로 한 번만 간다
   */
  async orderCancelled(o: { readonly eventId: string; readonly orderId: string; readonly occurredAt: Date }): Promise<void> {
    if (!this.d.cancellations || this.#tooOld(o.occurredAt)) return;
    const promoterId = await this.#subscriberOf(o.eventId, 'order.cancelled');
    if (!promoterId) return;
    for (const c of await this.d.cancellations.cancellations(o.orderId)) {
      const at = new Date(c.cancelledAt);
      if (this.#tooOld(at)) continue;
      await this.#send(promoterId, 'order.cancelled', `order-cancelled:${c.cancellationId}`, at, {
        eventId: o.eventId,
        orderId: o.orderId,
        ticketCount: 1,
        refundAmount: c.refundAmount,
        cause: c.cause,
        cancelledAt: at.toISOString(),
      });
    }
  }

  /** 매진으로 바뀐 때만 부른다. 매진이 풀렸다가 다시 매진되면 판 번호가 달라 새 사건이다 */
  async soldOut(o: { readonly eventId: string; readonly version: number; readonly soldOutAt: Date }): Promise<void> {
    if (this.#tooOld(o.soldOutAt)) return;
    const promoterId = await this.#subscriberOf(o.eventId, 'event.sold_out');
    if (promoterId) await this.#send(promoterId, 'event.sold_out', `sold-out:${o.eventId}:${o.version}`, o.soldOutAt, { eventId: o.eventId, soldOutAt: o.soldOutAt.toISOString() });
  }

  async eventCancellationConfirmed(c: ConfirmedEventCancellation): Promise<void> {
    const common = { eventId: c.eventId, fault: c.fault, confirmedAt: c.confirmedAt.toISOString() };
    if (c.kind === 'CANCEL') return this.#send(c.promoterId, 'event.cancelled', `event-cancellation:${c.requestId}`, c.confirmedAt, common);
    await this.#send(c.promoterId, 'event.postponed', `event-cancellation:${c.requestId}`, c.confirmedAt, {
      ...common,
      newStartsAt: c.newStartsAt.toISOString(),
      refundRequestDeadline: c.refundRequestDeadline.toISOString(),
    });
  }

  async settlement(s: SettlementWebhook): Promise<void> {
    if (this.#tooOld(s.occurredAt)) return;
    const { kind, ...subject } = s.statement;
    const common = { statementId: s.statementId, kind, ...subject, pg: s.pg, ...(s.pgStore ? { pgStore: s.pgStore } : {}) };
    const at = s.occurredAt.toISOString();
    if (s.type === 'STATEMENT_NOTIFIED') {
      return this.#send(s.promoterId, 'statement.notified', `settlement:${s.eventKey}`, s.occurredAt, { ...common, payoutAmount: s.payoutAmount, disputeDueAt: s.disputeDueAt });
    }
    const paid = s.type === 'PAYOUT_COMPLETED';
    // 지급 두 종류의 계약에는 회차·주 칸이 없다
    const { statementId, pg } = common;
    await this.#send(s.promoterId, paid ? 'payout.completed' : 'payout.failed', `settlement:${s.eventKey}`, s.occurredAt, {
      statementId,
      kind,
      pg,
      ...(s.pgStore ? { pgStore: s.pgStore } : {}),
      amount: s.amount,
      ...(paid ? { paidAt: at } : { failedAt: at }),
    });
  }

  #tooOld(at: Date): boolean {
    return this.d.clock.now() - at.getTime() > WEBHOOK_MAX_AGE_MS;
  }

  /** 그 회차의 판매자가 이 사건을 구독했으면 판매자 ID. 대부분은 웹훅을 쓰지 않으므로 먼저 본다 */
  async #subscriberOf(eventId: string, type: WebhookEventType): Promise<string | undefined> {
    const round = await this.d.owners.findRound(eventId);
    if (!round) {
      this.d.logger?.warn({ kind: 'webhook-source-unknown-event', eventId, type }, 'core에 없는 회차의 사건이라 웹훅을 만들지 않는다');
      return undefined;
    }
    return (await this.d.dispatcher.hasSubscriber(round.promoterId, type)) ? round.promoterId : undefined;
  }

  async #send(promoterId: string, eventType: WebhookEventType, eventKey: string, occurredAt: Date, data: Record<string, unknown>): Promise<void> {
    await this.d.dispatcher.enqueue({ promoterId, eventType, eventKey, occurredAt, data });
  }
}
