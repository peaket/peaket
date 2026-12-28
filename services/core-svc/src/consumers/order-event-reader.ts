// core 알림 소비자의 trade.orders Avro 읽개(F-06-8 RECLASS T1, 계획 docs/review/plans/F-06-8.md §15.3 ①~③·§15.4, docs/streaming.md §2.6 'core-svc 소비자').
// purchase-svc는 trade.orders를 Confluent 꼴 Avro로 낸다(ADR-0357 결정 1). 처리기 둘(BookingConfirmedHandler·NotifyEventHandler)이 받던
// asyncapi OrderEvent 모양으로 푼다. 쓴 쪽 스키마 찾기·실패 나눔·칸 옮김은 공용 읽개(@peaket/platform/avro eventValueReader)의 규칙이다.
// 판매 상태(trade.seats)의 읽개는 seats-event-reader.ts다.
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { consumerSchemaSource, eventValueReader, fixedSchemaSource, type EventValueReader, type SchemaSource } from '@peaket/platform/avro';

/** trade.orders 값의 레코드 전체 이름(asyncapi OrderEvent, docs/api/avro/peaket/trade/OrderEvent.avsc) */
export const ORDER_EVENT_RECORD = 'peaket.trade.OrderEvent';
const TRADE_ORDERS = 'trade.orders';

/** trade.orders 값 하나를 asyncapi OrderEvent JSON 모양으로 푼다(occurredAt은 ISO 글, eventKey 글, items 그대로) */
export type OrderEventReader = EventValueReader;

export function avroOrderEventReader(o: { schemas: SchemaSource }): OrderEventReader {
  return eventValueReader({ topic: TRADE_ORDERS, records: [ORDER_EVENT_RECORD], contract: { schemas: avroSchemas }, schemas: o.schemas });
}

/** local·ci 무대의 고정 번호 표(ADR-0357 결정 4) */
export const localOrderSchemaSource = (): SchemaSource => fixedSchemaSource(localSchemaIds, avroSchemas);

/** @throws PlatformConfigError 레지스트리 주소가 없는데 local·ci가 아님 등(consumerSchemaSource, 시작 실패) */
export function orderEventReaderFromEnv(env: Record<string, string | undefined>): OrderEventReader {
  return avroOrderEventReader({ schemas: consumerSchemaSource(env, { schemas: avroSchemas, localSchemaIds }) });
}
