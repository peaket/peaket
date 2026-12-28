// 수기 조정: 등록·적용·닫기(settlement §4.3, ADR-0368 결정 7·8·9). 승인 ID를 믿지 않고 ops 승인 기록과 대조한 뒤에만 적용한다.
import { uuidv7 } from '@peaket/platform';
import {
  ADJUSTMENT_PENDING_TTL_MS,
  type AdjustmentRecord,
  type AdjustmentRequest,
  type AdjustmentView,
  adjustmentView,
  assertAdjustable,
  isDisputeAdjustmentCode,
  sameAdjustmentRequest,
  validateAdjustment,
} from '../domain/adjustment.js';
import { addBusinessDays as addKstBusinessDays } from '../domain/business-calendar.js';
import type { VerifiedAdjustmentApproval } from '../domain/ports.js';
import {
  type DisputeRecord,
  payoutAmountOf,
  RENOTIFY_WINDOW_BUSINESS_DAYS,
  SettlementProblem,
  statementNotifiedEvent,
  type StatementRecord,
  type StatementView,
  statementView,
} from '../domain/settlement.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard, notFound, stateConflict } from './settlement-problems.js';
import { SETTLEMENT_ID, holidaysOf, statementAudit } from './statement-transitions.js';


/** 오래된 조정 닫기의 한 번 상한 [가정] */
const STALE_ADJUSTMENT_LIMIT = 100;

/** 조정 적용 때 ops 승인 기록과 조정 행 대조(ADR-0368 결정 8). 어긋나면 409이고 아무것도 바꾸지 않는다 */
const adjustmentFactsOf = (f: VerifiedAdjustmentApproval, a: AdjustmentRecord): void => {
  const mismatch = (type: string, title: string) => new SettlementProblem(type, 409, title);
  if (f.kind !== 'SETTLEMENT_ADJUSTMENT' || f.approvalId !== a.approvalId) throw mismatch('settlement-adjustment-approval-kind-mismatch', '수기 조정 승인 업무가 아닙니다');
  if (f.targetRef !== a.statementId) throw mismatch('settlement-adjustment-approval-target-mismatch', '다른 정산서의 승인 업무입니다');
  if (f.amount !== a.amount) throw mismatch('settlement-adjustment-approval-amount-mismatch', '승인한 조정 금액과 조정 행이 다릅니다');
  if (f.reasonCode !== a.reasonCode) throw mismatch('settlement-adjustment-approval-reason-mismatch', '승인한 사유 코드와 조정 행이 다릅니다');
  if (f.requestedBy !== a.requestedBy) throw mismatch('settlement-adjustment-approval-requester-mismatch', '승인 업무의 요청자와 조정 행의 요청자가 다릅니다');
  if (f.status !== 'APPROVED' && f.status !== 'EXECUTING') throw mismatch('settlement-adjustment-approval-not-approved', '승인되지 않은 조정입니다');
  if (f.requiredApprovals !== 2) throw mismatch('settlement-adjustment-approval-quorum', '2인 승인이 아닙니다');
  const approvers = f.approvals.filter((id) => typeof id === 'string' && id !== '');
  if (approvers.length === 0 || approvers.includes(f.requestedBy)) throw mismatch('settlement-adjustment-approval-quorum', '요청자와 다른 승인자가 없습니다');
  if (f.approvedAt === null || Number.isNaN(Date.parse(f.approvedAt))) throw mismatch('settlement-adjustment-approval-quorum', '승인 시각이 없습니다');
};

/** 조정과 이의의 짝이 맞는가. 이의 인정 조정은 그 이의가 열린 이의 중 정산서에만, 이의 없는 조정은 이의 중이 아닌 정산서에만 적용한다. 아무것도 쓰지 않는다 */
const assertAdjustmentDispute = (a: AdjustmentRecord, s: StatementRecord, dispute: DisputeRecord | undefined): void => {
  if (a.disputeId !== null && (s.status !== 'DISPUTED' || !dispute || dispute.result !== null)) throw new SettlementProblem('settlement-adjustment-dispute-not-open', 409, '그 이의가 이미 닫혔거나 정산서가 이의 중이 아닙니다');
  // §4.3 '검사', J-T36 ②, 리뷰 RV-07
  if (a.disputeId === null && s.status === 'DISPUTED') throw new SettlementProblem('settlement-adjustment-not-allowed', 409, '이의 중인 정산서에는 이의 없는 조정을 적용하지 않습니다');
};

export type StatementAdjustmentsDeps = Pick<SettlementDeps, 'store' | 'clock' | 'adjustmentApprovals' | 'holidays'>;

