// 결정 기록과 공연 리포트 사이의 두 어댑터(컨텍스트 경계: reports 모듈은 index.ts로만 가져온다).
// - ReportTriggerSource: 작성 때 계기 회차·단계의 저장된 리포트 판에서 규칙 판정을 읽는다(analytics §10.3).
// - reportDecisionLookup: 리포트 생성 작업이 판에 붙일 확인 줄 씨앗과 규칙별 결정 ID를 결정 저장소에서 읽는다.
import type { DecisionCheckSeed, DecisionLookup, ReportStage, ReportStore } from '../../reports/index.js';
import type { DecisionStage } from '../domain/decision.js';
import type { DecisionStore, DecisionTriggerSource, TriggerVerdict } from '../domain/ports.js';

export class ReportTriggerSource implements DecisionTriggerSource {
  constructor(private readonly reports: ReportStore) {}

  async verdictOf(i: { readonly eventId: string; readonly stage: DecisionStage; readonly rule: string }): Promise<TriggerVerdict | undefined> {
    const stored = await this.reports.get(i.eventId, i.stage);
    if (!stored) return undefined;
    return stored.report.ruleChecks?.find((c) => c.rule === i.rule)?.verdict;
  }
}

export function reportDecisionLookup(store: DecisionStore): DecisionLookup {
  return {
    async awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionCheckSeed[]> {
      const rows = await store.awaitingBefore(beforeMs, excludeEventId, limit);
      return rows.map((r) => ({ decisionId: r.decisionId, metric: r.expectedEffect.metric, target: r.expectedEffect.target }));
    },
    async latestPerRule(eventId: string, stage: ReportStage): Promise<ReadonlyMap<string, string>> {
      const rows = await store.latestPerRule(eventId, stage);
      return new Map(rows.map((r) => [r.triggerRule, r.decisionId]));
    },
  };
}
