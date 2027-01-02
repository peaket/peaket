// 이용 제한 걸기·풀기 승인을 끝까지 가져가는 일: 실행 → 두 곳 반영을 기다림 → Done 또는 실행 실패(F-04-13). 거는 일 자체는 fraud-restriction-applier.ts가 한다.
// 정본: docs/features/transfer-refund.md §7.1~§7.4, ADR-0364 결정 6, ADR-0422 결정 1·4.
import { ProblemError } from '@peaket/platform';
import { addBusinessDays } from '../../cases/index.js';
import { activeMembers, nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord } from '../domain/investigation.js';
import type { CaseAuditRecord, FraudApprovalRecord } from '../domain/ports.js';
import { lastActionResultRows, lastActionTargets } from './action-copies.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import { calendarOf, type FraudActionActor, type FraudActionsDeps, type FraudExecutions } from './fraud-action-deps.js';
import type { FraudActionFollowUps } from './fraud-action-follow-ups.js';
import type { ApprovalScope } from './fraud-approver-checks.js';
import { actionedCase, clone, notifiedOfAction, withEvent, type ActionOutcome } from './fraud-case-changes.js';
import type { FraudCaseViews } from './fraud-case-views.js';
import { noteEvent } from './fraud-case-notes.js';
import { openCompensations, reversalPriority } from './fraud-objection-redress.js';
import type { FraudRestrictionApplier, AppliedRestriction } from './fraud-restriction-applier.js';
import { iso } from './iso.js';

/** 예매 제한 승인의 처리 기한: 실행 시작 + 1영업일(transfer-refund §7.1 '예매 제한·해제는 1영업일', ADR-0422 결정 1) */
export const RESTRICTION_EXECUTION_BUSINESS_DAYS = 1;
/** 마무리 한 바퀴에 보는 기다리는 승인 수 50개 [가정](ADR-0422 결정 1) */
export const RESTRICTION_SETTLE_BATCH = 50;
/** 처리 기한을 넘겨 실행 실패가 된 승인의 close_reason(ADR-0422 결정 1) */
export const EXECUTION_DEADLINE = 'EXECUTION_DEADLINE';

export class FraudRestrictionExecution {
  constructor(
    private readonly d: Pick<
      FraudActionsDeps,
      'store' | 'approvals' | 'restrictionDispatch' | 'abuse' | 'copies' | 'tickets' | 'priority' | 'compensation' | 'failureCases' | 'executionSignals' | 'calendar' | 'now'
    >,
    private readonly applier: FraudRestrictionApplier,
    private readonly followUps: FraudActionFollowUps,
    private readonly views: FraudCaseViews,
  ) {}

  /**
   * 이용 제한 걸기·풀기 승인의 실행(ADR-0422 결정 1). 실행 → 두 곳이 그 판 이상 반영됐으면 Done(미룬 일까지), 아니면 EXECUTING으로 기다린다
   * (처리 기한은 claim 때 적었다). identity·행 쓰기·메모리 조립의 직접 보내기가 실패하면 곧바로 FAILED이고 실행 실패 건을 연다
   */
  async approveRestriction(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    actor: FraudActionActor & { accountId: string },
    reason: string | null,
    o: ApprovalScope,
  ): Promise<Record<string, unknown>> {
    const decision = { approvalId: r.approvalId, action: r.action, excludedAccounts: [...o.excludedAccounts], excludedTickets: [...o.excludedTickets], summaryViewedAt: iso(o.viewedAt) };
    const audit: CaseAuditRecord = {
      recordType: 'ADMIN_DATA_ACCESS',
      recordId: r.caseId,
      payload: { action: 'FRAUD_ACTION_APPROVED', approvalId: r.approvalId, fraudAction: r.action, approverId: actor.accountId, excludedAccounts: decision.excludedAccounts, excludedTickets: decision.excludedTickets, reason, summaryViewedAt: decision.summaryViewedAt },
      nowMs: o.nowMs,
    };
    const exec = r.action === 'RESTRICT' ? await this.applier.executeRestrict(r, o.targetAccounts, actor.accountId, o.nowMs) : await this.applier.executeLift(r, o.targetAccounts, actor.accountId, o.nowMs);
    if (exec.outcome === 'done') {
      const fin = await this.#finishRestriction({ r, approverId: actor.accountId, reason, nowMs: o.nowMs, applied: exec.applied, approval: { note: reason, detail: { ...decision, approved: true } }, audit });
      if (fin === 'conflict') await this.#afterFinishConflict(r, o.nowMs);
    } else if (exec.outcome === 'waiting') {
      await this.#markWaiting(r, actor.accountId, reason, decision, audit, o.nowMs);
    } else {
      await this.#failNow(r, c, actor.accountId, reason, decision, audit, o.nowMs);
    }
    return this.views.approvalView((await this.d.approvals.get(r.approvalId))!, (await this.d.store.getCase(r.caseId)) ?? c);
  }

