// SCR-065 판매자 정보 변경 검토의 순수 함수(F-07-9 T1).
// 계약(SellerChangeSummary)의 바꿀 항목을 현재 값과 나란히 놓고, 역할·사유·오류 문구를 한곳에서 정한다.
import type { SellerChangeDecision, SellerChangeSummary, SellerRejectionCategory } from '@peaket/api-client/model';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';

export type SellerReviewDecision = 'APPLIED' | 'REJECTED';

/** 반려할 때 고르는 사유 범주와 운영자가 보는 이름. 차례와 고르는 때, 파트너에게 보이는 글은 settlement §6 표가 정본이다(ADR-0460) */
export const SELLER_REJECTION_OPTIONS: readonly { code: SellerRejectionCategory; label: string }[] = [
  { code: 'EVIDENCE_MISSING', label: '근거 서류 없음' },
  { code: 'EVIDENCE_MISMATCH', label: '근거 서류와 다름' },
  { code: 'REGISTRY_MISMATCH', label: '등록 정보와 다름' },
  { code: 'DIFFERENT_BUSINESS', label: '다른 사업자' },
  { code: 'OTHER', label: '그 밖의 이유' },
];

/**
 * 판매자 정보 변경 검토의 초안. 어느 파트너의 어느 요청을 어떤 결정으로 처리 중인지 함께 묶는다.
 * 파트너를 바꾸면 이전 파트너의 결정·사유 범주·사유·오류·요청 ID를 버린다(다른 파트너 요청에 섞이지 않게).
 */
export interface SellerReviewDraft {
  promoterId: string | null;
  requestId: string | null;
  decision: SellerReviewDecision | null;
  /** 고른 반려 사유 범주. 아직 고르지 않았거나 승인이면 null */
  category: SellerRejectionCategory | null;
  reason: string;
  error: string | null;
  busy: boolean;
}

export const EMPTY_SELLER_REVIEW: SellerReviewDraft = { promoterId: null, requestId: null, decision: null, category: null, reason: '', error: null, busy: false };

/** 파트너 선택이 바뀌면 이전 검토를 버린다. 같은 파트너를 다시 고르면(새로 고침) 입력하던 사유를 지킨다. */
export function switchSellerReview(prev: SellerReviewDraft, promoterId: string | null): SellerReviewDraft {
  if (promoterId === prev.promoterId) return prev;
  return { ...EMPTY_SELLER_REVIEW };
}

/** 승인·반려 단추를 눌렀을 때: 지금 상세의 요청 ID를 그 파트너에 묶고, 이전 범주·사유·오류를 지운다. */
export function beginSellerReview(promoterId: string, requestId: string, decision: SellerReviewDecision): SellerReviewDraft {
  return { promoterId, requestId, decision, category: null, reason: '', error: null, busy: false };
}

/** 이 초안을 지금 고른 파트너·지금 상세의 대기 요청에 그대로 써도 되는가. 아니면 이전 요청 ID로 보내지 않는다(404 방지). */
export function reviewTargets(draft: SellerReviewDraft, promoterId: string | null, requestId: string | null): boolean {
  if (!draft.decision || !promoterId || !requestId) return false;
  return draft.promoterId === promoterId && draft.requestId === requestId;
}

/** 판매자 정보 7항목의 화면 이름(openapi SellerChangeRequest.changes[].field) */
export const SELLER_FIELD_LABELS: Readonly<Record<string, string>> = {
  legalName: '상호',
  representative: '대표자',
  address: '주소',
  phone: '전화',
  email: '전자우편',
  businessRegNo: '사업자등록번호',
  mailOrderReportNo: '통신판매업 신고번호',
};

export const sellerFieldLabel = (field: string): string => SELLER_FIELD_LABELS[field] ?? field;

export interface SellerChangeRow {
  field: string;
  label: string;
  from: string;
  to: string;
}

/** 현재 판매자 정보와 검토 중 요청의 바꿀 값을 짝지어 보여 줄 차례(요청 차례 그대로)로 만든다. */
export function sellerChangeRows(current: Record<string, string | null> | null, changes: SellerChangeSummary['changes'] = []): SellerChangeRow[] {
  return (changes ?? []).map((change) => ({
    field: change.field,
    label: sellerFieldLabel(change.field),
    from: current?.[change.field] ?? '받지 않음',
    to: change.newValue,
  }));
}

/** 판매자 정보 검토는 operator·commander만 한다(CS 두 역할과 viewer는 읽기만). */
export const canDecideSellerChange = (role: ConsoleRole): boolean => role === 'operator' || role === 'commander';

export const decisionLabel = (decision: SellerReviewDecision): string => (decision === 'APPLIED' ? '승인' : '반려');

/** 반려에는 사유 범주를 골라야 한다. 내부 사유는 승인·반려 모두 필수이고 1~500자다(openapi SellerChangeDecision). */
export function validateSellerDecision(decision: SellerReviewDecision, reason: string, category: SellerRejectionCategory | null): string | undefined {
  if (decision === 'REJECTED' && category === null) return '파트너에게 보일 사유 범주를 골라 주세요.';
  const text = reason.trim();
  if (text.length < 1) return '승인하거나 반려한 사유를 적어 주세요.';
  if (text.length > 500) return '사유는 500자 이하여야 합니다.';
  return undefined;
}

/** 요청 본문. 서버가 앞뒤 공백을 다시 지우지만 화면에서도 지운 값을 보낸다. 범주는 반려에만 싣는다(승인에 있으면 서버가 422로 막는다). */
export function sellerDecisionBody(decision: SellerReviewDecision, reason: string, category: SellerRejectionCategory | null): SellerChangeDecision {
  return { decision, reason: reason.trim(), ...(decision === 'REJECTED' && category !== null ? { reasonCategory: category } : {}) };
}

/** 서버 Problem을 화면 문구로 바꾼다. 서버 title·detail 원문은 그대로 보이지 않는다. */
export function sellerReviewProblemMessage(err: unknown): string {
  const status = (err as { status?: number } | undefined)?.status;
  const type = (err as { type?: string } | undefined)?.type;
  if (status === 403) return '판매자 정보 검토는 operator·commander만 할 수 있습니다.';
  if (status === 404) return '검토할 변경 요청을 찾지 못했습니다. 목록을 새로 고쳐 주세요.';
  if (status === 409 && type === 'seller-change-decided') return '이미 다른 사람이 결정했습니다. 목록을 새로 고친 뒤 확인해 주세요.';
  if (status === 409) return '다른 곳에서 먼저 처리했습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.';
  if (status === 422 && type === 'seller-change-category-invalid') return '사유 범주를 확인해 주세요. 반려에는 하나를 고르고 승인에는 고르지 않습니다.';
  if (status === 422) return '사유를 확인해 주세요. 승인하거나 반려한 사유가 필요합니다.';
  if (status === 400) return '요청 형식이 맞지 않습니다. 사유를 1~500자로 적어 주세요.';
  if (status === 503) return '잠시 뒤 다시 시도해 주세요.';
  return '판매자 정보 변경 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}
