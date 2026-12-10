// 끝난 부정 예매 사건(ACTIONED·CLEARED·REVERSED) 전체 읽기. 조사 모듈의 공개 포트(listCases)만 쓴다.
// 기획사 보고는 회차 전체를 세므로 커서를 끝까지 넘긴다(증거 묶음 listClosedCases와 같은 조건·같은 페이지 크기).
import type { FraudCaseRecord, FraudCaseStatus } from '../../investigations/index.js';
import type { ClosedFraudCases } from '../domain/ports.js';

/** 기획사 보고가 세는 끝난 사건 상태(forensic-replay.md §6.7.7) */
export const CLOSED_FRAUD_STATUSES: readonly FraudCaseStatus[] = ['ACTIONED', 'CLEARED', 'REVERSED'];

export interface InvestigationCasePageSource {
  listCases(q: { eventId?: string; status?: readonly FraudCaseStatus[]; cursor?: string; limit: number }): Promise<{ items: FraudCaseRecord[]; nextCursor: string | null }>;
}

export class InvestigationClosedCases implements ClosedFraudCases {
  constructor(private readonly store: InvestigationCasePageSource) {}

  async listClosed(eventId: string): Promise<readonly FraudCaseRecord[]> {
    const out: FraudCaseRecord[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.store.listCases({ eventId, status: CLOSED_FRAUD_STATUSES, limit: 1_000, ...(cursor ? { cursor } : {}) });
      out.push(...page.items);
      if (page.nextCursor === null) return out;
      if (page.nextCursor === cursor) throw new Error('fraud case cursor가 앞으로 가지 않는다');
      cursor = page.nextCursor;
    }
  }
}
