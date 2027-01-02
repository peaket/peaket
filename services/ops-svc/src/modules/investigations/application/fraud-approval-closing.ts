// 실행하지 않고 승인을 닫는 일: 반려·철회·만료(F-04-13). 승인 상태와 사건·기록·감사를 한 번에 쓰고, 반려·만료면 그 뒤 양도 잠금을 푼다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import type { FraudApprovalStatus } from '../domain/fraud-action.js';
import { nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import type { FraudActionActor, FraudActionsDeps } from './fraud-action-deps.js';
import type { FraudApproverChecks } from './fraud-approver-checks.js';
import { clone } from './fraud-case-changes.js';
import { noteCase } from './fraud-case-notes.js';
import type { FraudCaseViews } from './fraud-case-views.js';
import { releaseLocks } from './fraud-transfer-locks.js';

const DECIDABLE: readonly FraudApprovalStatus[] = ['PENDING_APPROVAL', 'FAILED'];

/** 승인 업무와 그 사건. 하나라도 없으면 404 */
export async function approvalWithCase(d: Pick<FraudActionsDeps, 'approvals' | 'store'>, approvalId: string): Promise<{ r: FraudApprovalRecord; c: FraudCaseRecord }> {
  const r = await d.approvals.get(approvalId);
  if (!r) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
  const c = await d.store.getCase(r.caseId);
  if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
  return { r, c };
}

/** 조치 업무가 실행 없이 닫힌 뒤의 사건 상태. 풀기는 상태를 바꾸지 않는 요청이라 이의 접수에 남아야 다시 요청할 수 있다(forensic-replay §6.7.4 C16) */
function statusAfterClosing(r: FraudApprovalRecord, c: FraudCaseRecord): FraudCaseRecord['status'] {
  if (r.action === 'LIFT_RESTRICTION') return 'OBJECTED';
  return c.events.some((e) => e.kind === 'ACTION_EXECUTED') ? 'ACTIONED' : 'INVESTIGATING';
}

/** 조치 업무를 닫고(반려·철회·만료) 사건을 status로 되돌린다 */
function closedCase(c: FraudCaseRecord, status: FraudCaseRecord['status'], reason: string, actorId: string | null, nowMs: number): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  const event: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'ACTION_CLOSED', actorId, note: null, detail: { reason }, occurredAtMs: nowMs };
  return { next: { ...clone(c), status, version: c.version + 1, events: [...c.events, event] }, events: [event] };
}

export class FraudApprovalClosing {
  constructor(
    private readonly d: Pick<FraudActionsDeps, 'store' | 'approvals' | 'locks' | 'alerts' | 'now'>,
    private readonly approvers: FraudApproverChecks,
    private readonly views: FraudCaseViews,
  ) {}

  /** 승인·반려·철회할 수 있는 업무인가. 기한이 지났으면 먼저 만료로 닫고 거절한다 */
  async assertDecidable(r: FraudApprovalRecord, c: FraudCaseRecord, nowMs: number): Promise<void> {
    if (nowMs >= r.dueAtMs) {
      await this.expireApproval(r, c, nowMs);
      throw new ProblemError({ type: 'approval-not-pending', detail: '승인 기한이 지났습니다' });
    }
    if (!DECIDABLE.includes(r.status)) throw new ProblemError({ type: 'approval-not-pending' });
  }

