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
  /** COMMANDER_ROLE_CHANGE에만. 승인되면 대상 계정이 갖는 역할 */
  requestedRole: string | null;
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
    requestedRole: kind === 'COMMANDER_ROLE_CHANGE' ? strOrNull(r.requestedRole) : null,
    version: typeof r.version === 'number' && Number.isInteger(r.version) && r.version > 0 ? r.version : 1,
    contractTerms: kind === 'CONTRACT_TERMS_CHANGE' ? contractTermsOf(r.contractTerms) : null,
    paymentOps: PAYMENT_OPS_KINDS.includes(kind) ? paymentOpsDetailsOf(r.paymentOps) : null,
    restrictionAppeal: kind === 'BOOKING_RESTRICTION' ? restrictionAppealOf(r.restrictionAppeal) : null,
    reclaimAppeal: kind === 'TRANSFER_RECLAIM' ? reclaimAppealOf(r.reclaimAppeal) : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 내부 ID는 끝자리만 보인다. 다른 화면의 같은 끝자리와 견줄 수 있다 */
export const shortRef = (ref: string): string => (UUID.test(ref) ? `…${ref.slice(-8)}` : ref);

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
  return '확인한 증빙 있음';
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
export const kindLabel = (kind: string): string => KIND_LABELS[kind] ?? '기타';

/** 승인 직전 재인증 대화상자의 글(d5 §7.7 ④). 무엇을 승인하는지 종류 이름으로 알린다 */
export function approvalReauthText(kind: string | undefined): string {
  const what = kind ? `${kindLabel(kind)} 승인` : '승인';
  return `${what}은 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 패스키 창이 뜨면 이어서 확인해 주세요.`;
}

const STATUS_LABELS: Record<string, string> = {
  REQUESTED: '요청',
  PENDING_APPROVAL: '승인 대기',
  ESCALATED: '상위 승인자 알림',
  APPROVED: '승인',
  EXECUTING: '실행 중',
  DONE: '완료',
  FAILED: '실행 실패',
  REJECTED: '반려',
  WITHDRAWN: '철회',
  EXPIRED: '만료',
};
export const statusOf = (status: string): string => STATUS_LABELS[status] ?? '확인 필요';

/** 더 할 일이 없는 상태. 판단 단추를 두지 않는다 */
const CLOSED_STATUSES: readonly string[] = ['DONE', 'REJECTED', 'WITHDRAWN', 'EXPIRED'];
export const isClosed = (status: string): boolean => CLOSED_STATUSES.includes(status);

export function statusBadge(status: string): string {
  if (status === 'DONE') return 'badge badge-success';
  if (status === 'FAILED') return 'badge badge-danger';
  if (isClosed(status)) return 'badge badge-outline';
  return status === 'EXECUTING' || status === 'APPROVED' ? 'badge badge-primary' : 'badge badge-warning';
}

/** 회수를 영영 건너뛴 까닭. 다시 실행해도 결과가 같다(ops-svc reclaimOutcomeOf) */
const SKIPPED_RECLAIMS: Record<string, string> = {
  SKIPPED_ENTRY_STARTED: '입장이 시작되어 회수하지 못했습니다',
  SKIPPED_ENTRY_RECORDED: '이미 입장한 기록이 있어 회수하지 못했습니다',
  SKIPPED_NOT_TRANSFERRED: '표가 이미 결제한 분에게 돌아와 회수할 것이 없습니다',
  SKIPPED_HOLDER_CHANGED: '표를 가진 분이 요청 때와 달라 회수하지 못했습니다',
};
const isSkippedReclaim = (view: Pick<ApprovalView, 'status' | 'closeReason'>): boolean => view.status === 'FAILED' && (view.closeReason ?? '').startsWith('SKIPPED_');

const EXPIRED_REASONS: Record<string, string> = {
  TARGET_CHANGED: '대상의 상태가 바뀌어 쓸 수 없게 되었습니다',
  DEADLINE_PASSED: '승인 기한이 지났습니다',
};

/** 끝났거나 실패한 까닭. 반려·철회는 사람이 적은 글이고, 실행 오류는 서버의 영문 글이라 옮기지 않는다 */
export function closeReasonOf(view: Pick<ApprovalView, 'status' | 'closeReason'>): { label: string; text: string } | null {
  const reason = view.closeReason ?? '';
  if (view.status === 'REJECTED') return { label: '반려 사유', text: reason || '적은 사유가 없습니다' };
  if (view.status === 'WITHDRAWN') return { label: '철회 사유', text: reason || '적은 사유가 없습니다' };
  if (view.status === 'EXPIRED') return { label: '만료된 까닭', text: EXPIRED_REASONS[reason] ?? '승인 전에 만료되었습니다' };
  if (view.status === 'FAILED') return { label: '실패한 까닭', text: SKIPPED_RECLAIMS[reason] ?? '실행하는 중에 오류가 났습니다' };
  return null;
}

