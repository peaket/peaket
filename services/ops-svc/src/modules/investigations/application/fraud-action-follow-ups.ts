// 조치가 저장된 뒤 한 번만 하는 일: 팬 알림·정답 라벨·증거 묶음(F-04-13). 실패는 사건 기록 메모만 남긴다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import type { FraudCaseRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';
import { noteCase } from './fraud-case-notes.js';

/** 받은 사람에게 알릴 표 취소 결과 */
export interface HolderNotice {
  readonly accountId: string;
  readonly ticketIds: string[];
  readonly result: 'CANCELED' | 'EXCLUDED';
}

export class FraudActionFollowUps {
  #evidence: FraudActionsDeps['evidence'];
  constructor(private readonly d: Pick<FraudActionsDeps, 'evidence' | 'notifier' | 'labels' | 'store' | 'now'>) {
    this.#evidence = d.evidence;
  }

  /** InvestigationsModule이 같은 EvidenceBundles 인스턴스를 늦게 붙일 때 쓴다. */
  attachEvidence(evidence: NonNullable<FraudActionsDeps['evidence']>): void {
    this.#evidence = evidence;
  }

  /** 커밋 뒤의 팬 알림과 정답 라벨. 하나라도 실패하면 남은 것을 멈추고 사건 기록 메모만 남긴다 */
  async announceAction(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    next: FraudCaseRecord,
    approverId: string,
    o: { label: 'BOT' | 'HUMAN' | null; noticeAccounts: readonly string[]; holderNotices?: readonly HolderNotice[] },
  ): Promise<void> {
    const { eventId, caseId } = c;
    try {
      for (const h of o.holderNotices ?? []) await this.d.notifier.holderResult({ eventId, caseId, accountId: h.accountId, ticketIds: h.ticketIds, result: h.result });
      if (o.label) await this.d.labels.apply({ eventId, caseId, accountIds: o.noticeAccounts, label: o.label, source: o.label === 'HUMAN' ? 'FRAUD_APPEAL_ACCEPTED' : 'FRAUD_ACTIONED', version: next.version, actedBy: approverId });
      for (const accountId of o.noticeAccounts) {
        if (next.status === 'REVERSED') await this.d.notifier.restrictionLifted({ eventId, caseId, accountId });
        else await this.d.notifier.actionNotice({ eventId, caseId, accountId, action: r.action, ticketIds: r.targets.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId), restrictionEndsAtMs: r.restrictionEndsAtMs });
      }
    } catch {
      await noteCase(this.d, caseId, 'NOTICE_FAILED');
    }
  }

  async createEvidence(r: FraudApprovalRecord, c: FraudCaseRecord, actorId: string): Promise<void> {
    try {
      await this.#evidence?.autoCreate({ caseId: r.caseId, actorId });
    } catch {
      await noteCase(this.d, c.caseId, 'EVIDENCE_CREATE_FAILED');
    }
  }
}
