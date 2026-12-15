// 공연예술통합전산망이 읽는 대사 완료 원장의 payment 쪽 유스케이스(R-T16 ⑬, F-07-16 G-1, ADR-0434 결정 4·5).
// 설정된 결제사가 모두 DONE일 때만 RECONCILED이고, 하나라도 RUNNING·FAILED이거나 행이 없으면 PENDING이다.
// 날짜는 KST YYYY-MM-DD만 받고, 숫자는 reader가 이미 회차별로 합쳐서 준다(DB 세부는 test-int).
import * as grpc from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { GetReconciledLedgerDay } from '../src/modules/payment/application/reconciled-ledger-day.js';
import { PaymentInputError } from '../src/modules/payment/domain/confirm-command.js';
import { paymentServiceHandlers } from '../src/modules/payment/inbound/payment.grpc.js';
import type { ReconciledLedgerEvent, ReconciledLedgerReader } from '../src/modules/payment/domain/reconciled-ledger.js';
import type { PgName } from '../src/modules/payment/domain/payment-gateway.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';

const totals = (eventId: string, n: number): ReconciledLedgerEvent => ({
  eventId,
  approvedCount: n,
  approvedAmount: n * 10_000,
  refundedCount: n > 1 ? 1 : 0,
  refundedAmount: n > 1 ? 3_000 : 0,
});

class FakeReader implements ReconciledLedgerReader {
  readonly runs = new Map<PgName, 'RUNNING' | 'DONE' | 'FAILED'>();
  events: ReconciledLedgerEvent[] = [];
  asked: string[] = [];

  async runsFor(reportDate: string): Promise<ReadonlyMap<PgName, 'RUNNING' | 'DONE' | 'FAILED'>> {
    this.asked.push(`runs:${reportDate}`);
    return this.runs;
  }

  async totals(reportDate: string): Promise<readonly ReconciledLedgerEvent[]> {
    this.asked.push(`totals:${reportDate}`);
    return [...this.events];
  }
}

const make = (activePgs: readonly PgName[] = ['TOSS', 'PORTONE']) => {
  const reader = new FakeReader();
  return { reader, uc: new GetReconciledLedgerDay({ reader, activePgs }) };
};

describe('R-T16 ⑬ 대사 완료 원장의 payment 쪽', () => {
  test('R-T16 ⑬ 설정된 결제사가 모두 DONE이면 회차별 합을 eventId 오름차순으로 준다', async () => {
    const { reader, uc } = make();
    reader.runs.set('TOSS', 'DONE');
    reader.runs.set('PORTONE', 'DONE');
    reader.events = [totals(E2, 2), totals(E1, 1)];

    const day = await uc.execute({ reportDate: '2026-12-01' });

    expect(day).toEqual({ reconciled: true, events: [totals(E1, 1), totals(E2, 2)] });
    expect(reader.asked).toEqual(['runs:2026-12-01', 'totals:2026-12-01']);
  });

  test.each([
    ['FAILED', 'RUNNING'],
    ['RUNNING', 'DONE'],
  ] as const)('R-T16 ⑬ 결제사 하나가 %s이면 PENDING이고 회차 합을 읽지 않는다', async (first, second) => {
    const { reader, uc } = make();
    reader.runs.set('TOSS', first);
    reader.runs.set('PORTONE', second);
    reader.events = [totals(E1, 1)];

    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual({ reconciled: false });
    expect(reader.asked).toEqual(['runs:2026-12-01']);
  });

  test('R-T16 ⑬ 설정된 결제사 행이 없으면 PENDING이다', async () => {
    const { reader, uc } = make();
    reader.runs.set('TOSS', 'DONE');
    reader.events = [totals(E1, 1)];

    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual({ reconciled: false });
    expect(reader.asked).toEqual(['runs:2026-12-01']);
  });

  test('R-T16 ⑬ 설정된 결제사가 하나도 없으면 PENDING이다', async () => {
    const { reader, uc } = make([]);
    reader.events = [totals(E1, 1)];

    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual({ reconciled: false });
    expect(reader.asked).toEqual(['runs:2026-12-01']);
  });

  test.each(['2026-12-01T00:00:00+09:00', '2026-2-01', '2026-02-30', ''])(
    'R-T16 ⑬ KST YYYY-MM-DD가 아닌 %j는 INVALID_ARGUMENT다',
    async (reportDate) => {
      const { reader, uc } = make();
      await expect(uc.execute({ reportDate })).rejects.toBeInstanceOf(PaymentInputError);
      expect(reader.asked).toEqual([]);
    },
  );

  test('R-T16 ⑬ gRPC 처리기는 틀린 날짜를 유스케이스 한 번에 넘겨 INVALID_ARGUMENT를 답한다', async () => {
    let read = 0;
    const handlers = paymentServiceHandlers(
      {
        accept: { execute: async () => { throw new Error('unused'); } },
        batchGet: { execute: async () => { throw new Error('unused'); } },
        getReconciledLedgerDay: {
          execute: async () => {
            read += 1;
            throw new PaymentInputError('report_date');
          },
        },
      },
      () => undefined,
    );
    const handler = handlers.GetReconciledLedgerDay as unknown as (
      call: { request: Record<string, unknown>; getDeadline: () => Date },
      cb: (e: { code?: number } | null) => void,
    ) => void;
    const error = await new Promise<{ code?: number } | null>((resolve) =>
      handler({ request: { report_date: '2026-2-01' }, getDeadline: () => new Date(Date.now() + 10_000) }, (e) => resolve(e)),
    );
    expect(error?.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(read).toBe(1);
  });
});
