// 운영 결제 도구 승인 업무의 도메인 규칙(FEAT-payment-ops-tools-2026-12-18, ADR-0477, payment §4.1·§8).
// 공용 승인 업무(approval_request·approval_vote)에 새 종류 둘(PAYMENT_REFUND_RESEND·PAYMENT_LEDGER_CORRECTION)을 더하고,
// 도구별 대상·사전 확인·결과·권한·가시성을 정한다. 결제사 원문·사유 글·개인정보는 저장·감사·응답 어디에도 싣지 않는다.
import { createHash } from 'node:crypto';

export type PaymentOpsTool = 'refund-resends' | 'ledger-corrections';
export type PaymentOpsKind = 'PAYMENT_REFUND_RESEND' | 'PAYMENT_LEDGER_CORRECTION';
export type PaymentOpsAction = 'REFUND_RESEND' | 'RECORD_PG_REFUND';
/** TICKET 온라인 예매, GOODS 굿즈, WALKUP 매표소 판매(ADR-0690) */
export const PAYMENT_OPS_DOMAINS = ['TICKET', 'GOODS', 'WALKUP'] as const;
export type PaymentOpsDomain = (typeof PAYMENT_OPS_DOMAINS)[number];
export type PaymentOpsPg = 'TOSS' | 'PORTONE' | 'SIMULATOR';
export type PaymentOpsStatus = 'PENDING_APPROVAL' | 'EXECUTING' | 'DONE' | 'FAILED' | 'REJECTED';

export const PAYMENT_OPS_KINDS: readonly PaymentOpsKind[] = ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION'];
export const PAYMENT_OPS_OPEN_STATUSES: readonly PaymentOpsStatus[] = ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'];
export const PAYMENT_OPS_REASON_MAX = 2_000;
/** 결제 도구 승인 업무의 규칙 오류. 가드가 ProblemError로 바꾼다 */
export class PaymentOpsProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    readonly detail?: string,
  ) {
    super(title);
    this.name = 'PaymentOpsProblem';
  }
}

export const isPaymentOpsKind = (kind: string): kind is PaymentOpsKind => (PAYMENT_OPS_KINDS as readonly string[]).includes(kind);

/** 도구 이름과 승인 업무 종류·동작·사유 코드를 서로 바꾼다 */
export const paymentOpsKindOf = (tool: PaymentOpsTool): PaymentOpsKind => (tool === 'refund-resends' ? 'PAYMENT_REFUND_RESEND' : 'PAYMENT_LEDGER_CORRECTION');
export const paymentOpsActionOf = (kind: PaymentOpsKind): PaymentOpsAction => (kind === 'PAYMENT_REFUND_RESEND' ? 'REFUND_RESEND' : 'RECORD_PG_REFUND');
export const paymentOpsReasonCodeOf = (kind: PaymentOpsKind): PaymentOpsAction => paymentOpsActionOf(kind);

