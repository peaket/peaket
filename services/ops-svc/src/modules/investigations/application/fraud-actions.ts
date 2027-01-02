// F-04-13 FRAUD_ACTION 승인·실행·이의·닫기 응용 서비스(동결 로컬, LCH-270·LCH-280).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { parseIfMatch } from '../../admin-accounts/index.js';
import { addBusinessDays } from '../../cases/index.js';
import { undeliveredAppealNotices, unaskedTargets, undeliveredTargets } from '../domain/appeal-notice.js';
import { ACTION_APPROVAL_BUSINESS_DAYS, actionRequestDecision, approvalExecutionGuard, clearanceCase, type FraudAction, type FraudCancelTarget, type FraudTicketRef } from '../domain/fraud-action.js';
import { activeMembers, nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord, type FraudSnapshotRecord } from '../domain/investigation.js';
import type { CaseAuditRecord, FraudApprovalRecord, IdempotentWrite } from '../domain/ports.js';
import { allPriorityGrants, lastActionResultRows, lastActionTargets } from './action-copies.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import { FraudActionDeadlines } from './fraud-action-deadlines.js';
import { calendarOf, scheduleOf, type FraudActionActor, type FraudActionsDeps, type FraudExecutions } from './fraud-action-deps.js';
import { FraudActionFollowUps } from './fraud-action-follow-ups.js';
import { approvalRequestError, assertNoticesDelivered, domainRule, openStatuses, undeliveredOf } from './fraud-action-rules.js';
import { FraudAppealIntake } from './fraud-appeal-intake.js';
import { FraudApprovalClosing, approvalWithCase } from './fraud-approval-closing.js';
import { FraudApproverChecks } from './fraud-approver-checks.js';
import { FraudCancelExecution } from './fraud-cancel-execution.js';
import { clone } from './fraud-case-changes.js';
import { noteCase } from './fraud-case-notes.js';
import { FraudCaseViews } from './fraud-case-views.js';
import { FraudObjectionDecision, type WrittenAlong } from './fraud-objection-decision.js';
import { FraudRestrictionApplier } from './fraud-restriction-applier.js';
import { FraudRestrictionExecution, RESTRICTION_EXECUTION_BUSINESS_DAYS } from './fraud-restriction-execution.js';
import { releaseLocks, relock } from './fraud-transfer-locks.js';
import type { RestrictionDispatchTally } from './restriction-dispatch.js';
import { iso } from './iso.js';

export type { FraudActionActor, FraudActionsDeps } from './fraud-action-deps.js';
export { EXECUTION_DEADLINE, RESTRICTION_EXECUTION_BUSINESS_DAYS, RESTRICTION_SETTLE_BATCH } from './fraud-restriction-execution.js';

/** 승인 행에 남길 취소 대상: 요청 때 읽은 표의 결제자·상태를 함께 적는다 */
function approvalTargetsOf(targets: readonly FraudCancelTarget[], tickets: readonly FraudTicketRef[], accountIds: readonly string[]): FraudTicketRef[] {
  return targets.map((t) => {
    const ticket = tickets.find((x) => x.ticketId === t.ticketId);
    return {
      ticketId: t.ticketId,
      payerAccountId: ticket?.payerAccountId ?? accountIds[0]!,
      holderAccountId: t.expectedHolderAccountId,
      status: ticket?.status ?? 'ISSUED',
      entryRecorded: ticket?.entryRecorded ?? false,
    };
  });
}

