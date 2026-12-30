// 정산서·지급 묶음·KYC 유스케이스(BUILD_ORDER BAT-610 잔여, FR-062, POL-038·039, ADR-0047·0062).
// 정본: docs/features/settlement.md §4(정산서 계산)·§5(지급 실행)·§6(KYC·계좌)·§8(웹훅), 표는 docs/data.md.
// 정산서 상태는 조건부 전이로만 바꾼다(지금 상태가 출발 상태일 때만, 상태·감사·trade.settlements 사건을 한 트랜잭션에, ADR-0368 결정 2).
// 바깥(HTTP·gRPC·정산 일꾼)이 부르는 입구다. 규칙과 쓰기는 책임별 파일에 있고 여기서는 넘기기만 한다. 책임별 클래스는 이 클래스를 다시 부르지 않는다.
import type { AdjustmentRequest, AdjustmentView } from '../domain/adjustment.js';
import { bankBusinessDaysAfter, isBankBusinessDay, nextBankBusinessDay } from '../domain/bank-calendar.js';
import type { ReceivablePage, StatementFilter } from '../domain/ports.js';
import {
  type CompensationSummary,
  type EventRecalculationView,
  type GuaranteeCollectionRecord,
  type KycNotice,
  type KycRecord,
  type KycStatus,
  type PayoutBatchDetail,
  payoutBatchView,
  type PayoutRecord,
  type Pg,
  type PgBalanceReconciliationRecord,
  type PgStore,
  type RecalculationKind,
  type ReceivableActionRecord,
  type ReceivableRecord,
  type SettlementApprovalBriefView,
  type StatementDisputeCaseView,
  type StatementKind,
  type StatementView,
  type TossSellerStatus,
} from '../domain/settlement.js';
import type { TossSellerRegistrationInput } from '../domain/toss-seller.js';
import { EventRecalculations } from './event-recalculation.js';
import { ExcludedPaymentResolution } from './excluded-payment-resolution.js';
import { HeldStatementRelease } from './held-statement-release.js';
import { OpsIntake } from './ops-intake.js';
import { PayoutAccounts, type PayoutRegistrationView } from './payout-accounts.js';
import type { PayoutAgencySyncInput, PayoutAgencySyncResult } from './payout-agencies.js';
import { PayoutBatchApproval } from './payout-batch-approval.js';
import { PayoutBatching } from './payout-batching.js';
import { checkPayoutOverlaps } from './payout-overlap-check.js';
import { PayoutResults } from './payout-results.js';
import { PayoutSubmission } from './payout-submission.js';
import { PortonePayouts } from './portone-payouts.js';
import { ProductRefundsAfterCalculation } from './product-refunds-after-calculation.js';
import { type ReceivableActionInput, Receivables } from './receivables.js';
import { RefundsAfterCalculation } from './refunds-after-calculation.js';
import { ScheduledTossCancellation } from './scheduled-toss-cancellation.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard } from './settlement-problems.js';
import { SettlementQueries } from './settlement-queries.js';
import { StatementAdjustments } from './statement-adjustments.js';
import { StatementCalculation } from './statement-calculation.js';
import { StatementConfirmation } from './statement-confirmation.js';
import { StatementDisputes } from './statement-disputes.js';
import { holidaysOf } from './statement-transitions.js';
import { TossBalanceReconciliation } from './toss-balance-reconciliation.js';
import { TossSellers } from './toss-sellers.js';

export type { SettlementDeps } from './settlement-deps.js';
export type { ReceivableActionInput } from './receivables.js';
export type { PayoutRegistrationView } from './payout-accounts.js';

export class Settlements {
  readonly #opsIntake: OpsIntake;
  readonly #disputes: StatementDisputes;
  readonly #adjustments: StatementAdjustments;
  readonly #calculation: StatementCalculation;
  readonly #confirmation: StatementConfirmation;
  readonly #holds: HeldStatementRelease;
  readonly #receivables: Receivables;
  readonly #cancellation: ScheduledTossCancellation;
  readonly #tossSellers: TossSellers;
  readonly #accounts: PayoutAccounts;
  readonly #batching: PayoutBatching;
  readonly #approval: PayoutBatchApproval;
  readonly #submission: PayoutSubmission;
  readonly #results: PayoutResults;
  readonly #tossReconciliation: TossBalanceReconciliation;
  readonly #queries: SettlementQueries;

