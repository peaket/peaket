// 홀드 원장 소비자의 trade.seats Avro 읽개(docs/features/seat-hold.md §6 '적재 소비자', ADR-0645).
// 한 토픽에 좌석 사건(SeatEvent)과 회차 판매 상태(EventSaleChanged)가 함께 실린다. 둘 다 풀어 주고, 홀드 사건이 아닌 것은 처리기가 건너뛴다.
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { consumerSchemaSource, eventValueReader, type EventValueReader } from '@peaket/platform/avro';
import { SEAT_TOPIC } from '../domain/seat-event.js';
import { EVENT_SALE_RECORD, SEAT_EVENT_RECORD } from './trade-events.js';

/** @throws PlatformConfigError 레지스트리 주소가 없는데 local·ci가 아님 등(consumerSchemaSource, 시작 실패) */
export function seatEventsReaderFromEnv(env: Record<string, string | undefined>): EventValueReader {
  const contract = { schemas: avroSchemas, localSchemaIds };
  return eventValueReader({
    topic: SEAT_TOPIC,
    records: [SEAT_EVENT_RECORD, EVENT_SALE_RECORD],
    contract,
    schemas: consumerSchemaSource(env, contract),
    acceptsLegacyJson: true,
  });
}