/** 계정·멱등 키에서 정한 승인 업무 ID(UUID 꼴, 판 8). 같은 계정·키·같은 도구는 같은 ID다 */
export function paymentOpsApprovalId(kind: PaymentOpsKind, accountId: string, idempotencyKey: string): string {
  const prefix = kind === 'PAYMENT_REFUND_RESEND' ? 'payment-refund-resend' : 'payment-ledger-correction';
  const b = createHash('sha256').update(`${prefix}:${accountId}:${idempotencyKey}`, 'utf8').digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type PaymentOpsPrecheckSnapshot = {
  readonly payment: Record<string, unknown>;
  readonly domain: Record<string, unknown>;
};

export type PaymentOpsResultSnapshot = {
  readonly outcome: 'DONE' | 'FAILED';
  readonly payment: Record<string, unknown> | null;
  readonly domain: Record<string, unknown> | null;
  readonly code?: string;
};

/** payment_ops_action 행과 공용 승인 행을 합친 승인 업무 레코드 */
export interface PaymentOpsApprovalRecord {
  approvalId: string;
  kind: PaymentOpsKind;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  requestedBy: string;
  requesterRole: string;
  requiredApprovals: 2;
  status: PaymentOpsStatus;
  closeReason: string | null;
  approverId: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  action: PaymentOpsAction;
  domain: PaymentOpsDomain;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  pg: PaymentOpsPg;
  precheck: PaymentOpsPrecheckSnapshot;
  result: PaymentOpsResultSnapshot | null;
  resultCode: string | null;
  executedAt: Date | null;
  /** 투표한 승인자(요청자는 들 수 없다) */
  approvals: string[];
  /** 첫 투표 시각 */
  approvedAt: Date | null;
}

export interface PaymentOpsApprovalView {
  approvalId: string;
  kind: PaymentOpsKind;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  requiredApprovals: 2;
  approvals: string[];
  status: PaymentOpsStatus;
  requestedBy: { adminAccountId: string; displayName: null; role: string };
  requestedAt: string;
  canApprove: boolean;
  dueAt: null;
  closeReason: string | null;
  paymentOps: {
    action: PaymentOpsAction;
    domain: PaymentOpsDomain;
    targetId: string;
    orderId: string;
    cancellationId: string;
    attempt: number;
    amount: number;
    pg: PaymentOpsPg;
    precheck: PaymentOpsPrecheckSnapshot;
    result: PaymentOpsResultSnapshot | null;
    resultCode: string | null;
    executedAt: string | null;
  };
}

export const paymentOpsApprovalView = (r: PaymentOpsApprovalRecord, actor: { accountId: string; role: string }): PaymentOpsApprovalView => ({
  approvalId: r.approvalId,
  kind: r.kind,
  targetRef: r.targetRef,
  amount: r.amount,
  reasonCode: r.reasonCode,
  reasonText: r.reasonText,
  requiredApprovals: 2,
  approvals: [...r.approvals],
  status: r.status,
  requestedBy: { adminAccountId: r.requestedBy, displayName: null, role: r.requesterRole },
  requestedAt: r.createdAt.toISOString(),
  canApprove: (r.status === 'PENDING_APPROVAL' || r.status === 'FAILED' || r.status === 'EXECUTING') && r.requestedBy !== actor.accountId && actor.role === 'commander',
  dueAt: null,
  closeReason: r.status === 'REJECTED' || r.status === 'FAILED' ? r.closeReason : null,
  paymentOps: {
    action: r.action,
    domain: r.domain,
    targetId: r.targetId,
    orderId: r.orderId,
    cancellationId: r.cancellationId,
    attempt: r.attempt,
    amount: r.amount,
    pg: r.pg,
    precheck: r.precheck,
    result: r.result,
    resultCode: r.resultCode,
    executedAt: r.executedAt ? r.executedAt.toISOString() : null,
  },
});

/** payment-svc가 대조할 승인 사실(ADR-0477 결정 1·4). 사유 글·사전 확인 원문·개인정보는 싣지 않는다 */
export interface PaymentOpsApprovalFacts {
  approvalId: string;
  kind: PaymentOpsKind;
  action: PaymentOpsAction;
  domain: PaymentOpsDomain;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  pg: PaymentOpsPg;
  status: PaymentOpsStatus;
  requiredApprovals: 2;
  requestedBy: string;
  approvals: string[];
  approvedBy: string | null;
  approvedAt: string | null;
  resultCode: string | null;
}

export const paymentOpsApprovalFacts = (r: PaymentOpsApprovalRecord): PaymentOpsApprovalFacts => ({
  approvalId: r.approvalId,
  kind: r.kind,
  action: r.action,
  domain: r.domain,
  targetId: r.targetId,
  orderId: r.orderId,
  cancellationId: r.cancellationId,
  attempt: r.attempt,
  amount: r.amount,
  pg: r.pg,
  status: r.status,
  requiredApprovals: 2,
  requestedBy: r.requestedBy,
  approvals: [...r.approvals],
  approvedBy: r.approverId,
  approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
  resultCode: r.resultCode,
});

/** 승인 상세·목록은 요청자와 commander만 본다(그 밖 404, 정산 조정과 같다) */
export const canSeePaymentOpsApproval = (r: PaymentOpsApprovalRecord, actor: { accountId: string; role: string }): boolean => r.requestedBy === actor.accountId || actor.role === 'commander';

/** 승인·반려 자격: 반려는 PENDING_APPROVAL만, 승인은 PENDING_APPROVAL·FAILED·EXECUTING에 요청자가 아닌 commander만 */
export function assertCanDecidePaymentOps(r: PaymentOpsApprovalRecord, actor: { accountId: string; role: string }, action: 'approve' | 'reject'): void {
  const allowed = action === 'reject' ? r.status === 'PENDING_APPROVAL' : r.status === 'PENDING_APPROVAL' || r.status === 'FAILED' || r.status === 'EXECUTING';
  if (!allowed) throw new PaymentOpsProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
  if (r.requestedBy === actor.accountId) throw new PaymentOpsProblem('approval-self-not-allowed', 403, '요청자는 승인할 수 없습니다');
  if (actor.role !== 'commander') throw new PaymentOpsProblem('approval-role-required', 403, '이 승인 업무를 승인할 역할이 아닙니다');
}

// ---- 응답·저장 전 정규화(안전한 이름표와 정규화 사실만 남긴다) ----

const plain = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const SAFE_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const pickString = (src: Record<string, unknown>, dst: Record<string, unknown>, key: string): void => {
  if (typeof src[key] === 'string') dst[key] = src[key];
};
const pickNumber = (src: Record<string, unknown>, dst: Record<string, unknown>, key: string): void => {
  if (typeof src[key] === 'number' && Number.isFinite(src[key])) dst[key] = src[key];
};
const pickBool = (src: Record<string, unknown>, dst: Record<string, unknown>, key: string): void => {
  if (typeof src[key] === 'boolean') dst[key] = src[key];
};

export const safeResultCode = (code: unknown): string | undefined => (typeof code === 'string' && SAFE_CODE.test(code) ? code : undefined);
export const safeSlug = (slug: unknown): string | undefined => (typeof slug === 'string' && SAFE_SLUG.test(slug) ? slug : undefined);

export function normalizeCancelSummary(raw: unknown): { known: boolean; successfulAmounts: number[]; pending: boolean } | undefined {
  const r = plain(raw);
  if (!r || !Array.isArray(r.successfulAmounts)) return undefined;
  if (!r.successfulAmounts.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return undefined;
  if (typeof r.known !== 'boolean' || typeof r.pending !== 'boolean') return undefined;
  return { known: r.known, successfulAmounts: [...r.successfulAmounts], pending: r.pending };
}

/** payment 사전 확인·실행 결과의 안전한 칸만 남긴다(원문·개인정보·모르는 칸을 버린다) */
export function normalizePaymentCheck(raw: unknown): Record<string, unknown> | null {
  const r = plain(raw);
  if (!r) return null;
  const out: Record<string, unknown> = { eligible: r.eligible === true };
  if (typeof r.code === 'string' && SAFE_CODE.test(r.code)) out.code = r.code;
  for (const key of ['paymentId', 'orderId', 'pg', 'status', 'cancellationId']) pickString(r, out, key);
  for (const key of ['attempt', 'amount', 'cancelledAmount']) pickNumber(r, out, key);
  const summary = normalizeCancelSummary(r.cancelSummary);
  if (summary) out.cancelSummary = summary;
  return out;
}

/** 도메인 사전 확인 결과의 안전한 칸만 남긴다 */
export function normalizeDomainCheck(raw: unknown): Record<string, unknown> | null {
  const r = plain(raw);
  if (!r) return null;
  const out: Record<string, unknown> = { eligible: r.eligible === true };
  if (typeof r.code === 'string' && SAFE_CODE.test(r.code)) out.code = r.code;
  for (const key of ['targetId', 'orderId', 'cancellationId']) pickString(r, out, key);
  for (const key of ['amount', 'attempt']) pickNumber(r, out, key);
  return out;
}

/** 도메인 재전송 실행 결과(티켓·굿즈의 정규화 칸만). 모양이 틀리거나 FAILED 2xx면 null(호출자가 RESULT_UNKNOWN으로 닫는다) */
export function normalizeResendResult(raw: unknown): Record<string, unknown> | null {
  const r = plain(raw);
  if (!r || r.outcome !== 'REARMED' || r.kind !== 'REFUND_RESEND') return null;
  const out: Record<string, unknown> = {};
  for (const key of ['outcome', 'kind', 'refundId', 'cancellationId', 'orderId', 'requeuedAt']) pickString(r, out, key);
  for (const key of ['amount', 'paymentAttempt', 'refundAttempt', 'attempt']) pickNumber(r, out, key);
  return Object.keys(out).length > 0 ? out : null;
}

/** payment 원장 보정 실행 결과의 안전한 칸만 남긴다. outcome이 RECORDED가 아니면 null */
export function normalizeLedgerResult(raw: unknown): Record<string, unknown> | null {
  const r = plain(raw);
  if (!r || r.outcome !== 'RECORDED') return null;
  const out: Record<string, unknown> = {};
  for (const key of ['outcome', 'approvalId', 'paymentId', 'orderId', 'cancellationId', 'targetId', 'paymentStatus', 'rowStatus', 'recordedAt']) pickString(r, out, key);
  for (const key of ['attempt', 'amount', 'cancelledAmount']) pickNumber(r, out, key);
  return Object.keys(out).length > 0 ? out : null;
}

/** 도메인 확인 실행 결과(티켓·굿즈의 정규화 칸만). kind가 REFUND_CONFIRM이고 outcome이 REFUNDED/ALREADY_REFUNDED일 때만 통과 */
export function normalizeConfirmResult(raw: unknown): Record<string, unknown> | null {
  const r = plain(raw);
  if (!r || r.kind !== 'REFUND_CONFIRM' || (r.outcome !== 'REFUNDED' && r.outcome !== 'ALREADY_REFUNDED')) return null;
  const out: Record<string, unknown> = {};
  for (const key of ['outcome', 'kind', 'refundId', 'cancellationId', 'orderId', 'orderStatus']) pickString(r, out, key);
  for (const key of ['amount', 'attempt']) pickNumber(r, out, key);
  if (Array.isArray(r.itemIds)) out.itemIds = r.itemIds.filter((id): id is string => typeof id === 'string');
  return Object.keys(out).length > 0 ? out : null;
}

export const isPaymentOpsPg = (v: unknown): v is PaymentOpsPg => v === 'TOSS' || v === 'PORTONE' || v === 'SIMULATOR';
export const isPaymentOpsDomain = (v: unknown): v is PaymentOpsDomain => (PAYMENT_OPS_DOMAINS as readonly unknown[]).includes(v);
