// F-04-21 관제 공연 리포트 도메인(docs/features/analytics.md §8.1~§8.3, docs/review/plans/F-04-21.md §4.2).
// 마감 실행 결과(gold.close_run_log)와 저장된 리포트 스냅샷을 계약 EventReport·EventReportSummary 모양으로 옮긴다.
// 지표를 다시 계산하지 않고, 원천에 없는 칸은 비운다. 개인 단위 값은 싣지 않는다.
// 도메인은 계약 생성물을 직접 가져오지 않는다(린트 규칙). 아래 모양은 openapi EventReport·EventReportSummary와 같다.

import { cell } from './markdown.js';
import { differenceLines, sectionMarkdown } from './report-section-markdown.js';
import { sectionsOf, type ReportExtras, type ReportSections, type SectionSource } from './report-sections.js';

/** 이번 슬라이스가 내는 마감 단계. 동결(FROZEN)은 계약 enum에만 두고 리포트 목록에는 내지 않는다(계획 §3 #9) */
export const REPORT_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export type ReportStage = (typeof REPORT_STAGES)[number];

export type StageResult = 'DONE' | 'FAILED' | 'TIMEOUT';

/** gold.close_run_log의 단계별 STAGE 실행 한 줄. 원천 값이라 단계 이름은 문자열로 받고 목록에서 R0~R3만 고른다 */
export interface StageRun {
  readonly stage: string;
  readonly runId: string;
  readonly result: StageResult;
  readonly finishedAtMs: number;
  readonly qualityFailed: readonly string[];
}

export type RuleGoldVerdict = 'HIT' | 'HOLD' | 'MISS';
export type DeferReason = 'SAMPLE_TOO_SMALL' | 'QUALITY_FAILED' | 'NOT_FINAL' | 'NO_BASELINE';

/** mtr_event_report.metrics 튜플 한 줄(계약에 없는 원천 칸은 옮기지 않는다) */
export interface ReportMetric {
  readonly name: string;
  readonly value?: number;
  readonly numerator?: number;
  readonly denominator?: number;
  readonly sampleSize?: number;
  readonly baselineMedian?: number;
  readonly baselineQ1?: number;
  readonly baselineQ3?: number;
  /** 기준선에 든 같은 규모 확정 회차 수 */
  readonly baselineCount?: number;
  readonly baselineMin?: number;
  readonly baselineMax?: number;
  readonly final: boolean;
}

/** F12 규칙 판정 한 줄. HIT·HOLD·MISS를 계약 verdict로 옮긴다 */
export interface ReportRuleCheck {
  readonly rule: string;
  readonly verdict: RuleGoldVerdict;
  readonly deferReason?: DeferReason;
  readonly decisionId?: string;
  /** 구간이 기준을 품어 걸림도 안 걸림도 아니다. 걸림으로 세지 않는다(analytics §6.4) */
  readonly borderline?: boolean;
  readonly metric?: string;
  /** 지표를 나눈 칸(예: 결제 실패 사유의 CARD_DECLINED). 회차 전체면 없다 */
  readonly dimension?: string;
  readonly value?: number;
  /** 걸리는 쪽 기준 글(rules.yml op·threshold, 예 '< 0.83') */
  readonly threshold?: string;
  readonly ciLow?: number;
  readonly ciHigh?: number;
}

export interface ReportQuality {
  readonly coverageOk: boolean;
  /** 다시 채울 수 없어 빠진 채 마감한 구간(토픽·파티션·위치만, ADR-0576) */
  readonly coverageDetail?: string;
}

/** 현재 판의 mtr_event_report에서 읽은 값. 없으면 ReportSource가 null을 준다 */
export interface ReportPayload {
  readonly eventId: string;
  readonly stage: ReportStage;
  readonly generatedAtMs: number;
  readonly metrics: readonly ReportMetric[];
  readonly ruleChecks: readonly ReportRuleCheck[];
  readonly quality: ReportQuality;
  /** 절의 원천(ADR-0703). 시험과 옛 원천에는 없다 */
  readonly sections?: SectionSource;
}

/** openapi EventReportSummary와 같은 모양(판 목록 한 줄) */
export interface ReportSummaryView {
  eventId?: string;
  stage?: ReportStage;
  status?: 'DONE' | 'DELAYED' | 'PENDING';
  closedAt?: string;
  qualityPassed?: boolean;
  rulesTriggered?: number;
  rulesDeferred?: number;
}

/** openapi EventReport.metrics와 같은 모양 */
export interface ReportMetricView {
  name?: string;
  numerator?: number;
  denominator?: number;
  value?: number;
  target?: string;
  baselineMedian?: number;
  baselineQ1?: number;
  baselineQ3?: number;
  baselineCount?: number;
  baselineMin?: number;
  baselineMax?: number;
  sampleSize?: number;
  final?: boolean;
}

