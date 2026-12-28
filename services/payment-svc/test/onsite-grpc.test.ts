// 매표소 단말기 결제 RPC 셋의 받는 층(proto StartOnsitePayment·StopOnsitePayment·GetOnsitePaymentAvailability, ADR-0648, BX-T5·BX-T6).
// 처리기를 바로 부른다. 메시지 모양은 계약 설명자가 정하고, 실제 gRPC 왕복은 test-int/onsite-payment.int.test.ts가 본다.
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { OnsitePayments } from '../src/modules/payment/application/onsite-payments.js';
import type { OnsiteTerminalPort } from '../src/modules/payment/domain/onsite-payment.js';
import { orderPaymentStateOf, paymentPackage, paymentServiceHandlers } from '../src/modules/payment/inbound/payment.grpc.js';
import { MemoryOnsiteLedger } from './support/memory-onsite-ledger.js';

const SALE = '0195f3a0-0000-7000-8000-000000000001';
const REQUEST = { order_id: SALE, event_id: '0195f3a0-0000-7000-8000-0000000000e1', amount: { krw: 88_000 }, order_name: '햄릿 2매', terminal_id: 'device-1' };
const never = async (): Promise<never> => {
  throw new Error('이 시험이 부르지 않는 쓰임새다');
};

function handlers(terminal?: OnsiteTerminalPort) {
  const clock = fakeClock();
  const ledger = new MemoryOnsiteLedger(clock);
  const onsite = new OnsitePayments({ store: ledger, clock, log: { rejected: () => undefined }, ...(terminal ? { terminal: { port: terminal, pg: 'TOSS' as const } } : {}) });
  const errors: unknown[] = [];
  const table = paymentServiceHandlers({ accept: { execute: never }, batchGet: { execute: never }, onsite }, (method, err) => void errors.push([method, err]));
  /** 처리기를 부르고 답(계약의 직렬화를 거친 값)이나 상태 코드를 준다 */
  const call = (method: 'StartOnsitePayment' | 'StopOnsitePayment' | 'GetOnsitePaymentAvailability', request: object): Promise<unknown> =>
    new Promise((resolve) => {
      const definition = paymentPackage().PaymentService.service[method]!;
      const parsed = definition.requestDeserialize(definition.requestSerialize(request));
      const handler = table[method] as (call: { request: object; getDeadline(): grpc.Deadline }, cb: (e: { code: grpc.status } | null, v?: object) => void) => void;
      handler({ request: parsed, getDeadline: () => Infinity }, (e, v) => resolve(e ? grpc.status[e.code] : definition.responseDeserialize(definition.responseSerialize(v ?? {}))));
    });
  return { call, ledger, errors };
}

const sends = (kind: 'SENT' | 'UNKNOWN'): OnsiteTerminalPort => ({ requestPayment: async () => ({ kind }), stop: async () => 'STOPPED' });

describe('매표소 단말기 결제 RPC', () => {
  test('BX-T5 ⑰ 시작은 결제 ID와 결과를, 그만두기는 결과를 계약의 이름으로 답한다', async () => {
    const h = handlers(sends('SENT'));
    expect(await h.call('StartOnsitePayment', REQUEST)).toEqual({ payment_id: h.ledger.row(SALE).record.paymentId, result: 'ONSITE_START_RESULT_SENT' });
    expect(await h.call('StopOnsitePayment', { order_id: SALE })).toEqual({ result: 'ONSITE_STOP_RESULT_STOPPED' });
    expect(await handlers(sends('UNKNOWN')).call('StartOnsitePayment', REQUEST)).toMatchObject({ result: 'ONSITE_START_RESULT_UNKNOWN' });
  });

  test('BX-T5 ⑱ 설정하지 않은 환경은 쓸 수 없음과 FAILED_PRECONDITION이다', async () => {
    const h = handlers();
    expect(await h.call('GetOnsitePaymentAvailability', {})).toEqual({ available: false });
    expect(await h.call('StartOnsitePayment', REQUEST)).toBe('FAILED_PRECONDITION');
    expect(h.ledger.rows.size).toBe(0);
    expect(await handlers(sends('SENT')).call('GetOnsitePaymentAvailability', {})).toEqual({ available: true });
  });

  test('BX-T6 ⑫ 업무 오류는 상태 코드로 답하고 서버 오류로 기록하지 않는다', async () => {
    const h = handlers(sends('SENT'));
    await h.call('StartOnsitePayment', REQUEST);
    expect(await h.call('StartOnsitePayment', { ...REQUEST, amount: { krw: 1 } })).toBe('ALREADY_EXISTS');
    expect(await h.call('StartOnsitePayment', { ...REQUEST, amount: undefined })).toBe('INVALID_ARGUMENT');
    expect(await h.call('StopOnsitePayment', { order_id: '0195f3a0-0000-7000-8000-000000000002' })).toBe('NOT_FOUND');
    expect(h.errors).toEqual([]);
  });

  test('BX-T6 ⑲ 결제 상태 답은 카드가 거절된 시각을 싣고, 거절된 적이 없으면 비운다', () => {
    const state = { orderId: SALE, paymentId: SALE, pg: 'TOSS', status: 'UNKNOWN', amount: 88_000 } as const;
    expect(orderPaymentStateOf({ ...state, cardDeclinedAtMs: 1_798_000_000_250 })).toMatchObject({ status: 'PAYMENT_STATUS_UNKNOWN', card_declined_at: { seconds: 1_798_000_000, nanos: 250_000_000 } });
    expect(orderPaymentStateOf(state)).not.toHaveProperty('card_declined_at');
  });
});
