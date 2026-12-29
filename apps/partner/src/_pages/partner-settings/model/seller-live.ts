// F-07-9 T1 SCR-020 판매자 정보 실제 판의 화면 모델(LCH-170, d5 §6.1, openapi getPartnerSellerProfile·createPartnerSellerProfileChangeRequest).
// 판매자 신원정보 7항목·마지막 확인·검토 중 변경 요청을 화면 말로 바꾸고, 변경 요청 본문과 403·409·422 안내 글을 만든다.
// 법정 고지·정산 주체 문구는 shared/lib/seller-notice.ts 한 곳에 있다. 여기서는 값을 고르기만 한다.
// 계좌 전체 번호는 다루지 않는다. 정산 계좌는 은행 이름과 끝 4자리만 그린다(ASVS settlement 14.2.6).
import type { ProblemShape } from '../../../shared/api/problem.ts';
import type {
  PartnerPayoutAccount,
  PartnerSellerProfile,
  SellerChangeRequestBody,
  SellerChangeState,
  SellerProfileField,
  SellerProfileInfo,
} from '../../../shared/api/partner-live.ts';
import { kstStamp } from '../../../shared/lib/kst.ts';
import { kstMonthDay } from './payout-live.ts';

export interface SellerFieldDef {
  field: SellerProfileField;
  label: string;
}

/** 판매자 신원정보 7항목의 표시 순서(전자상거래법 §20②, d5 §6.1 ⑧) */
export const SELLER_PROFILE_FIELDS: readonly SellerFieldDef[] = [
  { field: 'legalName', label: '상호' },
  { field: 'representative', label: '대표자' },
  { field: 'address', label: '주소' },
  { field: 'phone', label: '전화' },
  { field: 'email', label: '전자우편' },
  { field: 'businessRegNo', label: '사업자등록번호' },
  { field: 'mailOrderReportNo', label: '통신판매업 신고번호' },
];

const LABELS: Readonly<Record<SellerProfileField, string>> = Object.fromEntries(
  SELLER_PROFILE_FIELDS.map((f) => [f.field, f.label]),
) as Record<SellerProfileField, string>;

/** 계약 밖 값이 와도 화면에 필드 이름(영문)을 그대로 싣지 않는다 */
export function sellerFieldLabel(field: string): string {
  return Object.prototype.hasOwnProperty.call(LABELS, field) ? LABELS[field as SellerProfileField] : '알 수 없는 항목';
}

export interface SellerProfileRow {
  field: SellerProfileField;
  label: string;
  value: string;
}

const textOr = (value: string | null | undefined, fallback: string): string => {
  const text = (value ?? '').trim();
  return text || fallback;
};

/** 7항목. 계약 칸이 비면 빈칸 대신 '확인 필요'를 쓴다. 통신판매업 신고번호가 없으면 면제 근거를 같은 줄에 쓴다 */
export function sellerProfileRows(seller: SellerProfileInfo): SellerProfileRow[] {
  return SELLER_PROFILE_FIELDS.map(({ field, label }) => {
    if (field === 'mailOrderReportNo') {
      const no = (seller.mailOrderReportNo ?? '').trim();
      if (no) return { field, label, value: no };
      const basis = (seller.exemptionBasis ?? '').trim();
      return { field, label, value: basis ? `면제 근거: ${basis}` : '확인 필요' };
    }
    return { field, label, value: textOr(seller[field], '확인 필요') };
  });
}

/** 마지막 확인일. KST 'M/D'(d5 §6.1 '마지막 확인 10/1'). 값이 없으면 '아직 확인 전' */
export function verifiedAtText(iso: string | null | undefined): string {
  return kstMonthDay(iso) ?? '아직 확인 전';
}

export interface PendingChangeView {
  /** KST 'M/D' */
  requestedAtText: string;
  /** '상호 · 대표자' */
  fieldsText: string;
  identityReviewRequired: boolean;
}

/** 항목 이름 줄('상호 · 대표자'). 비었으면 '—' */
function changedFieldsText(fields: unknown): string {
  return Array.isArray(fields) && fields.length > 0 ? fields.map((field) => sellerFieldLabel(String(field))).join(' · ') : '—';
}

