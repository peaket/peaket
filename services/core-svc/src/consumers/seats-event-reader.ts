// core 소비자의 trade.seats Avro 읽개(F-07-12 RV-02, docs/streaming.md §2.6 'core-svc 소비자', ADR-0645).
// 한 토픽에 좌석 사건(SeatEvent)과 회차 판매 상태(EventSaleChanged)가 함께 실린다. 둘 다 풀어 주고, 좌석 사건은 처리기가 건너뛴다.
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { consumerSchemaSource, eventValueReader, type EventValueReader } from '@peaket/platform/avro';

/** @throws PlatformConfigError 레지스트리 주소가 없는데 local·ci가 아님 등(consumerSchemaSource, 시작 실패) */
export function seatsEventReaderFromEnv(env: Record<string, string | undefined>): EventValueReader {
  const contract = { schemas: avroSchemas, localSchemaIds };
  return eventValueReader({
    topic: 'trade.seats',
    records: ['peaket.trade.EventSaleChanged', 'peaket.trade.SeatEvent'],
    contract,
    schemas: consumerSchemaSource(env, contract),
    acceptsLegacyJson: true,
  });
}
