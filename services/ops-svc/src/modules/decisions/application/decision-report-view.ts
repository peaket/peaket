// 리포트가 쓸 결정 기록 순수 함수(F-04-21 A-T15, 계획 §4).
// 이 슬라이스는 reports 모듈을 고치지 않는다. 리포트 생성 작업(후속)이 이 함수와 DecisionStore.awaitingForEvent·decisionIdFor를 부른다.
import { DECISION_STAGES, type DecisionRecord, type DecisionStage } from '../domain/decision.js';

export interface DecisionCheckView {
  decisionId: string;
  metric: string;
  target: string;
  observed: number;
}

/**
 * 확인 대기 결정 가운데 계기 단계가 리포트 단계보다 앞선 것만 고른다.
 * observed는 리포트의 같은 이름 지표 값이다. 지표가 없거나 값이 없으면 그 결정을 뺀다(A-T15).
 */
export function decisionChecksOf(
  decisions: readonly DecisionRecord[],
  report: { stage: DecisionStage; metrics: readonly { name: string; value?: number }[] },
): DecisionCheckView[] {
  const stageIndex = DECISION_STAGES.indexOf(report.stage);
  const out: DecisionCheckView[] = [];
  for (const decision of decisions) {
    if (decision.status !== 'AWAITING_CHECK') continue;
    if (DECISION_STAGES.indexOf(decision.triggerStage) >= stageIndex) continue;
    const metric = report.metrics.find((m) => m.name === decision.expectedEffect.metric);
    if (!metric || metric.value === undefined) continue;
    out.push({
      decisionId: decision.decisionId,
      metric: decision.expectedEffect.metric,
      target: decision.expectedEffect.target,
      observed: metric.value,
    });
  }
  return out;
}

/**
 * ruleChecks의 decisionId가 비어 있으면 회차·단계·규칙으로 찾은 ID를 채운다. 이미 있으면 그대로 둔다.
 * 입력은 고치지 않는다.
 */
export function withDecisionIds(
  ruleChecks: readonly { rule: string; decisionId?: string }[],
  idsByRule: ReadonlyMap<string, string>,
): { rule: string; decisionId?: string }[] {
  return ruleChecks.map((check) => {
    if (check.decisionId !== undefined) return { rule: check.rule, decisionId: check.decisionId };
    const found = idsByRule.get(check.rule);
    return found === undefined ? { rule: check.rule } : { rule: check.rule, decisionId: found };
  });
}
