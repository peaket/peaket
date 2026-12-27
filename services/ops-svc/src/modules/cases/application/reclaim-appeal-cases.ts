// 양도 회수 소명의 CS 처리함 건(APPEAL, category RECLAIM, ADR-0623). 건이 열려 있는 동안 계정 병합을 막고, 기한은 승인 업무의 기한을 이어받는다.
import type { CsCaseStore } from '../domain/cs-case.js';
import type { CsAppealStore } from '../domain/verification-appeal.js';
import type { CsCases } from './cs-cases.js';
import type { ReceiveCaseRequested } from './receive-case-requested.js';

const NOTES = {
  RECLAIMED: '양도 회수를 실행했음(시스템이 닫음)',
  NOT_RECLAIMED: '양도 회수를 하지 않기로 했음(시스템이 닫음)',
} as const;

export class ReclaimAppealCsCases {
  constructor(
    private readonly receive: Pick<ReceiveCaseRequested, 'handle'>,
    private readonly store: Pick<CsCaseStore, 'findOpen'> & Pick<CsAppealStore, 'linkAppealAccount'>,
    private readonly cases: Pick<CsCases, 'resolveAsSystem'>,
  ) {}

  async open(i: { appealId: string; accountId: string; submittedAtMs: number; dueAtMs: number; nowMs: number }): Promise<void> {
    // 계정을 먼저 적어야 건이 열릴 때 병합 막기가 바로 간다(ADR-0415)
    await this.store.linkAppealAccount({ appealId: i.appealId, accountId: i.accountId, nowMs: i.nowMs });
    await this.receive.handle(
      { eventKey: i.appealId, kind: 'APPEAL', sourceId: i.appealId, category: 'RECLAIM', createdAt: new Date(i.submittedAtMs).toISOString() },
      i.nowMs,
      { inheritedDueMs: i.dueAtMs },
    );
  }

  async close(i: { appealId: string; outcome: 'RECLAIMED' | 'NOT_RECLAIMED'; nowMs: number }): Promise<void> {
    const open = await this.store.findOpen('APPEAL', i.appealId);
    if (open) await this.cases.resolveAsSystem(open.caseId, NOTES[i.outcome], i.nowMs);
  }
}
