// 결정 기록 수정 유스케이스(F-04-21, 계획 §3.4).
// If-Match(강한 ETag)를 직접 읽어 428·412를 가르고, 상태 전이는 patchedDecision이 본다.
import { decisionProblem, parseIfMatch, patchedDecision, type DecisionPatch, type DecisionRecord } from '../domain/decision.js';
import type { DecisionStore } from '../domain/ports.js';

export interface UpdateDecisionDeps {
  readonly store: DecisionStore;
}

export class UpdateDecision {
  constructor(private readonly deps: UpdateDecisionDeps) {}

  async execute(decisionId: string, ifMatch: string | undefined, patch: DecisionPatch): Promise<DecisionRecord> {
    const current = await this.deps.store.get(decisionId);
    if (!current) throw decisionProblem('not-found');

    const version = parseIfMatch(ifMatch);
    if (version === null) throw decisionProblem('precondition-required');
    if (version !== current.version) throw decisionProblem('precondition-failed');

    const next = patchedDecision(current, patch);
    const updated = await this.deps.store.update(next, current.version);
    // 그사이 다른 사람이 고쳤다
    if (!updated) throw decisionProblem('precondition-failed');
    return updated;
  }
}