/** openapi EventReport.ruleChecks와 같은 모양 */
export interface ReportRuleCheckView {
  rule?: string;
  verdict?: 'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED';
  deferReason?: 'SAMPLE_TOO_SMALL' | 'QUALITY_FAILED' | 'NOT_FINAL';
  decisionId?: string;
  borderline?: boolean;
  metric?: string;
  dimension?: string;
  value?: number;
  threshold?: string;
  ciLow?: number;
  ciHigh?: number;
}

/** openapi EventReport.quality와 같은 모양 */
export interface ReportQualityView {
  coverageOk?: boolean;
  coverageDetail?: string;
  realtimeDiffSeats?: number;
  realtimeDiffSalesWon?: number;
  realtimeDiffFunnelRatio?: number;
  settlementDiffWon?: number;
  notes?: string[];
}

/** openapi EventReport와 같은 모양 */
export interface ReportView extends ReportSections {
  eventId?: string;
  stage?: ReportStage;
  generatedAt?: string;
  metrics?: ReportMetricView[];
  ruleChecks?: ReportRuleCheckView[];
  quality?: ReportQualityView;
  decisionChecks?: ReportDecisionCheckView[];
}

/** openapi EventReport.decisionChecks 한 줄(지난 결정의 확인 줄, analytics §8.2 11번·§10.3 '확인 줄 규칙') */
export interface ReportDecisionCheckView {
  decisionId?: string;
  metric?: string;
  target?: string;
  observed?: number;
  suggestedResult?: 'MET' | 'NOT_MET' | 'INCONCLUSIVE';
}

