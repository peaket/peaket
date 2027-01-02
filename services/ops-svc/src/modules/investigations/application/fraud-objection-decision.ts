// 이의 판단: 인정·기각을 사건에 쓰고, 제한이 남은 계정은 풀기 승인을 요청하고, 결과를 알린다(F-04-13).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { addBusinessDays } from '../../cases/index.js';
import { ACTION_APPROVAL_BUSINESS_DAYS, decideObjections } from '../domain/fraud-action.js';
import { activeMembers, nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord } from '../domain/investigation.js';
import type { CaseAuditRecord, FraudApprovalRecord } from '../domain/ports.js';
import { lastActionResultRows, lastActionTargets } from './action-copies.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import { calendarOf, type FraudActionActor, type FraudActionsDeps } from './fraud-action-deps.js';
import { approvalRequestError, domainRule, openStatuses } from './fraud-action-rules.js';
import { notifiedOfAction } from './fraud-case-changes.js';
import { noteCase, noteEvent } from './fraud-case-notes.js';
import { openCompensations, priorityForAccount } from './fraud-objection-redress.js';

/** 이의 판단과 한 번에 쓸 것 */
export interface WrittenAlong {
  readonly events: readonly FraudCaseEventRecord[];
  readonly audit: CaseAuditRecord;
}

export class FraudObjectionDecision {
  constructor(
    private readonly d: Pick<
      FraudActionsDeps,
      'store' | 'approvals' | 'restrictions' | 'priority' | 'compensation' | 'copies' | 'tickets' | 'notifier' | 'calendar' | 'now'
    >,
  ) {}

