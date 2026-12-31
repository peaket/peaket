// 이어서 물을 질문(docs/features/analytics.md §8.6.7). 서버가 적은 글이고 AI는 이름만 고른다.
// 결과를 본 AI가 질문을 지으면, 자료에 섞인 글이 사람이 누른 질문이 되어 조회 SQL 작성으로 들어갈 수 있다.
import type { ColumnRole } from './sql-check.js';

const TEXTS = {
  compare_previous: '지난 회차와 견주기',
  compare_same_size: '비슷한 규모의 공연과 견주기',
  by_tier: '등급별로 나눠 보기',
  by_section: '구역별로 나눠 보기',
  by_minute: '오픈 뒤 시간 흐름으로 보기',
  by_day: '날짜별로 보기',
  stages: '어느 단계에서 많이 떠났는지 보기',
  payment_failures: '결제가 실패한 까닭 보기',
} as const;

export type FollowUpName = keyof typeof TEXTS;
export const FOLLOW_UP_NAMES = Object.keys(TEXTS) as readonly FollowUpName[];
/** 지표만으로 답할 수 있는 것. 조회 SQL 작성이 꺼져 있으면 이것만 보인다 */
const BY_METRIC: readonly FollowUpName[] = ['compare_previous', 'compare_same_size', 'stages', 'payment_failures'];

export const followUpText = (name: FollowUpName): string => TEXTS[name];
export const followUpNames = (names: readonly string[]): readonly FollowUpName[] | undefined => (names.every((n) => n in TEXTS) ? (names as FollowUpName[]) : undefined);

export type Subject = 'SALES' | 'REFUND' | 'QUEUE' | 'PAYMENT' | 'STAGE';

export interface FollowUpContext {
  readonly subjects: ReadonlySet<Subject>;
  readonly roles: ReadonlySet<ColumnRole>;
  readonly hasPreviousEvent: boolean;
  readonly isCompared: boolean;
  readonly hasBaseline: boolean;
  readonly showsFailureReason: boolean;
  readonly showsDay: boolean;
  readonly canWriteSql: boolean;
}

/** 질문이 무엇에 대한 것인지는 쓴 지표나 뷰의 이름으로 안다 */
const SUBJECT_OF: Readonly<Record<Subject, readonly string[]>> = {
  SALES: ['sales_amount', 'sold_seats', 'sale_rate_60m', 'sale_rate_eve', 'sold_out_minutes', 'tickets_issued', 'orders', 'ast_tier', 'ast_section', 'ast_sales_minute', 'ast_sales_daily'],
  REFUND: ['refunds', 'ast_refund_daily'],
  QUEUE: ['entries', 'admissions', 'queue', 'turn_no_confirm_rate', 'wait_error_p90', 'ast_flow_minute'],
  PAYMENT: ['payment_failures', 'payment_failure_share', 'pg_approval_rate', 'pg_latency_p99_ms', 'ast_payment'],
  STAGE: ['stage_conversion', 'funnel', 'admission_to_purchase_rate', 'ast_stage'],
};
export const subjectsOf = (sources: readonly string[]): ReadonlySet<Subject> => new Set((Object.keys(SUBJECT_OF) as Subject[]).filter((s) => sources.some((name) => SUBJECT_OF[s].includes(name))));

export function offeredFollowUps(c: FollowUpContext): readonly FollowUpName[] {
  const { subjects: s, roles } = c;
  const isMoney = s.has('SALES') || s.has('REFUND');
  const fits: Readonly<Record<FollowUpName, boolean>> = {
    compare_previous: c.hasPreviousEvent && !c.isCompared,
    compare_same_size: c.hasBaseline && !c.isCompared,
    by_tier: isMoney && !roles.has('TIER'),
    by_section: s.has('SALES') && !roles.has('SECTION'),
    by_minute: (s.has('SALES') || s.has('QUEUE')) && !roles.has('TIME'),
    by_day: isMoney && !c.showsDay,
    stages: !s.has('STAGE'),
    payment_failures: s.has('PAYMENT') && !c.showsFailureReason,
  };
  return FOLLOW_UP_NAMES.filter((name) => fits[name] && (c.canWriteSql || BY_METRIC.includes(name)));
}