/** 리포트 저장소가 보관하는 JSON 사본과 Markdown. API는 이 값을 다시 계산하지 않는다 */
export interface StoredReport {
  readonly eventId: string;
  readonly stage: string;
  readonly generatedAtMs: number;
  readonly report: ReportView;
  readonly markdown: string;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** stage의 가장 최근 실행. 같은 finishedAtMs면 뒤에 온 줄을 쓴다 */
export function latestRunOf(runs: readonly StageRun[], stage: string): StageRun | undefined {
  let latest: StageRun | undefined;
  for (const run of runs) {
    if (run.stage !== stage) continue;
    if (!latest || run.finishedAtMs >= latest.finishedAtMs) latest = run;
  }
  return latest;
}

/** stage의 가장 최근 DONE 실행. 없으면 undefined */
export function latestDoneRunOf(runs: readonly StageRun[], stage: string): StageRun | undefined {
  let latest: StageRun | undefined;
  for (const run of runs) {
    if (run.stage !== stage || run.result !== 'DONE') continue;
    if (!latest || run.finishedAtMs >= latest.finishedAtMs) latest = run;
  }
  return latest;
}

function countsOf(stored: StoredReport): { rulesTriggered: number; rulesDeferred: number } {
  const checks = stored.report.ruleChecks ?? [];
  return {
    rulesTriggered: checks.filter((c) => c.verdict === 'TRIGGERED').length,
    rulesDeferred: checks.filter((c) => c.verdict === 'DEFERRED').length,
  };
}

/**
 * 판 목록 한 줄(계획 §4.2). 최신 실행이 DONE이고 스냅샷이 있으면 DONE, 실행이 없으면 PENDING,
 * 그 밖(실패·시간 초과·스냅샷 없음)은 DELAYED다. closedAt은 마지막 DONE 실행의 finished_at이다.
 */
export function summaryOf(i: {
  readonly eventId: string;
  readonly stage: ReportStage;
  readonly runs: readonly StageRun[];
  readonly stored: StoredReport | null;
}): ReportSummaryView {
  const latest = latestRunOf(i.runs, i.stage);
  const lastDone = latestDoneRunOf(i.runs, i.stage);
  if (!latest) return { eventId: i.eventId, stage: i.stage, status: 'PENDING' };
  if (latest.result === 'DONE' && i.stored) {
    return {
      eventId: i.eventId,
      stage: i.stage,
      status: 'DONE',
      closedAt: iso(latest.finishedAtMs),
      qualityPassed: latest.qualityFailed.length === 0,
      ...countsOf(i.stored),
    };
  }
  return {
    eventId: i.eventId,
    stage: i.stage,
    status: 'DELAYED',
    ...(lastDone ? { closedAt: iso(lastDone.finishedAtMs) } : {}),
    qualityPassed: latest.qualityFailed.length === 0,
    ...(i.stored ? countsOf(i.stored) : {}),
  };
}

/** F12의 HIT·HOLD·MISS를 계약 verdict로 옮긴다. NO_BASELINE은 deferReason을 비우고 DEFERRED만 낸다(계획 §3.1) */
function ruleCheckOf(check: ReportRuleCheck): ReportRuleCheckView {
  const verdict = check.verdict === 'HIT' ? 'TRIGGERED' : check.verdict === 'HOLD' ? 'DEFERRED' : 'NOT_TRIGGERED';
  const deferReason =
    verdict === 'DEFERRED' && (check.deferReason === 'SAMPLE_TOO_SMALL' || check.deferReason === 'QUALITY_FAILED' || check.deferReason === 'NOT_FINAL')
      ? check.deferReason
      : undefined;
  return {
    rule: check.rule,
    verdict,
    ...(deferReason ? { deferReason } : {}),
    ...(check.decisionId ? { decisionId: check.decisionId } : {}),
    ...(check.borderline ? { borderline: true } : {}),
    ...(check.metric ? { metric: check.metric } : {}),
    ...(check.dimension ? { dimension: check.dimension } : {}),
    ...(check.value !== undefined ? { value: check.value } : {}),
    ...(check.threshold ? { threshold: check.threshold } : {}),
    ...(check.ciLow !== undefined ? { ciLow: check.ciLow } : {}),
    ...(check.ciHigh !== undefined ? { ciHigh: check.ciHigh } : {}),
  };
}

const THRESHOLD = /^\s*(<=|>=|<|>)\s*(-?\d+(?:\.\d+)?)\s*$/;
const GOAL_SIDE = { '<': '>=', '<=': '>', '>': '<=', '>=': '<' } as const;

/** 규칙은 걸리는 쪽을, 지표 카드는 지켜야 할 쪽을 보인다('< 0.83'이면 목표는 '>= 0.83'). 기준선과 견주는 규칙에는 고정 목표가 없다 */
export function targetOfThreshold(threshold: string | undefined): string | undefined {
  const m = THRESHOLD.exec(threshold ?? '');
  return m ? `${GOAL_SIDE[m[1] as keyof typeof GOAL_SIDE]} ${m[2]}` : undefined;
}

/** 회차 전체 값을 재는 규칙의 목표를 지표 이름으로 찾는다 */
function targetsByMetric(checks: readonly ReportRuleCheck[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const { metric, dimension, threshold } of checks) {
    const target = targetOfThreshold(threshold);
    if (metric && !dimension && target) out.set(metric, target);
  }
  return out;
}

function qualityOf({ quality, sections }: ReportPayload): ReportQualityView {
  const d = sections?.differences;
  return {
    coverageOk: quality.coverageOk,
    ...(quality.coverageDetail ? { coverageDetail: quality.coverageDetail } : {}),
    ...(d?.seats !== undefined ? { realtimeDiffSeats: d.seats } : {}),
    ...(d?.salesWon !== undefined ? { realtimeDiffSalesWon: d.salesWon } : {}),
    ...(d?.funnelRatio !== undefined ? { realtimeDiffFunnelRatio: d.funnelRatio } : {}),
    ...(d?.settlementWon !== undefined ? { settlementDiffWon: d.settlementWon } : {}),
    ...(sections && sections.qualityNotes.length > 0 ? { notes: [...sections.qualityNotes] } : {}),
  };
}

/**
 * 현재 판의 지표·규칙 판정·품질·절을 계약 EventReport로 옮긴다.
 * R0는 모든 지표가 잠정(final=false)이고, 견주지 못한 차이 숫자와 원천에 없는 칸은 넣지 않는다. 목표(target)는 그 지표를 재는 규칙의 기준에서 온다.
 */
export function eventReportOf(payload: ReportPayload, extras?: ReportExtras): ReportView {
  const targets = targetsByMetric(payload.ruleChecks);
  return {
    eventId: payload.eventId,
    stage: payload.stage,
    generatedAt: iso(payload.generatedAtMs),
    metrics: payload.metrics.map((m) => ({
      name: m.name,
      ...(targets.has(m.name) ? { target: targets.get(m.name)! } : {}),
      ...(m.value !== undefined ? { value: m.value } : {}),
      ...(m.numerator !== undefined ? { numerator: m.numerator } : {}),
      ...(m.denominator !== undefined ? { denominator: m.denominator } : {}),
      ...(m.sampleSize !== undefined ? { sampleSize: m.sampleSize } : {}),
      ...(m.baselineMedian !== undefined ? { baselineMedian: m.baselineMedian } : {}),
      ...(m.baselineQ1 !== undefined ? { baselineQ1: m.baselineQ1 } : {}),
      ...(m.baselineQ3 !== undefined ? { baselineQ3: m.baselineQ3 } : {}),
      ...(m.baselineCount !== undefined ? { baselineCount: m.baselineCount } : {}),
      ...(m.baselineMin !== undefined ? { baselineMin: m.baselineMin } : {}),
      ...(m.baselineMax !== undefined ? { baselineMax: m.baselineMax } : {}),
      final: payload.stage === 'R0' ? false : m.final === true,
    })),
    ruleChecks: payload.ruleChecks.map(ruleCheckOf),
    quality: qualityOf(payload),
    ...(payload.sections ? sectionsOf(payload.sections, extras) : {}),
  };
}

function numberCell(value: number | undefined): string {
  return value === undefined ? '—' : cell(value);
}

const VERDICT_LABEL = { TRIGGERED: '걸림', DEFERRED: '판정 보류', NOT_TRIGGERED: '안 걸림' } as const;
const SUGGESTION_LABEL = { MET: '달성', NOT_MET: '미달', INCONCLUSIVE: '판단 불가' } as const;
const DEFER_LABEL = { SAMPLE_TOO_SMALL: '표본 부족', QUALITY_FAILED: '품질 실패', NOT_FINAL: '마감 전' } as const;

/** 저장된 JSON과 같은 값으로 그리는 Markdown. 값은 서버가 만든 것만 넣고 원시 HTML을 그리지 않는다 */
export function markdownOf(report: ReportView): string {
  const lines: string[] = [];
  lines.push(`# ${cell(report.eventId)} ${cell(report.stage)} 리포트`, '');
  lines.push(`- 생성 시각: ${cell(report.generatedAt)}`);
  lines.push(`- 단계: ${cell(report.stage)}${report.stage === 'R0' ? ' (잠정)' : ''}`, '');

  lines.push('## 지표', '');
  lines.push('| 지표 | 값 | 분자 | 분모 | 표본 수 | 기준선(중앙값) | 잠정 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const m of report.metrics ?? []) {
    lines.push(
      `| ${cell(m.name)} | ${numberCell(m.value)} | ${numberCell(m.numerator)} | ${numberCell(m.denominator)} | ${numberCell(m.sampleSize)} | ${numberCell(m.baselineMedian)} | ${m.final === false ? '잠정' : '확정'} |`,
    );
  }
  lines.push('');

  lines.push('## 규칙 판정', '');
  lines.push('| 규칙 | 판정 | 보류 사유 | 결정 |');
  lines.push('| --- | --- | --- | --- |');
  for (const c of report.ruleChecks ?? []) {
    const reason = c.deferReason ? DEFER_LABEL[c.deferReason] : '—';
    lines.push(`| ${cell(c.rule)} | ${c.borderline ? '경계' : VERDICT_LABEL[c.verdict ?? 'NOT_TRIGGERED']} | ${cell(reason)} | ${cell(c.decisionId ?? '—')} |`);
  }
  lines.push('');

  lines.push(...sectionMarkdown(report));

  lines.push('## 데이터 품질', '');
  lines.push(`- 커버리지: ${report.quality?.coverageOk === true ? '통과' : '실패'}${report.quality?.coverageDetail ? ` (${cell(report.quality.coverageDetail)})` : ''}`);
  if (report.stageFlow) lines.push(...differenceLines(report.quality));
  lines.push('');

  if (report.decisionChecks && report.decisionChecks.length > 0) {
    lines.push('## 결정 확인', '');
    lines.push('| 결정 | 지표 | 목표 | 실제 | 시스템 제안 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const d of report.decisionChecks) {
      const suggestion = d.suggestedResult ? SUGGESTION_LABEL[d.suggestedResult] : '—';
      lines.push(`| ${cell(d.decisionId ?? '—')} | ${cell(d.metric ?? '—')} | ${cell(d.target ?? '—')} | ${numberCell(d.observed)} | ${cell(suggestion)} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * 원천 payload에서 저장용 JSON·Markdown 한 벌을 만든다. 리포트 생성 작업은 확인 줄(decisionChecks)을 붙여 부른다.
 * 확인 줄을 주지 않으면 그 칸을 싣지 않는다(시험·기본값).
 */
export function storedReportOf(payload: ReportPayload, decisionChecks?: readonly ReportDecisionCheckView[], extras?: ReportExtras): StoredReport {
  const report: ReportView = { ...eventReportOf(payload, extras), ...(decisionChecks ? { decisionChecks: decisionChecks.map((d) => ({ ...d })) } : {}) };
  return {
    eventId: payload.eventId,
    stage: payload.stage,
    generatedAtMs: payload.generatedAtMs,
    report,
    markdown: markdownOf(report),
  };
}
