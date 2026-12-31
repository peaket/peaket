// 관제 콘솔에 주는 승인 업무·사건의 모습 만들기(F-04-13). 읽기만 한다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { activeMembers, type FraudCaseRecord, type FraudSnapshotRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import { appealOutcomeOf, caseView } from './case-views.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';
import { undeliveredOf } from './fraud-action-rules.js';
import { iso } from './iso.js';

export class FraudCaseViews {
  constructor(private readonly d: Pick<FraudActionsDeps, 'store' | 'now'>) {}

  /** 승인 업무 공통 칸(목록·상세). 사건을 보지 않는다. */
  #approvalBase(r: FraudApprovalRecord): Record<string, unknown> {
    return {
      approvalId: r.approvalId,
      kind: 'FRAUD_ACTION',
      targetRef: r.caseId,
      fraudAction: r.action,
      reasonCode: 'FRAUD_ACTION',
      reasonText: r.reason,
      requiredApprovals: 2,
      approvals: r.approvals,
      status: r.status,
      requestedBy: { adminAccountId: r.requestedBy, displayName: null, role: r.requesterRole ?? null },
      requestedAt: iso(r.requestedAtMs ?? r.nowMs ?? 0),
      // FAILED는 원인을 고친 뒤 같은 승인 ID로 다시 실행할 수 있다(openapi ApprovalRequest·승인 경로 6584, S-3)
      canApprove: r.status === 'PENDING_APPROVAL' || r.status === 'FAILED',
      dueAt: iso(r.dueAtMs),
      closeReason: r.closeReason,
      summaryViewedAt: null,
    };
  }

  /** 목록용 승인 업무. fraudCaseSummary는 null이고 사건의 묶음·고정 판을 읽지 않는다(openapi listOpsApprovalRequests). */
  approvalListView(r: FraudApprovalRecord): Record<string, unknown> {
    return { ...this.#approvalBase(r), fraudCaseSummary: null };
  }

  async approvalView(r: FraudApprovalRecord, c: FraudCaseRecord): Promise<Record<string, unknown>> {
    const targets = r.accountIds.map((accountId) => ({
      accountId,
      ticketIds: r.targets.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId),
      holderTicketIds: r.targets.filter((t) => t.payerAccountId === accountId && t.holderAccountId !== accountId).map((t) => t.ticketId),
      appealOutcome: c.members.find((m) => m.accountId === accountId)?.appealResult ?? 'NOT_REQUESTED',
    }));
    const cluster = await this.d.store.getCluster(c.clusterId).catch(() => null);
    const snapshot = await this.d.store.latestSnapshot(c.eventId).catch(() => null);
    const appealCounts = { accepted: 0, rejected: 0, expired: 0, submitted: 0, pending: 0 };
    for (const m of activeMembers(c)) {
      if (m.appealResult === 'ACCEPTED') appealCounts.accepted += 1;
      else if (m.appealResult === 'REJECTED') appealCounts.rejected += 1;
      else if (m.appealResult === 'EXPIRED') appealCounts.expired += 1;
      else if (m.appealResult === 'SUBMITTED') appealCounts.submitted += 1;
      else if (m.appealResult === 'PENDING') appealCounts.pending += 1;
    }
    return {
      ...this.#approvalBase(r),
      fraudCaseSummary: {
        caseId: c.caseId,
        eventId: c.eventId,
        ruleTrialId: c.ruleTrialId ?? null,
        reasonCategory: c.reasonCategory,
        accountCount: activeMembers(c).length,
        ticketCount: targets.reduce((n, t) => n + t.ticketIds.length, 0),
        purchaseCount: cluster?.purchaseCount ?? activeMembers(c).reduce((n, m) => n + m.ticketCount, 0),
        limitPerPerson: cluster?.limitPerPerson ?? 4,
        scoreBand: cluster?.scoreBand ?? 'HIGH',
        sharedAttributes: cluster?.sharedAttributes ?? [],
        signals: [...new Set(activeMembers(c).flatMap((m) => m.signals))],
        appealOutcome: appealOutcomeOf(c),
        appealNoticeMissingCount: undeliveredOf(r, c).length,
        appealCounts,
        investigatorOpinion: c.investigatorOpinion,
        cancelDeadlineAt: iso(c.cancelDeadlineAtMs),
        snapshotHash: snapshot?.invHash ?? '',
        targets,
      },
    };
  }

  caseView(c: FraudCaseRecord, snapshot: FraudSnapshotRecord | null, entryOpensAtMs?: number | null): Record<string, unknown> {
    return caseView(c, this.d.now(), snapshot, entryOpensAtMs);
  }
}
