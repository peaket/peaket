// SCR-021 5단계 판매 승인 요청의 폼·검사·본문·상태(BAT-617, LCH-080, d5 §6.4, ADR-0327).
// React·브라우저를 모르는 순수 함수만 둔다. 계좌번호는 요청 본문에만 쓰고 어디에도 저장하지 않는다(지급대행 연동 전).
import { isAnswerLost, type ProblemShape } from '../../../shared/api/problem.ts';

export type SaleReviewStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type ReportKind = 'NUMBER' | 'EXEMPTION';
export type ShortfallReason = 'RELAXED_STANDARD' | 'RECOMMENDED_FACILITY' | 'NOT_USED_THIS_SHOW' | 'OTHER';

export interface SellerForm {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessRegNo: string;
}
export interface SaleReviewForm {
  seller: SellerForm;
  report: { kind: ReportKind; value: string };
  payout: { bankCode: string; accountNumber: string; holderName: string };
  wheelchair: { confirmed: boolean; shortfallReason: ShortfallReason | ''; note: string };
}
export interface SaleReviewIssue {
  field: string;
  message: string;
}

/** 칸 요소의 id. 오류 요약의 링크와 초점이 이 id로 칸을 찾는다 */
export const saleReviewFieldId = (field: string): string => `f-${field.replaceAll('.', '-')}`;

/** 현황 응답에서 화면이 쓰는 값만(openapi PartnerSaleReviewStatus) */
export interface SaleReviewStatusLike {
  title: string;
  saleReview: SaleReviewStatus;
  rejectionReason: string | null;
  hasApprovalHistory: boolean;
  submittedAt: string | null;
  seller: {
    legalName: string;
    representative: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    businessRegNo: string | null;
    mailOrderReportNo: string | null;
    exemptionBasis: string | null;
  } | null;
  events: { eventId: string; openAt: string; startsAt: string; scale?: 'LARGE' | 'MEDIUM' | 'SMALL' | null }[];
  /** 입장 게이트가 빠진 좌석맵 구역(ADR-0554) */
  gateZoneGaps?: GateZoneGapLike[];
  /** 지금 계약의 중개수수료율(만분율). 계약이 없으면 null */
  commissionRateBp?: number | null;
}

/** 만분율 → '10.00%' */
export const commissionRateText = (rateBp: number): string => `${(rateBp / 100).toFixed(2)}%`;

export interface GateZoneGapLike {
  name: string;
  missingSeats: number;
  totalSeats: number;
  seats: string[];
}

/** 빠진 구역을 고칠 수 있게 풀어 쓴 줄. 구역 전체가 비었으면 구역 값 하나로 채운다고 알린다 */
export function gateZoneGapLine(g: GateZoneGapLike): string {
  const name = g.name || '이름 없는 구역';
  if (g.missingSeats === g.totalSeats) return `${name}: 구역의 입장 게이트가 비었습니다(${g.missingSeats.toLocaleString('ko-KR')}석)`;
  const more = g.missingSeats > g.seats.length ? ` 외 ${(g.missingSeats - g.seats.length).toLocaleString('ko-KR')}석` : '';
  return `${name}: ${g.seats.join(', ')}${more}의 입장 게이트가 비었습니다`;
}

export interface SaleReviewView {
  label: string;
  tone: 'default' | 'primary' | 'warning' | 'success' | 'danger';
  editable: boolean;
  canRequest: boolean;
  canCancel: boolean;
  reason: string | null;
}

export function emptySaleReviewForm(): SaleReviewForm {
  return {
    seller: { legalName: '', representative: '', address: '', phone: '', email: '', businessRegNo: '' },
    report: { kind: 'NUMBER', value: '' },
    payout: { bankCode: '', accountNumber: '', holderName: '' },
    wheelchair: { confirmed: false, shortfallReason: '', note: '' },
  };
}

/** 현황에서 판매자 정보를 채운다. 계좌는 서버가 저장하지 않으므로 늘 빈 칸이다 */
export function formFromStatus(status: SaleReviewStatusLike): SaleReviewForm {
  const form = emptySaleReviewForm();
  const s = status.seller;
  if (s) {
    form.seller = {
      legalName: s.legalName,
      representative: s.representative ?? '',
      address: s.address ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      businessRegNo: s.businessRegNo ?? '',
    };
    if (s.exemptionBasis && s.exemptionBasis.trim() !== '') form.report = { kind: 'EXEMPTION', value: s.exemptionBasis };
    else if (s.mailOrderReportNo && s.mailOrderReportNo.trim() !== '') form.report = { kind: 'NUMBER', value: s.mailOrderReportNo };
  }
  return form;
}

