// 지급 묶음의 승인·반려(풀기)·15시 만료(settlement §5.1, F-06-3, CONS-V02, ADR-0466 결정 3). 보내기는 payout-submission.ts에 있다.
import { uuidv7 } from '@peaket/platform';
import { isUnansweredPayout } from '../domain/payout-liveness.js';
import type { VerifiedPayoutApproval } from '../domain/ports.js';
import { type PayoutBatchAuditRecord, type PayoutBatchRecord, payoutBatchView, payoutEvent, type PayoutRecord, SettlementProblem } from '../domain/settlement.js';
import { assertPayeeDigest } from './payout-batch-rules.js';
import { closePortoneTransfer, mayStillArrive } from './portone-transfer-closing.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard, notFound } from './settlement-problems.js';

/** 지급 승인 기록과 배치가 어긋날 때의 409. 제목에 어긋난 칸을 적어 운영자가 바로 고치게 한다. */
const approvalMismatch = (type: string, title: string) => new SettlementProblem(type, 409, title);
const APPROVAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const approvalFactsOf = (a: VerifiedPayoutApproval, b: PayoutBatchRecord): void => {
  if (a.kind !== 'PAYOUT_BATCH') throw approvalMismatch('payout-approval-kind-mismatch', '지급 묶음 승인 업무가 아닙니다');
  if (a.batchId !== b.batchId || a.targetRef !== b.batchId) throw approvalMismatch('payout-approval-target-mismatch', '다른 지급 묶음의 승인 업무입니다');
  if (a.pg !== b.pg || a.pgStore !== b.pgStore || a.payoutDate !== b.payoutDate) throw approvalMismatch('payout-approval-terms-mismatch', '승인한 결제사·상점·지급일과 다릅니다');
  if (a.currency !== 'KRW') throw approvalMismatch('payout-approval-currency-mismatch', '승인한 통화가 KRW가 아닙니다');
  if (a.amount !== b.totalAmount) throw approvalMismatch('payout-approval-amount-mismatch', '승인한 지급 금액과 묶음 합계가 다릅니다');
  if (a.statementCount !== b.statementCount) throw approvalMismatch('payout-approval-count-mismatch', '승인한 정산서 건수와 묶음 건수가 다릅니다');
  if (a.status !== 'EXECUTING' && a.status !== 'APPROVED') throw approvalMismatch('payout-approval-not-approved', '승인 대기·반려·이미 쓴 승인 업무입니다');
  if (a.requiredApprovals !== 2) throw approvalMismatch('payout-approval-quorum', '2인 승인이 아닙니다');
  const approvers = a.approvals.filter((id) => typeof id === 'string' && id !== '');
  const distinct = new Set([a.requestedBy, ...approvers]);
  if (approvers.length === 0 || approvers.includes(a.requestedBy) || distinct.size < 2) throw approvalMismatch('payout-approval-quorum', '요청자와 다른 승인자가 없습니다');
  if (a.approvedAt === null || Number.isNaN(Date.parse(a.approvedAt))) throw approvalMismatch('payout-approval-quorum', '승인 시각이 없습니다');
};
const batchCurrency = 'KRW';

export type PayoutBatchApprovalDeps = Pick<SettlementDeps, 'store' | 'approvals' | 'clock' | 'log' | 'portone'>;