/** 검토 중 배지·배너의 값. fields는 계약 SellerChangeRequestState.fields */
export function pendingChangeView(state: SellerChangeState): PendingChangeView {
  return {
    requestedAtText: kstMonthDay(state.requestedAt) ?? '—',
    fieldsText: changedFieldsText(state.fields),
    identityReviewRequired: state.identityReviewRequired === true,
  };
}

/** 반려 사유 범주의 글과 '내용을 고치면 풀리는가'. 정본은 settlement §6 표와 '다시 요청 안내'다 */
const REJECTION = {
  EVIDENCE_MISSING: { text: '근거 서류를 확인하지 못했습니다. 근거 서류 참조를 적어 다시 요청해 주세요', retryable: true },
  EVIDENCE_MISMATCH: { text: '바꿀 값이 근거 서류와 다릅니다. 값을 확인해 다시 요청해 주세요', retryable: true },
  REGISTRY_MISMATCH: { text: '바꿀 값이 사업자등록이나 통신판매업 신고 내용과 다릅니다. 등록된 내용을 확인해 다시 요청해 주세요', retryable: true },
  DIFFERENT_BUSINESS: { text: '사업자가 바뀌는 변경은 이 요청으로 할 수 없습니다. 파트너 지원에 문의해 주세요', retryable: false },
  OTHER: { text: '요청한 내용으로 바꿀 수 없습니다. 파트너 지원에 문의해 주세요', retryable: false },
} as const;

/** 범주는 나중에 늘 수 있다. 화면이 모르는 값은 OTHER로 본다(ADR-0460 결정 5) */
function rejectionOf(category: string): { text: string; retryable: boolean } {
  return Object.prototype.hasOwnProperty.call(REJECTION, category) ? REJECTION[category as keyof typeof REJECTION] : REJECTION.OTHER;
}

/** 반려 사유 범주 → 파트너에게 보이는 글. null은 범주를 두기 전의 옛 반려다 */
export function sellerRejectionText(category: string | null): string {
  return category === null ? '사유 범주가 남아 있지 않습니다. 파트너 지원에 문의해 주세요' : rejectionOf(category).text;
}

/** 다시 요청하라는 안내를 붙이는가. 옛 반려(null)는 풀 수 있는 까닭이었는지 몰라 붙인다(settlement §6) */
export function sellerRejectionRetryable(category: string | null): boolean {
  return category === null || rejectionOf(category).retryable;
}

export interface LastDecisionView {
  kind: 'rejected' | 'applied';
  /** 화면 머리의 배지. 승인에는 배지가 없다 */
  badgeText: string | null;
  /** '10/16(금) 14:20 KST' */
  decidedAtText: string;
  /** '상호 · 대표자' */
  fieldsText: string;
  /** 반려 사유 범주의 글. 승인이면 null */
  reasonText: string | null;
}

/** 가장 최근 변경 요청의 결과. 검토 중인 요청이 있거나 결과가 없으면 null이다(d5 §6.1 '변경 요청 반려'·'변경 반영됨') */
export function lastDecisionView(profile: PartnerSellerProfile): LastDecisionView | null {
  const decision = profile.lastDecision;
  if (profile.pendingChange || !decision) return null;
  const decided = { decidedAtText: kstStamp(decision.decidedAt), fieldsText: changedFieldsText(decision.fields) };
  if (decision.status === 'APPLIED') return { kind: 'applied', badgeText: null, ...decided, reasonText: null };
  return {
    kind: 'rejected',
    badgeText: `반려 · ${kstMonthDay(decision.decidedAt) ?? '—'} 결정`,
    ...decided,
    reasonText: sellerRejectionText(decision.reasonCategory),
  };
}

export interface SellerChangeDraft {
  /** 체크한 항목만 들어 있다. 값이 비면 오류다 */
  values: Partial<Record<SellerProfileField, string>>;
  evidenceRef?: string;
}

/** 근거 서류 참조의 서버 한도(openapi SellerChangeRequest.evidenceRef, core 500자) */
export const SELLER_EVIDENCE_MAX = 500;

export const SELLER_CHANGE_ANSWER_LOST = '답을 받지 못했습니다. 변경 요청이 이미 접수됐을 수 있습니다. 적은 내용 그대로 다시 보내도 두 번 접수되지 않습니다';

/** 변경 요청을 마친 뒤 화면에 남는 글 */
export interface SellerLiveMessage {
  kind: 'success' | 'error';
  text: string;
}