  /**
   * 미룬 일까지 끝낸다(Done): 승인 DONE과 사건 상태(ACTIONED·REVERSED)를 한 트랜잭션에 쓰고, 커밋 뒤에 화면용 사본·소명 사본·라벨·팬 알림·증거 묶음을
   * 한 번만 해 본다. 실패한 것은 사건 기록 메모만 남기고 다시 하지 않는다(ADR-0422 결정 1, 시험 리뷰 TR-03). 상태는 EXECUTING일 때만 바꾼다(겹쳐도 한 번)
   */
  async #finishRestriction(o: {
    r: FraudApprovalRecord;
    approverId: string;
    reason: string | null;
    nowMs: number;
    applied: ReadonlyMap<string, AppliedRestriction>;
    /** 승인 경로에서 바로 끝날 때 함께 남길 ACTION_APPROVED(마무리 경로는 기다릴 때 이미 남겼다) */
    approval?: { note: string | null; detail: Record<string, unknown> };
    audit?: CaseAuditRecord;
  }): Promise<'done' | 'conflict'> {
    const { r, approverId, nowMs } = o;
    const c = await this.d.store.getCase(r.caseId);
    if (!c) return 'conflict';
    const accounts = [...o.applied.keys()];
    const outcome = r.action === 'RESTRICT' ? this.#restrictedOutcome(c, r, accounts, nowMs, approverId) : await this.#liftedOutcome(c, r, accounts, nowMs, approverId);
    const { next, events } = o.approval
      ? withEvent(outcome, { seq: nextSeqOf(outcome.next), kind: 'ACTION_APPROVED', actorId: approverId, note: o.approval.note, detail: o.approval.detail, occurredAtMs: nowMs })
      : outcome;
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'DONE',
      from: ['EXECUTING'],
      approverId,
      reason: o.reason,
      closeReason: null,
      nowMs,
      case: { next, expectedVersion: c.version, events, ...(o.audit ? { audit: o.audit } : {}) },
    });
    if (!out.ok) return 'conflict';
    // 여기부터 커밋 뒤에 한 번만 한다(다시 하지 않는다)
    await this.applier.sendRestrictionViews(r, o.applied, nowMs);
    await writeActionCopies(
      this.d,
      r.action === 'RESTRICT'
        ? { c: next, version: next.version, accounts, targets: r.targets, results: [], restrictedUntilMs: r.restrictionEndsAtMs ?? null }
        : {
            c: next,
            version: next.version,
            accounts: outcome.noticeAccounts,
            targets: lastActionTargets(next),
            results: lastActionResultRows(next),
            priority: outcome.priorityGrants,
            objection: { state: 'ACCEPTED', note: r.reason ?? null },
          },
    );
    await this.followUps.announceAction(r, c, next, approverId, outcome);
    if (next.status === 'ACTIONED') await this.followUps.createEvidence(r, c, approverId);
    try {
      // 다시 실행이 성공하면 열린 실행 실패 건을 시스템이 닫는다(ADR-0364 결정 6)
      await this.d.failureCases?.succeeded(r.approvalId, nowMs);
    } catch {
      // 닫기 실패는 Done을 바꾸지 않는다
    }
    this.d.executionSignals?.execution('FRAUD_ACTION', 'done');
    return 'done';
  }

  #restrictedOutcome(c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], nowMs: number, approverId: string): ActionOutcome & { priorityGrants: Record<string, unknown>[] } {
    return { ...actionedCase(c, accounts, { approvalId: r.approvalId, action: r.action }, nowMs, approverId), label: 'BOT', noticeAccounts: accounts, priorityGrants: [] };
  }

  /** 제한을 푼 사건: 조치 알림을 받은 계정의 이의가 모두 인정됐으면 REVERSED, 판단하지 않은 이의가 남았으면 OBJECTED, 아니면 ACTIONED. 인정된 계정에는 우선 구매 권리와 보상 건을 연다 */
  async #liftedOutcome(c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], nowMs: number, approverId: string): Promise<ActionOutcome & { priorityGrants: Record<string, unknown>[] }> {
    const accepted = accounts.filter((a) => c.members.find((m) => m.accountId === a)?.objectionResult === 'ACCEPTED');
    const allAccepted = activeMembers(c).filter(notifiedOfAction).every((m) => m.objectionResult === 'ACCEPTED');
    const isReversed = allAccepted && accepted.length > 0;
    const next = clone(c);
    next.version = c.version + 1;
    // 푸는 사이 다른 계정이 이의를 냈으면 그 판단을 받을 수 있게 이의 접수에 둔다(C10·C16)
    const isUndecided = activeMembers(c).some((m) => m.objectionResult === 'SUBMITTED');
    if (isReversed) next.status = 'REVERSED';
    else next.status = isUndecided ? 'OBJECTED' : 'ACTIONED';
    if (isReversed) {
      next.outcomeLabel = 'HUMAN';
      next.closedAtMs = nowMs;
    }
    const reason = isReversed ? 'ALL_OBJECTIONS_ACCEPTED' : 'OBJECTIONS_DECIDED';
    const priorityGrants = await reversalPriority(this.d, c, r, accepted, approverId);
    const granted = priorityGrants.length > 0;
    const events: FraudCaseEventRecord[] = [
      isUndecided && !isReversed
        ? noteEvent(nextSeqOf(c), '이용 제한을 풀었음', nowMs)
        : { seq: nextSeqOf(c), kind: isReversed ? 'REVERSED' : 'ACTIONED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, reason, ...(granted ? { grants: priorityGrants } : {}) }, occurredAtMs: nowMs },
    ];
    if (granted) {
      events.push({ seq: nextSeqOf(c) + 1, kind: 'PRIORITY_GRANTED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, grants: priorityGrants }, occurredAtMs: nowMs });
      for (const note of await openCompensations(this.d, c, priorityGrants, approverId)) events.push(noteEvent(nextSeqOf(c) + events.length, note, nowMs));
    }
    next.events = [...c.events, ...events];
    return { next, events, label: accepted.length > 0 ? 'HUMAN' : null, noticeAccounts: accepted, priorityGrants };
  }

  /** 마무리 쓰기가 겨뤘다: 그새 작업 워커가 Done으로 끝냈으면 그대로 두고, 아니면 지금처럼 FAILED(CONFLICT)·412다 */
  async #afterFinishConflict(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    const now = await this.d.approvals.get(r.approvalId);
    if (now?.status === 'DONE') return;
    const failed = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
    if (failed.ok) await this.#executionFailed(r, nowMs);
    throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
  }

  /**
   * 두 곳 반영을 기다린다: 승인은 EXECUTING 그대로 두고 사건 기록에 ACTION_APPROVED(approved·waiting)만 남긴다(사건 상태·알림·라벨은 Done 때).
   * 이 기록이 있어야 마무리가 그 승인을 끝낸다(실행 도중인 승인을 먼저 끝내지 않게). 사건 판이 겨루면 한 번 다시 읽어 쓴다
   */
  async #markWaiting(r: FraudApprovalRecord, approverId: string, reason: string | null, decision: Record<string, unknown>, audit: CaseAuditRecord, nowMs: number): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await this.d.store.getCase(r.caseId);
      if (!cur) return;
      const ev: FraudCaseEventRecord = { seq: nextSeqOf(cur), kind: 'ACTION_APPROVED', actorId: approverId, note: reason, detail: { ...decision, approved: true, waiting: true }, occurredAtMs: nowMs };
      const next: FraudCaseRecord = { ...clone(cur), version: cur.version + 1, events: [...cur.events, ev] };
      const out = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'EXECUTING', from: ['EXECUTING'], approverId, reason, nowMs, case: { next, expectedVersion: cur.version, events: [ev], audit } });
      if (out.ok) {
        this.d.executionSignals?.execution('FRAUD_ACTION', 'waiting');
        return;
      }
      const now = await this.d.approvals.get(r.approvalId);
      if (!now || now.status !== 'EXECUTING') return;
    }
  }

  /** 곧바로 실행 실패(identity·행 쓰기·직접 보내기): 사건 기록 ACTION_FAILED와 ACTION_APPROVED(approved 거짓), 승인 FAILED, 실행 실패 건(§7.2 T15) */
  async #failNow(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, reason: string | null, decision: Record<string, unknown>, audit: CaseAuditRecord, nowMs: number): Promise<void> {
    const failedEvent: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'ACTION_FAILED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, action: r.action }, occurredAtMs: nowMs };
    const approvalEvent: FraudCaseEventRecord = { seq: failedEvent.seq + 1, kind: 'ACTION_APPROVED', actorId: approverId, note: reason, detail: { ...decision, approved: false }, occurredAtMs: nowMs };
    const next: FraudCaseRecord = { ...clone(c), version: c.version + 1, events: [...c.events, failedEvent, approvalEvent] };
    const out = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], approverId, reason, closeReason: 'FAILED', nowMs, case: { next, expectedVersion: c.version, events: [failedEvent, approvalEvent], audit } });
    if (!out.ok) {
      await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
      await this.#executionFailed(r, nowMs);
      throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    }
    await this.#executionFailed(r, nowMs);
  }

  /** 승인 업무 실행 실패 건(category FRAUD_ACTION, 결과 기한 = 연 때 + 1영업일, ADR-0422 결정 1). 건 열기 실패는 FAILED를 바꾸지 않는다 */
  async #executionFailed(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    this.d.executionSignals?.execution('FRAUD_ACTION', 'failed');
    try {
      await this.d.failureCases?.failed({ approvalId: r.approvalId, kind: 'FRAUD_ACTION', dueAtMs: addBusinessDays(calendarOf(this.d), nowMs, RESTRICTION_EXECUTION_BUSINESS_DAYS) }, nowMs);
    } catch {
      // 건 열기 실패는 승인 상태를 되돌리지 않는다
    }
  }

  /**
   * 두 곳 반영을 기다리는 예매 제한 승인을 마무리한다(작업 워커가 dispatchRestrictions 뒤에 부른다, ADR-0422 결정 1).
   * 처리 기한 차례로 50개 [가정]를 보고, 그 승인이 쓴 행마다 두 받는 곳이 그 판 이상 APPLIED이면 Done(미룬 일), 아니고 지금이 처리 기한 이상이면
   * FAILED(EXECUTION_DEADLINE)와 실행 실패 건이다. 상태는 EXECUTING일 때만 바꾼다(두 바퀴·두 파드가 겹쳐도 한 번)
   */
  async settleRestrictionExecutions(nowMs: number): Promise<{ done: number; waiting: number; failed: number }> {
    const tally = { done: 0, waiting: 0, failed: 0 };
    // 두 종류(FRAUD_ACTION·BOOKING_RESTRICTION)를 처리 기한 차례로 합쳐 한 바퀴에 50개 [가정]
    const fraud = (await this.d.approvals.waitingExecutions(RESTRICTION_SETTLE_BATCH)).map((r) => ({ dueMs: r.executionDueAtMs ?? 0, id: r.approvalId, run: () => this.#settleOne(structuredClone(r), nowMs) }));
    const abuse = ((await this.d.abuse?.waitingExecutions(RESTRICTION_SETTLE_BATCH)) ?? []).map((r) => ({ dueMs: r.executionDueAtMs ?? 0, id: r.approvalId, run: () => this.d.abuse!.settleExecution(r, nowMs) }));
    const batch = [...fraud, ...abuse].sort((a, b) => a.dueMs - b.dueMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, RESTRICTION_SETTLE_BATCH);
    for (const w of batch) {
      try {
        const out = await w.run();
        if (out !== 'skip') tally[out] += 1;
      } catch {
        // 한 승인의 오류는 다음 바퀴에 다시 본다
      }
    }
    return tally;
  }

  async #settleOne(r: FraudApprovalRecord, nowMs: number): Promise<'done' | 'waiting' | 'failed' | 'skip'> {
    const c = await this.d.store.getCase(r.caseId);
    if (c && this.#waitingMarked(c, r.approvalId)) {
      const rows = [...(await this.applier.rowsOfApproval(r.approvalId)).values()];
      let done = rows.length > 0 && this.d.restrictionDispatch !== undefined;
      for (const row of rows) {
        if (!done) break;
        done = await this.d.restrictionDispatch!.applied(row.accountId, row.version);
      }
      if (done) {
        const applied = new Map<string, AppliedRestriction>(rows.map((row) => [row.accountId, { restrictionId: row.restrictionId, version: row.version, untilMs: r.action === 'RESTRICT' ? row.untilMs : nowMs, state: row }]));
        return (await this.#finishRestriction({ r, approverId: r.approverId ?? r.requestedBy, reason: null, nowMs, applied })) === 'done' ? 'done' : 'skip';
      }
    }
    if (r.executionDueAtMs === undefined || r.executionDueAtMs === null || nowMs < r.executionDueAtMs) return 'waiting';
    const failedEvent: FraudCaseEventRecord | undefined = c
      ? { seq: nextSeqOf(c), kind: 'ACTION_FAILED', actorId: null, note: null, detail: { approvalId: r.approvalId, action: r.action, reason: EXECUTION_DEADLINE }, occurredAtMs: nowMs }
      : undefined;
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'FAILED',
      from: ['EXECUTING'],
      closeReason: EXECUTION_DEADLINE,
      nowMs,
      ...(c && failedEvent ? { case: { next: { ...clone(c), version: c.version + 1, events: [...c.events, failedEvent] }, expectedVersion: c.version, events: [failedEvent] } } : {}),
    });
    if (!out.ok) return 'skip';
    await this.#executionFailed(r, nowMs);
    return 'failed';
  }

  /**
   * 그 승인의 마지막 실행 기록이 '기다림'인가(ACTION_APPROVED waiting 참). 실행 도중(기다림을 아직 적지 않음)이거나 FAILED 뒤 다시 실행 중이면 거짓이다
   */
  #waitingMarked(c: FraudCaseRecord, approvalId: string): boolean {
    for (let i = c.events.length - 1; i >= 0; i--) {
      const e = c.events[i]!;
      if (e.detail?.approvalId !== approvalId) continue;
      if (e.kind === 'ACTION_APPROVED') return e.detail?.waiting === true;
      if (e.kind === 'ACTION_FAILED') return false;
    }
    return false;
  }
}