  async decideObjections(actor: FraudActionActor & { accountId: string }, c: FraudCaseRecord, decisions: readonly { accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string }[], along?: WrittenAlong): Promise<FraudCaseRecord> {
    const restricted = this.d.restrictions ? await this.d.restrictions.activeForCase(c.caseId) : [];
    const restrictedIds = new Set(restricted.map((x) => x.accountId));
    const liftingAccountIds = await this.#liftingAccounts(c);
    const r = domainRule(() => decideObjections({ case: c, decisions, nowMs: this.d.now(), reversalComplete: false, restrictedAccountIds: [...restrictedIds], liftingAccountIds }));
    let next = { ...r.next, events: r.next.events.map((e) => (e.kind === 'OBJECTION_DECIDED' && e.actorId === null ? { ...e, actorId: actor.accountId } : e)) };
    let events = [...(along?.events ?? []), ...r.events].map((e) => (e.kind === 'OBJECTION_DECIDED' && e.actorId === null ? { ...e, actorId: actor.accountId } : e));
    const granted: Record<string, unknown>[] = [];
    // 제한이 걸린 계정의 우선 구매는 풀기가 끝난 뒤에 연다(제한 중에는 살 수 없다, forensic-replay §6.7.5)
    for (const d of decisions.filter((x) => x.decision === 'ACCEPTED' && !restrictedIds.has(x.accountId))) {
      const grants = await priorityForAccount(this.d, c, c.caseId, d.accountId, actor.accountId);
      if (grants.length > 0) {
        granted.push(...grants);
        // 사건 기록의 기본 키는 (사건, 순번)이다. next에도 넣어야 다음 기록이 같은 순번을 받지 않는다
        const priorityEvent: FraudCaseEventRecord = { seq: nextSeqOf(next), kind: 'PRIORITY_GRANTED', actorId: actor.accountId, note: null, detail: { accountId: d.accountId, grants }, occurredAtMs: this.d.now() };
        next = { ...next, events: [...next.events, priorityEvent] };
        events = [...events, priorityEvent];
      }
    }
    if (granted.length > 0) {
      for (const note of await openCompensations(this.d, c, granted, actor.accountId)) {
        const event = noteEvent(nextSeqOf(next), note, this.d.now());
        next = { ...next, events: [...next.events, event] };
        events = [...events, event];
      }
    }
    const actioned = activeMembers(next).filter(notifiedOfAction);
    if (next.status !== 'OBJECTED' && actioned.length > 0 && actioned.every((m) => m.objectionResult === 'ACCEPTED')) {
      next.events = next.events.filter((e) => !(e.kind === 'ACTIONED' && e.detail?.reason === 'OBJECTIONS_DECIDED'));
      events = events.filter((e) => !(e.kind === 'ACTIONED' && e.detail?.reason === 'OBJECTIONS_DECIDED'));
      next.status = 'REVERSED';
      next.outcomeLabel = 'HUMAN';
      next.closedAtMs = this.d.now();
      const reversed: FraudCaseEventRecord = { seq: nextSeqOf(next), kind: 'REVERSED', actorId: actor.accountId, note: null, detail: { reason: 'ALL_OBJECTIONS_ACCEPTED' }, occurredAtMs: this.d.now() };
      next = { ...next, events: [...next.events, reversed] };
      events.push(reversed);
    }
    if (r.liftAccountIds.length > 0) {
      const approvalId = randomUUID();
      const record: FraudApprovalRecord = {
        approvalId,
        caseId: c.caseId,
        eventId: c.eventId,
        action: 'LIFT_RESTRICTION',
        accountIds: r.liftAccountIds,
        targets: [],
        restrictionEndsAtMs: null,
        reason: '이의 인정',
        requestedBy: actor.accountId,
        requesterRole: actor.role,
        dueAtMs: addBusinessDays(calendarOf(this.d), this.d.now(), ACTION_APPROVAL_BUSINESS_DAYS),
        status: 'PENDING_APPROVAL',
        requestedAtMs: this.d.now(),
        approverId: null,
        approvedAtMs: null,
        closeReason: null,
        approvals: [],
      };
      const event: FraudCaseEventRecord = { seq: nextSeqOf(next), kind: 'ACTION_REQUESTED', actorId: actor.accountId, note: null, detail: { approvalId, action: 'LIFT_RESTRICTION', accountIds: r.liftAccountIds, targets: [], restrictionEndsAt: null, eventId: c.eventId }, occurredAtMs: this.d.now() };
      next = { ...next, approvalId, events: [...next.events, event] };
      try {
        await this.d.approvals.request(record, { events: [...events, event], caseNext: next, expectedVersion: c.version, ...(along ? { audit: along.audit } : {}) });
      } catch (e) {
        throw approvalRequestError(e);
      }
    } else {
      const out = await this.d.store.updateCase(next, c.version, events, along ? { audit: along.audit } : {});
      if (!out.ok) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    }
    if (this.d.copies) {
      for (const d of decisions) {
        // 이용 제한 풀기 승인이 남은 인정은 승인 실행 때 우선 구매와 함께 다시 쓴다(판이 같아 덮이지 않게).
        if (d.decision === 'ACCEPTED' && r.liftAccountIds.length > 0) continue;
        await writeActionCopies(this.d, {
          c: next,
          version: next.version,
          accounts: [d.accountId],
          targets: lastActionTargets(next),
          results: lastActionResultRows(next),
          priority: granted.filter((g) => g.accountId === d.accountId),
          objection: { state: d.decision, note: d.reason },
        });
      }
    }
    try {
      for (const id of r.liftAccountIds) await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId: c.caseId, accountId: id, decision: 'ACCEPTED', reason: next.members.find((m) => m.accountId === id)?.objectionDecisionReason ?? '', restrictionLifted: false });
      for (const d of decisions) if (d.decision === 'REJECTED') await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId: c.caseId, accountId: d.accountId, decision: 'REJECTED', reason: d.reason, restrictionLifted: false });
    } catch {
      await noteCase(this.d, c.caseId, 'NOTICE_FAILED');
    }
    return next;
  }

  /** 아직 끝나지 않은 풀기 승인의 대상 계정 */
  async #liftingAccounts(c: FraudCaseRecord): Promise<readonly string[]> {
    const last = c.approvalId ? await this.d.approvals.get(c.approvalId) : null;
    return last?.action === 'LIFT_RESTRICTION' && openStatuses.includes(last.status) ? last.accountIds : [];
  }
}
