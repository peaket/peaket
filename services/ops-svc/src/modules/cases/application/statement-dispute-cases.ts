// 정산 이의가 기각되면 그 정산서의 '정산 이의' 건을 닫는다(d5 §7.6 '정산 이의' 행, settlement §4.2 '기각').
import type { CsCaseStore } from '../domain/cs-case.js';
import type { CsCases } from './cs-cases.js';

/** 기각 사유의 원문은 payment-svc에만 둔다(settlement §4.2) */
const DISMISSED_NOTE = '정산 이의를 기각하고 파트너에게 다시 알렸습니다.';

export class StatementDisputeCases {
  constructor(
    private readonly store: Pick<CsCaseStore, 'findOpen'>,
    private readonly cases: Pick<CsCases, 'resolveAsSystem'>,
  ) {}

  async dismissed(statementId: string, actorId: string, nowMs: number): Promise<void> {
    const open = await this.store.findOpen('STATEMENT_DISPUTE', statementId);
    if (open) await this.cases.resolveAsSystem(open.caseId, DISMISSED_NOTE, nowMs, actorId);
  }
}