export class StatementAdjustments {
  constructor(private readonly d: StatementAdjustmentsDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  // ---- 수기 조정(settlement §4.3, ADR-0368 결정 7·8·9) ----

  /**
   * 조정 행 등록(ops-svc가 승인 업무 ID를 먼저 정해 부른다). 검사는 이쪽이 한다. 같은 승인 ID 재요청은 처음 행이고(내용이 다르면 409),
   * 그 정산서에 적용 전 조정이 있으면 409 settlement-adjustment-pending이다.
   */
  async requestAdjustment(statementId: string, req: AdjustmentRequest): Promise<{ adjustment: AdjustmentView; created: boolean }> {
    return guard(async () => {
      if (!SETTLEMENT_ID.test(req.approvalId)) throw new SettlementProblem('invalid-body', 400, '승인 업무 ID가 맞지 않습니다');
      if (!SETTLEMENT_ID.test(req.requestedBy)) throw new SettlementProblem('invalid-body', 400, '요청자가 맞지 않습니다');
      const existing = await this.d.store.findAdjustmentByApproval(req.approvalId);
      if (existing) {
        if (!sameAdjustmentRequest(existing, statementId, req)) throw new SettlementProblem('settlement-adjustment-approval-reused', 409, '이 승인 업무 ID는 다른 조정에 이미 썼습니다');
        return { adjustment: adjustmentView(existing), created: false };
      }
      const s = await this.d.store.findStatementById(statementId);
      if (!s) throw notFound();
      const disputes = await this.d.store.listDisputes(statementId);
      validateAdjustment(req, s, disputes);
      const record: AdjustmentRecord = {
        adjustmentId: uuidv7(this.d.clock),
        statementId,
        approvalId: req.approvalId,
        reasonCode: req.reasonCode,
        disputeId: req.disputeId ?? null,
        amount: req.amount,
        evidenceNote: req.evidenceNote?.trim() ? req.evidenceNote : null,
        status: 'PENDING',
        requestedBy: req.requestedBy,
        requestedAt: this.#now(),
        appliedAt: null,
      };
      const out = await this.d.store.insertAdjustment(record);
      if (out === 'pending') throw new SettlementProblem('settlement-adjustment-pending', 409, '적용 전 조정이 이미 있습니다');
      if (!out.created && !sameAdjustmentRequest(out.record, statementId, req)) throw new SettlementProblem('settlement-adjustment-approval-reused', 409, '이 승인 업무 ID는 다른 조정에 이미 썼습니다');
      return { adjustment: adjustmentView(out.record), created: out.created };
    });
  }

  /**
   * 승인된 조정 적용(T4 이의 인정·T18 이의 없는 조정). 승인 ID를 믿지 않고 ops 승인 기록과 대조한 뒤(ADR-0368 결정 8),
   * 한 트랜잭션에 조정 행 APPLIED·조정 합계·지급액(계산 칸 그대로)·이의 ADJUSTED(인정이면)·NOTIFIED(적용 시각 + 1영업일)·감사·STATEMENT_NOTIFIED를 쓴다.
   * 같은 승인 ID를 다시 부르면 ops를 다시 부르지 않고 처음 결과를 준다.
   */
  async applyAdjustment(approvalId: string): Promise<{ adjustment: AdjustmentView; statement: StatementView }> {
    return guard(async () => {
      if (!SETTLEMENT_ID.test(approvalId)) throw notFound();
      const a = await this.d.store.findAdjustmentByApproval(approvalId);
      if (!a) throw notFound();
      const s = await this.d.store.findStatementById(a.statementId);
      if (!s) throw notFound();
      if (a.status === 'APPLIED') return { adjustment: adjustmentView(a), statement: statementView(s) };
      if (a.status === 'VOID') throw new SettlementProblem('settlement-adjustment-void', 409, '반려·만료된 조정입니다');
      assertAdjustable(s.status, s.payoutBatchId);
      const dispute = a.disputeId !== null ? (await this.d.store.listDisputes(s.statementId)).find((d) => d.disputeId === a.disputeId) : undefined;
      assertAdjustmentDispute(a, s, dispute);
      const facts = await this.#verifiedAdjustmentApproval(approvalId, a);
      const approver = facts.approvals[0];
      const now = this.#now();
      const current = s.adjustmentAmount ?? 0;
      const adjustmentAmount = current + a.amount;
      // 지급액 식 하나(RV-02): 계산 칸 그대로 + 바뀐 조정 합계
      const payoutAmount = payoutAmountOf({ ...s, adjustmentAmount });
      // 우리가 금액을 고친 탓에 이의를 낼 시간이 줄지 않게, 처음 기한과 새 기한 가운데 늦은 쪽을 쓴다(§4.3 '적용', J-T36 ⑤)
      const renewed = addKstBusinessDays(now, RENOTIFY_WINDOW_BUSINESS_DAYS, holidaysOf(this.d));
      const disputeDueAt = s.disputeDueAt && s.disputeDueAt.getTime() > renewed.getTime() ? s.disputeDueAt : renewed;
      const audit = statementAudit(this.d.clock, s.statementId, s.status, 'NOTIFIED', `adjustment-applied-${a.reasonCode.toLowerCase()}`, approver ?? 'system', now);
      const next: StatementRecord = { ...s, status: 'NOTIFIED', holdReason: null, adjustmentAmount, payoutAmount, disputeDueAt, updatedAt: now };
      const ok = await this.d.store.transitionStatement({
        statementId: s.statementId,
        // 이의 인정은 DISPUTED에서만(T4), 이의 없는 조정은 NOTIFIED·CONFIRMED에서(T18). 지급 묶음 등 다른 전이가 먼저 썼으면 409
        from: isDisputeAdjustmentCode(a.reasonCode) ? ['DISPUTED'] : ['NOTIFIED', 'CONFIRMED'],
        to: 'NOTIFIED',
        set: { holdReason: null, adjustmentAmount, payoutAmount, disputeDueAt },
        expect: { adjustmentAmount: current, offsetAmount: s.offsetAmount, unbatched: true },
        updatedAt: now,
        audits: [audit],
        events: [statementNotifiedEvent(next, 'REVISED', now, audit.auditId)],
        applyAdjustment: { approvalId, appliedAt: now },
        ...(a.disputeId !== null ? { resolveDispute: { disputeId: a.disputeId, result: 'ADJUSTED' as const, resolvedBy: approver !== undefined && SETTLEMENT_ID.test(approver) ? approver : null, resolutionNote: null, resolvedAt: now } } : {}),
      });
      if (!ok) {
        // 다른 요청이 같은 승인 ID를 먼저 적용했으면 그 결과를 준다
        const raced = await this.d.store.findAdjustmentByApproval(approvalId);
        const latest = await this.d.store.findStatementById(s.statementId);
        if (raced?.status === 'APPLIED' && latest) return { adjustment: adjustmentView(raced), statement: statementView(latest) };
        throw stateConflict();
      }
      return { adjustment: adjustmentView({ ...a, status: 'APPLIED', appliedAt: now }), statement: statementView(next) };
    });
  }

  /** ops 승인 기록을 읽어 조정 행과 대조한 값. 확인하지 못하면 503, 없거나 어긋나면 409다 */
  async #verifiedAdjustmentApproval(approvalId: string, a: AdjustmentRecord): Promise<VerifiedAdjustmentApproval> {
    if (!this.d.adjustmentApprovals) throw new SettlementProblem('dependency-unavailable', 503, '조정 승인 기록을 확인할 수 없습니다');
    let facts: VerifiedAdjustmentApproval | undefined;
    try {
      facts = await this.d.adjustmentApprovals.verify(approvalId);
    } catch (e) {
      // 확인기가 SettlementProblem 밖의 오류를 던져도 돈 경로는 503으로 닫는다(지급 묶음 승인과 같다)
      throw e instanceof SettlementProblem ? e : new SettlementProblem('dependency-unavailable', 503, '조정 승인 기록을 확인하지 못했습니다');
    }
    if (!facts) throw new SettlementProblem('settlement-adjustment-approval-missing', 409, 'ops-svc에서 승인 업무를 찾지 못했습니다');
    adjustmentFactsOf(facts, a);
    return facts;
  }