const SELLER_LABELS = { legalName: '상호', representative: '대표자', businessRegNo: '사업자등록번호', phone: '전화', email: '전자우편', address: '주소' } as const satisfies Record<keyof SellerForm, string>;
const digitsOf = (value: string): string => value.replace(/\D/g, '');

/**
 * 저장된 판매자 정보와 달라 PEAKET 검토로 갈 항목의 이름(ADR-0665 결정 4). 비어 있던 칸은 요청하면 바로 채워지므로 넣지 않는다.
 * 신고번호는 저장된 신고번호나 면제 근거가 있을 때만 검토한다. 면제로 바꾸는 일은 바로 저장된다.
 */
export function sellerFieldsToReview(form: SaleReviewForm, stored: SaleReviewStatusLike['seller']): string[] {
  if (!stored) return [];
  const differs = (field: keyof SellerForm): boolean => {
    const [before, after] = [stored[field]?.trim() ?? '', form.seller[field].trim()];
    if (before === '' || after === '') return false;
    return field === 'businessRegNo' ? digitsOf(before) !== digitsOf(after) : before !== after;
  };
  const fields: string[] = (Object.keys(SELLER_LABELS) as (keyof SellerForm)[]).filter(differs).map((field) => SELLER_LABELS[field]);
  const report = form.report.kind === 'NUMBER' ? form.report.value.trim() : '';
  const storedReport = stored.mailOrderReportNo?.trim() ?? '';
  const hasStoredReport = storedReport !== '' || Boolean(stored.exemptionBasis?.trim());
  return report !== '' && hasStoredReport && report !== storedReport ? [...fields, '통신판매업 신고번호'] : fields;
}

const issue = (field: string, message: string): SaleReviewIssue => ({ field, message });
const text = (v: string, field: string, label: string, max: number): SaleReviewIssue | null => {
  const value = v.trim();
  if (value === '') return issue(field, `${label}을(를) 입력해 주세요`);
  if (value.length > max) return issue(field, `${label}은(는) ${max.toLocaleString('en-US')}자까지 적을 수 있습니다`);
  return null;
};

function payoutIssues(payout: SaleReviewForm['payout']): SaleReviewIssue[] {
  const out: SaleReviewIssue[] = [];
  for (const [field, label, max] of [
    ['bankCode', '은행 코드', 10],
    ['accountNumber', '계좌번호', 30],
    ['holderName', '예금주', 60],
  ] as const) {
    const e = text(payout[field], `payout.${field}`, label, max);
    if (e) out.push(e);
  }
  if (payout.accountNumber.trim() !== '' && !/^[0-9-]+$/.test(payout.accountNumber.trim())) out.push(issue('payout.accountNumber', '계좌번호는 숫자와 -만 적을 수 있습니다'));
  return out;
}

export interface SaleReviewPayoutOption {
  /** 정산 계좌를 이 화면에서 받는가. 등록한 계좌가 있으면 받지 않고 보내지도 않는다(ADR-0673) */
  asksPayout: boolean;
}

