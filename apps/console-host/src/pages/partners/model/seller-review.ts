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

/** 칸에 이어 보일 오류 글. 빈 객체면 틀린 칸이 없다 */
export interface SellerDecisionErrors {
  category?: string;
  reason?: string;
}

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
  /** 칸에 매이지 않는 서버 오류(권한·서버 장애 등) */
  error: string | null;
  fieldErrors: SellerDecisionErrors;
  busy: boolean;
}

export const EMPTY_SELLER_REVIEW: SellerReviewDraft = { promoterId: null, requestId: null, decision: null, category: null, reason: '', error: null, fieldErrors: {}, busy: false };

/** 파트너 선택이 바뀌면 이전 검토를 버린다. 같은 파트너를 다시 고르면(새로 고침) 입력하던 사유를 지킨다. */
export function switchSellerReview(prev: SellerReviewDraft, promoterId: string | null): SellerReviewDraft {
  if (promoterId === prev.promoterId) return prev;
  return { ...EMPTY_SELLER_REVIEW };
}

/** 승인·반려 단추를 눌렀을 때: 지금 상세의 요청 ID를 그 파트너에 묶고, 이전 범주·사유·오류를 지운다. */
export function beginSellerReview(promoterId: string, requestId: string, decision: SellerReviewDecision): SellerReviewDraft {
  return { promoterId, requestId, decision, category: null, reason: '', error: null, fieldErrors: {}, busy: false };
}

/** 칸을 고친다. 고친 칸의 오류만 지우고 다른 칸의 오류는 남긴다. */
export function editSellerReview(prev: SellerReviewDraft, change: Partial<Pick<SellerReviewDraft, 'category' | 'reason'>>): SellerReviewDraft {
  const fieldErrors: SellerDecisionErrors = Object.fromEntries(Object.entries(prev.fieldErrors).filter(([field]) => !(field in change)));
  return { ...prev, ...change, fieldErrors };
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

/** 반려에는 사유 범주를 골라야 한다. 내부 사유는 승인·반려 모두 필수이고 1~500자다(openapi SellerChangeDecision). 틀린 칸마다 오류 글을 담는다. */
export function validateSellerDecision(decision: SellerReviewDecision, reason: string, category: SellerRejectionCategory | null): SellerDecisionErrors {
  const errors: SellerDecisionErrors = {};
  if (decision === 'REJECTED' && category === null) errors.category = '파트너에게 보일 사유 범주를 골라 주세요.';
  const text = reason.trim();
  if (text.length < 1) errors.reason = '승인하거나 반려한 사유를 적어 주세요.';
  else if (text.length > 500) errors.reason = '사유는 500자 이하여야 합니다.';
  return errors;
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

/** 서버가 칸 하나를 짚은 422 → 그 칸의 오류. 그 밖의 오류는 칸에 잇지 않는다(빈 객체). */
export function sellerFieldErrorsOf(err: unknown): SellerDecisionErrors {
  const { status, type } = (err ?? {}) as { status?: number; type?: string };
  if (status !== 422) return {};
  if (type === 'seller-change-category-invalid') return { category: sellerReviewProblemMessage(err) };
  if (type === 'seller-change-reason-required') return { reason: sellerReviewProblemMessage(err) };
  return {};
}

/** 서버에 저장된 결정. 서버가 알려 주지 않은 칸은 undefined다(이전 판 서버) */
export interface StoredDecision {
  status: SellerReviewDecision;
  reasonCategory?: string | null | undefined;
  reason?: string | undefined;
}

/** 저장된 범주의 이름. 나중에 늘어난 범주는 코드를 보이지 않는다 */
function storedCategoryName(category: string | null): string {
  if (category === null) return '없음';
  return SELLER_REJECTION_OPTIONS.find((o) => o.code === category)?.label ?? '이 화면에 없는 범주';
}

/**
 * 먼저 저장된 결정이 이번에 보낸 것과 다르면 그 결정을 알리는 글, 모두 같으면 null(d5 §7.13 '먼저 저장된 결정 알림').
 * 서버가 알려 준 칸만 견주고, 저장된 내부 사유는 글에 싣지 않는다.
 */
export function storedDecisionNotice(sent: SellerChangeDecision, stored: StoredDecision): string | null {
  const sameCategory = stored.reasonCategory === undefined || stored.reasonCategory === (sent.reasonCategory ?? null);
  const sameReason = stored.reason === undefined || stored.reason.trim() === sent.reason.trim();
  if (stored.status === sent.decision && sameCategory && sameReason) return null;
  const lost = '이번에 보낸 내용은 저장되지 않았습니다.';
  if (stored.status === 'APPLIED') return `이미 승인된 요청입니다. ${lost}`;
  if (stored.reasonCategory === undefined) return `이미 반려된 요청입니다. ${lost}`;
  return `이미 반려된 요청입니다. 파트너에게 보이는 사유 범주: ${storedCategoryName(stored.reasonCategory)}. ${lost}`;
}

/**
 * 409 seller-change-decided의 확장 칸에서 저장된 결정을 읽는다. 다른 오류면 null이다.
 * 확장 칸이 없는 이전 판 서버는 상태가 다를 때만 409를 주므로 보낸 결정의 반대가 저장된 결정이다.
 */
export function storedDecisionOf(err: unknown, sent: SellerChangeDecision): StoredDecision | null {
  const { status, type, extensions } = (err ?? {}) as { status?: number; type?: string; extensions?: Record<string, unknown> };
  if (status !== 409 || type !== 'seller-change-decided') return null;
  const decided = extensions?.decidedStatus;
  if (decided !== 'APPLIED' && decided !== 'REJECTED') return { status: sent.decision === 'APPLIED' ? 'REJECTED' : 'APPLIED' };
  const category = extensions?.decidedReasonCategory;
  return { status: decided, reasonCategory: category === null || typeof category === 'string' ? category : undefined };
}
