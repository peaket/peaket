// 접속기록 정기 점검과 이상 건의 순수 규칙(FR-064, ADR-0049, internal-management-plan §4).
// 점검 대상 본인의 종결은 다른 commander만 할 수 있고, 시연 데이터에서만 본인 종결을 허용한다(open-items 69번).
import { cleanDataRequestText } from './data-request.js';

export const ACCESS_FINDING_RULES = ['REPEAT_DOWNLOAD', 'BULK_DOWNLOAD', 'OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'INV_CASE_VOLUME', 'INV_EXPORT_VOLUME', 'MANUAL_REVIEW'] as const;
export const ACCESS_FINDING_ACTIONS = ['NONE', 'REPORTED', 'RECALLED', 'DELETED', 'ACCESS_REVOKED', 'INCIDENT'] as const;

export type AccessFindingRule = (typeof ACCESS_FINDING_RULES)[number];
export type AccessFindingAction = (typeof ACCESS_FINDING_ACTIONS)[number];

export interface AccessReviewRecord {
  readonly reviewId: string;
  /** YYYY-MM. 점검을 하는 달(그달 말일까지 마친다) */
  readonly period: string;
  readonly windowFromMs: number;
  readonly windowToMs: number;
  /** 개인정보 보호책임자가 지정한 commander */
  readonly reviewerId: string;
  readonly dueAtMs: number;
  readonly completedAtMs?: number;
  readonly version: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface AccessFindingRecord {
  readonly findingId: string;
  readonly reviewId: string;
  readonly rule: AccessFindingRule;
  readonly subjectAccountId: string;
  readonly detectedAtMs: number;
  readonly reason?: string;
  readonly action?: AccessFindingAction;
  /** 시연 데이터에서 점검자 본인이 종결한 '자기 점검(시연)' */
  readonly selfReviewDemo: boolean;
  readonly closedBy?: string;
  readonly closedAtMs?: number;
  readonly version: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export const ACCESS_FINDING_REASON_MAX = 2_000;
export const ACCESS_REVIEW_PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isAccessReviewRole(role: string | undefined): boolean {
  return role === 'commander';
}

export function cleanAccessFindingText(raw: string): string {
  return cleanDataRequestText(raw);
}

/** 점검 보고 요약의 수(FR-064, internal-management-plan §4.5 '보고'). 원문(사유·대상 계정·종결한 사람)은 담지 않는다 */
export interface AccessReviewSummary {
  /** 요약 기준 시각. 완료한 점검은 완료 시각, 아니면 지금 */
  readonly asOfMs: number;
  readonly counts: { readonly total: number; readonly closed: number; readonly open: number; readonly selfReviewDemo: number };
  /** 규칙 목록 차례, 0인 규칙은 뺀다 */
  readonly byRule: readonly { readonly rule: AccessFindingRule; readonly total: number; readonly open: number }[];
  /** asOf까지 종결한 건의 사후조치별 수. 조치 목록 차례, 0인 조치는 뺀다 */
  readonly byAction: readonly { readonly action: AccessFindingAction; readonly count: number }[];
  /** 열린 건(탐지 시각 오름차순) */
  readonly openFindings: readonly { readonly findingId: string; readonly rule: AccessFindingRule; readonly detectedAtMs: number }[];
}

/**
 * 점검 하나의 보고 요약을 센다(저장하지 않고 읽을 때 센다, 계획 F-03-9 §3.2 추천 적용 2026-12-05).
 * - 기준 시각: 완료한 점검은 완료 시각, 아니면 nowMs. 그래서 완료한 점검의 요약은 언제 다시 읽어도 같다.
 * - 기준 시각까지 탐지한 건만 세고, 기준 시각까지 종결하지 않은 건은 열린 건이다(완료 뒤 종결은 다음 달로 넘긴 건, §4.4).
 * - 자기 점검(시연)은 표시 칸(selfReviewDemo)으로만 센다. 다른 사람의 확인이 아니어서 견제로 세지 않는다(§4.3 1).
 */
export function summarizeAccessReview(review: AccessReviewRecord, findings: readonly AccessFindingRecord[], nowMs: number): AccessReviewSummary {
  const asOfMs = review.completedAtMs ?? nowMs;
  const counted = findings.filter((f) => f.reviewId === review.reviewId && f.detectedAtMs <= asOfMs);
  const isClosed = (f: AccessFindingRecord): boolean => f.closedAtMs !== undefined && f.closedAtMs <= asOfMs;
  const closed = counted.filter(isClosed);
  const open = counted.filter((f) => !isClosed(f));
  const byRule = ACCESS_FINDING_RULES.map((rule) => ({
    rule,
    total: counted.filter((f) => f.rule === rule).length,
    open: open.filter((f) => f.rule === rule).length,
  })).filter((r) => r.total > 0);
  const byAction = ACCESS_FINDING_ACTIONS.map((action) => ({ action, count: closed.filter((f) => f.action === action).length })).filter((a) => a.count > 0);
  const openFindings = [...open]
    .sort((a, b) => a.detectedAtMs - b.detectedAtMs || a.findingId.localeCompare(b.findingId))
    .map((f) => ({ findingId: f.findingId, rule: f.rule, detectedAtMs: f.detectedAtMs }));
  return {
    asOfMs,
    counts: { total: counted.length, closed: closed.length, open: open.length, selfReviewDemo: closed.filter((f) => f.selfReviewDemo).length },
    byRule,
    byAction,
    openFindings,
  };
}