/** 5단계 필수값·모양 검사. 서버가 다시 검사하고 여기 검사는 보내기 전에 칸에 알려 주려는 것이다 */
/** isWheelchairShort: 저장된 좌석맵의 휠체어석이 기준보다 적다. 세지 못했으면 거짓이고 서버가 다시 본다 */
export function validateSaleReview(form: SaleReviewForm, { asksPayout, isWheelchairShort = false }: SaleReviewPayoutOption & { isWheelchairShort?: boolean } = { asksPayout: true }): SaleReviewIssue[] {
  const out: SaleReviewIssue[] = [];
  for (const [field, label, max] of [
    ['legalName', '상호', 100],
    ['representative', '대표자', 100],
    ['address', '주소', 300],
    ['phone', '전화', 30],
    ['email', '전자우편', 200],
    ['businessRegNo', '사업자등록번호', 20],
  ] as const) {
    const e = text(form.seller[field], `seller.${field}`, label, max);
    if (e) out.push(e);
  }
  if (form.seller.email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.seller.email.trim())) out.push(issue('seller.email', '전자우편 주소 모양이 아닙니다'));

  const reportMax = form.report.kind === 'NUMBER' ? 100 : 500;
  const reportLabel = form.report.kind === 'NUMBER' ? '통신판매업 신고번호' : '면제 근거';
  const reportIssue = text(form.report.value, 'report.value', reportLabel, reportMax);
  if (reportIssue) out.push(reportIssue);

  if (asksPayout) out.push(...payoutIssues(form.payout));

  if (!form.wheelchair.confirmed) out.push(issue('wheelchair.confirmed', '휠체어석의 수와 위치를 공연장 좌석 배치도와 대조해 확인해 주세요'));
  if (isWheelchairShort && form.wheelchair.shortfallReason === '') out.push(issue('wheelchair.shortfallReason', '휠체어석이 기준보다 적은 이유를 골라 주세요'));
  if (form.wheelchair.shortfallReason === 'OTHER' && form.wheelchair.note.trim() === '') out.push(issue('wheelchair.note', '기타를 골랐으면 이유를 적어 주세요'));
  if (form.wheelchair.shortfallReason === 'OTHER' && form.wheelchair.note.trim().length > 500) out.push(issue('wheelchair.note', '이유는 500자까지 적을 수 있습니다'));
  return out;
}

/** 계약 CreatePartnerProductionSaleReviewBody와 같은 칸만 낸다. 계좌는 여기서만 쓰고 저장하지 않는다 */
export function toSaleReviewBody(form: SaleReviewForm, { asksPayout }: SaleReviewPayoutOption = { asksPayout: true }) {
  const seller = {
    legalName: form.seller.legalName.trim(),
    representative: form.seller.representative.trim(),
    address: form.seller.address.trim(),
    phone: form.seller.phone.trim(),
    email: form.seller.email.trim(),
    businessRegNo: form.seller.businessRegNo.trim(),
    ...(form.report.kind === 'NUMBER' ? { mailOrderReportNo: form.report.value.trim() } : { exemptionBasis: form.report.value.trim() }),
  };
  return {
    seller,
    ...(asksPayout
      ? { payoutAccount: { bankCode: form.payout.bankCode.trim(), accountNumber: form.payout.accountNumber.trim(), holderName: form.payout.holderName.trim() } }
      : {}),
    accessibleSeating: {
      confirmed: true as const,
      ...(form.wheelchair.shortfallReason !== '' ? { shortfallReason: form.wheelchair.shortfallReason } : {}),
      // 이유 칸은 '기타'일 때만 보인다. 적다가 다른 이유로 바꿨으면 보이지 않는 글을 보내지 않는다
      ...(form.wheelchair.shortfallReason === 'OTHER' ? { note: form.wheelchair.note.trim() } : {}),
    },
  };
}

/** 상태의 이름과 빛깔. 승인 이력이 있으면 재승인 대기·변경 반려로 가른다 */
function badgeOf(saleReview: SaleReviewStatus, hasApprovalHistory: boolean): Pick<SaleReviewView, 'label' | 'tone'> {
  switch (saleReview) {
    case 'DRAFT':
      return { label: '초안', tone: 'default' };
    case 'SUBMITTED':
      return hasApprovalHistory ? { label: '재승인 대기', tone: 'warning' } : { label: '승인 대기', tone: 'primary' };
    case 'APPROVED':
      return { label: '승인', tone: 'success' };
    case 'REJECTED':
      return { label: hasApprovalHistory ? '변경 반려' : '반려', tone: 'danger' };
    default:
      return { label: '판매 중지', tone: 'danger' };
  }
}

export function saleReviewView(status: Pick<SaleReviewStatusLike, 'saleReview' | 'hasApprovalHistory' | 'rejectionReason'>): SaleReviewView {
  const { saleReview, hasApprovalHistory } = status;
  const editable = saleReview === 'DRAFT' || saleReview === 'REJECTED';
  return {
    ...badgeOf(saleReview, hasApprovalHistory),
    editable,
    canRequest: editable,
    canCancel: hasApprovalHistory && (saleReview === 'SUBMITTED' || saleReview === 'REJECTED'),
    reason: status.rejectionReason,
  };
}

const IMAGE_NAMES: Record<string, string> = { POSTER: '포스터', DETAIL: '상세 이미지' };

