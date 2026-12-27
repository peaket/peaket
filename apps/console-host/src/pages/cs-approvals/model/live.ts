// SCR-046 승인 업무 화면의 값 해석(F-06-3 GAT-290·GAT-300, d5 §7.7, transfer-refund §7.2, settlement §9).
// 서버 응답에서 화면이 쓰는 칸만 남기고, 결제자·계좌·연락처 같은 개인정보 칸은 버린다.
// 판(version)은 ETag에서 읽어 If-Match로 되돌려 보낸다.
// 계약 조건 변경(CONTRACT_TERMS_CHANGE)의 현재 값·바꿀 값은 F-07-2 계약 승인 카드가 같은 모델로 읽는다(AC-07).
import type { ContractTermsView } from './contract-approval';

export type ApprovalKind =
  | 'SYSTEM_FAULT_REFUND'
  | 'DISCRETIONARY_WAIVER'
  | 'TRANSFER_RECLAIM'
  | 'MINOR_CONTRACT_CANCEL'
  | 'PAYOUT_BATCH'
  | 'SETTLEMENT_ADJUSTMENT'
  | 'COMMANDER_ROLE_CHANGE'
  | 'CONTRACT_TERMS_CHANGE'
  | 'SALE_SUSPENSION'
  | 'SALE_RESUMPTION'
  | 'FRAUD_ACTION'
  | 'BOOKING_RESTRICTION'
  | 'PAYMENT_REFUND_RESEND'
  | 'PAYMENT_LEDGER_CORRECTION';

export interface PaymentOpsDetailsView {
  action: string;
  domain: string;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  pg: string;
  precheck: { payment: Record<string, unknown>; domain: Record<string, unknown> };
  result: Record<string, unknown> | null;
  resultCode: string | null;
  executedAt: string | null;
}

export type ApprovalStatus = 'REQUESTED' | 'PENDING_APPROVAL' | 'ESCALATED' | 'APPROVED' | 'EXECUTING' | 'DONE' | 'FAILED' | 'REJECTED' | 'WITHDRAWN' | 'EXPIRED';

export interface ApprovalView {
  approvalId: string;
  kind: ApprovalKind;
  targetRef: string;
  amount: number | null;
  reasonCode: string | null;
  reasonText: string;
  evidenceChecked: string | null;
  requiredApprovals: 1 | 2 | 3;
  approvals: string[];
  status: ApprovalStatus;
  requestedBy: { adminAccountId: string; displayName: string | null; role: string };
  requestedAt: string;
  canApprove: boolean;
  dueAt: string | null;
  closeReason: string | null;
  payeeDigest: string | null;
  version: number;
  /** CONTRACT_TERMS_CHANGE에만. 지금 값과 바꿀 값(다른 종류는 null) */
  contractTerms: ContractTermsView | null;
  /** PAYMENT_REFUND_RESEND·PAYMENT_LEDGER_CORRECTION에만. 안전한 칸만 남긴다(다른 종류는 null) */
  paymentOps: PaymentOpsDetailsView | null;
  /** TRANSFER_RECLAIM에만. 받은 사람의 소명(ADR-0623). 예고가 생기기 전에 만든 업무는 null */
  reclaimAppeal: ReclaimAppealView | null;
  /** 예매 제한 소명 풀기(reasonCode APPEAL)에만. 판단할 cs_lead에게만 온다(ADR-0625) */
  restrictionAppeal: RestrictionAppealView | null;
}

export interface RestrictionAppealView {
  submittedAt: string | null;
  body: string | null;
  bodyUnavailable: boolean;
}

export interface ReclaimAppealView {
  noticeSent: boolean;
  dueAt: string | null;
  submittedAt: string | null;
  body: string | null;
  bodyUnavailable: boolean;
}

