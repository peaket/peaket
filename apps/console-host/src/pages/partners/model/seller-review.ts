// SCR-065 판매자 정보 변경 검토의 순수 함수(F-07-9 T1).
// 계약(SellerChangeSummary)의 바꿀 항목을 현재 값과 나란히 놓고, 역할·사유·오류 문구를 한곳에서 정한다.
import type { SellerChangeSummary } from '@peaket/api-client/model';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';

export type SellerReviewDecision = 'APPLIED' | 'REJECTED';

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

/** 사유는 승인·반려 모두 필수이고 1~500자다(openapi SellerChangeDecision.reason). */
export function validateSellerDecision(reason: string): string | undefined {
  const text = reason.trim();
  if (text.length < 1) return '승인하거나 반려한 사유를 적어 주세요.';
  if (text.length > 500) return '사유는 500자 이하여야 합니다.';
  return undefined;
}

/** 요청 본문. 서버가 앞뒤 공백을 다시 지우지만 화면에서도 지운 값을 보낸다. */
export function sellerDecisionBody(decision: SellerReviewDecision, reason: string): { decision: SellerReviewDecision; reason: string } {
  return { decision, reason: reason.trim() };
}

/** 서버 Problem을 화면 문구로 바꾼다. 서버 title·detail 원문은 그대로 보이지 않는다. */
export function sellerReviewProblemMessage(err: unknown): string {
  const status = (err as { status?: number } | undefined)?.status;
  const type = (err as { type?: string } | undefined)?.type;
  if (status === 403) return '판매자 정보 검토는 operator·commander만 할 수 있습니다.';
  if (status === 404) return '검토할 변경 요청을 찾지 못했습니다. 목록을 새로 고쳐 주세요.';
  if (status === 409 && type === 'seller-change-decided') return '이미 다른 사람이 결정했습니다. 목록을 새로 고친 뒤 확인해 주세요.';
  if (status === 409) return '다른 곳에서 먼저 처리했습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.';
  if (status === 422) return '사유를 확인해 주세요. 승인하거나 반려한 사유가 필요합니다.';
  if (status === 400) return '요청 형식이 맞지 않습니다. 사유를 1~500자로 적어 주세요.';
  if (status === 503) return '잠시 뒤 다시 시도해 주세요.';
  return '판매자 정보 변경 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}
