// 공연 리포트 응답(openapi EventReport·EventReportSummary)을 화면의 말로 옮긴다(docs/features/analytics.md §4.2·§6.4·§8.2·§8.3).
import type { EventReportMetricsItem, EventReportRuleChecksItem, EventReportSummary } from '@peaket/api-client/model';
import { metricValueText } from './report-text';

export const REPORT_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export type ReportStage = (typeof REPORT_STAGES)[number];

/** 판마다 언제 나오고 무엇이 확정되는가(analytics §4.2) */
export const STAGE_TEXT: Record<ReportStage, { name: string; when: string; settles: string }> = {
  R0: { name: '잠정', when: '판매 종료 30분 뒤', settles: '진입·입장·홀드 경합' },
  R1: { name: '1차 확정', when: '다음 영업일 10시', settles: '매진 시각·결제·전환율' },
  R2: { name: '2차 확정', when: '오픈 7일 뒤', settles: '봇·이의 제기·CS' },
  R3: { name: '최종 확정', when: '공연 다음 영업일 10시', settles: '환불·정산·현장 입장' },
};

export interface ReportVersion {
  stage: ReportStage;
  status: 'done' | 'delayed' | 'pending';
  closedAt: string | undefined;
  hasQualityProblem: boolean;
  triggered: number | undefined;
  deferred: number | undefined;
}

const STATUS = { DONE: 'done', DELAYED: 'delayed', PENDING: 'pending' } as const;

/** 판 목록. 서버가 한 줄도 주지 않으면(집계를 시작하기 전) 빈 배열이다 */
export function versionsOf(items: readonly EventReportSummary[]): ReportVersion[] {
  return REPORT_STAGES.flatMap((stage) => {
    const item = items.find((i) => i.stage === stage);
    if (!item) return [];
    return [
      {
        stage,
        status: STATUS[item.status ?? 'PENDING'],
        closedAt: item.closedAt,
        hasQualityProblem: item.qualityPassed === false,
        triggered: item.rulesTriggered,
        deferred: item.rulesDeferred,
      },
    ];
  });
}

/** 처음 보일 판: 나온 것 가운데 가장 뒤의 것 */
export const latestDone = (versions: readonly ReportVersion[]): ReportStage | null => versions.filter((v) => v.status === 'done').at(-1)?.stage ?? null;

export type Verdict = 'triggered' | 'borderline' | 'clear' | 'deferred';

export function verdictOf(check: EventReportRuleChecksItem): Verdict {
  if (check.verdict === 'TRIGGERED') return 'triggered';
  if (check.verdict === 'DEFERRED') return 'deferred';
  return check.borderline ? 'borderline' : 'clear';
}

const VERDICT_ORDER: readonly Verdict[] = ['triggered', 'borderline', 'deferred', 'clear'];
/** 살필 것부터: 걸림 → 경계 → 보류 → 안 걸림 */
export const byVerdict = (checks: readonly EventReportRuleChecksItem[]): EventReportRuleChecksItem[] =>
  [...checks].sort((a, b) => VERDICT_ORDER.indexOf(verdictOf(a)) - VERDICT_ORDER.indexOf(verdictOf(b)));

export function verdictSummary(checks: readonly EventReportRuleChecksItem[]): string {
  const count = (v: Verdict) => checks.filter((c) => verdictOf(c) === v).length;
  return `걸림 ${count('triggered')} · 경계 ${count('borderline')} · 안 걸림 ${count('clear')} · 판정 보류 ${count('deferred')}`;
}

const DEFER_TEXT: Record<string, string> = {
  SAMPLE_TOO_SMALL: '표본이 모자랍니다',
  QUALITY_FAILED: '데이터 품질 검사를 통과하지 못했습니다',
  NOT_FINAL: '아직 확정 전인 지표입니다',
};
/** 보류 까닭. 서버는 견줄 기준선이 없을 때만 까닭을 비운다(openapi EventReport) */
export const deferText = (check: EventReportRuleChecksItem): string => DEFER_TEXT[check.deferReason ?? ''] ?? '견줄 같은 규모 공연이 모자랍니다';

/** 기준선으로 쓸 수 있는 같은 규모 확정 회차 수와, 중앙값·사분위를 쓰는 회차 수(analytics §6.4) */
const BASELINE_MIN_EVENTS = 3;
const BASELINE_IQR_EVENTS = 10;

export function baselineText({ name, baselineCount, baselineMin, baselineMax, baselineMedian, baselineQ1, baselineQ3 }: EventReportMetricsItem): string {
  const text = (v: number | undefined) => metricValueText(name, v);
  if (baselineCount !== undefined && baselineCount < BASELINE_MIN_EVENTS) return '기준선 없음(같은 규모 공연 3회 미만)';
  if (baselineCount !== undefined && baselineCount < BASELINE_IQR_EVENTS && baselineMin !== undefined && baselineMax !== undefined) {
    return `기준선 ${text(baselineMin)}~${text(baselineMax)}(${baselineCount}회, 근거 약함)`;
  }
  if (baselineMedian === undefined) return '기준선 없음';
  const spread = baselineQ1 !== undefined && baselineQ3 !== undefined ? `, 보통 ${text(baselineQ1)}~${text(baselineQ3)}` : '';
  return `기준선 가운데 값 ${text(baselineMedian)}${spread}${baselineCount !== undefined ? `(${baselineCount}회)` : ''}`;
}

const count = (n: number): string => n.toLocaleString('ko-KR', { maximumFractionDigits: 0 });

/** 비율은 분자·분모와 함께, 그 밖은 표본 수를 보인다(analytics §8.3) */
export function sampleText({ numerator, denominator, sampleSize }: EventReportMetricsItem): string | null {
  if (numerator !== undefined && denominator !== undefined) return `${count(numerator)} ÷ ${count(denominator)}`;
  return sampleSize !== undefined ? `표본 ${count(sampleSize)}` : null;
}
