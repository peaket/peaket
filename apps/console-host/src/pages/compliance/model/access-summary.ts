// SCR-032 접속기록 점검 탭의 '점검 보고 요약'(F-03-9, C-T60, FR-064, internal-management-plan §4.3 1·§4.5 '보고').
// 정본: openapi AccessReviewSummary(GET /v1/ops/compliance/access-reviews/{reviewId}/summary, commander만, no-store).
// 서버가 센 값을 글로만 바꾼다. 화면 글은 계획 docs/review/plans/F-03-9.md §4.3의 [가정]이다.
import { kstStamp } from './access-evidence';
import { FINDING_ACTION_LABELS, FINDING_RULE_LABELS } from './compliance';

export interface AccessReviewSummaryView {
  readonly reviewId: string;
  readonly period: string;
  readonly completedAt: string | null;
  readonly asOf: string;
  readonly demo: boolean;
  readonly counts: { readonly total: number; readonly closed: number; readonly open: number; readonly selfReviewDemo: number };
  readonly byRule: readonly { readonly rule: string; readonly total: number; readonly open: number }[];
  readonly byAction: readonly { readonly action: string; readonly count: number }[];
  readonly openFindings: readonly { readonly findingId: string; readonly rule: string; readonly detectedAt: string }[];
}

/** 점검 보고 요약 읽기 상태(근거 보기 EvidenceLoad와 같은 꼴) */
export type SummaryLoad = { readonly kind: 'loading' } | { readonly kind: 'error' } | { readonly kind: 'ready'; readonly summary: AccessReviewSummaryView };

export const SUMMARY_ERROR_TEXT = '점검 보고 요약을 불러오지 못했습니다.';

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === 'string';
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : []);

/** 요약 응답 → 화면 모델. 계약 칸만 옮기고 수 칸 모양이 틀리면 null */
export function accessReviewSummaryOf(raw: unknown): AccessReviewSummaryView | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const c = (typeof v.counts === 'object' && v.counts !== null ? v.counts : {}) as Record<string, unknown>;
  if (!isText(v.reviewId) || !isText(v.asOf) || !isCount(c.total) || !isCount(c.closed) || !isCount(c.open) || !isCount(c.selfReviewDemo)) return null;
  return {
    reviewId: v.reviewId,
    period: isText(v.period) ? v.period : '',
    completedAt: isText(v.completedAt) ? v.completedAt : null,
    asOf: v.asOf,
    demo: v.demo === true,
    counts: { total: c.total, closed: c.closed, open: c.open, selfReviewDemo: c.selfReviewDemo },
    byRule: rows(v.byRule).filter((r) => isText(r.rule) && isCount(r.total) && isCount(r.open)).map((r) => ({ rule: r.rule as string, total: r.total as number, open: r.open as number })),
    byAction: rows(v.byAction).filter((r) => isText(r.action) && isCount(r.count)).map((r) => ({ action: r.action as string, count: r.count as number })),
    openFindings: rows(v.openFindings).filter((r) => isText(r.findingId) && isText(r.rule) && isText(r.detectedAt)).map((r) => ({ findingId: r.findingId as string, rule: r.rule as string, detectedAt: r.detectedAt as string })),
  };
}

export const ruleLabel = (rule: string): string => FINDING_RULE_LABELS[rule] ?? (rule || '이상 건');
export const actionLabel = (action: string): string => FINDING_ACTION_LABELS[action] ?? action;

/** 머리 글: '2026-11 점검 · 기준 2026-11-27 14:00 KST · 완료|진행 중' */
export function summaryHeadText(s: AccessReviewSummaryView): string {
  return `${s.period} 점검 · 기준 ${kstStamp(s.asOf)} · ${s.completedAt ? '완료' : '진행 중'}`;
}

export function summaryCountText(s: AccessReviewSummaryView): string {
  return `이상 건 ${s.counts.total}건 · 종결 ${s.counts.closed}건 · 열린 건 ${s.counts.open}건`;
}

export function ruleRowText(r: AccessReviewSummaryView['byRule'][number]): string {
  return r.open > 0 ? `${ruleLabel(r.rule)} ${r.total}건 · 열린 건 ${r.open}건` : `${ruleLabel(r.rule)} ${r.total}건`;
}

export function actionRowText(a: AccessReviewSummaryView['byAction'][number]): string {
  return `${actionLabel(a.action)} ${a.count}건`;
}

export function openFindingText(f: AccessReviewSummaryView['openFindings'][number]): string {
  return `${ruleLabel(f.rule)} · ${kstStamp(f.detectedAt)}`;
}

/** 자기 점검(시연)이 있을 때만 보이는 줄. 다른 사람의 확인이 아니어서 견제로 세지 않는다(internal-management-plan §4.3 1) */
export function selfReviewDemoText(s: AccessReviewSummaryView): string | null {
  return s.counts.selfReviewDemo > 0 ? `자기 점검(시연) ${s.counts.selfReviewDemo}건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.` : null;
}
