// 굿즈 결제 결과 당기기의 취소 읽기(U-08, ADR-0565). 승인된 적 없이 닫힌 취소는 돈을 받지 않은 결제라 '결제됨'이 아니다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MerchPaymentResults } from '../src/modules/shop/application/merch-payment-results.js';

const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const ORDER = '0194f000-0000-7000-8000-000000000001';

async function pull(state: Record<string, unknown>) {
  const applied: string[] = [];
  const released = { orderId: ORDER, limited: [] };
  const results = new MerchPaymentResults({
    store: {
      claimDueJobs: async () => [{ orderId: ORDER, sent: true, tries: 0, authenticatedAtMs: NOW - 60_000 }],
      applyPaid: async () => (applied.push('PAID'), released),
      applyFailed: async () => (applied.push('FAILED'), released),
      rescheduleJob: async () => void applied.push('RESCHEDULED'),
    },
    stock: { release: async () => undefined },
    payments: { batchGet: async () => [{ orderId: ORDER, paymentId: 'p-1', pg: 'TOSS', ...state }] },
    clock: fakeClock({ now: NOW }),
  } as never);
  await results.tick();
  return applied;
}

describe('굿즈 결제 결과의 취소', () => {
  test('P-T83 승인된 적 없이 취소로 닫힌 결제는 주문을 결제됨이 아니라 실패로 끝낸다', async () => {
    expect(await pull({ status: 'CANCELED' })).toEqual(['FAILED']);
  });

  test('P-T83 승인된 뒤 취소된 결제와 승인·일부 취소된 결제는 전처럼 결제됨으로 반영한다', async () => {
    for (const status of ['CANCELED', 'PARTIAL_CANCELED', 'APPROVED']) expect(await pull({ status, approvedAtMs: NOW - 1_000 })).toEqual(['PAID']);
  });
});
