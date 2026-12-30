// 결정 기록 양식(d5 §7.2 '결정 기록 작성', analytics §10.3)의 칸과 검사. 되돌릴 조건은 서버에서 선택이지만 시안은 필수다.
import type { DecisionRecordInput, EventReport, EventReportRuleChecksItem } from '@peaket/api-client/model';
import type { DecisionKind, EvidenceStrength } from './decision-text';
import { isPercentMetric } from './report-text';
import type { ReportStage } from './report-view';

/** 글 한 칸의 상한(openapi DecisionRecordInput) */
export const DECISION_TEXT_MAX = 4_000;
export const PARTNER_NOTE_MAX = 500;

export interface DecisionDraft {
  rule: string;
  kind: DecisionKind;
  evidence: EvidenceStrength;
  summary: string;
  decision: string;
  metric: string;
  /** 다음 리포트가 저절로 견줄 수 있는 두 방향만 둔다(analytics §10.3 '확인 줄 규칙') */
  direction: '>=' | '<=';
  /** 사람이 읽는 단위로 적은 수(비율이면 %) */
  goal: string;
  checkAfterEvents: string;
  revertCondition: string;
  ref: string;
  /** 파트너에게 보일 글. 종류가 파트너 권고일 때만 쓴다(ADR-0705) */
  partnerNote: string;
}

export const triggeredRules = (report: EventReport): EventReportRuleChecksItem[] => (report.ruleChecks ?? []).filter((c) => c.verdict === 'TRIGGERED');

/** 화면에 적는 수 ↔ 서버의 목표 값(비율은 0~1) */
const toShown = (metric: string, value: number): string => String(isPercentMetric(metric) ? Number((value * 100).toFixed(4)) : value);
const toServer = (metric: string, shown: number): number => (isPercentMetric(metric) ? Number((shown / 100).toFixed(6)) : shown);

/** 계기를 고르면 기대 효과의 처음 값으로 그 규칙의 기준을 채운다(걸리는 쪽의 반대쪽이 목표다) */
export function effectOf(check: EventReportRuleChecksItem | undefined): Pick<DecisionDraft, 'metric' | 'direction' | 'goal'> {
  const metric = check?.metric ?? '';
  const [, operator, number] = /^\s*(<=|>=|<|>)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(check?.threshold ?? '') ?? [];
  return { metric, direction: operator?.startsWith('<') ? '>=' : '<=', goal: number === undefined ? '' : toShown(metric, Number(number)) };
}

export function emptyDraft(report: EventReport): DecisionDraft {
  const [first] = triggeredRules(report);
  return {
    rule: first?.rule ?? '',
    kind: 'OPERATING_DEFAULT',
    evidence: 'WEAK',
    summary: '',
    decision: '',
    ...effectOf(first),
    checkAfterEvents: '2',
    revertCondition: '',
    ref: '',
    partnerNote: '',
  };
}

export type DraftProblems = Partial<Record<keyof DecisionDraft, string>>;

const isWhole = (text: string): boolean => /^[1-9]\d{0,2}$/.test(text.trim());

export function problemsOf(draft: DecisionDraft): DraftProblems {
  const problems: DraftProblems = {};
  if (!draft.rule) problems.rule = '계기가 된 규칙을 골라 주세요';
  if (!draft.summary.trim()) problems.summary = '무엇을 보고 판단했는지 적어 주세요';
  if (!draft.decision.trim()) problems.decision = '무엇을 하기로 했는지 적어 주세요';
  if (!draft.metric) problems.metric = '효과를 확인할 지표를 골라 주세요';
  if (draft.goal.trim() === '' || !Number.isFinite(Number(draft.goal))) problems.goal = '목표 값을 숫자로 적어 주세요';
  if (!isWhole(draft.checkAfterEvents)) problems.checkAfterEvents = '확인할 회차 수를 1 이상으로 적어 주세요';
  if (!draft.revertCondition.trim()) problems.revertCondition = '언제 되돌릴지 적어 주세요';
  return problems;
}

export function inputOf(draft: DecisionDraft, eventId: string, stage: ReportStage): DecisionRecordInput {
  return {
    eventId,
    triggerRule: draft.rule,
    triggerStage: stage,
    kind: draft.kind,
    evidenceStrength: draft.evidence,
    summary: draft.summary.trim(),
    decision: draft.decision.trim(),
    expectedEffect: { metric: draft.metric, target: `${draft.direction}${toServer(draft.metric, Number(draft.goal))}`, checkAfterEvents: Number(draft.checkAfterEvents) },
    revertCondition: draft.revertCondition.trim(),
    ...(draft.ref.trim() ? { ref: draft.ref.trim() } : {}),
    ...(draft.kind === 'PARTNER_RECOMMENDATION' && draft.partnerNote.trim() ? { partnerNote: draft.partnerNote.trim() } : {}),
  };
}
