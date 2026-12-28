// 거래 토픽 보내기의 어댑터 둘(BUILD_ORDER PRF-141).
// - avroTradeEventCodec: 운영 조립의 값. trade.seats는 공용 인코더의 Avro이고, trade.purchase-sessions는 받는 쪽(queue-svc)이 아직 JSON을 읽어 JSON이다(ADR-0645)
// - jsonTradeEventCodec: 코덱을 주지 않는 시험 조립의 JSON 대역(UTF-8 JSON 바이트). 구매 세션 사건은 받는 쪽 대역 jsonPurchaseSessionCodec과 짝이다
// - KafkaTradeEventPublisher: platform stream-worker의 Kafka 생산자로 보낸다. 준 차례대로, 같은 토픽끼리 send 한 번
import type { AvroEncoder } from '@peaket/platform/avro';
import type { KafkaProducer } from '@peaket/platform/stream-worker';
import type { TradeEventCodec, TradeEventPublisher, TradeRecord } from '../domain/ports.js';
import { SEAT_TOPIC } from '../domain/seat-event.js';

/** trade.seats에 실리는 두 레코드의 전체 이름(docs/api/avro/peaket/trade) */
export const SEAT_EVENT_RECORD = 'peaket.trade.SeatEvent';
export const EVENT_SALE_RECORD = 'peaket.trade.EventSaleChanged';
/** 공용 인코더를 만들 때 넘길 trade.seats의 주제 둘 */
export const SEAT_TOPIC_PRODUCES = [SEAT_EVENT_RECORD, EVENT_SALE_RECORD].map((record) => ({ topic: SEAT_TOPIC, record }));

export const jsonTradeEventCodec: TradeEventCodec = {
  encode: (_topic, message) => Buffer.from(JSON.stringify(message), 'utf8'),
};

/**
 * 운영 코덱. 인코더는 SEAT_TOPIC_PRODUCES를 받아 만든 것이어야 한다.
 * @throws AvroEncodeError(encode) 계약을 채우지 못한 사건
 */
export function avroTradeEventCodec(encoder: AvroEncoder): TradeEventCodec {
  return {
    encode: (topic, message) => {
      if (topic !== SEAT_TOPIC) return jsonTradeEventCodec.encode(topic, message);
      // 좌석 사건에는 type 칸이 있고 회차 판매 상태에는 없다(받는 쪽도 같은 법으로 가른다)
      return encoder.encode(topic, 'type' in message ? SEAT_EVENT_RECORD : EVENT_SALE_RECORD, message);
    },
  };
}

export class KafkaTradeEventPublisher implements TradeEventPublisher {
  constructor(private readonly producer: Pick<KafkaProducer, 'send'>) {}

  async publish(records: TradeRecord[]): Promise<void> {
    let i = 0;
    while (i < records.length) {
      const topic = records[i]!.topic;
      const messages: { key: string; value: Buffer; headers: Record<string, string> }[] = [];
      while (i < records.length && records[i]!.topic === topic) {
        const r = records[i++]!;
        messages.push({ key: r.key, value: r.value, headers: r.headers });
      }
      await this.producer.send({ topic, messages });
    }
  }
}