/** 승인 요청을 막은 까닭과 고칠 곳(422). 확장 칸을 읽지 못해도 무엇 때문인지는 알린다 */
function requestBlockedText(p: Partial<ProblemShape>): string {
  if (p.type === 'sale-review-images-missing') {
    const missing = Array.isArray(p.extensions?.missing) ? p.extensions.missing : [];
    const names = missing.flatMap((kind) => (typeof kind === 'string' && kind in IMAGE_NAMES ? [IMAGE_NAMES[kind]] : []));
    return `${names.length > 0 ? names.join('와 ') : '필요한 이미지'}가 없어 판매 승인을 요청할 수 없습니다. 등록 정보에서 넣은 뒤 다시 요청해 주세요.`;
  }
  if (p.type === 'sale-review-open-passed') {
    const count = Array.isArray(p.extensions?.eventIds) ? p.extensions.eventIds.length : 0;
    return `오픈 시각이 이미 지난 회차${count > 0 ? ` ${count}개` : ''}가 있어 판매 승인을 요청할 수 없습니다. 등록 정보에서 오픈 시각을 고친 뒤 다시 요청해 주세요.`;
  }
  if (p.type === 'sale-review-producer-missing') {
    return '기획사·제작사가 없어 판매 승인을 요청할 수 없습니다. 등록 정보에서 적은 뒤 다시 요청해 주세요.';
  }
  if (p.type === 'sale-review-seatmap-missing') {
    return '판매할 좌석이 있는 좌석맵이 없어 판매 승인을 요청할 수 없습니다. 모든 구역에 좌석을 넣은 좌석맵을 저장한 뒤 다시 요청해 주세요.';
  }
  if (p.type === 'sale-review-gate-zone-missing') {
    const n = typeof p.extensions?.missingSeats === 'number' ? ` ${p.extensions.missingSeats.toLocaleString('ko-KR')}석` : '';
    return `입장 게이트가 정해지지 않은 좌석${n}이 있어 판매 승인을 요청할 수 없습니다. 좌석맵에서 입장 게이트를 채운 뒤 다시 요청해 주세요.`;
  }
  if (p.type === 'payout-account-holder-mismatch') {
    return '예금주가 판매자 상호나 대표자와 달라 판매 승인을 요청할 수 없습니다. 판매자 상호나 대표자와 같은 예금주의 계좌로 고친 뒤 다시 요청해 주세요.';
  }
  if (p.type === 'payout-account-required') {
    return '정산 계좌의 결제사 등록이 끝나지 않아 판매 승인을 요청할 수 없습니다. 아래에 정산 계좌를 적어 다시 요청해 주세요. 이미 등록한 계좌가 있으면 같은 계좌를 적어 주세요.';
  }
  if (p.type === 'seller-change-invalid') {
    return '판매자 정보의 형식이 맞지 않아 판매 승인을 요청할 수 없습니다. 사업자등록번호는 숫자 10자리, 전화는 숫자와 -, 주소는 200자까지 적어 주세요.';
  }
  return '입력한 값을 다시 확인해 주세요.';
}

export type SaleReviewProblemKind = 'member' | 'conflict' | 'validation' | 'notfound' | 'server' | 'unknown';

export interface SaleReviewProblem {
  kind: SaleReviewProblemKind;
  message: string;
  reload: boolean;
  /** 까닭을 풀 수 있는 화면. 없으면 이 화면에서 고치거나 고칠 곳이 정해져 있지 않다 */
  fixIn?: 'edit' | 'seatmap';
  /** 정산 계좌를 이 화면에서 받아야 한다 */
  needsPayout?: true;
}

/** 5xx지만 접수하지 않았다고 서버가 이름으로 알려 준 것(openapi createPartnerProductionSaleReview 502·503) */
const NOT_ACCEPTED_TEXT: Readonly<Record<string, string>> = {
  'payout-agency-update-failed': '결제사에 정산 계좌를 등록하지 못해 판매 승인을 요청하지 못했습니다.',
  'payout-holder-lookup-unavailable': '지금은 예금주를 확인할 수 없어 판매 승인을 요청하지 못했습니다.',
  'payout-dependency-unavailable': '지금은 지급대행 등록을 할 수 없어 판매 승인을 요청하지 못했습니다.',
  'payout-gateway-unavailable': '지금은 지급대행 등록을 할 수 없어 판매 승인을 요청하지 못했습니다.',
  'authz-unavailable': '지금은 권한을 확인할 수 없어 처리하지 못했습니다.',
};