/** 조치를 요청한 뒤의 사건. 대상 계정의 답 없는 소명은 이때 기한 경과가 된다 */
function requestedCase(current: FraudCaseRecord, record: FraudApprovalRecord, nextStatus: FraudCaseRecord['status'], nowMs: number): { next: FraudCaseRecord; event: FraudCaseEventRecord } {
  const next = clone(current);
  next.status = nextStatus;
  next.approvalId = record.approvalId;
  next.version = current.version + 1;
  for (const m of next.members) {
    if (record.accountIds.includes(m.accountId) && m.appealResult === 'PENDING') m.appealResult = 'EXPIRED';
  }
  const event: FraudCaseEventRecord = {
    seq: nextSeqOf(current),
    kind: 'ACTION_REQUESTED',
    actorId: record.requestedBy,
    note: null,
    // IR-02: 승인 행에는 회차 ID가 없다. 승인 실행이 읽는 자리(DrizzleFraudApprovalStore.get)가 이 사건 기록 detail에서 찾으므로 요청 때 남긴다.
    detail: { approvalId: record.approvalId, eventId: current.eventId, action: record.action, accountIds: [...record.accountIds], targets: record.targets, restrictionEndsAt: iso(record.restrictionEndsAtMs), dueAt: iso(record.dueAtMs) },
    occurredAtMs: nowMs,
  };
  next.events = [...current.events, event];
  return { next, event };
}

export class FraudActions {
  /** 승인 ID → 이용 제한 ID·판(FraudExecutions) */
  private readonly executions: FraudExecutions = new Map();
  private readonly views: FraudCaseViews;
  private readonly approvers: FraudApproverChecks;
  private readonly followUps: FraudActionFollowUps;
  private readonly closing: FraudApprovalClosing;
  private readonly deadlines: FraudActionDeadlines;
  private readonly applier: FraudRestrictionApplier;
  private readonly restrictionExecution: FraudRestrictionExecution;
  private readonly cancelExecution: FraudCancelExecution;
  private readonly appealIntake: FraudAppealIntake;
  private readonly objectionDecision: FraudObjectionDecision;

  constructor(private readonly d: FraudActionsDeps) {
    this.views = new FraudCaseViews(d);
    this.approvers = new FraudApproverChecks(d);
    this.followUps = new FraudActionFollowUps(d);
    this.closing = new FraudApprovalClosing(d, this.approvers, this.views);
    this.deadlines = new FraudActionDeadlines(d, this.closing);
    this.applier = new FraudRestrictionApplier(d, this.executions);
    this.restrictionExecution = new FraudRestrictionExecution(d, this.applier, this.followUps, this.views);
    this.cancelExecution = new FraudCancelExecution(d, this.followUps, this.views);
    this.appealIntake = new FraudAppealIntake(d);
    this.objectionDecision = new FraudObjectionDecision(d);
  }

  /** 이 사건으로 지금 걸려 있는 이용 제한(계정 → 끝 시각). 제한 경로가 없으면 제한도 걸 수 없어 비어 있다 */
  async activeRestrictionsOf(caseId: string): Promise<ReadonlyMap<string, number>> {
    const rows = this.d.restrictions ? await this.d.restrictions.activeForCase(caseId) : [];
    return new Map(rows.map((r) => [r.accountId, r.untilMs]));
  }

  /** InvestigationsModule이 같은 EvidenceBundles 인스턴스를 늦게 붙일 때 쓴다. */
  attachEvidence(evidence: NonNullable<FraudActionsDeps['evidence']>): void {
    this.followUps.attachEvidence(evidence);
  }

