// F-06-3 S1b 재현 시험: 15시 만료 응답의 판매자 목록·첫 만료 여부(시험 담당, 2026-12-06).
// 정본: docs/features/settlement.md §5.1, docs/data.md payout_batch,
// docs/review/plans/F-06-3-s1b.md §2.1·§3.2. 가짜 포트가 아니라 실제 `Settlements`·`MemorySettlementStore` 경계를 본다.
// 만료 트랜잭션이 이미 아는 affected 정산서에서 판매자를 모아 응답과 묶음 행에 남기고,
// 재호출은 처음 목록·첫 날짜를 주며 firstExpiry만 false가 되는지 본다.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Settlements } from '../src/modules/settlement/application/settlements.js';
import type { PayoutApprovalVerifier, SaleSuspensionSource, SettlementApprovalLog, VerifiedPayoutApproval } from '../src/modules/settlement/domain/ports.js';
import type { PaymentFact, PayoutBatchRecord, SettlementEventValue } from '../src/modules/settlement/domain/settlement.js';
import { MemoryReauthVerifier, MemorySettlementPaymentSource, MemorySettlementStore, UnavailableTossPayoutGateway } from '../src/modules/settlement/index.js';
import { seedTossSellers } from './settlement-support.js';

const NOW = new Date('2026-11-14T00:00:00.000Z');
const PAYOUT_DATE = '2026-12-01';
const POSTPONED = '2026-12-02';
const PROMOTER_A = randomUUID();
const PROMOTER_B = randomUUID();
const EVENT_A1 = randomUUID();
const EVENT_A2 = randomUUID();
const EVENT_B1 = randomUUID();
const BANK = '004';
const LAST4 = '1234';

/** 이 호출이 처음 만료 전이를 했는지와 실제로 지급을 미룬 판매자를 싣는 새 응답 모양 */
type ExpiryOut = {
  batchId: string;
  status: 'EXPIRED';
  postponedPayoutDate: string;
  promoterIds: readonly string[];
  firstExpiry: boolean;
};

const APPROVED = { approvedAt: new Date('2026-11-01T00:00:00.000Z') as Date | null };
const fact = (amount = 10_000_000): PaymentFact => ({ paymentId: randomUUID(), amount, cancelledAmount: 0, status: 'APPROVED', failureCategory: null, ...APPROVED });

class FakeApprovals implements PayoutApprovalVerifier {
  readonly rows = new Map<string, VerifiedPayoutApproval>();
  async verify(approvalId: string) {
    return this.rows.get(approvalId);
  }
}
const noSuspensions: SaleSuspensionSource = { listSuspended: async () => new Set() };
class RecordingLog implements SettlementApprovalLog {
  approved(): void {}
  rejected(): void {}
}

const store = new MemorySettlementStore();
const payments = new MemorySettlementPaymentSource();
const approvals = new FakeApprovals();
const settlements = new Settlements({
  store,
  payments,
  approvals,
  saleSuspensions: noSuspensions,
  gateways: [new UnavailableTossPayoutGateway()],
  reauth: new MemoryReauthVerifier(),
  clock: { now: () => NOW.getTime(), monotonicMs: () => 0 },
  commissionRateBp: 1000,
  log: new RecordingLog(),
});

beforeEach(async () => {
  store.statements.clear();
  store.sources.clear();
  store.batches.clear();
  store.payouts.clear();
  store.payoutBatchAudits.length = 0;
  store.outbox.length = 0;
  store.accounts.clear();
  payments.rows.clear();
  approvals.rows.clear();
  for (const promoterId of [PROMOTER_A, PROMOTER_B]) {
    await settlements.recordKyc(promoterId, 'VERIFIED');
    await seedTossSellers(store, promoterId);
    await store.savePayoutAccount({ promoterId, bankCode: BANK, accountLast4: LAST4, version: 1, changedAt: NOW, holdUntil: NOW, holderVerified: true });
  }
  payments.set(EVENT_A1, 'TOSS', [fact(10_000_000)], 'STANDARD');
  payments.set(EVENT_A2, 'TOSS', [fact(20_000_000)], 'STANDARD');
  payments.set(EVENT_B1, 'TOSS', [fact(30_000_000)], 'STANDARD');
});

/** 회차 정산서를 확정해 그 지급일 묶음의 재료로 만든다 */
const confirm = async (promoterId: string, eventId: string): Promise<{ statementId: string; payoutAmount: number }> => {
  const s = await settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
  const calculated = (await store.findStatementById(s.statementId))!;
  await store.saveStatement({ ...calculated, status: 'CONFIRMED', payoutDate: PAYOUT_DATE });
  const row = (await store.findStatementById(s.statementId))!;
  return { statementId: row.statementId, payoutAmount: row.payoutAmount };
};

const create = async () => settlements.createPayoutBatch({ pg: 'TOSS', pgStore: 'STANDARD', payoutDate: PAYOUT_DATE, actor: randomUUID() });
const expire = (batchId: string, postponedPayoutDate = POSTPONED): Promise<ExpiryOut> =>
  settlements.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate }) as Promise<ExpiryOut>;
const sortedPromoters = (...ids: string[]): string[] => [...ids].sort();
const heldOf = (statementIds: readonly string[]): SettlementEventValue[] => {
  const ids = new Set(statementIds);
  return store.outbox.filter((e) => e.value.type === 'PAYOUT_HELD' && ids.has(e.value.statementId)).map((e) => e.value);
};

