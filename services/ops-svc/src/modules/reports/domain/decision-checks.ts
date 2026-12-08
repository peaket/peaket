// 판에 붙이는 지난 결정의 확인 줄과 규칙 판정 줄의 결정 ID(docs/features/analytics.md §8.2 11번, §10.3 '확인 줄 규칙' [가정]).
// 지표를 다시 계산하지 않고 이 판의 지표 값(차원이 빈 줄)과 결정의 목표 글만 견준다. 확정은 commander가 결정 고치기로 한다.
import type { ReportDecisionCheckView, ReportPayload, ReportView } from './report.js';

/** 판 하나에 붙이는 확인 대기 결정의 상한(analytics §10.3 [가정]) */
export const DECISION_CHECK_LIMIT = 20;

export type SuggestedResult = NonNullable<ReportDecisionCheckView['suggestedResult']>;

/** 확인 줄의 씨앗: 다른 회차의 확인 대기 결정 한 건(결정 시각이 늦은 차례로 온다) */
export interface DecisionCheckSeed {
  readonly decisionId: string;
  readonly metric: string;
  readonly target: string;
}

/** 목표 글 '>=x'·'<=x'(x는 수)만 읽는다. 그 밖은 undefined(판단 불가) */
const TARGET = /^\s*(>=|<=)\s*(-?\d+(?:\.\d+)?)\s*$/;

function targetOf(text: string): { readonly op: '>=' | '<='; readonly value: number } | undefined {
  const m = TARGET.exec(text);
  if (!m) return undefined;
  const value = Number(m[2]);
  return Number.isFinite(value) ? { op: m[1] as '>=' | '<=', value } : undefined;
}

/** 확정 값만 견준다. 잠정·값 없음·목표 글을 못 읽음은 판단 불가다 */
export function suggestedResultOf(target: string, metric: { readonly value?: number; readonly final?: boolean } | undefined): SuggestedResult {
  const t = targetOf(target);
  if (!t || !metric || metric.final !== true || metric.value === undefined) return 'INCONCLUSIVE';
  const met = t.op === '>=' ? metric.value >= t.value : metric.value <= t.value;
  return met ? 'MET' : 'NOT_MET';
}

/** 씨앗마다 이 판의 같은 이름 지표 값과 시스템 제안을 붙인다. 씨앗 차례(결정 시각이 늦은 차례)를 그대로 둔다 */
export function decisionChecksOf(report: ReportView, seeds: readonly DecisionCheckSeed[]): ReportDecisionCheckView[] {
  const byName = new Map((report.metrics ?? []).filter((m) => m.name !== undefined).map((m) => [m.name!, m] as const));
  return seeds.slice(0, DECISION_CHECK_LIMIT).map((seed) => {
    const metric = byName.get(seed.metric);
    return {
      decisionId: seed.decisionId,
      metric: seed.metric,
      target: seed.target,
      ...(metric?.value !== undefined ? { observed: metric.value } : {}),
      suggestedResult: suggestedResultOf(seed.target, metric),
    };
  });
}

/** 규칙 판정 줄에 결정 ID를 붙인다(규칙 이름 → 같은 회차·규칙·단계의 철회되지 않은 가장 늦은 결정). 없으면 원천 값을 둔다 */
export function withRuleDecisions(payload: ReportPayload, latestByRule: ReadonlyMap<string, string>): ReportPayload {
  if (latestByRule.size === 0) return payload;
  return {
    ...payload,
    ruleChecks: payload.ruleChecks.map((c) => {
      const decisionId = latestByRule.get(c.rule) ?? c.decisionId;
      return decisionId ? { ...c, decisionId } : c;
    }),
  };
}