export interface Actor {
  accountId: string;
  role: string;
  /** 부정 거래 조사관·가명정보 취급자 지정. 부정 예매 조치만 본다 */
  designations?: readonly string[];
}

/** 정산서 수기 조정 승인 단추 아래의 까닭 글(d5 §7.7 ③). 요청자 본인이면 금액 항목을 읽었는지와 상관없이 그 까닭을 먼저 보인다 */
export function adjustmentApproveWhy(view: ApprovalView, actor: Actor | null, briefMatches: boolean): string {
  if (actor !== null && actor.accountId !== '' && view.requestedBy.adminAccountId === actor.accountId) return '요청한 분은 승인할 수 없습니다';
  if (!view.canApprove) return '요청하지 않은 commander만 승인하거나 반려합니다';
  if (!briefMatches) return '지금 승인 업무의 정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.';
  return '승인하면 다시 인증하는 창이 열리고, 인증을 마치면 정산서에 바로 적용됩니다.';
}

/** 서버가 요청 철회를 받는 종류(ApprovalRouter.withdraw). 그 밖은 404라 단추를 두지 않는다 */
const WITHDRAWABLE_KINDS: readonly string[] = ['SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'TRANSFER_RECLAIM', 'MINOR_CONTRACT_CANCEL', 'CONTRACT_TERMS_CHANGE', 'FRAUD_ACTION'];

export function canAct(view: ApprovalView, actor: Actor): { approve: boolean; reject: boolean; withdraw: boolean } {
  const requester = view.requestedBy.adminAccountId === actor.accountId;
  const open = view.status === 'PENDING_APPROVAL' || view.status === 'ESCALATED' || view.status === 'FAILED';
  return {
    approve: !requester && open && view.canApprove,
    reject: !requester && open && view.canApprove,
    withdraw: requester && WITHDRAWABLE_KINDS.includes(view.kind) && (view.status === 'PENDING_APPROVAL' || view.status === 'ESCALATED'),
  };
}

const kstMinute = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** [승인]을 끈 까닭. 누를 수 있으면 null. 서버가 거절할 것을 누르기 전에 알린다 */
export function approveBlockedWhy(view: ApprovalView, actor: Actor | null, nowMs: number): string | null {
  if (!actor) return '로그인 정보를 확인하는 중입니다';
  if (view.requestedBy.adminAccountId === actor.accountId) {
    return canAct(view, actor).withdraw || view.status === 'FAILED' ? '요청한 분은 승인할 수 없습니다' : '요청한 분은 승인할 수 없습니다. 이 종류는 요청을 거둘 수 없으니, 잘못 올렸으면 승인할 분에게 반려를 부탁해 주세요';
  }
  if (view.approvals.includes(actor.accountId) && view.status !== 'FAILED') return '이미 승인했습니다. 다른 승인자의 승인을 기다립니다';
  if (view.status === 'EXECUTING') return '실행 중입니다. 잠시 뒤 다시 확인해 주세요';
  if (!view.canApprove) return '지금 계정으로는 이 업무를 승인하거나 반려할 수 없습니다';
  if (isSkippedReclaim(view)) return '다시 실행해도 결과가 같습니다. 반려해서 닫아 주세요';
  if (view.reclaimAppeal && view.status !== 'FAILED') {
    if (view.reclaimAppeal.bodyUnavailable) return '소명 글을 읽지 못해 승인할 수 없습니다. 다시 불러와 주세요';
    if (!view.reclaimAppeal.noticeSent) return '받은 분에게 아직 알리지 못했습니다. 알린 뒤 소명 기한이 지나야 승인할 수 있습니다';
    const dueMs = Date.parse(view.reclaimAppeal.dueAt ?? '');
    if (dueMs > nowMs) return `받은 분의 소명 기한(${kstMinute.format(new Date(dueMs))} KST)이 지난 뒤에 승인할 수 있습니다`;
  }
  return null;
}

/** [승인]을 누르면 무엇이 일어나는지. 두 분이 승인하는 업무의 첫 승인은 아직 실행하지 않는다(POL-038 ②) */
export function approveHint(view: Pick<ApprovalView, 'requiredApprovals' | 'approvals' | 'status'>): string {
  if (view.status === 'FAILED') return '원인을 고친 뒤 누르면 같은 승인으로 같은 대상·금액을 다시 실행합니다. 새 승인은 필요 없고 두 번 실행되지 않습니다.';
  const isFirstOfTwo = view.requiredApprovals === 3 && view.approvals.length === 0;
  return isFirstOfTwo
    ? 'CS 책임자와 commander 두 분의 승인이 필요합니다. 승인하면 다시 인증하는 창이 열리고, 다른 한 분이 마저 승인하면 실행됩니다.'
    : '승인하면 다시 인증하는 창이 열리고, 인증을 마치면 바로 실행됩니다.';
}

/** [승인] 단추 글. 실행에 실패한 업무는 같은 승인으로 다시 실행한다는 것을 단추가 말한다(d5 §7.7 '실행 실패') */
export function approveButtonText(view: Pick<ApprovalView, 'kind' | 'status' | 'amount'>): string {
  if (view.status !== 'FAILED') return '승인';
  if (view.kind === 'TRANSFER_RECLAIM') return '양도 회수를 다시 실행합니다';
  if (view.kind === 'PAYOUT_BATCH') return '지급을 다시 실행합니다';
  const isRefund = view.kind === 'SYSTEM_FAULT_REFUND' || view.kind === 'DISCRETIONARY_WAIVER' || view.kind === 'MINOR_CONTRACT_CANCEL';
  return isRefund && view.amount !== null ? `₩${view.amount.toLocaleString('ko-KR')} 환불을 다시 실행합니다` : '다시 실행합니다';
}

/** 승인에 답한 서버의 새 상태로 정하는 알림. 200이어도 실행까지 끝났다는 뜻은 아니다 */
export function approvedText(updated: Pick<ApprovalView, 'status'> | null): string {
  if (updated?.status === 'FAILED') return '승인했지만 실행하지 못했습니다. 실패한 까닭을 확인해 주세요';
  if (updated?.status === 'DONE') return '승인했습니다. 실행까지 마쳤습니다';
  if (updated?.status === 'PENDING_APPROVAL') return '승인했습니다. 다른 승인자의 승인을 기다립니다';
  return '승인했습니다';
}

const EXECUTION_FAILED_TEXT = "승인했지만 실행하지 못했습니다. CS 처리함에 '승인 업무 실행 실패' 건을 만들었습니다. 원인을 고친 뒤 다시 실행해 주세요";

export function errorOf(problem: unknown, status: number): { kind: string; text: string } {
  const type = str(rec(problem).type);
  if (type.includes('approval-expired')) return { kind: 'expired', text: '승인 기한이 지나 만료되었습니다' };
  if (type.includes('approval-target-changed')) return { kind: 'target-changed', text: '대상이 바뀌어 승인할 수 없습니다' };
  if (type.includes('approval-self-not-allowed')) return { kind: 'self', text: '요청한 분은 승인할 수 없습니다' };
  if (type.includes('approval-role-required')) return { kind: 'role', text: '이 업무를 승인할 역할이 아닙니다' };
  if (type.includes('reclaim-appeal-window')) return { kind: 'appeal-window', text: '받은 분의 소명 기한이 지난 뒤에 승인할 수 있습니다' };
  if (type.includes('payout-batch-payee-mismatch')) return { kind: 'payee-mismatch', text: '지급 대상이 바뀌었습니다. 다시 불러와 확인해 주세요' };
  if (type.includes('approval-execution-failed')) return { kind: 'execution-failed', text: EXECUTION_FAILED_TEXT };
  if (type.includes('approval-vote-duplicate')) return { kind: 'voted', text: '이미 승인했습니다. 다른 승인자의 승인을 기다립니다' };
  if (type.includes('reauth-required')) return { kind: 'reauth', text: '다시 인증한 것이 만료되었거나 이미 썼습니다. 한 번 더 인증해 주세요' };
  if (status === 412 || status === 409) return { kind: 'stale', text: '다른 분이 먼저 처리했습니다. 지금 상태를 다시 불러왔습니다' };
  return { kind: 'unknown', text: '처리하지 못했습니다. 다시 불러와 확인해 주세요' };
}

export function payeeDigestOf(raw: unknown): string | null {
  const v = strOrNull(rec(raw).payeeDigest);
  return v && /^[0-9a-f]{64}$/.test(v) ? v : null;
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