const KINDS: readonly string[] = [
  'SYSTEM_FAULT_REFUND',
  'DISCRETIONARY_WAIVER',
  'TRANSFER_RECLAIM',
  'MINOR_CONTRACT_CANCEL',
  'PAYOUT_BATCH',
  'SETTLEMENT_ADJUSTMENT',
  'COMMANDER_ROLE_CHANGE',
  'CONTRACT_TERMS_CHANGE',
  'SALE_SUSPENSION',
  'SALE_RESUMPTION',
  'FRAUD_ACTION',
  'BOOKING_RESTRICTION',
  'PAYMENT_REFUND_RESEND',
  'PAYMENT_LEDGER_CORRECTION',
];
const STATUSES: readonly string[] = ['REQUESTED', 'PENDING_APPROVAL', 'ESCALATED', 'APPROVED', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED', 'WITHDRAWN', 'EXPIRED'];

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 계약 조건 응답에서 화면이 쓰는 칸만 남긴다(카드 모델과 같은 모양, node --test가 이 파일만 읽도록 지역 함수로 둔다) */
function contractTermsOf(raw: unknown): ContractTermsView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.current !== 'object' || v.current === null) return null;
  const c = v.current as Record<string, unknown>;
  return {
    current: {
      commissionRateBp: numOrNull(c.commissionRateBp),
      guaranteeRateBp: numOrNull(c.guaranteeRateBp),
      guaranteeKind: strOrNull(c.guaranteeKind),
      validFrom: strOrNull(c.validFrom),
      validUntil: strOrNull(c.validUntil),
      approvalId: strOrNull(c.approvalId),
    },
    requestedCommissionRateBp: numOrNull(v.requestedCommissionRateBp),
    requestedGuaranteeRateBp: numOrNull(v.requestedGuaranteeRateBp),
    requestedGuaranteeKind: strOrNull(v.requestedGuaranteeKind),
  };
}

const PAYMENT_OPS_KINDS: readonly string[] = ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION'];
const SENSITIVE_KEY_PARTS: readonly string[] = ['raw', 'card', 'account', 'phone', 'email', 'customer', 'buyer', 'purchaser', 'secret', 'token', 'password', 'mobile', 'holder', 'remittee', 'owner'];

