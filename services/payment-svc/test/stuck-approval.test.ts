// 승인 중에 멈춘 결제의 1시간 경보(소유자 결정 D25-8 라4, payment §2, P-T85). 표시 SQL은 test-int/payment-unknown-resolver.int.test.ts가 본다.
import { describe, expect, test } from 'vitest';
import { paymentUnknownLog } from '../src/modules/payment/adapters/payment-unknown-log.js';
import { PaymentUnknownResolver } from '../src/modules/payment/application/payment-unknown-resolver.js';
import { fakeClock } from '@peaket/platform';

const run = async (queries: Record<string, unknown>) => {
  const lines: Record<string, unknown>[] = [];
  let overdue = 0;
  const write = (o: Record<string, unknown>) => void lines.push(o);
  const resolver = new PaymentUnknownResolver({ queries, gateways: { of: () => undefined }, guards: {}, log: paymentUnknownLog({ warn: write, error: write } as never), signals: { overdue: () => void (overdue += 1) }, clock: fakeClock({ now: 0 }) } as never);
  return { result: await resolver.sweepOverdue(), lines, overdue: () => overdue };
};

describe('승인 중에 멈춘 결제', () => {
  test('P-T85 1시간이 지난 승인 중 결제마다 SEV2 한 줄과 지표를 내고 주문 ID만 싣는다', async () => {
    const r = await run({ markOverdueBatch: async () => ['o-1'], markStuckApprovals: async () => ['o-2', 'o-3'] });
    expect(r.result).toEqual({ marked: 3 });
    expect(r.overdue()).toBe(3);
    expect(r.lines.filter((l) => l.kind === 'payment-approval-stuck')).toEqual(['o-2', 'o-3'].map((orderId) => ({ kind: 'payment-approval-stuck', severity: 'SEV2', orderId, csCase: 'PAYMENT_UNKNOWN' })));
  });

  test('P-T85 이 표시가 실패해도 결과 모름의 1시간 표시는 그대로 알린다', async () => {
    const r = await run({ markOverdueBatch: async () => ['o-1'], markStuckApprovals: async () => { throw new Error('db'); } });
    expect(r.result).toEqual({ marked: 1 });
    expect(r.lines.map((l) => l.kind)).toEqual(['payment-unknown-overdue', 'payment-unknown-run']);
  });
});