/** 서버가 받아들였는지 알 수 없는 실패인가 */
export const isReviewOutcomeUnknown = (e: unknown): boolean => isAnswerLost(e) && !(((e as Partial<ProblemShape> | null)?.type ?? '') in NOT_ACCEPTED_TEXT);

const FIX_IN: Readonly<Record<string, 'edit' | 'seatmap'>> = {
  'sale-review-images-missing': 'edit',
  'sale-review-producer-missing': 'edit',
  'sale-review-open-passed': 'edit',
  'sale-review-seatmap-missing': 'seatmap',
  'sale-review-gate-zone-missing': 'seatmap',
};

/** 문제 응답을 화면 문구와 새로고침 여부로 바꾼다. 서버 title·detail 원문은 그대로 보이지 않는다 */
export function problemOf(e: unknown): SaleReviewProblem {
  const p = (typeof e === 'object' && e !== null ? e : {}) as Partial<ProblemShape>;
  if (p.status === 403) {
    // 요청·취소는 관리자 전용이고 공용 가드는 역할 거절을 이름 없는 403(about:blank)으로 준다
    if (p.type === 'partner-admin-required' || p.type === 'forbidden' || p.type === 'about:blank') return { kind: 'member', message: '판매 승인 요청과 변경 취소는 파트너 관리자만 할 수 있습니다.', reload: false };
    return { kind: 'unknown', message: '이 화면을 쓸 권한이 없습니다.', reload: false };
  }
  if (p.status === 409) {
    if (p.type === 'production-suspended' || p.type === 'sale-review-suspended') return { kind: 'conflict', message: '판매 중지된 공연은 판매 승인을 요청할 수 없습니다.', reload: true };
    if (p.type === 'sale-review-already-submitted') return { kind: 'conflict', message: '이미 심사 중인 공연이라 이번에 보낸 내용은 반영되지 않았습니다. 지금 심사 중인 내용을 확인해 주세요.', reload: true };
    if (p.type === 'payout-account-already-registered') {
      return { kind: 'validation', message: '이미 등록한 정산 계좌와 다른 계좌라 판매 승인을 요청하지 못했습니다. 계좌를 바꾸려면 설정의 정산 계좌에서 먼저 바꿔 주세요.', reload: false };
    }
    if (p.type === 'seller-change-pending') {
      return { kind: 'validation', message: '다른 판매자 정보 변경 요청이 이미 검토 중이라 판매 승인을 요청하지 못했습니다. 판매자 정보를 저장된 값으로 되돌리거나, 검토가 끝난 뒤 다시 요청해 주세요.', reload: false };
    }
    if (p.type === 'idempotent-result-superseded') return { kind: 'conflict', message: '앞서 보낸 요청은 이미 접수됐고 그 뒤 심사 상태가 바뀌었습니다. 지금 상태를 확인해 주세요.', reload: true };
    return { kind: 'conflict', message: '지금 상태에서는 할 수 없습니다. 새로 고친 뒤 다시 시도해 주세요.', reload: true };
  }
  if (p.status === 422) return { kind: 'validation', message: requestBlockedText(p), reload: false, ...(FIX_IN[p.type ?? ''] ? { fixIn: FIX_IN[p.type ?? ''] } : {}), ...(p.type === 'payout-account-required' ? { needsPayout: true as const } : {}) };
  if (p.status === 400) return { kind: 'validation', message: '입력한 값을 다시 확인해 주세요.', reload: false };
  if (p.status === 404) return { kind: 'notfound', message: '공연을 찾을 수 없습니다.', reload: false };
  const notAccepted = NOT_ACCEPTED_TEXT[p.type ?? ''];
  if (notAccepted) return { kind: 'server', message: `${notAccepted} 적은 값은 그대로 있으니 잠시 뒤 다시 요청해 주세요.`, reload: false };
  if (typeof p.status === 'number' && p.status >= 500) return { kind: 'server', message: '서버가 잠시 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  return { kind: 'unknown', message: '요청을 보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}

/** 한국 시각 YYYY-MM-DD HH:mm */
export function formatKst(iso: string | null): string {
  if (iso === null) return '—';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '—' : new Date(t + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
}
