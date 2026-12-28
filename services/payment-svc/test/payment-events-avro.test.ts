// 결제 사건(trade.payments PaymentEvent)의 Avro 바이트(ADR-0645, ADR-0357 결정 3·8, docs/api/asyncapi.yaml PaymentEvent).
// 인코딩 오류는 결제 트랜잭션을 실패시키므로, 원장이 낼 수 있는 결과마다 계약을 채우는지 본다.
// 푼 쪽은 제품 인코더가 아니라 시험 도구(packages/platform/test/produced-avro.ts, avsc + 계약 판)다.
import { localSchemaIds } from '@peaket/contracts/avro';
import { describe, expect, test } from 'vitest';
import { decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import { PAYMENT_EVENT_RECORD, paymentEventCodecFromEnv } from '../src/modules/payment/adapters/payment-events.js';
import { buildPaymentEvent, type ConfirmFinish } from '../src/modules/payment/domain/confirm-runner.js';
import { FAILURE_CATEGORIES } from '../src/modules/payment/domain/payment-gateway.js';
import { buildResolvedEvent } from '../src/modules/payment/domain/unknown-resolver.js';

const NOW = Date.UTC(2026, 11, 28, 3, 0, 0);
const TARGET = { paymentId: '0190f3a1-7c2e-7a00-8000-0000000000b1', orderId: '0190f3a1-7c2e-7a00-8000-0000000000d1', eventId: '0190f3a1-7c2e-7a00-8000-0000000000e1', attemptNo: 1, pg: 'TOSS', amount: 154_000 } as const;
const codec = paymentEventCodecFromEnv({ PEAKET_ENV: 'local' });
const eventOf = (finish: ConfirmFinish, over: Partial<Parameters<typeof buildPaymentEvent>[0]['target']> = {}) => buildPaymentEvent({ target: { ...TARGET, ...over }, finish, seq: 3, nowMs: NOW });

function produced(message: Parameters<typeof codec.encode>[0]): Record<string, unknown> {
  const p = decodeProduced(codec.encode(message), PAYMENT_EVENT_RECORD);
  expect(p.violations).toEqual([]);
  expect(p.schemaId).toBe(localSchemaIds['trade.payments-peaket.trade.PaymentEvent']);
  return p.value;
}

describe('F-04-2 결제 사건의 Avro 값', () => {
  test('F-04-2 결제 사건 ① 승인: 금액·결제사·승인 시각이 원장과 같고, 카드 연결값이 있으면 함께 싣는다', () => {
    const approved = eventOf({ status: 'APPROVED', result: 'APPROVED', approvedAtMs: NOW - 500, payMethodCategory: 'CARD', latencyMs: 210, paymentMethodRef: 'v1:abc', cardBin: '123456' });
    expect(produced(approved)).toMatchObject({ type: 'APPROVED', eventId: TARGET.eventId, amount: 154_000, pg: 'TOSS', occurredAt: NOW - 500, latencyMs: 210, cardBin: '123456', eventSeq: 3, orderKind: 'TICKET' });
  });

  test.each(FAILURE_CATEGORIES)('F-04-2 결제 사건 ② 실패 범주 %s도 계약을 채운다', (failureCategory) => {
    expect(produced(eventOf({ status: 'FAILED', failureCategory }))).toMatchObject({ type: 'FAILED', failureCategory, result: null });
  });

  test('F-04-2 결제 사건 ③ 결제사가 입금 기한을 주지 않은 입금 대기와 입금 되돌림도 실패하지 않고 기한을 비워 낸다', () => {
    const waiting = { status: 'AWAITING_DEPOSIT', result: 'WAITING_FOR_DEPOSIT' } as const;
    expect(produced(eventOf(waiting))).toMatchObject({ type: 'AWAITING_DEPOSIT', depositDueAt: null });
    expect(produced(eventOf({ ...waiting, reversed: true as const }))).toMatchObject({ type: 'DEPOSIT_REVERSED', depositDueAt: null });
    expect(produced(eventOf({ ...waiting, deposit: { dueAtMs: NOW + 60_000 } as never }))).toMatchObject({ depositDueAt: NOW + 60_000 });
  });

  test('F-04-2 결제 사건 ④ 결과 모름·해소 기록·대사 취소도 계약을 채운다', () => {
    const unknown = eventOf({ status: 'UNKNOWN', result: 'UNKNOWN' });
    expect(produced(unknown)).toMatchObject({ type: 'UNKNOWN' });
    expect(produced(buildResolvedEvent(TARGET.paymentId, unknown, 4, NOW))).toMatchObject({ type: 'RESOLVED', eventSeq: 4 });
    expect(produced(eventOf({ status: 'CANCELED', result: 'DECLINED' }))).toMatchObject({ type: 'CANCELED' });
  });

  test('F-04-2 결제 사건 ⑤ 굿즈 결제는 회차가 비고 결제사 셋이 모두 나간다', () => {
    const merch = eventOf({ status: 'APPROVED', result: 'ALREADY_APPROVED', approvedAtMs: NOW }, { eventId: null, orderKind: 'MERCH' });
    expect(produced(merch)).toMatchObject({ eventId: null, orderKind: 'MERCH' });
    for (const pg of ['TOSS', 'PORTONE', 'SIMULATOR'] as const) expect(produced(eventOf({ status: 'UNKNOWN', result: 'UNKNOWN' }, { pg }))).toMatchObject({ pg });
  });

  test('F-04-2 결제 사건 ⑥ 같은 사건을 다시 만들면 바이트까지 같다(받는 쪽이 eventKey로 한 번만 센다)', () => {
    const again = () => codec.encode(eventOf({ status: 'APPROVED', result: 'APPROVED', approvedAtMs: NOW }));
    expect(Buffer.from(again())).toEqual(Buffer.from(again()));
  });

  test('D-T39 ③ 스키마 번호 파일이 없으면 local·ci 밖에서는 코덱을 만들지 못한다(시작 실패)', () => {
    for (const env of [{}, { PEAKET_ENV: 'prod' }, { PEAKET_ENV: 'staging' }]) expect(() => paymentEventCodecFromEnv(env)).toThrow('PEAKET_SCHEMA_IDS_FILE');
  });
});
