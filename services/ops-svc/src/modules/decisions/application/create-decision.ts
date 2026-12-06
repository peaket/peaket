// 결정 기록 작성 유스케이스(F-04-21, 계획 §3.4).
// 순서: 멱등 재생 → 계기 원천 판정 → 저장. 재시도는 계기 원천이 죽어도 처음 결과를 201로 돌려준다.
import { triggerProblemOf, validateNewDecision, type DecisionRecord, type NewDecision } from '../domain/decision.js';
import { DecisionProblem, type DecisionIdempotency, type DecisionStore, type DecisionTriggerSource } from '../domain/ports.js';

export interface CreateDecisionDeps {
  readonly store: DecisionStore;
  readonly triggerSource: DecisionTriggerSource;
}

export class CreateDecision {
  constructor(private readonly deps: CreateDecisionDeps) {}

  async execute(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord> {
    validateNewDecision(input);

    // 같은 키·같은 지문이면 원천을 다시 읽지 않고 처음 결과를 돌려준다(계획 §3.3)
    const replay = await this.deps.store.findIdempotent(idem);
    if (replay) return replay;

    let verdict;
    try {
      verdict = await this.deps.triggerSource.verdictOf({ eventId: input.eventId, stage: input.triggerStage, rule: input.triggerRule });
    } catch (e) {
      if (e instanceof DecisionProblem) throw e;
      throw new DecisionProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);
    }

    const problem = triggerProblemOf(verdict);
    if (problem) throw problem;

    return this.deps.store.create(input, idem);
  }
}
