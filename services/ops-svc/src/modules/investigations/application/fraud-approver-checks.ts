// 조치 승인자의 재인증·자격·요약 열람 확인과, 자격 없는 시도의 접속기록(F-04-13).
// 정본: docs/features/forensic-replay.md §6.4·§6.7.4~§6.7.8.
import { ProblemError } from '@peaket/platform';
import { approvalDecisionCheck } from '../domain/fraud-action.js';
import { DAY } from '../domain/fraud-evidence.js';
import type { FraudCaseRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import type { FraudActionActor, FraudActionsDeps } from './fraud-action-deps.js';
import { domainRule } from './fraud-action-rules.js';

/** 승인 판단: 요약을 본 시각과 뺄 대상을 뺀 실행 범위 */
export interface ApprovalScope {
  readonly viewedAt: number | null;
  readonly excludedAccounts: ReadonlySet<string>;
  readonly excludedTickets: ReadonlySet<string>;
  readonly targetAccounts: readonly string[];
  readonly nowMs: number;
}

export class FraudApproverChecks {
  constructor(private readonly d: Pick<FraudActionsDeps, 'approverIdentity' | 'reauth' | 'approvals' | 'access' | 'now'>) {}

  async assertReauthenticated(actor: FraudActionActor, reauthToken: string | undefined): Promise<void> {
    if (!this.d.reauth || !reauthToken) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    let verified: { accountId: string };
    try {
      verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId ?? '', act: 'APPROVAL' });
    } catch {
      throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    }
    if (verified.accountId !== actor.accountId) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
  }

  /** 승인할 자격이 없거나 요청자 본인이면 접속기록에 남기고 거절한다 */
  async assertEligibleApprover(r: FraudApprovalRecord, c: FraudCaseRecord, actor: FraudActionActor): Promise<void> {
    const eligible = await this.eligible(actor.accountId, actor.role);
    if (!eligible || actor.accountId === r.requestedBy) {
      await this.denied(actor, r, c, 'FRAUD_ACTION_APPROVE');
      throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '승인할 수 없는 사람입니다' });
    }
  }

  /** 승인자의 지정·요약 열람·이유를 확인하고, 뺄 대상을 뺀 실행 범위를 준다 */
  async approvalScope(
    r: FraudApprovalRecord,
    actor: FraudActionActor,
    body: { reason?: string; excludeAccountIds?: string[]; excludeTicketIds?: string[] },
    nowMs: number,
  ): Promise<ApprovalScope> {
    const viewedAt = await this.d.approvals.summaryViewedAt({ approvalId: r.approvalId, adminAccountId: actor.accountId });
    const designations = await this.#designations(actor.accountId);
    const recentlyRevoked = (await this.#recentRevocations(actor.accountId)).filter((x) => x.revokedAtMs > nowMs - 90 * DAY).map((x) => x.kind);
    const check = domainRule(() => approvalDecisionCheck({
      action: r.action,
      requesterId: r.requestedBy,
      approverId: actor.accountId,
      role: actor.role,
      designations,
      recentlyRevoked,
      reason: body.reason ?? null,
      viewedAtMs: viewedAt,
      requestedAccountIds: r.accountIds,
      requestedTicketIds: r.targets.map((t) => t.ticketId),
      ...(body.excludeAccountIds ? { excludeAccountIds: body.excludeAccountIds } : {}),
      ...(body.excludeTicketIds ? { excludeTicketIds: body.excludeTicketIds } : {}),
    }));
    const excludedAccounts = new Set(check.excludedAccounts);
    return { viewedAt, excludedAccounts, excludedTickets: new Set(check.excludedTickets), targetAccounts: r.accountIds.filter((a) => !excludedAccounts.has(a)), nowMs };
  }

  async eligible(accountId: string, role: string): Promise<boolean> {
    if (role !== 'commander' || !this.d.approverIdentity) return false;
    try {
      const designations = await this.d.approverIdentity.designations(accountId);
      const revoked = (await this.d.approverIdentity.recentlyRevoked(accountId)).filter((x) => x.revokedAtMs > this.d.now() - 90 * DAY);
      return !designations.includes('PSEUDONYM_HANDLER') && !revoked.some((x) => x.kind === 'PSEUDONYM_HANDLER');
    } catch {
      return false;
    }
  }

  async denied(actor: FraudActionActor & { accountId: string }, r: FraudApprovalRecord, c: FraudCaseRecord, action: string): Promise<void> {
    await this.d.access?.record({ accountId: actor.accountId, role: actor.role ?? 'viewer', action, caseId: c.caseId, eventId: c.eventId, detail: { approvalId: r.approvalId }, outcome: 'DENIED' });
  }

  async #designations(accountId: string): Promise<readonly string[]> {
    if (!this.d.approverIdentity) throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '승인할 수 없는 사람입니다' });
    try {
      return await this.d.approverIdentity.designations(accountId);
    } catch {
      throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '승인 자격을 확인할 수 없습니다' });
    }
  }

  async #recentRevocations(accountId: string): Promise<readonly { kind: string; revokedAtMs: number }[]> {
    if (!this.d.approverIdentity) throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '승인할 수 없는 사람입니다' });
    try {
      return await this.d.approverIdentity.recentlyRevoked(accountId);
    } catch {
      throw new ProblemError({ type: 'fraud-approver-ineligible', detail: '승인 자격을 확인할 수 없습니다' });
    }
  }
}