/** 정산서가 하나도 없는 묶음(이미 모두 빠졌거나 지급할 것이 없는 경계) */
const emptyBatch = (): PayoutBatchRecord => ({
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: PAYOUT_DATE,
  totalAmount: 0,
  statementCount: 0,
  approvalId: null,
  portoneBulkPayoutId: null,
  pgBalanceKrw: null,
  pgBalanceSource: null,
  pgBalanceObservedAt: null,
  pgBalanceObservedBy: null,
  pgBalanceLedgerKrw: null,
  status: 'PENDING_APPROVAL',
  submitAttempts: 0,
  nextSubmitAt: null,
  submitDeadlineAt: null,
  lastSubmitError: null,
  dateRetryUsed: false,
  createdAt: NOW,
  updatedAt: NOW,
});

describe('F-06-3 S1b R-T29 ④-4 만료 응답의 판매자 목록', () => {
  test('F-06-3 S1b R-T29 ④-4 만료 응답은 묶인 정산서와 같은 지급일 확정 정산서의 판매자를 중복 없이 정렬해 싣는다', async () => {
    const a1 = await confirm(PROMOTER_A, EVENT_A1);
    const a2 = await confirm(PROMOTER_A, EVENT_A2);
    const batch = await create();
    // create() 뒤에 확정한 같은 지급일 정산서는 묶음에 결속되지 않는다. PENDING 만료의 affected는
    // 묶인 정산서(statements)와 이 미결속 확정 정산서(movable)의 합집합이어야 한다(RV-03).
    const late = await confirm(PROMOTER_B, EVENT_B1);
    expect(await store.listStatementsByBatch(batch.batchId)).toHaveLength(2);
    expect((await store.findStatementById(late.statementId))!.payoutBatchId).toBeNull();

    const out = await expire(batch.batchId);

    expect(out.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(out.firstExpiry).toBe(true);
    expect(out.postponedPayoutDate).toBe(POSTPONED);
    const held = heldOf([a1.statementId, a2.statementId, late.statementId]);
    expect(held.map((e) => e.statementId).sort()).toEqual([a1.statementId, a2.statementId, late.statementId].sort());
    expect(held.find((e) => e.statementId === late.statementId)?.promoterId).toBe(PROMOTER_B);
  });

  test('F-06-3 S1b R-T29 ④-4 PREPARED 묶음은 결속 전 확정 정산서의 판매자를 싣는다', async () => {
    await confirm(PROMOTER_A, EVENT_A1);
    await confirm(PROMOTER_A, EVENT_A2);
    await confirm(PROMOTER_B, EVENT_B1);
    expect(await settlements.prepareTossBatches(PAYOUT_DATE)).toMatchObject({ prepared: 1 });
    const prepared = [...store.batches.values()].find((b) => b.status === 'PREPARED');
    expect(prepared).toBeDefined();

    const out = await expire(prepared!.batchId);

    expect(out.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(out.firstExpiry).toBe(true);
  });

  test('F-06-3 S1b R-T29 ④-4 이미 EXPIRED인 묶음을 다시 불러도 처음 판매자 목록과 날짜를 준다', async () => {
    await confirm(PROMOTER_A, EVENT_A1);
    await confirm(PROMOTER_B, EVENT_B1);
    const batch = await create();

    const first = await expire(batch.batchId, '2026-12-02');
    const second = await expire(batch.batchId, '2026-12-09');

    expect(first.firstExpiry).toBe(true);
    expect(second.firstExpiry).toBe(false);
    expect(first.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(second.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(second.postponedPayoutDate).toBe('2026-12-02');
  });

  test('F-06-3 S1b R-T29 ④-4 판매자 없는 묶음은 빈 목록이다', async () => {
    const batch = emptyBatch();
    store.batches.set(batch.batchId, batch);

    const out = await expire(batch.batchId);

    expect(out.promoterIds).toEqual([]);
    expect(out.firstExpiry).toBe(true);
  });

  test('F-06-3 S1b R-T29 ④-4 정산서 결속을 푼 뒤에도 재호출이 처음 목록을 준다', async () => {
    await confirm(PROMOTER_A, EVENT_A1);
    await confirm(PROMOTER_B, EVENT_B1);
    const batch = await create();

    const first = await expire(batch.batchId, '2026-12-02');
    expect(await store.listStatementsByBatch(batch.batchId)).toEqual([]);

    const second = await expire(batch.batchId, '2026-12-09');

    expect(first.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(second.promoterIds).toEqual(sortedPromoters(PROMOTER_A, PROMOTER_B));
    expect(second.postponedPayoutDate).toBe('2026-12-02');
    expect(second.firstExpiry).toBe(false);
  });

  test('F-06-3 S1b R-T29 ④-4 감사는 한 번, PAYOUT_HELD는 정산서 수만큼이다', async () => {
    const a1 = await confirm(PROMOTER_A, EVENT_A1);
    const a2 = await confirm(PROMOTER_A, EVENT_A2);
    const b1 = await confirm(PROMOTER_B, EVENT_B1);
    const batch = await create();

    await expire(batch.batchId);

    expect(store.payoutBatchAudits.filter((a) => a.batchId === batch.batchId)).toHaveLength(1);
    const held = heldOf([a1.statementId, a2.statementId, b1.statementId]);
    expect(held).toHaveLength(3);
    expect(held.map((e) => Number(e.amount)).sort((x, y) => x - y)).toEqual(
      [a1.payoutAmount, a2.payoutAmount, b1.payoutAmount].sort((x, y) => x - y),
    );
  });
});
