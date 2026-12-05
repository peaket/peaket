// 결정 기록 단건 유스케이스(F-04-21, 계획 §3.4). 없는 ID는 404다.
import { decisionProblem, decisionViewOf, type DecisionView } from '../domain/decision.js';
import type { DecisionStore } from '../domain/ports.js';

export interface GetDecisionDeps {
  readonly store: DecisionStore;
}

export class GetDecision {
  constructor(private readonly deps: GetDecisionDeps) {}

  async execute(decisionId: string): Promise<DecisionView> {
    const record = await this.deps.store.get(decisionId);
    if (!record) throw decisionProblem('not-found');
    return decisionViewOf(record);
  }
}
