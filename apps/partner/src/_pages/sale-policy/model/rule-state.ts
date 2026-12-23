// SCR-024 규칙마다의 상태(ADR-0520, d5 §6.7). 저장 전이 다른 상태보다 먼저다.
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { saleReviewOf } from '@/shared/lib/sale-review';

export interface RuleState {
  label: string;
  badge: string;
}

const UNSAVED: RuleState = { label: '저장 전', badge: 'badge badge-primary' };
const PUBLISHED: RuleState = { label: '승인', badge: 'badge badge-success' };
const DRAFT: RuleState = { label: '초안', badge: 'badge' };
const RESUBMITTED: RuleState = { label: '재승인 대기', badge: 'badge badge-warning' };
const CHANGE_REJECTED: RuleState = { label: '변경 반려', badge: 'badge badge-danger' };
const SUSPENDED: RuleState = { label: '판매 중지', badge: 'badge badge-danger' };
/** 공연을 읽지 못했거나 읽는 중이라 승인된 규칙인지 모른다 */
const UNKNOWN: RuleState = { label: '확인 못 함', badge: 'badge badge-outline' };

type Approval = Pick<PartnerProductionOverview, 'saleReview' | 'hasApprovalHistory'>;

export interface RuleStateInput {
  isUnsaved: boolean;
  /** 서버의 규칙이 공개본이 아니라 승인 뒤 바꾼 변경분인가(정책 답의 pending) */
  pending: boolean;
  /** 공연의 판매 승인. 모르면 null */
  approval: Approval | null;
}

export function ruleStateOf({ isUnsaved, pending, approval }: RuleStateInput): RuleState {
  if (isUnsaved) return UNSAVED;
  if (approval === null) return UNKNOWN;
  const review = saleReviewOf(approval);
  if (review === 'SUSPENDED') return SUSPENDED;
  if (pending) return review === 'CHANGE_REJECTED' ? CHANGE_REJECTED : RESUBMITTED;
  return approval.hasApprovalHistory ? PUBLISHED : DRAFT;
}

/** 저장한 뒤의 공연. 승인된 공연만 재승인 대기로 바뀐다. 변경 반려는 다시 요청할 때까지 그대로다(docs/planning/03 §2.14) */
export function afterSave(production: PartnerProductionOverview, pending: boolean): PartnerProductionOverview {
  if (!pending) return production;
  return {
    ...production,
    saleReview: production.saleReview === 'APPROVED' ? 'SUBMITTED' : production.saleReview,
    hasPendingRevision: true,
    pendingRevisionFields: [...new Set([...production.pendingRevisionFields, 'salePolicy'])],
  };
}
