// 예외 통과의 사후 검토 건(FLAGGED, OVERRIDE_REVIEW). 결과는 ticket-svc의 이상 표시가 갖고, ops-svc는 CS 담당자의 판단을 보낸다(offline-gate §9.1, d5 §7.6, O-T34).
import type { CsCase } from './cs-case.js';

export const OVERRIDE_REVIEW_CATEGORY = 'OVERRIDE_REVIEW';
export const isOverrideReviewCase = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.kind === 'FLAGGED' && c.category === OVERRIDE_REVIEW_CATEGORY;

/** openapi updateOpsCase.overrideReview. 값은 ticket-svc 이상 표시의 상태와 같다 */
export const OVERRIDE_REVIEW_RESULTS = ['OK', 'SUSPECT'] as const;
export type OverrideReviewResult = (typeof OVERRIDE_REVIEW_RESULTS)[number];
export const OVERRIDE_REVIEW_LABELS: Readonly<Record<OverrideReviewResult, string>> = { OK: '정상', SUSPECT: '부적정' };

/** ticket-svc GateFlagReviewService.RecordOverrideReview */
export interface OverrideReviews {
  /** 같은 결과를 다시 보내면 RECORDED다. CONFLICT는 다른 결과가 먼저 적혔다는 뜻이다. 닿지 못하면 던진다 */
  record(i: { readonly flagId: string; readonly result: OverrideReviewResult; readonly reviewedBy: string }): Promise<'RECORDED' | 'NOT_FOUND' | 'CONFLICT'>;
}
