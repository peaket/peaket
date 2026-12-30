// 팬 알림 Outbox 어댑터(BAT-425 GAT-130). 실제 발송은 core-svc notify가 trade.orders를 받아 한다.
// 회차 취소·연기 확정은 대상 주문마다 한 줄, 환급 완료·실패는 그 티켓의 주문에 한 줄을 남긴다.
// 값은 주문 사건과 같은 trade.orders OrderEvent다. 운영 조립(start.ts·relay-app.ts)은 공용 Avro 인코더의 코덱(booking avroOrderEventCodec)을 넘긴다
// (한 토픽 한 형식, ADR-0357 결정 9). 인코딩 오류는 그 트랜잭션을 실패시킨다(결정 8). 코덱을 주지 않으면 JSON 대역이다(시험 조립).
import { createHash } from 'node:crypto';
import type { EventCancellationRequest, EventRefundItem, EventRefundTarget } from '../domain/event-refund.js';
import { type AccountNoticeCalendar, eventRefundDueAtMs } from '../domain/account-request.js';
import type { ConfirmedNoticeFacts, EventRefundFanNotifier, EventRefundOutboxMessage } from '../domain/event-refund-ports.js';
import { WeekendBusinessCalendar } from '../domain/refund-policy.js';

export const TRADE_ORDERS_TOPIC = 'trade.orders';

/** 같은 요청·대상(주문이나 티켓)·사건 종류의 재시도가 같은 중복 제거 키를 쓰게 하는 결정적 UUID */
export function eventRefundNoticeKey(requestId: string, subjectId: string, type: string): string {
  const h = createHash('sha256').update(`event-refund-notice:${requestId}:${subjectId}:${type}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** 팬 알림 값 코덱(asyncapi OrderEvent 모양의 값을 바이트로). 계약을 채우지 못하면 던진다 */
export interface EventRefundNoticeCodec {
  encode(message: object): Uint8Array;
}

/** 시험 조립의 JSON 대역 */
const jsonNoticeCodec: EventRefundNoticeCodec = { encode: (message) => Buffer.from(JSON.stringify(message), 'utf8') };

interface NoticeExtras {
  readonly fanNoticeReason?: string;
  readonly refundAmount?: number;
  readonly postponedTo?: string;
  readonly refundWindowClosesAt?: string;
  readonly originalStartsAt?: string;
  readonly refundDueAt?: string;
  readonly refundAccountRequired?: boolean;
  readonly compensationAmount?: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

function byOrder(targets: readonly EventRefundTarget[]): readonly (readonly EventRefundTarget[])[] {
  const orders = new Map<string, EventRefundTarget[]>();
  for (const t of targets) orders.set(t.orderId, [...(orders.get(t.orderId) ?? []), t]);
  return [...orders.values()];
}

export class OutboxEventRefundFanNotifier implements EventRefundFanNotifier {
  constructor(
    private readonly codec: EventRefundNoticeCodec = jsonNoticeCodec,
    /** 환급 마감일을 세는 영업일 달력 */
    private readonly calendar: AccountNoticeCalendar = new WeekendBusinessCalendar(),
  ) {}

  confirmed(request: EventCancellationRequest, targets: readonly EventRefundTarget[], nowMs: number, facts: ConfirmedNoticeFacts = {}): readonly EventRefundOutboxMessage[] {
    const postponed = request.kind === 'POSTPONE';
    const type = postponed ? 'EVENT_POSTPONED' : 'EVENT_CANCELLATION_CONFIRMED';
    return byOrder(targets).map((tickets) => {
      const compensationAmount = facts.compensationByOrder?.get(tickets[0]!.orderId);
      return this.#message(request, tickets, type, tickets[0]!.orderId, nowMs, {
        ...(request.fanNoticeReason !== undefined ? { fanNoticeReason: request.fanNoticeReason } : {}),
        ...(request.postponedToMs !== undefined ? { postponedTo: iso(request.postponedToMs) } : {}),
        ...(request.refundWindowClosesAtMs !== undefined ? { refundWindowClosesAt: iso(request.refundWindowClosesAtMs) } : {}),
        ...(facts.originalStartsAtMs !== undefined ? { originalStartsAt: iso(facts.originalStartsAtMs) } : {}),
        ...(postponed ? {} : { refundDueAt: iso(eventRefundDueAtMs(nowMs, this.calendar)) }),
        refundAccountRequired: tickets.some((t) => t.virtualAccount === true),
        ...(compensationAmount !== undefined ? { compensationAmount } : {}),
      });
    });
  }

  refunded(request: EventCancellationRequest, item: EventRefundItem, target: EventRefundTarget | undefined, nowMs: number): EventRefundOutboxMessage {
    return this.#message(request, [target ?? this.#withoutTarget(item)], 'REFUNDED', item.ticketId, nowMs, { refundAmount: target?.ticketPrice ?? 0 });
  }

  failed(request: EventCancellationRequest, item: EventRefundItem, target: EventRefundTarget | undefined, nowMs: number): EventRefundOutboxMessage | undefined {
    if (!target) return undefined;
    // 계약은 REFUND_FAILED에 사유를 늘 요구한다(x-present-when). 사유가 비면 실패 기록과 같은 'failed'를 싣는다(event-refund-service의 cancellationFailure와 같다)
    return this.#message(request, [target], 'REFUND_FAILED', item.ticketId, nowMs, { fanNoticeReason: item.lastError ?? 'failed' });
  }

  #withoutTarget(item: EventRefundItem): EventRefundTarget {
    return { orderId: item.orderId, ticketId: item.ticketId, seatId: '', payerAccountId: '', ticketPrice: 0, bookedAtMs: 0, saleEndsAtMs: 0, pg: item.pg };
  }

  /** 한 주문의 표들로 사건 한 줄. subjectId는 다시 보내도 같은 사건 키를 만드는 주문이나 표의 ID다 */
  #message(request: EventCancellationRequest, tickets: readonly EventRefundTarget[], type: string, subjectId: string, nowMs: number, extras: NoticeExtras): EventRefundOutboxMessage {
    const { orderId, payerAccountId } = tickets[0]!;
    const seated = tickets.filter((t) => t.seatId !== '');
    const payload = {
      eventId: request.eventId,
      orderId,
      accountId: payerAccountId,
      type,
      amount: tickets.reduce((sum, t) => sum + t.ticketPrice, 0),
      seatIds: seated.map((t) => t.seatId),
      refMissing: false,
      items: seated.map((t) => ({ seatId: t.seatId, tierId: '', sectionId: '', price: t.ticketPrice })),
      seatAssignment: 'PICK',
      firstInStage: false,
      occurredAt: iso(nowMs),
      eventKey: eventRefundNoticeKey(request.requestId, subjectId, type),
      ...extras,
    };
    return { topic: TRADE_ORDERS_TOPIC, key: request.eventId, payload: this.codec.encode(payload) };
  }
}
