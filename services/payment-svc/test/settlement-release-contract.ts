// 지급 묶음 풀기(SettlementStore.releasePayoutBatch)의 공용 계약 사례(F-06-3 IR-02 L-07, 시험 담당, 2026-12-14).
// 메모리 저장소(settlement-release.test.ts)와 실제 PostgreSQL 저장소(test-int/settlement-release-race.int.test.ts)가 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: docs/features/settlement.md §5.1 '반려와 겹칠 때', docs/data.md §5(묶음 풀기), 계획 docs/review/plans/F-06-3-ir02-impl.md §2.8·§4.4b.
// 넣고 읽는 데 저장소 포트만 쓴다. 사례마다 빈 저장소로 시작한다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { calculateEventStatement, type PayoutBatchRecord, type PayoutBatchStatus, type PayoutRecord, type Pg, type SettlementStore, type StatementRecord } from '../src/modules/settlement/index.js';
import { fact } from './settlement-flow-support.js';

export const NOW = new Date('2026-11-30T05:00:00.000Z');
export const PAYOUT_DATE = '2026-12-01';
export const POSTPONED = '2026-12-02';

export const releaseBatchRecord = (o: { status: PayoutBatchStatus; pg?: Pg; totalAmount?: number; approvalId?: string }): PayoutBatchRecord => ({
  batchId: randomUUID(),
  pg: o.pg ?? 'PORTONE',
  pgStore: 'STANDARD',
  payoutDate: PAYOUT_DATE,
  totalAmount: o.totalAmount ?? 0,
  statementCount: 2,
  approvalId: o.approvalId ?? null,
  portoneBulkPayoutId: null,
  pgBalanceKrw: null,
  pgBalanceSource: null,
  pgBalanceObservedAt: null,
  pgBalanceObservedBy: null,
  pgBalanceLedgerKrw: null,
  status: o.status,
  submitAttempts: 0,
  nextSubmitAt: null,
  submitDeadlineAt: null,
  lastSubmitError: null,
  dateRetryUsed: false,
  createdAt: NOW,
  updatedAt: NOW,
});

const confirmedStatement = (pg: Pg): StatementRecord => {
  const { record } = calculateEventStatement({
    holidays: new Set(),
    promoterId: randomUUID(),
    eventId: randomUUID(),
    pg,
    pgStore: 'STANDARD',
    commissionRateBp: 1000,
    payments: [fact({ amount: 10_000_000 })],
    kyc: undefined,
    account: undefined,
    now: NOW,
    statementId: randomUUID(),
  });
  return { ...record, status: 'CONFIRMED', payoutDate: PAYOUT_DATE, payoutBatchId: null };
};

export const releasePayout = (batch: PayoutBatchRecord, s: StatementRecord): PayoutRecord => ({
  payoutId: randomUUID(),
  batchId: batch.batchId,
  statementId: s.statementId,
  seq: 1,
  amount: s.payoutAmount,
  refPayoutId: `${s.statementId}-1`,
  pgPayoutId: null,
  status: 'REQUESTED',
  errorCode: null,
  pgTransferId: null,
  transferCheck: null,
  transferCheckedAt: null,
  payoutDate: PAYOUT_DATE,
  failureClass: null,
  retryOfPayoutId: null,
  autoRetryCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
});

/** 판매자 둘의 확정 정산서 둘이 묶인 묶음 하나. 금액은 정산서 지급액의 합이다 */
export const boundBatch = async (store: SettlementStore, o: { status: PayoutBatchStatus; pg?: Pg; approvalId?: string }): Promise<{ batch: PayoutBatchRecord; statements: [StatementRecord, StatementRecord] }> => {
  const pg = o.pg ?? 'PORTONE';
  const plain = [confirmedStatement(pg), confirmedStatement(pg)] as const;
  const batch = releaseBatchRecord({ ...o, pg, totalAmount: plain[0].payoutAmount + plain[1].payoutAmount });
  await store.insertPayoutBatch(batch);
  const statements: [StatementRecord, StatementRecord] = [
    { ...plain[0], payoutBatchId: batch.batchId },
    { ...plain[1], payoutBatchId: batch.batchId },
  ];
  for (const s of statements) await store.saveStatement(s);
  return { batch, statements };
};

/** 풀기가 바꿀 수 있는 것 모두 */
const facts = async (store: SettlementStore, batchId: string, statements: readonly StatementRecord[]) => ({
  batch: (await store.findPayoutBatch(batchId))?.status,
  statements: await Promise.all(
    statements.map(async (s) => {
      const now = (await store.findStatementById(s.statementId))!;
      return { status: now.status, payoutBatchId: now.payoutBatchId, payoutDate: now.payoutDate, payoutAmount: now.payoutAmount };
    }),
  ),
  payouts: (await store.listPayouts(batchId)).map((p) => p.payoutId),
});

export interface ReleaseCase {
  readonly name: string;
  run(store: SettlementStore): Promise<void>;
}

const RELEASABLE: readonly PayoutBatchStatus[] = ['PENDING_APPROVAL', 'APPROVED'];
const KEPT: readonly PayoutBatchStatus[] = ['PREPARED', 'SUBMITTED', 'COMPLETED', 'PARTIAL_FAILED', 'EXPIRED'];

export const releaseCases: readonly ReleaseCase[] = [
  ...RELEASABLE.map((status) => ({
    name: `${status} 묶음은 풀려 사라지고 정산서는 결속만 빠진다`,
    async run(store: SettlementStore) {
      const { batch, statements } = await boundBatch(store, { status });
      expect(await store.releasePayoutBatch(batch.batchId)).toBe(true);
      expect(await facts(store, batch.batchId, statements)).toEqual({
        batch: undefined,
        statements: statements.map((s) => ({ status: 'CONFIRMED', payoutBatchId: null, payoutDate: PAYOUT_DATE, payoutAmount: s.payoutAmount })),
        payouts: [],
      });
      // 한 번 풀린 묶음을 다시 풀지 않는다
      expect(await store.releasePayoutBatch(batch.batchId)).toBe(false);
    },
  })),
  ...KEPT.map((status) => ({
    name: `${status} 묶음은 풀지 않고 그대로 둔다`,
    async run(store: SettlementStore) {
      const { batch, statements } = await boundBatch(store, { status });
      const before = await facts(store, batch.batchId, statements);
      expect(before.batch).toBe(status);
      expect(await store.releasePayoutBatch(batch.batchId)).toBe(false);
      expect(await facts(store, batch.batchId, statements)).toEqual(before);
    },
  })),
  {
    name: '지급 건이 있는 APPROVED 묶음은 풀지 않고 지급 건도 남긴다',
    async run(store) {
      const { batch, statements } = await boundBatch(store, { status: 'APPROVED' });
      const payout = releasePayout(batch, statements[0]);
      await store.insertPayouts([payout]);
      const before = await facts(store, batch.batchId, statements);
      expect(before).toMatchObject({ batch: 'APPROVED', payouts: [payout.payoutId] });
      expect(await store.releasePayoutBatch(batch.batchId)).toBe(false);
      expect(await facts(store, batch.batchId, statements)).toEqual(before);
    },
  },
  {
    name: '없는 묶음은 false이고 다른 묶음을 건드리지 않는다',
    async run(store) {
      const { batch, statements } = await boundBatch(store, { status: 'PENDING_APPROVAL' });
      const before = await facts(store, batch.batchId, statements);
      expect(await store.releasePayoutBatch(randomUUID())).toBe(false);
      expect(await facts(store, batch.batchId, statements)).toEqual(before);
    },
  },
];
