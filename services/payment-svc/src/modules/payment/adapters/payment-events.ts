// 결제 사건(trade.payments) 값의 코덱(ADR-0357 결정 3·8, ADR-0645, docs/api/avro/README.md §3 '생산자 스키마 ID').
// 운영 조립(start.ts·relay.ts)은 공용 Avro 인코더로 만든 Confluent 형식 바이트를 Outbox payload에 넣는다. 인코딩 오류는 삼키지 않고 던져
// 그 결제 트랜잭션을 실패시킨다(ADR-0150 결정 5).
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createAvroEncoder, readSchemaIdsFile, SCHEMA_IDS_FILE_ENV, type AvroEncoder } from '@peaket/platform/avro';
import type { PaymentEventCodec } from '../domain/ports.js';

/** trade.payments 주제 이름(키는 asyncapi대로 티켓은 회차 ID, 굿즈는 주문 ID, domain/confirm-runner.ts paymentEventKafkaKey) */
export const TRADE_PAYMENTS_TOPIC = 'trade.payments';
/** 결제 사건의 레코드 전체 이름(docs/api/avro/peaket/trade/PaymentEvent.avsc) */
export const PAYMENT_EVENT_RECORD = 'peaket.trade.PaymentEvent';
/** 레지스트리와 설정 파일 없이 계약의 고정 스키마 번호로 내도 되는 환경(ADR-0357 결정 4) */
const FIXED_ID_ENVS: readonly string[] = ['local', 'ci'];

/**
 * 시험 조립의 JSON 대역(UTF-8 JSON 바이트). 운영 조립은 avroPaymentEventCodec을 준다.
 * 굿즈 결제는 회차가 없다(eventId null, ADR-0299 결정 4). 다른 조건부 칸처럼 칸을 빼고 싣는다(계약 zod가 null을 받지 않는다)
 */
export const jsonPaymentEventCodec: PaymentEventCodec = {
  encode: (message) => {
    if (message.eventId !== null) return Buffer.from(JSON.stringify(message), 'utf8');
    const { eventId: _eventId, ...rest } = message;
    return Buffer.from(JSON.stringify(rest), 'utf8');
  },
};

/** @throws AvroEncodeError(encode) 계약을 채우지 못한 사건(그 트랜잭션을 실패시킨다) */
export function avroPaymentEventCodec(encoder: AvroEncoder): PaymentEventCodec {
  return { encode: (message) => encoder.encode(TRADE_PAYMENTS_TOPIC, PAYMENT_EVENT_RECORD, message) };
}

/**
 * 결제 사건의 공용 인코더. 스키마 번호는 PEAKET_SCHEMA_IDS_FILE의 파일이고, 그 값이 없으면 local·ci만 계약의 고정 번호를 쓴다.
 * @throws PlatformConfigError 그 밖의 환경에 파일이 없음, 파일에 이 주제가 없음(시작 실패)
 */
export function paymentEventEncoderFromEnv(env: Record<string, string | undefined>): AvroEncoder {
  const fixed = !env[SCHEMA_IDS_FILE_ENV] && FIXED_ID_ENVS.includes(env.PEAKET_ENV ?? '');
  return createAvroEncoder({
    schemaIds: fixed ? localSchemaIds : readSchemaIdsFile(env),
    schemas: avroSchemas,
    produces: [{ topic: TRADE_PAYMENTS_TOPIC, record: PAYMENT_EVENT_RECORD }],
  });
}

/** 대사 때만 결제를 닫는 릴레이의 코덱. 레지스트리와 견주는 시작 확인은 서비스 파드(start.ts)가 한다 */
export const paymentEventCodecFromEnv = (env: Record<string, string | undefined>): PaymentEventCodec => avroPaymentEventCodec(paymentEventEncoderFromEnv(env));
