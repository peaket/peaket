// 표 취소 승인의 실행: 취소 부르기, 양도 잠금 풀기, 승인·사건·감사 쓰기(F-04-13).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { unaskedTargets } from '../domain/appeal-notice.js';
import type { FraudTicketRef } from '../domain/fraud-action.js';
import { activeMembers, nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord } from '../domain/investigation.js';
import type { CaseAuditRecord, FraudApprovalRecord } from '../domain/ports.js';
import { bareProblem } from './bare-problem.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import type { FraudActionsDeps, FraudExecutions } from './fraud-action-deps.js';
import type { FraudActionFollowUps, HolderNotice } from './fraud-action-follow-ups.js';
import type { ApprovalScope } from './fraud-approver-checks.js';
import { actionedCase, clone, withEvent, type ActionOutcome, type CaseChange } from './fraud-case-changes.js';
import type { FraudCaseViews } from './fraud-case-views.js';
import { releaseLocks } from './fraud-transfer-locks.js';
import { iso } from './iso.js';

/** 사건 계정이 아닌 받은 사람마다 취소된 표와 취소 대상에서 빠진 표(결과가 없는 표 포함)를 모은다 */
function holderNoticesOf(c: FraudCaseRecord, r: FraudApprovalRecord, results: readonly any[]): HolderNotice[] {
  const byHolder = new Map<string, { canceled: string[]; excluded: string[] }>();
  for (const t of r.targets) {
    if (t.holderAccountId === t.payerAccountId) continue;
    const cur = byHolder.get(t.holderAccountId) ?? { canceled: [], excluded: [] };
    const canceled = results.find((x) => x.ticketId === t.ticketId)?.outcome === 'ACCEPTED';
    (canceled ? cur.canceled : cur.excluded).push(t.ticketId);
    byHolder.set(t.holderAccountId, cur);
  }
  return [...byHolder]
    .filter(([accountId]) => !activeMembers(c).some((m) => m.accountId === accountId))
    .flatMap(([accountId, v]): HolderNotice[] => [
      ...(v.canceled.length > 0 ? [{ accountId, ticketIds: v.canceled, result: 'CANCELED' as const }] : []),
      ...(v.excluded.length > 0 ? [{ accountId, ticketIds: v.excluded, result: 'EXCLUDED' as const }] : []),
    ]);
}

function failedCase(c: FraudCaseRecord, r: FraudApprovalRecord, actorId: string, nowMs: number): CaseChange {
  const event: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'ACTION_FAILED', actorId, note: null, detail: { approvalId: r.approvalId, action: r.action }, occurredAtMs: nowMs };
  return { next: { ...clone(c), version: c.version + 1, events: [...c.events, event] }, events: [event] };
}

/** 취소할 수 있는 표가 하나도 없던 조치: 실행 기록만 남기고 라벨 없이 사건을 닫는다 */
function nothingCancelledCase(c: FraudCaseRecord, detail: Record<string, unknown>, nowMs: number, actorId: string): CaseChange {
  const executed: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'ACTION_EXECUTED', actorId, note: null, detail, occurredAtMs: nowMs };
  const closed: FraudCaseEventRecord = { seq: executed.seq + 1, kind: 'ACTIONED', actorId, note: null, detail: { reason: 'NO_ACTIONABLE_TICKETS' }, occurredAtMs: nowMs };
  return { next: { ...clone(c), status: 'ACTIONED', outcomeLabel: 'NONE', closedAtMs: nowMs, version: c.version + 1, events: [...c.events, executed, closed] }, events: [executed, closed] };
}

export class FraudCancelExecution {
  constructor(
    private readonly d: Pick<FraudActionsDeps, 'store' | 'approvals' | 'cancellations' | 'locks' | 'copies' | 'tickets'>,
    private readonly executions: FraudExecutions,
    private readonly followUps: FraudActionFollowUps,
    private readonly views: FraudCaseViews,
  ) {}