/** 사전 확인·결과 안의 안전한 값만 남긴다(원문·카드·계좌·연락처 같은 키는 통째로 버린다) */
function safePaymentOpsValue(raw: unknown, depth = 0): unknown {
  if (depth > 5) return undefined;
  if (Array.isArray(raw)) {
    return raw.map((v) => safePaymentOpsValue(v, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof raw === 'object' && raw !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (SENSITIVE_KEY_PARTS.some((part) => lower.includes(part))) continue;
      const clean = safePaymentOpsValue(value, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' || raw === null) return raw;
  return undefined;
}

function paymentOpsDetailsOf(raw: unknown): PaymentOpsDetailsView | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const precheck = rec(v.precheck);
  const safePayment = safePaymentOpsValue(precheck.payment);
  const safeDomain = safePaymentOpsValue(precheck.domain);
  const safeResult = v.result === null || v.result === undefined ? null : safePaymentOpsValue(v.result);
  return {
    action: str(v.action),
    domain: str(v.domain),
    targetId: str(v.targetId),
    orderId: str(v.orderId),
    cancellationId: str(v.cancellationId),
    attempt: typeof v.attempt === 'number' && Number.isFinite(v.attempt) ? v.attempt : 0,
    amount: typeof v.amount === 'number' && Number.isFinite(v.amount) ? v.amount : 0,
    pg: str(v.pg),
    precheck: {
      payment: typeof safePayment === 'object' && safePayment !== null && !Array.isArray(safePayment) ? (safePayment as Record<string, unknown>) : {},
      domain: typeof safeDomain === 'object' && safeDomain !== null && !Array.isArray(safeDomain) ? (safeDomain as Record<string, unknown>) : {},
    },
    result: typeof safeResult === 'object' && safeResult !== null && !Array.isArray(safeResult) ? (safeResult as Record<string, unknown>) : null,
    resultCode: strOrNull(v.resultCode),
    executedAt: strOrNull(v.executedAt),
  };
}

function reclaimAppealOf(raw: unknown): ReclaimAppealView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = rec(raw);
  return { noticeSent: v.noticeSent === true, dueAt: strOrNull(v.dueAt), submittedAt: strOrNull(v.submittedAt), body: strOrNull(v.body), bodyUnavailable: v.bodyUnavailable === true };
}

function restrictionAppealOf(raw: unknown): RestrictionAppealView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = rec(raw);
  return { submittedAt: strOrNull(v.submittedAt), body: strOrNull(v.body), bodyUnavailable: v.bodyUnavailable === true };
}

/** 소명을 읽지 못한 채 되돌릴 수 없는 회수를 승인하지 않게 한다 */
export const reclaimApprovalBlocked = (view: Pick<ApprovalView, 'reclaimAppeal'>): boolean => view.reclaimAppeal?.bodyUnavailable === true;

/** 양도 회수 카드의 '받은 분 소명' 한 줄 */
export function reclaimAppealStatus(a: ReclaimAppealView): string {
  if (!a.noticeSent) return '받은 분에게 아직 알리지 못했습니다. 알린 뒤부터 소명 기한이 흐릅니다';
  if (a.submittedAt) return '소명을 냈습니다';
  return '아직 내지 않았습니다';
}

export function approvalViewOf(raw: unknown): ApprovalView | null {
  const r = rec(raw);
  const approvalId = str(r.approvalId);
  const kind = str(r.kind);
  const status = str(r.status);
  const required = r.requiredApprovals;
  if (!approvalId || !KINDS.includes(kind) || !STATUSES.includes(status)) return null;
  if (required !== 1 && required !== 2 && required !== 3) return null;
  const requestedBy = rec(r.requestedBy);
  const adminAccountId = str(requestedBy.adminAccountId);
  if (!adminAccountId) return null;
  return {
    approvalId,
    kind: kind as ApprovalKind,
    targetRef: str(r.targetRef),
    amount: numOrNull(r.amount),
    reasonCode: strOrNull(r.reasonCode),
    reasonText: str(r.reasonText),
    evidenceChecked: strOrNull(r.evidenceChecked),
    requiredApprovals: required,
    approvals: Array.isArray(r.approvals) ? r.approvals.filter((v): v is string => typeof v === 'string') : [],
    status: status as ApprovalStatus,
    requestedBy: { adminAccountId, displayName: strOrNull(requestedBy.displayName), role: str(requestedBy.role) },
    requestedAt: str(r.requestedAt),
    canApprove: r.canApprove === true,
    dueAt: strOrNull(r.dueAt),
    closeReason: strOrNull(r.closeReason),
    payeeDigest: strOrNull(r.payeeDigest),
    version: typeof r.version === 'number' && Number.isInteger(r.version) && r.version > 0 ? r.version : 1,
    contractTerms: kind === 'CONTRACT_TERMS_CHANGE' ? contractTermsOf(r.contractTerms) : null,
    paymentOps: PAYMENT_OPS_KINDS.includes(kind) ? paymentOpsDetailsOf(r.paymentOps) : null,
    restrictionAppeal: kind === 'BOOKING_RESTRICTION' ? restrictionAppealOf(r.restrictionAppeal) : null,
    reclaimAppeal: kind === 'TRANSFER_RECLAIM' ? reclaimAppealOf(r.reclaimAppeal) : null,
  };
}

export function approvalPageOf(raw: unknown): { items: ApprovalView[]; nextCursor: string | null } {
  const r = rec(raw);
  const items = (Array.isArray(r.items) ? r.items : []).map(approvalViewOf).filter((v): v is ApprovalView => v !== null);
  return { items, nextCursor: strOrNull(r.nextCursor) };
}

export function quorumLabel(requiredApprovals: number): string | null {
  if (requiredApprovals === 1) return '승인 없음';
  if (requiredApprovals === 2) return '1인 승인';
  if (requiredApprovals === 3) return '2인 승인';
  return null;
}

export function evidenceOf(raw: unknown): string | null {
  const value = strOrNull(rec(raw).evidenceChecked);
  if (!value) return null;
  if (value === 'PHONE_VERIFICATION') return '휴대폰 본인확인 대조';
  if (value.startsWith('DOCUMENT:')) return `서류: ${value.slice('DOCUMENT:'.length)}`;
  return value;
}

const KIND_LABELS: Record<string, string> = {
  SYSTEM_FAULT_REFUND: '시스템 잘못 환불',
  DISCRETIONARY_WAIVER: '재량 면제',
  TRANSFER_RECLAIM: '양도 회수',
  MINOR_CONTRACT_CANCEL: '미성년자 계약 취소',
  PAYOUT_BATCH: '지급 묶음',
  SETTLEMENT_ADJUSTMENT: '정산서 수기 조정',
  COMMANDER_ROLE_CHANGE: 'commander 역할 변경',
  CONTRACT_TERMS_CHANGE: '계약 조건 변경',
  SALE_SUSPENSION: '판매 중지',
  SALE_RESUMPTION: '판매 재개',
  FRAUD_ACTION: '부정 예매 조치',
  BOOKING_RESTRICTION: '예매 제한',
  PAYMENT_REFUND_RESEND: '환불 재전송',
  PAYMENT_LEDGER_CORRECTION: '원장 정리',
};
export const kindLabel = (kind: string): string => KIND_LABELS[kind] ?? kind;

/** 승인 직전 재인증 대화상자의 글(d5 §7.7 ④). 무엇을 승인하는지 종류 이름으로 알린다 */
export function approvalReauthText(kind: string | undefined): string {
  const what = kind ? `${kindLabel(kind)} 승인` : '승인';
  return `${what}은 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 패스키 창이 뜨면 이어서 확인해 주세요.`;
}

const STATUS_LABELS: Record<string, string> = {
  REQUESTED: '요청',
  PENDING_APPROVAL: '승인 대기',
  ESCALATED: '상위 알림',
  APPROVED: '승인',
  EXECUTING: '실행 중',
  DONE: '완료',
  FAILED: '실패',
  REJECTED: '반려',
  WITHDRAWN: '철회',
  EXPIRED: '만료',
};
export const statusOf = (status: string): string => STATUS_LABELS[status] ?? status;

export interface Actor {
  accountId: string;
  role: string;
}

/** 정산서 수기 조정 승인 단추 아래의 까닭 글(d5 §7.7 ③). 요청자 본인이면 금액 항목을 읽었는지와 상관없이 그 까닭을 먼저 보인다 */
export function adjustmentApproveWhy(view: ApprovalView, actor: Actor | null, briefMatches: boolean): string {
  if (actor !== null && actor.accountId !== '' && view.requestedBy.adminAccountId === actor.accountId) return '요청한 분은 승인할 수 없습니다';
  if (!briefMatches) return '지금 승인 업무의 정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.';
  return '승인하면 재인증 창이 열립니다. 반려는 사유를 적어 할 수 있습니다.';
}

export function canAct(view: ApprovalView, actor: Actor): { approve: boolean; reject: boolean; withdraw: boolean } {
  const requester = view.requestedBy.adminAccountId === actor.accountId;
  const open = view.status === 'PENDING_APPROVAL' || view.status === 'ESCALATED' || view.status === 'FAILED';
  return {
    approve: !requester && open && view.canApprove,
    reject: !requester && open && view.canApprove,
    withdraw: requester && (view.status === 'PENDING_APPROVAL' || view.status === 'ESCALATED'),
  };
}

export function errorOf(problem: unknown, status: number): { kind: string; text: string } {
  const type = str(rec(problem).type);
  if (type.includes('approval-expired')) return { kind: 'expired', text: '승인 기한이 지나 만료되었습니다' };
  if (type.includes('approval-target-changed')) return { kind: 'target-changed', text: '대상이 바뀌어 승인할 수 없습니다' };
  if (type.includes('approval-self-not-allowed')) return { kind: 'self', text: '요청한 분은 승인할 수 없습니다' };
  if (type.includes('approval-role-required')) return { kind: 'role', text: '이 업무를 승인할 역할이 아닙니다' };
  if (type.includes('reclaim-appeal-window')) return { kind: 'appeal-window', text: '받은 분의 소명 기한이 지난 뒤에 승인할 수 있습니다' };
  if (type.includes('payout-batch-payee-mismatch')) return { kind: 'payee-mismatch', text: '지급 대상이 바뀌었습니다. 다시 불러와 확인해 주세요' };
  return { kind: status === 412 ? 'stale' : 'unknown', text: '처리하지 못했습니다. 다시 불러와 확인해 주세요' };
}

export function payeeDigestOf(raw: unknown): string | null {
  const v = strOrNull(rec(raw).payeeDigest);
  return v && /^[0-9a-f]{64}$/.test(v) ? v : null;
}

export function digestMatches(expected: string | null, current: string | null): boolean {
  return expected !== null && current !== null && expected === current;
}

export function versionOfEtag(etag: string | null): number | null {
  if (typeof etag !== 'string') return null;
  const m = /^"(\d+)"$/.exec(etag);
  return m ? Number(m[1]) : null;
}

export const ifMatchOf = (version: number | null): string | null => (version === null ? null : `"${version}"`);

// ---- F-06-3 S3 정산 승인 브리프(SCR-046, settlement §4.3·§9, d5 §7.7) ----
export type StatementStatus = 'CALCULATED' | 'NOTIFIED' | 'DISPUTED' | 'CONFIRMED' | 'HELD' | 'SCHEDULED' | 'FAILED' | 'PAID' | 'CARRIED_OVER' | 'SUPERSEDED';

/** 정산서 승인 브리프 여덟 칸. 결제사·계좌·묶음·대사 제외 결제·판본·기간은 싣지 않는다 */
export interface SettlementBrief {
  statementId: string;
  status: StatementStatus;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  payoutAmount: number;
}

export type SettlementBriefState = 'idle' | 'loading' | 'ready' | 'error';

const STATEMENT_STATUSES: readonly string[] = ['CALCULATED', 'NOTIFIED', 'DISPUTED', 'CONFIRMED', 'HELD', 'SCHEDULED', 'FAILED', 'PAID', 'CARRIED_OVER', 'SUPERSEDED'];

/**
 * 정산서 승인 브리프 응답에서 화면이 쓰는 여덟 칸만 남긴다. 하나라도 틀리면 null이다(부분 표시 없음).
 * 판매 대금·환급·중개수수료·부가세·상계는 0 이상, 지급액은 음수도 받는다(감액 조정). 모르는 칸은 복사하지 않는다.
 */
export function settlementBriefOf(raw: unknown): SettlementBrief | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const statementId = str(r.statementId);
  const status = str(r.status);
  if (!statementId || !STATEMENT_STATUSES.includes(status)) return null;
  const nonNegative = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null);
  const grossAmount = nonNegative(r.grossAmount);
  const refundAmount = nonNegative(r.refundAmount);
  const commissionAmount = nonNegative(r.commissionAmount);
  const commissionVat = nonNegative(r.commissionVat);
  const offsetAmount = nonNegative(r.offsetAmount);
  const payoutAmount = Number.isSafeInteger(r.payoutAmount) ? (r.payoutAmount as number) : null;
  if (grossAmount === null || refundAmount === null || commissionAmount === null || commissionVat === null || offsetAmount === null || payoutAmount === null) return null;
  return { statementId, status: status as StatementStatus, grossAmount, refundAmount, commissionAmount, commissionVat, offsetAmount, payoutAmount };
}