export class PayoutBatchApproval {
  constructor(private readonly d: PayoutBatchApprovalDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 반려·취소된 배치를 푼다. 정산서는 다시 CONFIRMED가 되어 같은 지급일의 새 배치에 들어간다(CONS-V02). */
  async releasePayoutBatch(batchId: string): Promise<{ released: true }> {
    return guard(async () => {
      const b = await this.d.store.findPayoutBatch(batchId);
      if (!b) throw notFound();
      if (b.status !== 'PENDING_APPROVAL' && b.status !== 'APPROVED') throw new SettlementProblem('payout-batch-not-releasable', 409, '승인 대기·승인된 지급 묶음만 풀 수 있습니다');
      const payouts = await this.d.store.listPayouts(batchId);
      const closed = payouts.length === 0 || (await this.#closeUnansweredPortone(b, payouts));
      if (!closed || !(await this.d.store.releasePayoutBatch(batchId, payouts))) throw new SettlementProblem('payout-batch-not-releasable', 409, '지급 건이 있는 묶음은 풀 수 없습니다');
      return { released: true as const };
    });
  }

  /**
   * 포트원 묶음의 보내는 중인 지급 건이 모두 정산건을 남기지 않은 것을 확인한다(ADR-0466 결정 3). 하나라도 접수됐거나 아직 닿을 수 있거나 답을 모르면 false다.
   * 토스는 조회로 '없음'을 알 수 없어 시간이 지나도 풀지 않는다
   */
  async #closeUnansweredPortone(b: PayoutBatchRecord, payouts: readonly PayoutRecord[]): Promise<boolean> {
    const portone = this.d.portone;
    if (b.pg !== 'PORTONE' || !portone || !payouts.every(isUnansweredPayout)) return false;
    const now = this.#now();
    // 한 건이라도 아직 이르면 다른 정산건을 먼저 취소하지 않는다
    if (payouts.some((p) => mayStillArrive(p, now.getTime()))) return false;
    const onFailed = (e: unknown) => this.d.log?.payoutJobFailed?.({ job: 'portone-transfer-close', batchId: b.batchId, reason: errorReason(e), at: now });
    for (const p of payouts) {
      if ((await closePortoneTransfer({ portone, onFailed }, { statementId: p.statementId, intents: [p] }, now.getTime())) === 'UNKNOWN') return false;
    }
    return true;
  }

  async approveBatch(batchId: string, approvalId: string, expectedPayeeDigest?: string): Promise<ReturnType<typeof payoutBatchView>> {
    return guard(async () => {
      if (typeof approvalId !== 'string' || approvalId.trim() === '') throw new SettlementProblem('invalid-query', 422, '승인 업무 ID가 필요합니다');
      const id = approvalId.trim();
      if (!APPROVAL_ID.test(id)) throw new SettlementProblem('invalid-query', 422, '승인 업무 ID가 올바르지 않습니다');
      const b = await this.d.store.findPayoutBatch(batchId);
      if (!b) throw notFound();
      // 실행 실패 뒤 같은 승인 업무로 다시 승인하면 승인은 한 번만 반영하고 실행만 다시 한다.
      // 같은 승인 ID의 멱등 재요청은 ops를 다시 부르지 않고 처음 결과를 그대로 돌려준다.
      if (b.approvalId === id && (b.status === 'APPROVED' || b.status === 'SUBMITTED' || b.status === 'COMPLETED')) return payoutBatchView(b);
      if (b.status !== 'PENDING_APPROVAL') throw new SettlementProblem('payout-batch-not-approved', 409, '승인 대기 중인 지급 묶음이 아닙니다');
      if (b.approvalId !== null) throw new SettlementProblem('payout-approval-reused', 409, '이미 다른 승인으로 처리된 지급 묶음입니다');
      const now = new Date(this.d.clock.now());
      let facts: VerifiedPayoutApproval | undefined;
      try {
        facts = await this.d.approvals.verify(id);
        if (!facts) throw new SettlementProblem('payout-approval-missing', 409, 'ops-svc에서 승인 업무를 찾지 못했습니다');
        approvalFactsOf(facts, b);
        // 지급 대상 지문을 승인 직전에 다시 본다(F-06-3, settlement §5.1). 다르면 거절 감사를 남기고 아무것도 바꾸지 않는다.
        await assertPayeeDigest(this.d.store, b, expectedPayeeDigest);
      } catch (e) {
        // 확인기가 SettlementProblem 밖의 오류(프로그램 결함·다른 구현)를 던져도 돈 경로는 503으로 닫는다.
        // ops가 5xx·시간 초과일 때와 같은 결과이고, payout_batch 상태는 바꾸지 않는다.
        const problem = e instanceof SettlementProblem ? e : new SettlementProblem('dependency-unavailable', 503, '승인 기록을 확인하지 못했습니다');
        await this.#auditRejected(b, id, problem.type, facts, now);
        throw problem;
      }
      if (!facts) throw new SettlementProblem('payout-approval-missing', 409, 'ops-svc에서 승인 업무를 찾지 못했습니다');
      const next: PayoutBatchRecord = { ...b, status: 'APPROVED', approvalId: id, updatedAt: now };
      const audit: PayoutBatchAuditRecord = {
        auditId: uuidv7(this.d.clock),
        batchId: b.batchId,
        approvalId: id,
        event: 'APPROVED',
        reason: 'verified',
        requesterId: facts.requestedBy,
        approverId: facts.approvals[0] ?? null,
        amount: b.totalAmount,
        currency: batchCurrency,
        payeeDigest: b.payeeDigest ?? null,
        createdAt: now,
      };
      const saved = await this.d.store.approvePayoutBatchAtomically(next, audit);
      if (!saved) {
        await this.#auditRejected(b, id, 'payout-approval-conflict', facts, now);
        throw new SettlementProblem('payout-approval-conflict', 409, '다른 사람이 먼저 승인했습니다');
      }
      this.d.log?.approved({
        batchId: b.batchId,
        approvalId: id,
        requesterId: facts.requestedBy,
        approverId: facts.approvals[0]!,
        amount: b.totalAmount,
        pg: b.pg,
        pgStore: b.pgStore,
        payoutDate: b.payoutDate,
        at: now,
      });
      return payoutBatchView(next);
    });
  }

  /**
   * 15시 미승인 만료(F-06-3, settlement §5.1). PREPARED·PENDING_APPROVAL이고 지급 건이 없는 묶음만 푼다.
   * 정산서는 CONFIRMED·결속 없음으로 두고 PAYOUT_HELD를 남긴다. 이미 EXPIRED면 처음 답을 그대로 준다.
   */
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: string[]; firstExpiry: boolean }> {
    return guard(async () => {
      const b = await this.d.store.findPayoutBatch(batchId);
      if (!b) throw notFound();
      if (b.status === 'EXPIRED') {
        return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: b.postponedPayoutDate ?? input.postponedPayoutDate, promoterIds: b.postponedPromoterIds ?? [], firstExpiry: false };
      }
      if (b.status !== 'PREPARED' && b.status !== 'PENDING_APPROVAL') throw new SettlementProblem('payout-batch-not-expellable', 409, '만료할 수 없는 지급 묶음입니다');
      const payouts = await this.d.store.listPayouts(batchId);
      if (payouts.length > 0) throw new SettlementProblem('payout-batch-not-expellable', 409, '지급 건이 있는 묶음은 풀 수 없습니다');
      const now = new Date(this.d.clock.now());
      const statements = b.status === 'PENDING_APPROVAL' ? await this.d.store.listStatementsByBatch(batchId) : [];
      // PREPARED 묶음은 정산서를 아직 결속하지 않았으므로 같은 지급일의 확정 정산서를 함께 다음 지급일로 미룬다.
      const movable = await this.d.store.listConfirmed(b.pg, b.pgStore, b.payoutDate);
      const postponedIds = [...new Set([...statements.map((s) => s.statementId), ...movable.map((s) => s.statementId)])];
      const audit: PayoutBatchAuditRecord = {
        auditId: uuidv7(this.d.clock),
        batchId,
        approvalId: input.approvalId,
        event: 'EXPIRED',
        reason: 'payout-batch-expired',
        requesterId: null,
        approverId: null,
        amount: b.totalAmount,
        currency: batchCurrency,
        payeeDigest: b.payeeDigest ?? null,
        postponedPayoutDate: input.postponedPayoutDate,
        createdAt: now,
      };
      const affected = [...new Map([...statements, ...movable].map((s) => [s.statementId, s])).values()];
      // 실제로 지급을 미룬 판매자만 남긴다(보류로 빠지는 holds는 대상이 아니다). 만료 뒤에는 결속이 풀려 다시 읽을 수 없다.
      const promoterIds = [...new Set(affected.map((s) => s.promoterId))].sort();
      const events = affected.map((s) => payoutEvent(s, 'PAYOUT_HELD', s.payoutAmount, now, audit.auditId));
      const expired: PayoutBatchRecord = { ...b, status: 'EXPIRED', postponedPayoutDate: input.postponedPayoutDate, postponedPromoterIds: promoterIds, updatedAt: now };
      const ok = await this.d.store.expirePayoutBatchAtomically(expired, postponedIds, audit, events, input.postponedPayoutDate);
      if (!ok) {
        const after = await this.d.store.findPayoutBatch(batchId);
        if (after?.status === 'EXPIRED') {
          return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: after.postponedPayoutDate ?? input.postponedPayoutDate, promoterIds: after.postponedPromoterIds ?? [], firstExpiry: false };
        }
        throw new SettlementProblem('payout-batch-not-expellable', 409, '만료할 수 없는 지급 묶음입니다');
      }
      return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: input.postponedPayoutDate, promoterIds, firstExpiry: true };
    });
  }

  /** 거절 사유와 확인한 사실(있으면)을 감사 표·로그에 남긴다. 배치 상태는 바꾸지 않는다. */
  async #auditRejected(b: PayoutBatchRecord, approvalId: string, reason: string, facts: VerifiedPayoutApproval | undefined, now: Date): Promise<void> {
    const audit: PayoutBatchAuditRecord = {
      auditId: uuidv7(this.d.clock),
      batchId: b.batchId,
      approvalId,
      event: 'REJECTED',
      reason,
      requesterId: facts?.requestedBy ?? null,
      approverId: facts?.approvals[0] ?? null,
      amount: facts?.amount ?? null,
      currency: batchCurrency,
      createdAt: now,
    };
    try {
      await this.d.store.insertPayoutBatchAudit(audit);
    } catch {
      // 감사 행을 쓰지 못해도 원래 거절(4xx/503)을 500으로 바꾸지 않는다. 로그로 남긴다.
    }
    this.d.log?.rejected({ batchId: b.batchId, approvalId, reason, at: now });
  }
}