  async request(
    actor: FraudActionActor & { accountId: string },
    caseId: string,
    idem: IdempotentWrite,
    body: { fraudAction: FraudAction; accountIds: string[]; ticketIds?: string[]; restrictionEndsAt?: string | null; reason: string },
  ): Promise<Record<string, unknown>> {
    const current = await this.d.store.getCase(caseId);
    if (!current) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    const replayed = await this.#findReplay(idem);
    if (replayed) return replayed.result as Record<string, unknown>;
    if (body.fraudAction === 'CANCEL_TICKETS' && !this.d.tickets) throw new ProblemError({ type: 'dependency-unavailable', detail: '티켓 조회 경로가 조립되지 않았습니다' });
    if (body.fraudAction !== 'CANCEL_TICKETS' && !this.d.restrictions) throw new ProblemError({ type: 'dependency-unavailable', detail: '이용 제한 경로가 조립되지 않았습니다' });
    const open = current.approvalId ? await this.d.approvals.get(current.approvalId) : null;
    const restricted = this.d.restrictions ? await this.d.restrictions.activeForCase(caseId) : [];
    const tickets = body.fraudAction === 'CANCEL_TICKETS' ? await (this.d.tickets?.listForAction({ eventId: current.eventId, payerAccountIds: body.accountIds }) ?? Promise.resolve([])) : [];
    // 전달되지 않은 소명은 기한도 흐르지 않으므로 기한 검사보다 먼저 본다(ADR-0558)
    if (body.fraudAction !== 'LIFT_RESTRICTION') assertNoticesDelivered(undeliveredAppealNotices(current, body.accountIds));
    const decision = domainRule(() => actionRequestDecision({
      case: current,
      nowMs: this.d.now(),
      action: body.fraudAction,
      accountIds: body.accountIds,
      ...(body.ticketIds ? { ticketIds: body.ticketIds } : {}),
      ...(body.restrictionEndsAt ? { restrictionEndsAtMs: Date.parse(body.restrictionEndsAt) } : {}),
      openApproval: open !== null && openStatuses.includes(open.status),
      priorActionDone: current.events.some((e) => e.kind === 'ACTION_EXECUTED'),
      tickets,
      restrictedAccountIds: restricted.map((r) => r.accountId),
    }));
    if (body.fraudAction === 'CANCEL_TICKETS') this.#assertHoldersAsked(current, tickets, decision.targets);
    const nowMs = this.d.now();
    const approvalId = randomUUID();
    const dueAtMs = body.fraudAction === 'CANCEL_TICKETS' ? current.cancelDeadlineAtMs : addBusinessDays(calendarOf(this.d), nowMs, ACTION_APPROVAL_BUSINESS_DAYS);
    const record: FraudApprovalRecord = {
      approvalId,
      caseId,
      eventId: current.eventId,
      action: body.fraudAction,
      accountIds: body.accountIds,
      targets: approvalTargetsOf(decision.targets, tickets, body.accountIds),
      restrictionEndsAtMs: decision.restrictionEndsAtMs,
      reason: body.reason,
      requestedBy: actor.accountId,
      requesterRole: actor.role,
      dueAtMs,
      status: 'PENDING_APPROVAL',
      requestedAtMs: nowMs,
      approverId: null,
      approvedAtMs: null,
      closeReason: null,
      approvals: [],
    };
    const { next, event } = requestedCase(current, record, decision.nextStatus, nowMs);
    const result = await this.views.approvalView(record, current);
    try {
      await this.d.approvals.request(record, {
        events: [event],
        idem,
        result,
        caseNext: next,
        expectedVersion: current.version,
        ...(this.d.audit ? { audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: approvalId, payload: { caseId, action: body.fraudAction, accountIds: body.accountIds }, nowMs } } : {}),
      });
    } catch (e) {
      throw approvalRequestError(e);
    }
    return result;
  }

  /** 같은 멱등 키로 이미 끝낸 결과. 처음 온 요청이면 null */
  async #findReplay(idem: IdempotentWrite): Promise<{ result: unknown } | null> {
    const found = await this.d.store.findIdempotent(idem);
    if (found.kind === 'reused') throw new ProblemError({ type: 'idempotency-key-reused' });
    if (found.kind === 'in_progress') throw new ProblemError({ type: 'idempotency-request-in-progress', detail: '같은 요청을 처리 중입니다' });
    return found.kind === 'replay' ? { result: found.result } : null;
  }

  /** 취소할 표를 지금 가진 사람이 소명 기회를 받았는지 본다. 기회를 받지 못한 표는 실행 때 건너뛰므로 모든 표가 그럴 때만 막는다 */
  #assertHoldersAsked(c: FraudCaseRecord, tickets: readonly FraudTicketRef[], targets: readonly FraudCancelTarget[]): void {
    const chosen = tickets.filter((t) => targets.some((x) => x.ticketId === t.ticketId));
    const unasked = unaskedTargets(c, chosen);
    const nobodyAsked = unasked.length === chosen.length;
    assertNoticesDelivered([...undeliveredTargets(c, chosen), ...(nobodyAsked ? unasked.map((t) => t.holderAccountId) : [])]);
  }

  async clearance(
    actor: FraudActionActor & { accountId: string },
    caseId: string,
    ifMatch: string | undefined,
    body: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' },
    idem?: IdempotentWrite,
  ): Promise<{ view: Record<string, unknown>; version: number }> {
    const current = await this.d.store.getCase(caseId);
    if (!current) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    if (idem) {
      const replayed = await this.#findReplay(idem);
      if (replayed) return replayed.result as { view: Record<string, unknown>; version: number };
    }
    const version = parseIfMatch(ifMatch);
    if (version === null) throw new ProblemError({ type: 'precondition-required', detail: 'If-Match가 필요합니다' });
    if (version !== current.version) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    const nowMs = this.d.now();
    const r = domainRule(() => clearanceCase({ case: current, nowMs, reason: body.reason, outcomeLabel: body.outcomeLabel }));
    await releaseLocks(this.d, caseId, current.eventId, r.lockReleases, actor.accountId, 'CASE_CLEARED');
    const audit: CaseAuditRecord = { recordType: 'ADMIN_DATA_ACCESS', recordId: caseId, payload: { caseId, outcomeLabel: body.outcomeLabel }, nowMs };
    const result = { view: this.views.caseView(r.next, null), version: r.next.version };
    const outcome = await this.d.store.updateCase(r.next, current.version, r.events, { audit, ...(idem ? { idem, result } : {}) });
    if (!outcome.ok) {
      await relock(this.d, current, r.lockReleases, actor.accountId);
      throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    }
    if (body.outcomeLabel === 'HUMAN') {
      const accountIds = activeMembers(r.next).map((m) => m.accountId);
      try {
        await this.d.labels.apply({ eventId: current.eventId, caseId, accountIds, label: 'HUMAN', actedBy: actor.accountId });
      } catch {
        await noteCase(this.d, caseId, 'LABEL_FAILED');
      }
    }
    const saved = (await this.d.store.getCase(caseId)) ?? r.next;
    // IR-12: 정상 종료도 사본의 사건 상태를 CLEARED로 바꿔 팬 목록에서 뺀다.
    await writeActionCopies(this.d, {
      c: saved,
      version: saved.version,
      accounts: saved.members.map((m) => m.accountId),
      targets: lastActionTargets(saved),
      results: lastActionResultRows(saved),
      priority: allPriorityGrants(saved),
    });
    const snapshot = await this.d.store.latestSnapshot(saved.eventId);
    const schedule = await scheduleOf(this.d, saved.eventId);
    return { view: this.views.caseView(saved, snapshot, schedule?.entryOpensAtMs), version: saved.version };
  }

  async getApprovalOrNull(approvalId: string): Promise<FraudApprovalRecord | null> {
    return this.d.approvals.get(approvalId);
  }

  async getApproval(approvalId: string, actor: FraudActionActor & { accountId: string }): Promise<Record<string, unknown>> {
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
    if (actor.accountId !== r.requestedBy) {
      const eligible = await this.approvers.eligible(actor.accountId, actor.role);
      if (!eligible) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
      await this.d.approvals.recordSummaryView({ approvalId, adminAccountId: actor.accountId, nowMs: this.d.now() });
    }
    const c = await this.d.store.getCase(r.caseId);
    if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    const viewedAt = await this.d.approvals.summaryViewedAt({ approvalId, adminAccountId: actor.accountId });
    const view = await this.views.approvalView(r, c);
    await this.d.access?.record({ accountId: actor.accountId, role: actor.role ?? 'viewer', action: 'APPROVAL_SUMMARY', caseId: c.caseId, eventId: c.eventId, rows: c.members.filter((m) => m.removedAtMs === null).length, detail: { approvalId }, outcome: 'ALLOWED' });
    return { ...view, canApprove: r.requestedBy !== actor.accountId && view.canApprove === true, summaryViewedAt: viewedAt === null ? null : iso(viewedAt) };
  }

  async listApprovals(
    actor: FraudActionActor & { accountId: string },
    filter: { status?: readonly string[]; awaitingMyApproval?: boolean; requestedByMe?: boolean; limit: number },
  ): Promise<{ items: Record<string, unknown>[]; nextCursor: null }> {
    const rows = await this.d.approvals.list({ ...(filter.status ? { status: filter.status } : {}), ...(filter.requestedByMe ? { requesterId: actor.accountId } : {}), ...(filter.awaitingMyApproval ? { awaitingApprover: actor.accountId } : {}), limit: filter.limit });
    const items: Record<string, unknown>[] = [];
    for (const r of rows) {
      if (r.requestedBy !== actor.accountId && !(await this.approvers.eligible(actor.accountId, actor.role))) continue;
      // '내가 승인할 차례'는 열려 있고, 내가 요청하지 않았고, 아직 승인하지 않은 것이다(openapi listOpsApprovalRequests awaitingMyApproval)
      if (filter.awaitingMyApproval && (r.requestedBy === actor.accountId || !['PENDING_APPROVAL', 'FAILED'].includes(r.status))) continue;
      if (!(await this.d.store.getCase(r.caseId))) continue;
      // openapi listOpsApprovalRequests: 목록은 fraudCaseSummary를 null로 두고 묶음·고정 판·요약 열람 표를 읽지 않는다(ADR-0173).
      const view = this.views.approvalListView(r);
      items.push({ ...view, canApprove: r.requestedBy !== actor.accountId && view.canApprove === true });
    }
    return { items, nextCursor: null };
  }

  async approve(
    requestedId: string,
    actor: FraudActionActor & { accountId: string },
    reauthToken: string | undefined,
    body: { reason?: string; excludeAccountIds?: string[]; excludeTicketIds?: string[] },
  ): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const { r, c } = await approvalWithCase(this.d, requestedId);
    domainRule(() => approvalExecutionGuard({ action: r.action, nowMs, cancelDeadlineAtMs: c.cancelDeadlineAtMs, status: r.status }));
    await this.closing.assertDecidable(r, c, nowMs);
    await this.approvers.assertReauthenticated(actor, reauthToken);
    await this.approvers.assertEligibleApprover(r, c, actor);
    const scope = await this.approvers.approvalScope(r, actor, body, nowMs);
    // 요청한 뒤에 사건이 바뀌었거나 이 규칙 전에 만든 요청일 수 있어 실행 직전에 다시 본다(ADR-0558)
    assertNoticesDelivered(undeliveredOf(r, c, scope.excludedAccounts, scope.excludedTickets));
    await this.#claimExecution(r, nowMs);
    const reason = body.reason ?? null;
    if (r.action === 'CANCEL_TICKETS') return this.cancelExecution.approveCancel(r, c, actor.accountId, reason, scope);
    // 이용 제한 걸기·풀기: identity 먼저, 두 곳 반영을 기다려 Done, 처리 기한 뒤 실행 실패(ADR-0422 결정 1)
    return this.restrictionExecution.approveRestriction(r, c, actor, reason, scope);
  }

  /** 승인을 EXECUTING으로 잡는다. 겹친 승인은 하나만 잡는다 */
  async #claimExecution(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    // 이용 제한 걸기·풀기는 실행 시작(다시 실행이면 다시 실행한 때) + 1영업일이 처리 기한이다(ADR-0422 결정 1, ADR-0364 결정 1의 달력)
    const restriction = r.action === 'RESTRICT' || r.action === 'LIFT_RESTRICTION';
    const claim = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'EXECUTING',
      from: ['PENDING_APPROVAL', 'FAILED'],
      nowMs,
      ...(restriction ? { executionDueAtMs: addBusinessDays(calendarOf(this.d), nowMs, RESTRICTION_EXECUTION_BUSINESS_DAYS) } : {}),
    });
    if (!claim.ok) throw new ProblemError({ type: 'approval-not-pending' });
  }

  /** 두 곳 반영을 기다리는 예매 제한 승인을 마무리한다(작업 워커가 dispatchRestrictions 뒤에 부른다, ADR-0422 결정 1) */
  async settleRestrictionExecutions(nowMs = this.d.now()): Promise<{ done: number; waiting: number; failed: number }> {
    return this.restrictionExecution.settleRestrictionExecutions(nowMs);
  }

  async reject(approvalId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    return this.closing.reject(approvalId, actor, reason);
  }

  async withdraw(approvalId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    return this.closing.withdraw(approvalId, actor, reason);
  }

  /** 팬이 낸 소명·이의·받은 사람 진술을 사건에 적는다 */
  async receiveObjection(
    caseId: string,
    body: { appealId: string; accountId: string; party: 'PAYER' | 'HOLDER'; submittedAt: string },
  ): Promise<{ result: string; caseId: string; assigneeId: string }> {
    return this.appealIntake.receiveObjection(caseId, body);
  }

  /** 예매 제한에 낸 소명을 그 제한의 사건에 잇는다(R-T32 ⑥). 사유 ABUSE 제한은 남용 제한 쪽이 받는다(ADR-0422 결정 4) */
  async receiveRestrictionAppeal(restrictionId: string, body: { appealId: string; accountId: string; submittedAt: string }): Promise<{ result: string; caseId?: string; assigneeId?: string }> {
    return this.appealIntake.receiveRestrictionAppeal(restrictionId, body);
  }

  /** along은 같은 요청의 다른 칸(메모·의견)이 남긴 기록과 감사다. c는 그 칸을 적용했고 판은 저장된 그대로인 사건이다 */
  async decideObjections(actor: FraudActionActor & { accountId: string }, c: FraudCaseRecord, decisions: readonly { accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string }[], along?: WrittenAlong): Promise<FraudCaseRecord> {
    return this.objectionDecision.decideObjections(actor, c, decisions, along);
  }

  async expireDue(nowMs: number): Promise<number> {
    return this.deadlines.expireDue(nowMs);
  }

  async notifyDeadlines(nowMs: number): Promise<number> {
    return this.deadlines.notifyDeadlines(nowMs);
  }

  async closeDueCases(nowMs: number): Promise<number> {
    return this.deadlines.closeDueCases(nowMs);
  }

  /** 예매 제한의 집행 사본(q:rst·s:rst)을 다시 보낸다(Q-T59 ⑤). 10분 [가정]마다 도는 작업이 부른다 */
  async resendRestrictions(nowMs = this.d.now()): Promise<{ resent: number; failed: number }> {
    return this.applier.resendRestrictions(nowMs);
  }

  /** 난 결정을 팬의 소명 기록에 돌려준다(ADR-0625) */
  async reportAppealResults(nowMs = this.d.now()): Promise<{ reported: number; failed: number }> {
    return this.d.appealResults ? this.d.appealResults.run(nowMs) : { reported: 0, failed: 0 };
  }

  /** 예매 제한 보낼 사본 작업 워커 한 바퀴(10초 [가정], ADR-0415) */
  async dispatchRestrictions(nowMs = this.d.now()): Promise<RestrictionDispatchTally> {
    return this.applier.dispatchRestrictions(nowMs);
  }

  caseView(c: FraudCaseRecord, snapshot: FraudSnapshotRecord | null, entryOpensAtMs?: number | null): Record<string, unknown> {
    return this.views.caseView(c, snapshot, entryOpensAtMs);
  }
}