const STATEMENT_STATUS_LABELS: Record<StatementStatus, string> = {
  CALCULATED: '계산됨',
  NOTIFIED: '통지됨',
  DISPUTED: '이의 중',
  CONFIRMED: '확정',
  HELD: '보류',
  SCHEDULED: '지급 예정',
  FAILED: '지급 실패',
  PAID: '지급 완료',
  CARRIED_OVER: '다음 정산서로 이월',
  SUPERSEDED: '새 판으로 대체됨',
};

export const statementStatusLabel = (status: string): string =>
  Object.hasOwn(STATEMENT_STATUS_LABELS, status) ? STATEMENT_STATUS_LABELS[status as StatementStatus] : '상태 확인 필요';

const ADJUSTMENT_REASON_LABELS: Record<string, string> = {
  GROSS_AMOUNT: '판매 대금 이의',
  REFUND_AMOUNT: '환급 이의',
  COMMISSION: '중개수수료 이의',
  OFFSET: '상계 이의',
  OTHER: '기타 이의',
  LEDGER_ERROR: '원장 오류 정정',
  CONTRACT_CORRECTION: '계약 수수료율 정정',
  AGREED_DEDUCTION: '합의한 차감',
};

export const adjustmentReasonLabel = (code: string | null): string =>
  code !== null && Object.hasOwn(ADJUSTMENT_REASON_LABELS, code) ? (ADJUSTMENT_REASON_LABELS[code] ?? '기타') : '기타';