  #refundsUseCase: RefundsAfterCalculation | undefined;
  #productRefundsUseCase: ProductRefundsAfterCalculation | undefined;
  #recalcUseCase: EventRecalculations | undefined;
  #excludedUseCase: ExcludedPaymentResolution | undefined;

  constructor(private readonly d: SettlementDeps) {
    const recalculations = () => this.#recalculations();
    this.#opsIntake = new OpsIntake(d);
    this.#disputes = new StatementDisputes(d, this.#opsIntake);
    this.#adjustments = new StatementAdjustments(d);
    this.#calculation = new StatementCalculation(d);
    this.#confirmation = new StatementConfirmation(d, recalculations);
    this.#holds = new HeldStatementRelease(d, this.#confirmation, recalculations);
    this.#receivables = new Receivables(d);
    this.#cancellation = new ScheduledTossCancellation(d);
    this.#tossSellers = new TossSellers(d, this.#cancellation);
    this.#accounts = new PayoutAccounts(d, this.#cancellation);
    this.#batching = new PayoutBatching(d, recalculations);
    this.#approval = new PayoutBatchApproval(d);
    this.#submission = new PayoutSubmission(d);
    this.#results = new PayoutResults(d, this.#tossSellers);
    this.#tossReconciliation = new TossBalanceReconciliation(d);
    this.#queries = new SettlementQueries(d);
  }

  // ---- F-07-8 계산 뒤 환급 미수금·회차 취소 다시 계산·대사 미완 결제 풀림(ADR-0380). 새 파일의 유스케이스에 넘긴다 ----