  /** 반려된 조정(ops 승인 업무 REJECTED)을 VOID로 닫는다. 이의는 열린 채 남는다. 이미 적용했으면 409 */
  async voidAdjustment(approvalId: string): Promise<AdjustmentView> {
    return guard(async () => {
      if (!SETTLEMENT_ID.test(approvalId)) throw notFound();
      const a = await this.d.store.findAdjustmentByApproval(approvalId);
      if (!a) throw notFound();
      if (a.status === 'VOID') return adjustmentView(a);
      if (a.status === 'APPLIED') throw new SettlementProblem('settlement-adjustment-applied', 409, '이미 적용한 조정입니다');
      if (!(await this.d.store.voidAdjustment(approvalId, this.#now()))) {
        const latest = await this.d.store.findAdjustmentByApproval(approvalId);
        if (latest?.status === 'VOID') return adjustmentView(latest);
        throw new SettlementProblem('settlement-adjustment-applied', 409, '이미 적용한 조정입니다');
      }
      return adjustmentView({ ...a, status: 'VOID' });
    });
  }

  /** 승인 업무가 생기지 않아 남은 PENDING 조정을 7일 [가정] 뒤 VOID로 닫는다(정산 일꾼) */
  async voidStaleAdjustments(): Promise<number> {
    return this.d.store.voidStalePendingAdjustments(new Date(this.d.clock.now() - ADJUSTMENT_PENDING_TTL_MS), STALE_ADJUSTMENT_LIMIT);
  }
}
