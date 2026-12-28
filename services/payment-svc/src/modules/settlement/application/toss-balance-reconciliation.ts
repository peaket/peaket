// 토스 결제사 잔액 대사(settlement §5.5, ADR-0369 결정 11). 포트원 잔액 대사는 portone-payouts.ts에 있다.
import { uuidv7 } from '@peaket/platform';
import { DEFAULT_TOSS_PAYOUT_TERMS, ledgerBalance } from '../domain/payout-adapters.js';
import { kstMonthOf, payoutUsageFee, pgBalanceSeverity } from '../domain/pg-balance-reconciliation.js';
import { type PgBalanceReconciliationRecord, type PgStore, SettlementProblem } from '../domain/settlement.js';
import { caseOf } from './case-request.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard } from './settlement-problems.js';

/** 한 번에 대사하는 지급 묶음 수 */
const RECONCILE_LIMIT = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
const RECON_BATCH_WINDOW_MS = DAY_MS;

export type TossBalanceReconciliationDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'tossTransport' | 'signals' | 'tossTerms' | 'pgLedger'>;

export class TossBalanceReconciliation {
  constructor(private readonly d: TossBalanceReconciliationDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 결제사 잔액 대사를 할 수 있는가(전송·장부 원천) */
  tossReconciliationEnabled(): boolean {
    return this.d.tossTransport !== undefined && this.d.pgLedger !== undefined;
  }

  /**
   * 토스 결제 상점의 결제사 잔액 대사(ADR-0369 결정 11, settlement §5.5). 있어야 할 잔액(장부)과 보이는 잔액(지급 가능 + 정산 대기)의 차이를 적고,
   * 차이가 0이 아니면 같은 트랜잭션에 CS PG_BALANCE_MISMATCH(대상 TOSS:{상점}, 사건 키 = 대사 행 ID)를 쓴다. 같은 달·같은 묶음이면 undefined.
   * 지급대행 키가 없는 상점은 볼 잔액이 없으므로 견주지 않는다(undefined)
   */
  async reconcileTossBalance(input: { pgStore: PgStore; kind: 'MONTHLY'; periodMonth: string } | { pgStore: PgStore; kind: 'BATCH'; batchId: string }): Promise<PgBalanceReconciliationRecord | undefined> {
    return guard(async () => {
      const transport = this.d.tossTransport;
      const ledgerSource = this.d.pgLedger;
      if (!transport || !ledgerSource) throw new SettlementProblem('payout-gateway-unavailable', 503, '지급대행을 아직 시작할 수 없습니다');
      if (transport.configured?.(input.pgStore) === false) return undefined;
      const terms = this.d.tossTerms ?? DEFAULT_TOSS_PAYOUT_TERMS;
      const now = this.#now();
      const ledger = await ledgerSource.ledger({ pg: 'TOSS', pgStore: input.pgStore, cutoffAt: now });
      const prev = await this.d.store.lastPgBalanceReconciliation('TOSS', input.pgStore);
      // 정산 조회 수수료는 지난 대사 뒤 기간만 읽어 앞 누적에 더하고(첫 대사는 그 상점 첫 결제일부터), 이용료는 첫 지급 달부터 달마다 다시 센다
      const prevSettlementFees = prev ? prev.pgFeeAmount - payoutUsageFee(ledger.payoutCountByMonth, kstMonthOf(prev.cutoffAt), terms) : 0;
      const from = prev ? prev.cutoffAt : (ledger.firstPaymentAt ?? now);
      const newFees = await transport.listSettlementFees(input.pgStore, from, now);
      const pgFeeAmount = prevSettlementFees + newFees + payoutUsageFee(ledger.payoutCountByMonth, kstMonthOf(now), terms);
      const expectedAmount = ledgerBalance({ approvedAmount: ledger.approvedAmount, refundedAmount: ledger.refundedAmount, pgFees: pgFeeAmount, paidOut: ledger.paidOutAmount, peaketWithdrawn: 0 });
      const balance = await transport.balance(input.pgStore);
      const observedAmount = balance.availableAmount + balance.pendingAmount;
      const diffAmount = observedAmount - expectedAmount;
      const record: PgBalanceReconciliationRecord = {
        reconciliationId: uuidv7(this.d.clock),
        pg: 'TOSS',
        pgStore: input.pgStore,
        kind: input.kind,
        periodMonth: input.kind === 'MONTHLY' ? input.periodMonth : null,
        batchId: input.kind === 'BATCH' ? input.batchId : null,
        cutoffAt: now,
        approvedAmount: ledger.approvedAmount,
        refundedAmount: ledger.refundedAmount,
        pgFeeAmount,
        paidOutAmount: ledger.paidOutAmount,
        peaketWithdrawnAmount: 0,
        expectedAmount,
        observedAmount,
        diffAmount,
        severity: pgBalanceSeverity(diffAmount),
        createdAt: now,
      };
      const caseRequest = diffAmount !== 0 ? caseOf('PG_BALANCE_MISMATCH', `TOSS:${input.pgStore}`, record.reconciliationId, now) : undefined;
      if (!(await this.d.store.insertPgBalanceReconciliation(record, caseRequest))) return undefined;
      this.d.signals?.pgBalanceDiff('TOSS', input.pgStore, diffAmount);
      return record;
    });
  }

  /** 대사 행이 없는, 만든 지 24시간 [가정] 안의 토스 묶음마다 BATCH 잔액 대사(정산 일꾼 30분마다). 대사가 묶음을 멈추지 않는다 */
  async reconcileRecentBatches(limit = RECONCILE_LIMIT): Promise<number> {
    if (!this.tossReconciliationEnabled()) return 0;
    const now = this.#now();
    let done = 0;
    for (const b of await this.d.store.listBatchesAwaitingReconciliation(new Date(now.getTime() - RECON_BATCH_WINDOW_MS), limit)) {
      try {
        if (await this.reconcileTossBalance({ pgStore: b.pgStore, kind: 'BATCH', batchId: b.batchId })) done += 1;
      } catch (e) {
        this.d.log?.payoutJobFailed?.({ job: 'pg-balance-batch', batchId: b.batchId, pgStore: b.pgStore, reason: errorReason(e), at: now });
      }
    }
    return done;
  }
}