  #refunds(): RefundsAfterCalculation {
    return (this.#refundsUseCase ??= new RefundsAfterCalculation({
      store: this.d.store,
      payments: this.d.payments,
      clock: this.d.clock,
      eventCommission: this.d.eventCommission,
      commissionRateBp: this.d.commissionRateBp,
      signals: this.d.signals,
    }));
  }

  #recalculations(): EventRecalculations {
    return (this.#recalcUseCase ??= new EventRecalculations({
      store: this.d.store,
      payments: this.d.payments,
      clock: this.d.clock,
      holidays: holidaysOf(this.d),
      refunds: this.#refunds(),
      tossTransport: this.d.tossTransport,
      portone: this.d.portone,
      log: this.d.log,
      eventCommission: this.d.eventCommission,
      commissionRateBp: this.d.commissionRateBp,
      onCancelFailed: (o) => this.d.log?.payoutJobFailed?.({ job: 'settlement_recalculation_cancel_failed', reason: `${o.statementId}:${o.pg}:${o.reason}`, at: this.#now() }),
    }));
  }

  #excluded(): ExcludedPaymentResolution {
    return (this.#excludedUseCase ??= new ExcludedPaymentResolution({ store: this.d.store, payments: this.d.payments, clock: this.d.clock, commissionRateBp: this.d.commissionRateBp }));
  }

  /** 회차 취소·연기 확정 직후 그 회차 정산서의 지급을 막는다(PUT /internal/v1/settlements/event-recalculations/{requestId}, ADR-0380 결정 1·4) */
  async openEventRecalculation(input: { requestId: string; eventId: string; kind: RecalculationKind; confirmedAt: Date }): Promise<EventRecalculationView> {
    return this.#recalculations().open(input);
  }

  /** 일괄 환불이 끝난 뒤 그 회차 정산서를 새 판으로 다시 계산한다(POST …/{requestId}/completion, ADR-0380 결정 3·6·8). 없는 요청은 404 SettlementProblem */
  async completeEventRecalculation(requestId: string, input: { completedAt: Date; partial?: boolean }): Promise<EventRecalculationView> {
    return this.#recalculations().complete(requestId, input);
  }

  /** 정산 일꾼 30분 tick: 결제사 취소가 실패한 정산서를 다시 하고, 완료를 받은 요청은 남은 다시 계산을 마친다 */
  async retryEventRecalculations(limit?: number): Promise<{ retried: number; pending: number }> {
    const out = await this.#recalculations().retry(limit);
    this.d.signals?.recalculationPending?.(out.pending);
    return out;
  }

  /** 정산 일꾼 30분 tick: 계산 뒤(지급 뒤) 환급의 미수금(J-T11, ADR-0197 결정 2) */
  async recordRefundsAfterCalculation(limit?: number): Promise<{ created: number; skipped: number }> {
    return this.#refunds().run(limit);
  }

  /** 정산 일꾼 30분 tick: 상품 정산서를 계산한 뒤의 환급 미수금(J-T48, ADR-0538) */
  async recordProductRefundsAfterCalculation(limit?: number): Promise<{ created: number }> {
    const useCase = (this.#productRefundsUseCase ??= new ProductRefundsAfterCalculation({ store: this.d.store, products: this.d.products, clock: this.d.clock, signals: this.d.signals }));
    return useCase.run(limit);
  }

  /** 정산 일꾼 30분 tick: 대사 불일치로 뺀 결제가 풀리면 조정 제안 CS 건(J-T23 ③, ADR-0380 결정 7) */
  async resolveExcludedPayments(limit?: number): Promise<{ suggested: number; waiting: number }> {
    return this.#excluded().run(limit);
  }

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 포트원 플랫폼 지급대행이 조립되었는가(F-07-7). 꺼지면 정산 일꾼이 포트원 실행·대사를 하지 않는다 */
  portonePayoutEnabled(): boolean {
    return this.d.portone !== undefined && this.d.portoneConfig !== undefined;
  }

  /** 토스 지급대행 전송이 조립됐는가(09시 묶음·미완료 점검의 조건) */
  tossPayoutEnabled(): boolean {
    return this.d.tossTransport !== undefined;
  }

  // ---- F-07-7 포트원 실행·동기화·사후 대사(application/portone-payouts.ts, ADR-0370 결정 7·8) ----

  #portonePayouts(): PortonePayouts {
    return new PortonePayouts(this.d, { applyPayoutFact: (fact) => this.applyPayoutFact(fact) });
  }

  /** 지급일 09:00 KST 실행 건(계획 I-07). 묶음마다 CS PORTONE_PAYOUT_EXECUTION 한 건, 보류 셋·계좌 대조 불일치는 수기 정산건 취소 뒤 HELD */
  async preparePortoneExecution(payoutDate: string): Promise<{ cases: number; held: number; halted: boolean; unread?: true }> {
    return guard(() => this.#portonePayouts().preparePortoneExecution(payoutDate));
  }

  /** 보류·옛 판·다른 묶음의 정산서에 남은 살아 있는 지급 건을 취소하고 한 번 알린다(정산 일꾼 30분마다, ADR-0466 결정 6) */
  async checkPayoutOverlaps(): Promise<{ found: number; cancelled: number }> {
    return checkPayoutOverlaps({
      store: this.d.store,
      clock: this.d.clock,
      tossTransport: this.d.tossTransport,
      portone: this.d.portone,
      onCancelFailed: ({ pg, error }) => this.d.log?.payoutJobFailed?.({ job: 'payout-overlap-cancel', reason: `${pg}:${errorReason(error)}`, at: this.#now() }),
    });
  }

  /** 만들었는지 1시간 [가정] 넘게 모르는 포트원 정산건을 한 번 알린다(정산 일꾼 30분마다, ADR-0466) */
  async checkPortoneUnconfirmed(): Promise<{ unconfirmed: number }> {
    return this.#portonePayouts().checkPortoneUnconfirmed();
  }

  /** 30분 지급 내역 동기화(계획 I-07). 일괄 지급 ID가 적힌 포트원 묶음의 지급 내역을 지급 건에 반영한 수 */
  async syncPortonePayouts(limit?: number): Promise<{ applied: number }> {
    return guard(() => this.#portonePayouts().syncPortonePayouts(limit));
  }

  /** 30분 출금 대사(계획 I-13, J-T20) */
  async reconcilePortoneTransfers(): Promise<{ checked: number; mismatched: number; unlinked: number; missing: number }> {
    return guard(() => this.#portonePayouts().reconcilePortoneTransfers());
  }

  /** 포트원 파트너 계좌 대조(계획 I-14, J-T21). 파트너를 고르지 않으면 전체 */
  async checkPortonePartnerAccounts(input?: { promoterIds?: readonly string[]; settlementDate?: string }): Promise<{ checked: number; mismatched: number; excludedStatements: readonly string[] }> {
    return guard(async () => {
      const r = await this.#portonePayouts().checkPortonePartnerAccounts(input);
      return { checked: r.checked, mismatched: r.mismatched, excludedStatements: r.excludedStatements };
    });
  }

  /** 08:00 KST 뒤 그날 첫 전체 계좌 대조(하루 한 번). 정산 일꾼이 tick마다 부른다. 이미 했거나 08:00 전이면 undefined */
  async runDailyPortonePartnerCheck(): Promise<{ checked: number; mismatched: number } | undefined> {
    return guard(() => this.#portonePayouts().runDailyPartnerCheck());
  }

  /** 포트원 결제분 잔액 대사(계획 I-15 (b)). 같은 달·같은 묶음이면 undefined */
  async reconcilePortoneBalance(input: { kind: 'MONTHLY'; periodMonth: string } | { kind: 'BATCH'; batchId: string }): Promise<PgBalanceReconciliationRecord | undefined> {
    return guard(() => this.#portonePayouts().reconcilePortoneBalance(input));
  }

  /** 대사 멈춤 점검(계획 I-15 (c)). 30분 tick 끝에 부른다 */
  async checkPortoneLedgerStale(): Promise<{ stale: readonly ('WITHDRAWAL' | 'PARTNER_ACCOUNT')[] }> {
    return guard(() => this.#portonePayouts().checkPortoneLedgerStale());
  }

  /** 지급일 15:00 KST 실행 기록 없음 점검(계획 I-15 (d)) */
  async checkPortoneExecutionPending(payoutDate: string): Promise<{ pending: number }> {
    return guard(() => this.#portonePayouts().checkPortoneExecutionPending(payoutDate));
  }

  /** 지급일 계산에 쓰는 기본값. 시험·운영이 같은 함수를 쓴다. */
  payoutDateFor(now: Date): string {
    return bankBusinessDaysAfter(now, 5, holidaysOf(this.d));
  }

  // ---- 정산서 계산(statement-calculation.ts) ----

  async calculateEvent(input: { promoterId: string; eventId: string; pg: Pg; pgStore: PgStore; commissionRateBp?: number; eventEndsAt?: string }): Promise<StatementView> {
    return this.#calculation.calculateEvent(input);
  }

  async calculateProduct(input: { periodStart: string; periodEnd: string; commissionRateBp?: number }): Promise<{ created: number; items: StatementView[] }> {
    return this.#calculation.calculateProduct(input);
  }

  productPeriodFor(at: Date): { periodStart: string; periodEnd: string } | undefined {
    return this.#calculation.productPeriodFor(at);
  }

  async calculateDueEvents(through: string, limit?: number): Promise<{ calculated: number; items: StatementView[] }> {
    return this.#calculation.calculateDueEvents(through, limit);
  }

  // ---- 파트너 이의(statement-disputes.ts) ----

  async dispute(promoterId: string, accountId: string, statementId: string, body: { reasonCode: string; detail?: string | undefined }, idempotencyKey?: string): Promise<{ disputeId: string; statement: StatementView }> {
    return this.#disputes.dispute(promoterId, accountId, statementId, body, idempotencyKey);
  }

  async retryDisputeCases(limit?: number): Promise<{ opened: number; pending: number }> {
    return this.#disputes.retryDisputeCases(limit);
  }

  async dismissDispute(statementId: string, input: { reason: string; actorId: string }): Promise<StatementView> {
    return this.#disputes.dismissDispute(statementId, input);
  }

  /** @deprecated 옛 이의 결과 입력. 내부 경로(…/disputes/{disputeId}/resolution)는 없앴다(ADR-0368 결정 6). */
  async resolveDispute(statementId: string, disputeId: string, result: 'ADJUSTED' | 'DISMISSED', actor: string): Promise<StatementView> {
    return this.#disputes.resolveDispute(statementId, disputeId, result, actor);
  }

  // ---- 수기 조정(statement-adjustments.ts) ----

  async requestAdjustment(statementId: string, req: AdjustmentRequest): Promise<{ adjustment: AdjustmentView; created: boolean }> {
    return this.#adjustments.requestAdjustment(statementId, req);
  }

  async applyAdjustment(approvalId: string): Promise<{ adjustment: AdjustmentView; statement: StatementView }> {
    return this.#adjustments.applyAdjustment(approvalId);
  }

  async voidAdjustment(approvalId: string): Promise<AdjustmentView> {
    return this.#adjustments.voidAdjustment(approvalId);
  }

  async voidStaleAdjustments(): Promise<number> {
    return this.#adjustments.voidStaleAdjustments();
  }

  // ---- 정산서 확정(statement-confirmation.ts) ----

  async confirmDue(statementId: string): Promise<StatementView> {
    return this.#confirmation.confirmDue(statementId);
  }

  async reconfirmStatement(statementId: string, o?: { actor?: string; reason?: string; evidence?: { balanceConfirmed?: boolean; saleResumed?: boolean; accountReconciled?: boolean } }): Promise<StatementView> {
    return this.#confirmation.reconfirmStatement(statementId, o);
  }

  async confirmDueStatements(limit?: number): Promise<{ confirmed: number; items: StatementView[] }> {
    return this.#confirmation.confirmDueStatements(limit);
  }

  // ---- 보류 풀기와 놓친 지급일(held-statement-release.ts) ----

  async releaseResolvedHolds(): Promise<{ released: number }> {
    return guard(() => this.#holds.releaseResolvedHolds());
  }

  async movePastPayoutDates(): Promise<{ moved: number }> {
    return guard(() => this.#holds.movePastPayoutDates());
  }

  /** 그 날짜(KST)가 은행 영업일인지와 다음 은행 영업일. 정산 일꾼이 묶음을 만들 날을 고른다 */
  bankDay(dateKey: string): { isOpen: boolean; next: string } {
    return { isOpen: isBankBusinessDay(dateKey, holidaysOf(this.d)), next: nextBankBusinessDay(dateKey, holidaysOf(this.d)) };
  }

  // ---- 읽기(settlement-queries.ts) ----

  async listEvent(promoterId: string, eventId: string, accountId?: string): ReturnType<SettlementQueries['listEvent']> {
    return this.#queries.listEvent(promoterId, eventId, accountId);
  }

  async compensationSummary(promoterId: string, eventId: string): Promise<CompensationSummary> {
    return this.d.store.compensationSummary(promoterId, eventId);
  }

  async listProduct(promoterId: string, filter: StatementFilter): Promise<{ items: StatementView[]; nextCursor: string | null; awaitingSettlementAmount: number | null }> {
    return this.#queries.listProduct(promoterId, filter);
  }

  async statementApprovalBrief(statementId: string): Promise<SettlementApprovalBriefView> {
    return this.#queries.statementApprovalBrief(statementId);
  }

  async statementDispute(statementId: string): Promise<StatementDisputeCaseView> {
    return this.#queries.statementDispute(statementId);
  }

  async listAll(filter: { kind?: StatementKind | undefined; status?: string | undefined; pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; limit: number }): Promise<StatementView[]> {
    return this.#queries.listAll(filter);
  }

  async listBatches(filter: { pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; status?: readonly string[] | undefined; limit: number }) {
    return this.#queries.listBatches(filter);
  }

  async kycNotice(promoterId: string, aroundDate: string, pgStore?: PgStore): Promise<KycNotice> {
    return this.#queries.kycNotice(promoterId, aroundDate, pgStore);
  }

  async getPayoutBatchDetail(batchId: string): Promise<PayoutBatchDetail> {
    return this.#queries.getPayoutBatchDetail(batchId);
  }

  // ---- 미수금(receivables.ts) ----

  async listReceivables(filter: { promoterId?: string | undefined; pg?: Pg | undefined; status?: readonly ReceivableRecord['status'][] | undefined; cursor?: string | undefined; limit: number }): Promise<ReceivablePage> {
    return this.#receivables.listReceivables(filter);
  }

  async recordReceivable(input: { promoterId: string; pg: Pg | null; cause: ReceivableRecord['cause']; amount: number; eventId?: string | undefined; sourceRef?: string | undefined }): Promise<ReceivableRecord> {
    return this.#receivables.recordReceivable(input);
  }

  async recordCompensationAdvance(input: { compensationId: string; promoterId: string; eventId?: string | undefined; amount: number }): Promise<ReceivableRecord> {
    return this.#receivables.recordCompensationAdvance(input);
  }

  async collectGuarantee(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }): Promise<{ collection: GuaranteeCollectionRecord; receivable: ReceivableRecord }> {
    return this.#receivables.collectGuarantee(receivableId, input);
  }

  async billReceivable(receivableId: string, input: ReceivableActionInput): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivables.billReceivable(receivableId, input);
  }

  async collectReceivable(receivableId: string, input: ReceivableActionInput & { amount: number }): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivables.collectReceivable(receivableId, input);
  }

  async writeOffReceivable(receivableId: string, input: ReceivableActionInput): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivables.writeOffReceivable(receivableId, input);
  }

  // ---- 지급 묶음 만들기(payout-batching.ts) ----

  async createPayoutBatch(input: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }): Promise<ReturnType<typeof payoutBatchView>> {
    return this.#batching.createPayoutBatch(input);
  }

  async prepareTossBatches(payoutDate: string): Promise<{ prepared: number }> {
    return this.#batching.prepareTossBatches(payoutDate);
  }

  async runTossBatchPreparation(payoutDate: string): Promise<{ prepared: number; failedStores: PgStore[] }> {
    return this.#batching.runTossBatchPreparation(payoutDate);
  }

  // ---- 지급 묶음 승인·풀기·만료(payout-batch-approval.ts) ----

  async releasePayoutBatch(batchId: string): Promise<{ released: true }> {
    return this.#approval.releasePayoutBatch(batchId);
  }

  async approveBatch(batchId: string, approvalId: string, expectedPayeeDigest?: string): Promise<ReturnType<typeof payoutBatchView>> {
    return this.#approval.approveBatch(batchId, approvalId, expectedPayeeDigest);
  }

  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: string[]; firstExpiry: boolean }> {
    return this.#approval.expireBatch(batchId, input);
  }

  // ---- 지급 보내기(payout-submission.ts) ----

  async recordPortoneExecution(batchId: string, bulkPayoutId: string): Promise<ReturnType<typeof payoutBatchView>> {
    return this.#submission.recordPortoneExecution(batchId, bulkPayoutId);
  }

  async executeBatch(batchId: string): Promise<ReturnType<typeof payoutBatchView>> {
    return this.#submission.executeBatch(batchId);
  }

  async submitDueBatches(limit?: number): Promise<{ submitted: number; postponed: number }> {
    return this.#submission.submitDueBatches(limit);
  }

  // ---- 지급 결과(payout-results.ts) ----

  async applyPayoutFact(fact: { pgPayoutId: string; status: PayoutRecord['status']; errorCode?: string; observedAt: Date }): Promise<{ applied: boolean }> {
    return this.#results.applyPayoutFact(fact);
  }

  async retryPayout(payoutId: string, input: { actorId: string; amount?: number; pgStore?: PgStore }): Promise<PayoutRecord> {
    return this.#results.retryPayout(payoutId, input);
  }

  async checkOverduePayouts(limit?: number): Promise<{ checked: number; delayed: number }> {
    return this.#results.checkOverduePayouts(limit);
  }

  // ---- 토스 예약지급 취소(scheduled-toss-cancellation.ts) ----

  async cancelScheduledTossPayouts(input: {
    promoterId: string;
    pgStore?: PgStore;
    /** RECALCULATION: 회차 취소·연기 다시 계산(F-07-8, T10의 보류 사유도 RECALCULATION) */
    reason: 'KYC' | 'ACCOUNT_CHANGE' | 'RECALCULATION';
    payoutDateThrough?: string;
    /** 주면 그 정산서만(F-07-8) */
    statementIds?: readonly string[];
  }): Promise<{ cancelled: number; waiting: number }> {
    return this.#cancellation.cancelScheduledTossPayouts(input);
  }

  async retryAccountChangeCancellations(limit?: number): Promise<{ promoters: number; cancelled: number }> {
    return this.#cancellation.retryAccountChangeCancellations(limit);
  }

  // ---- 토스 셀러(toss-sellers.ts) ----

  async registerTossSellers(input: TossSellerRegistrationInput): Promise<{ bankCode: string; accountLast4: string; sellers: { pgStore: PgStore; status: TossSellerStatus }[] }> {
    return this.#tossSellers.registerTossSellers(input);
  }

  async applyTossSellerFact(fact: { pgStore: PgStore; tossSellerId: string; status: TossSellerStatus; checkedAt: Date }): Promise<void> {
    return this.#tossSellers.applyTossSellerFact(fact);
  }

  // ---- 정산 계좌·판매자 확인(payout-accounts.ts) ----

  async putPayoutAccount(promoterId: string, sessionId: string, body: { bankCode: string; accountNumber: string; holderName: string }, ifMatch: string | undefined, reauthToken: string | undefined): Promise<{ bankCode: string; payoutAccountLast4: string; holderVerified: boolean; holdUntil: string; agencySyncPending: boolean; version: number }> {
    return this.#accounts.putPayoutAccount(promoterId, sessionId, body, ifMatch, reauthToken);
  }

  async getPayoutAccount(promoterId: string): Promise<{ bankCode: string | null; payoutAccountLast4: string | null; holderVerified: boolean; holdUntil: string | null; agencySyncPending: boolean; version: number }> {
    return this.#accounts.getPayoutAccount(promoterId);
  }

  async registerPayoutAgencies(input: Omit<PayoutAgencySyncInput, 'mode'>): Promise<{ bankCode: string; accountLast4: string; holderChecked: boolean; agencies: PayoutAgencySyncResult['agencies'] }> {
    return this.#accounts.registerPayoutAgencies(input);
  }

  async getPayoutRegistration(promoterId: string): Promise<PayoutRegistrationView> {
    return this.#accounts.getPayoutRegistration(promoterId);
  }

  async verifySeller(promoterId: string, input: { legalName: string; representative: string; verifiedAt: Date }): Promise<{ status: 'VERIFIED' }> {
    return this.#accounts.verifySeller(promoterId, input);
  }

  async recordKyc(promoterId: string, status: KycStatus, o?: {
    businessVerified?: boolean;
    representativeVerified?: boolean;
    legalName?: string;
    representative?: string;
    source?: string;
    tossSellerId?: string;
    tossSellerStatus?: TossSellerStatus;
  }): Promise<KycRecord> {
    return this.#accounts.recordKyc(promoterId, status, o);
  }

  // ---- 토스 잔액 대사(toss-balance-reconciliation.ts) ----

  tossReconciliationEnabled(): boolean {
    return this.#tossReconciliation.tossReconciliationEnabled();
  }

  async reconcileTossBalance(input: { pgStore: PgStore; kind: 'MONTHLY'; periodMonth: string } | { pgStore: PgStore; kind: 'BATCH'; batchId: string }): Promise<PgBalanceReconciliationRecord | undefined> {
    return this.#tossReconciliation.reconcileTossBalance(input);
  }

  async reconcileRecentBatches(limit?: number): Promise<number> {
    return this.#tossReconciliation.reconcileRecentBatches(limit);
  }

  // ---- ops-svc에 보내기(ops-intake.ts) ----

  async retryPayoutCases(limit?: number): Promise<{ sent: number; pending: number }> {
    return this.#opsIntake.retryPayoutCases(limit);
  }

  async retryPayoutAccountAudits(limit?: number): Promise<{ sent: number; pending: number }> {
    return this.#opsIntake.retryPayoutAccountAudits(limit);
  }

  async retrySettlementAlerts(limit?: number): Promise<{ sent: number; pending: number }> {
    return this.#opsIntake.retrySettlementAlerts(limit);
  }
}
