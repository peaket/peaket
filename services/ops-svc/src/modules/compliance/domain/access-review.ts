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
