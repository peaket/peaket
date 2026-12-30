// core 소비자의 trade.tickets Avro 읽개(ADR-0674, docs/streaming.md §2.6 'core-svc 소비자').
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { consumerSchemaSource, eventValueReader, type EventValueReader } from '@peaket/platform/avro';

/** @throws PlatformConfigError 레지스트리 주소가 없는데 local·ci가 아님 등(consumerSchemaSource, 시작 실패) */
export function ticketsEventReaderFromEnv(env: Record<string, string | undefined>): EventValueReader {
  const contract = { schemas: avroSchemas, localSchemaIds };
  return eventValueReader({
    topic: 'trade.tickets',
    records: ['peaket.trade.TicketEvent'],
    contract,
    schemas: consumerSchemaSource(env, contract),
    acceptsLegacyJson: true,
  });
}