  /** 표 취소 승인의 실행: 취소 → 잠금 풀기·화면용 사본 → 승인·사건·감사를 한 번에 쓰기 → 커밋 뒤 알림·라벨·증거 묶음 */
  async approveCancel(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, reason: string | null, scope: ApprovalScope): Promise<Record<string, unknown>> {
    const { approvalId } = r;
    const { nowMs } = scope;
    const excluded = { excludedAccounts: [...scope.excludedAccounts], excludedTickets: [...scope.excludedTickets] };
    const cancelled = await this.#cancelTickets(r, c, approverId, scope);
    const { failed } = cancelled;
    const done = failed ? null : await this.#settleCancelled(r, c, approverId, scope, cancelled);
    const executed: CaseChange = done ?? failedCase(c, r, approverId, nowMs);
    const { next, events } = withEvent(executed, {
      seq: nextSeqOf(executed.next),
      kind: 'ACTION_APPROVED',
      actorId: approverId,
      note: reason,
      detail: { approvalId, action: r.action, approved: !failed, ...excluded, summaryViewedAt: iso(scope.viewedAt) },
      occurredAtMs: nowMs,
    });
    const audit: CaseAuditRecord = { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_APPROVED', approvalId, fraudAction: r.action, approverId, ...excluded, reason, summaryViewedAt: iso(scope.viewedAt) }, nowMs };
    await this.#commitCancel(r, { failed, approverId, reason, nowMs, case: { next, expectedVersion: c.version, events, audit } });
    if (done) {
      await this.followUps.announceAction(r, c, next, approverId, done);
      if (next.status === 'ACTIONED') await this.followUps.createEvidence(r, c, approverId);
    }
    return this.views.approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next);
  }