  async reject(requestedId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const { r, c } = await approvalWithCase(this.d, requestedId);
    // 기록에는 저장된 ID를 쓴다(요청의 대소문자가 다르면 기록끼리 이어지지 않는다)
    const { approvalId } = r;
    await this.assertDecidable(r, c, nowMs);
    if (actor.accountId === r.requestedBy || !(await this.approvers.eligible(actor.accountId, actor.role))) {
      await this.approvers.denied(actor, r, c, 'FRAUD_ACTION_REJECT');
      throw new ProblemError({ type: 'fraud-approver-ineligible', detail: actor.accountId === r.requestedBy ? '요청자는 반려할 수 없습니다' : '승인할 수 없는 사람입니다' });
    }
    if (reason.trim() === '') throw new ProblemError({ type: 'approval-reason-required', detail: '반려 이유가 필요합니다' });
    const next = closedCase(c, statusAfterClosing(r, c), 'REJECTED', actor.accountId, nowMs);
    const approvalEvent: FraudCaseEventRecord = { seq: nextSeqOf(next.next), kind: 'ACTION_REJECTED', actorId: actor.accountId, note: reason, detail: { approvalId, reason, reasonKind: 'REJECTED' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId,
      status: 'REJECTED',
      from: ['PENDING_APPROVAL', 'FAILED'],
      approverId: actor.accountId,
      reason,
      closeReason: 'REJECTED',
      nowMs,
      case: { next: { ...next.next, events: [...next.next.events, approvalEvent] }, expectedVersion: c.version, events: [...next.events, approvalEvent], audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_REJECTED', approvalId, approverId: actor.accountId }, nowMs } },
    });
    if (!out.ok) throw new ProblemError({ type: 'approval-not-pending' });
    try {
      await releaseLocks(this.d, r.caseId, r.eventId, r.accountIds, actor.accountId, 'ACTION_CLOSED');
    } catch {
      await noteCase(this.d, c.caseId, 'LOCK_RELEASE_FAILED');
    }
    return this.views.approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next.next);
  }

  async withdraw(requestedId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const r = await this.d.approvals.get(requestedId);
    if (!r) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
    const { approvalId } = r;
    if (actor.accountId !== r.requestedBy) throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '요청자만 철회할 수 있습니다' });
    const c = await this.d.store.getCase(r.caseId);
    if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    await this.assertDecidable(r, c, nowMs);
    const next = closedCase(c, statusAfterClosing(r, c), 'WITHDRAWN', actor.accountId, nowMs);
    const approvalEvent: FraudCaseEventRecord = { seq: nextSeqOf(next.next), kind: 'ACTION_REJECTED', actorId: actor.accountId, note: reason, detail: { approvalId, reason, closeReason: 'WITHDRAWN' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId,
      status: 'WITHDRAWN',
      from: ['PENDING_APPROVAL', 'FAILED'],
      closeReason: reason,
      nowMs,
      case: {
        next: { ...next.next, events: [...next.next.events, approvalEvent] },
        expectedVersion: c.version,
        events: [...next.events, approvalEvent],
        audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_WITHDRAWN', approvalId, requesterId: actor.accountId }, nowMs },
      },
    });
    if (!out.ok) throw new ProblemError({ type: 'approval-not-pending' });
    return this.views.approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next.next);
  }

  async expireApproval(r: FraudApprovalRecord, c: FraudCaseRecord, nowMs: number): Promise<boolean> {
    if (r.status !== 'PENDING_APPROVAL' && r.status !== 'FAILED') return false;
    const next = closedCase(c, statusAfterClosing(r, c), 'EXPIRED', null, nowMs);
    const expiredEvent: FraudCaseEventRecord = { seq: nextSeqOf(next.next), kind: 'ACTION_EXPIRED', actorId: null, note: null, detail: { approvalId: r.approvalId, reason: 'EXPIRED' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'EXPIRED',
      from: ['PENDING_APPROVAL', 'FAILED'],
      closeReason: 'EXPIRED',
      nowMs,
      case: { next: { ...next.next, events: [...next.next.events, expiredEvent] }, expectedVersion: c.version, events: [...next.events, expiredEvent], audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_EXPIRED', approvalId: r.approvalId }, nowMs } },
    });
    if (out.ok) {
      try {
        await releaseLocks(this.d, r.caseId, r.eventId, r.accountIds, c.assigneeId, 'ACTION_CLOSED');
      } catch {
        await noteCase(this.d, c.caseId, 'LOCK_RELEASE_FAILED');
      }
      try {
        await this.d.alerts?.approvalExpired?.({ eventId: r.eventId, approvalId: r.approvalId, action: r.action });
      } catch {
        await noteCase(this.d, c.caseId, 'NOTICE_FAILED');
      }
    }
    return out.ok;
  }
}
