// F-06-8 `trade.orders` CONFIRMED 소비자. Kafka 값(event)을 BookingConfirmedEvent로 바꿔 intake에 넘긴다.
// purchase-svc는 trade.orders를 Confluent 꼴 Avro로 내므로 Kafka 조립(start.ts)은 읽개(order-event-reader.ts)를 준다(F-06-8 §15.3 ①·§15.4).
// 읽개가 없으면 JSON으로 읽는다(시험 조립 전용). 구독·오프셋 커밋·보류는 플랫폼 소비자 경계가 맡고, 이 파일은 사건 모양만 다룬다.
import type { BroadcastEvents, NotificationIntake } from '../modules/notify/index.js';
import type { OrderEventReader } from './order-event-reader.js';

export const TRADE_ORDERS_TOPIC = 'trade.orders';

export interface TradeOrderEventLike {
  type?: string;
  orderId?: string;
  eventId?: string;
  accountId?: string;
  eventKey?: string;
  occurredAt?: string;
  occurredAtMs?: number;
  amount?: number;
  items?: { tierId?: string; seatLabel?: string }[];
}

export interface ConsumedLike {
  topic: string;
  value: Buffer | null;
}

/** Kafka 메시지 위치(플랫폼 ConsumedMessage의 offset은 bigint다) */
export interface ConsumedPosition {
  partition: number;
  offset: bigint | string | number;
}

/**
 * Kafka에서 읽은 trade.orders 값을 읽개로 푼다. 읽개가 없으면 JSON으로 읽는다(시험 조립 전용).
 * decode가 던지는 일반 오류는 보류(held_event)로, 읽개의 SchemaUnavailableError(레지스트리에 닿지 못함)는 다시 시도로 간다
 */
export class BookingConfirmedHandler {
  constructor(
    private readonly intake: NotificationIntake,
    private readonly reader?: OrderEventReader,
    /** 예매한 회차의 취소표 알림 신청을 끝낸다(notify §3.2 BOOKED) */
    private readonly alerts?: Pick<BroadcastEvents, 'endOnBooking'>,
  ) {}

  async decode(m: ConsumedLike): Promise<TradeOrderEventLike> {
    if (m.topic !== TRADE_ORDERS_TOPIC) throw new Error(`trade.orders가 아닌 토픽이다: ${m.topic}`);
    if (!m.value) throw new Error('trade.orders 값이 비었다');
    const raw: unknown = this.reader ? await this.reader.read(m.value) : JSON.parse(m.value.toString('utf8'));
    if (typeof raw !== 'object' || raw === null) throw new Error('trade.orders 값이 객체가 아니다');
    return raw as TradeOrderEventLike;
  }

  keyOf(e: TradeOrderEventLike): string {
    return e.orderId ?? '';
  }

  eventKeyOf(e: TradeOrderEventLike): string | undefined {
    return e.eventKey;
  }

  /**
   * CONFIRMED만 intake에 넘긴다(다른 사건은 조용히 지나간다). 필수 칸이 없거나 시각을 읽지 못하면 던져 보류로 간다.
   * Kafka 위치(파티션·오프셋)는 보류 기록(held_event)에 쓰고, 오프셋이 안전한 정수가 아니면 오프셋만 싣지 않는다.
   */
  async handle(e: TradeOrderEventLike, m?: ConsumedPosition): Promise<void> {
    if (e.type !== 'CONFIRMED') return;
    const orderId = e.orderId;
    const eventId = e.eventId;
    const accountId = e.accountId;
    const eventKey = e.eventKey;
    const occurredAtMs = e.occurredAtMs ?? (e.occurredAt ? Date.parse(e.occurredAt) : Number.NaN);
    const amount = e.amount;
    if (typeof orderId !== 'string' || typeof eventId !== 'string' || typeof accountId !== 'string' || typeof eventKey !== 'string' || !Number.isFinite(occurredAtMs) || typeof amount !== 'number') {
      throw new Error('trade.orders CONFIRMED 사건 모양이 다르다');
    }
    const rawItems: unknown = e.items;
    if (!Array.isArray(rawItems)) throw new Error('trade.orders CONFIRMED 사건 모양이 다르다');
    const items: { tierId: string; seatLabel?: string }[] = [];
    for (const raw of rawItems) {
      if (typeof raw !== 'object' || raw === null) throw new Error('trade.orders CONFIRMED 사건 모양이 다르다');
      const item = raw as { tierId?: unknown; seatLabel?: unknown };
      if (typeof item.tierId !== 'string') throw new Error('trade.orders CONFIRMED 사건 모양이 다르다');
      items.push({ tierId: item.tierId, ...(typeof item.seatLabel === 'string' ? { seatLabel: item.seatLabel } : {}) });
    }
    await this.alerts?.endOnBooking(accountId, eventId, new Date(occurredAtMs));
    const kafkaOffset = m ? Number(m.offset) : undefined;
    await this.intake.bookingConfirmed({
      type: 'CONFIRMED',
      orderId,
      eventId,
      accountId,
      eventKey,
      occurredAtMs,
      amount,
      items,
      ...(m ? { partition: m.partition } : {}),
      ...(kafkaOffset !== undefined && Number.isSafeInteger(kafkaOffset) ? { kafkaOffset } : {}),
    });
  }
}