  /** 표 취소를 부른다. 다시 실행이면 지난번에 실패한 표만 부른다. 대상마다 결과가 하나씩 오지 않거나 FAILED가 있으면 실패다 */
  async #cancelTickets(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, scope: ApprovalScope): Promise<{ targets: readonly FraudTicketRef[]; results: readonly any[]; failed: boolean }> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const failedBefore = new Set((this.executions.get(r.approvalId)?.results ?? []).filter((x) => x.outcome === 'FAILED').map((x) => x.ticketId));
    // 잠금이 풀린 뒤 넘어가 소명 기회를 받지 못한 사람의 표는 취소하지 않는다. 결과에 없으므로 '취소 대상에서 빠짐'으로 알린다
    const unasked = new Set(unaskedTargets(c, r.targets).map((t) => t.ticketId));
    const targets = r.targets.filter(
      (t) =>
        (failedBefore.size === 0 || failedBefore.has(t.ticketId)) &&
        scope.targetAccounts.includes(t.payerAccountId) &&
        !scope.excludedTickets.has(t.ticketId) &&
        !unasked.has(t.ticketId),
    );
    let answered: readonly any[] = [];
    let failed = false;
    try {
      if (targets.length === 0 || !this.d.cancellations) throw new Error('취소 경로가 없습니다');
      answered = await this.d.cancellations.cancel({
        approvalId: r.approvalId,
        caseId: r.caseId,
        eventId: r.eventId,
        targets: targets.map((t) => ({ ticketId: t.ticketId, expectedHolderAccountId: t.holderAccountId })),
        requestedBy: r.requestedBy,
        approvedBy: approverId,
        approvedAtMs: scope.nowMs,
      });
    } catch {
      failed = true;
    }
    const ids = new Set(targets.map((t) => t.ticketId));
    const results = answered.filter((x) => ids.has(x.ticketId));
    const complete = results.length === targets.length && new Set(results.map((x) => x.ticketId)).size === results.length;
    if (!complete || results.some((x) => x.outcome === 'FAILED')) failed = true;
    this.executions.set(r.approvalId, { results, restrictions });
    return { targets, results, failed };
  }

  /** 취소가 끝난 사건을 만들고 양도 잠금을 풀고 화면용 사본을 쓴다. 취소된 표가 하나도 없으면 라벨·알림 없이 사건을 닫는다 */
  async #settleCancelled(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    approverId: string,
    scope: ApprovalScope,
    { targets, results }: { targets: readonly FraudTicketRef[]; results: readonly any[] },
  ): Promise<ActionOutcome & { holderNotices: readonly HolderNotice[] }> {
    const { nowMs } = scope;
    const accepted = results.filter((x) => x.outcome === 'ACCEPTED');
    const acceptedAccounts = [...new Set(accepted.map((x) => r.targets.find((t) => t.ticketId === x.ticketId)!.payerAccountId))];
    if (acceptedAccounts.length === 0) {
      const closed = nothingCancelledCase(c, { approvalId: r.approvalId, action: r.action, results, targets, executed: false }, nowMs, approverId);
      await this.#releaseDuringApproval(r, scope.targetAccounts, approverId, 'ACTION_DONE', nowMs);
      return { ...closed, label: null, noticeAccounts: [], holderNotices: [] };
    }
    const excludedAccounts = [...scope.excludedAccounts];
    const actioned = actionedCase(c, acceptedAccounts, { approvalId: r.approvalId, action: r.action, results, targets, excludedAccounts, excludedTickets: [...scope.excludedTickets] }, nowMs, approverId);
    await this.#releaseDuringApproval(r, scope.targetAccounts, approverId, 'ACTION_DONE', nowMs);
    if (excludedAccounts.length > 0) await this.#releaseDuringApproval(r, excludedAccounts, approverId, 'ACTION_CLOSED', nowMs);
    const holderNotices = holderNoticesOf(c, r, results);
    await writeActionCopies(this.d, { c: actioned.next, version: actioned.next.version, accounts: acceptedAccounts, targets: r.targets, results });
    return { ...actioned, label: 'BOT', noticeAccounts: acceptedAccounts, holderNotices };
  }

  async #releaseDuringApproval(r: FraudApprovalRecord, accounts: readonly string[], actorId: string, reason: string, nowMs: number): Promise<void> {
    try {
      await releaseLocks(this.d, r.caseId, r.eventId, accounts, actorId, reason);
    } catch (e) {
      await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'FAILED', nowMs });
      throw e;
    }
  }

  /** 표 취소 승인의 마지막 쓰기(승인 상태와 사건·기록·감사를 한 트랜잭션에) */
  async #commitCancel(
    r: FraudApprovalRecord,
    o: { failed: boolean; approverId: string; reason: string | null; nowMs: number; case: { next: FraudCaseRecord; expectedVersion: number; events: FraudCaseEventRecord[]; audit: CaseAuditRecord } },
  ): Promise<void> {
    const { approvalId } = r;
    const { nowMs } = o;
    let final: { ok: boolean };
    try {
      final = await this.d.approvals.setStatus({
        approvalId,
        status: o.failed ? 'FAILED' : 'DONE',
        from: ['EXECUTING'],
        approverId: o.approverId,
        reason: o.reason,
        closeReason: o.failed ? 'FAILED' : null,
        nowMs,
        case: o.case,
      });
    } catch (e) {
      // 마지막 쓰기(사건 상태·기록·감사)가 실패하면 그 트랜잭션은 통째로 되돌아가 승인이 EXECUTING에 남는다.
      // 승인 행만 바꾸는 별도 쓰기로 FAILED를 남겨 원인을 고친 뒤 같은 승인 ID로 다시 실행할 수 있게 한다(S-3 [가정] STORE_FAILED).
      // 사건 판·기록·감사는 실패한 쓰기 그대로 두고, 원래 오류는 5xx problem(about:blank)으로 올려 보낸다.
      await this.d.approvals.setStatus({ approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'STORE_FAILED', nowMs }).catch(() => undefined);
      throw e;
    }
    if (!final.ok) {
      await this.d.approvals.setStatus({ approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
      throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
  }
}
