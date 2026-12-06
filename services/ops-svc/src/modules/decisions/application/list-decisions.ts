// 결정 기록 목록 유스케이스(F-04-21, 계획 §3.4). 필터·커서는 저장소가 keyset으로 처리한다.
import { DECISION_UUID, decisionProblem, decisionViewOf, type DecisionView } from '../domain/decision.js';
import type { DecisionListFilter, DecisionStore } from '../domain/ports.js';

export interface ListDecisionsDeps {
  readonly store: DecisionStore;
}

export class ListDecisions {
  constructor(private readonly deps: ListDecisionsDeps) {}

  async execute(filter: DecisionListFilter): Promise<{ items: DecisionView[]; nextCursor: string | null }> {
    if (filter.eventId !== undefined && !DECISION_UUID.test(filter.eventId)) throw decisionProblem('invalid-body');
    if (!Number.isInteger(filter.limit) || filter.limit < 1 || filter.limit > 100) throw decisionProblem('invalid-body');
    const page = await this.deps.store.list(filter);
    return { items: page.items.map(decisionViewOf), nextCursor: page.nextCursor };
  }
}
