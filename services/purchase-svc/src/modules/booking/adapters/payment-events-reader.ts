// 결제 결과 소비자의 trade.payments Avro 읽개(docs/features/payment.md §2 '결제 결과 반영의 첫 구현', ADR-0645).
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { consumerSchemaSource, eventValueReader, type EventValueReader } from '@peaket/platform/avro';

/** 결제 사건의 레코드 전체 이름(docs/api/avro/peaket/trade/PaymentEvent.avsc) */
const PAYMENT_EVENT_RECORD = 'peaket.trade.PaymentEvent';

/** @throws PlatformConfigError 레지스트리 주소가 없는데 local·ci가 아님 등(consumerSchemaSource, 시작 실패) */
export function paymentEventsReaderFromEnv(env: Record<string, string | undefined>): EventValueReader {
  const contract = { schemas: avroSchemas, localSchemaIds };
  return eventValueReader({
    topic: 'trade.payments',
    records: [PAYMENT_EVENT_RECORD],
    contract,
    schemas: consumerSchemaSource(env, contract),
    acceptsLegacyJson: true,
  });
}