/** 보내기 전 화면 검사. 서버의 422(형식·같은 값)는 그대로 두고, 빈 값만 먼저 막는다 */
export function sellerChangeDraftError(draft: SellerChangeDraft): string | null {
  const picked = SELLER_PROFILE_FIELDS.filter(({ field }) => draft.values[field] !== undefined);
  if (picked.length === 0) return '바꿀 항목과 새 값을 하나 이상 적어 주세요';
  const empty = picked.find(({ field }) => (draft.values[field] ?? '').trim().length === 0);
  if (empty) return `${empty.label}의 새 값을 적어 주세요`;
  if ((draft.evidenceRef ?? '').trim().length > SELLER_EVIDENCE_MAX) return `근거 서류 참조는 ${SELLER_EVIDENCE_MAX}자 안으로 적어 주세요`;
  return null;
}

/** 계약 본문. 체크한 항목만, 앞뒤 공백을 지워 보낸다. 근거 서류가 비면 칸을 보내지 않는다 */
export function sellerChangeBody(draft: SellerChangeDraft): SellerChangeRequestBody {
  const changes = SELLER_PROFILE_FIELDS.flatMap(({ field }) => {
    const value = (draft.values[field] ?? '').trim();
    return value ? [{ field, newValue: value }] : [];
  });
  const evidenceRef = (draft.evidenceRef ?? '').trim();
  return { changes, ...(evidenceRef ? { evidenceRef } : {}) };
}

/** POST가 202로 돌려준 뒤의 안내. 상호·대표자·사업자등록번호면 판매자 정보 재확인(POL-039)을 덧붙인다 */
export function sellerChangeSuccessText(state: SellerChangeState): string {
  const base = '변경 요청을 접수했습니다. 확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다.';
  return state.identityReviewRequired ? `${base} 상호·대표자·사업자등록번호를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인합니다(POL-039).` : base;
}

/** POST /v1/partner/seller-profile/change-requests 오류 → 화면 안내 글. 서버 title·detail 원문은 싣지 않는다 */
export function sellerChangeProblemMessage(problem: ProblemShape): string {
  if (problem.status === 403) return '변경 요청은 파트너 관리자만 할 수 있습니다';
  if (problem.status === 409) return '이미 검토 중인 변경 요청이 있습니다. 확인이 끝난 뒤 다시 요청해 주세요';
  if (problem.status === 422 && problem.type === 'idempotency-key-reused') return '같은 요청을 두 번 보냈습니다. 화면을 새로 고친 뒤 다시 시도해 주세요';
  if (problem.status === 422) return '바꿀 항목과 새 값의 형식을 확인해 주세요';
  if (problem.status === 400) return '바꿀 항목과 새 값, 근거 서류 참조를 확인해 주세요';
  if (problem.status >= 500) return '지금은 변경 요청을 보낼 수 없습니다. 잠시 뒤 다시 시도해 주세요';
  return '변경 요청을 보내지 못했습니다. 다시 시도해 주세요';
}

/** 정산 계좌 한 줄. 은행 이름과 끝 4자리만 쓴다(계좌 전체 번호 없음) */
export function payoutAccountText(payout: PartnerPayoutAccount | null | undefined, bankNames: Readonly<Record<string, string>>): string {
  if (!payout) return '정산 계좌를 불러오지 못했습니다';
  const last4 = typeof payout.payoutAccountLast4 === 'string' && /^[0-9]{4}$/.test(payout.payoutAccountLast4) ? payout.payoutAccountLast4 : null;
  if (payout.bankCode === null || last4 === null) return '아직 정산 계좌가 없습니다';
  const bank = Object.prototype.hasOwnProperty.call(bankNames, payout.bankCode) ? bankNames[payout.bankCode] : `은행 코드 ${payout.bankCode}`;
  return `${bank} ****${last4} · ${payout.holderVerified ? '예금주 확인 완료' : '예금주 확인 전'}`;
}

/** 판매자 정보 화면의 판매자 상호(고지·정산 주체 표). 값이 없으면 빈 문자열이고 고지 함수가 접두사를 뺀다 */
export function sellerNameOf(profile: PartnerSellerProfile | null | undefined): string {
  return (profile?.seller.legalName ?? '').trim();
}
