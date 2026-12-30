// 운영 결제 도구의 순수 규칙과 포트(ADR-0477, docs/features/payment.md §4.1·§8).
// - 결제사 단건 조회 원문은 민감 키를 재귀 가림하고 가린 JSON의 UTF-8 바이트가 32KiB [가정]를 넘으면 원문을 뺀다.
// - 환불 재전송·원장 정리 사전 확인이 쓰는 결제·취소 행·저장소·승인 사실 포트를 둔다.
// 프레임워크·저장소를 모른다(순수 값과 함수).
import type { PaymentLedgerStatus } from './confirm-command.js';
import { confirmedCancelIdemKey } from './confirmed-cancel.js';
import type { PgName, PgRawCancelSummary, QueryStatus } from './payment-gateway.js';

/** 민감 키에 넣는 값(가림 값). 응답·로그·감사에 원문 대신 이 글만 싣는다 */
export const REDACTED_VALUE = '[REDACTED]';
/** 가린 원문 JSON의 UTF-8 바이트 상한 32KiB [가정](ADR-0477 결정 2) */
export const PG_RAW_MAX_BYTES = 32_768;
/** 키 이름(소문자)에 부분 일치하면 값 전체를 가린다(ADR-0477 결정 2·7) */
const SENSITIVE_KEY_PARTS: readonly string[] = ['account', 'customer', 'buyer', 'purchaser', 'card', 'email', 'phone', 'mobile', 'holder', 'remittee', 'owner', 'secret', 'token', 'password'];

const isSensitiveKey = (key: string): boolean => {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_PARTS.some((part) => lower.includes(part));
};

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, v]) => [key, isSensitiveKey(key) ? REDACTED_VALUE : redactValue(v)]));
  return value;
}

/**
 * 결제사 원문을 재귀 가림한다. 민감 키는 값 전체(중첩 객체·배열 포함)를 REDACTED_VALUE로 바꾸고,
 * 가린 결과 JSON 직렬화의 UTF-8 바이트가 32KiB를 넘으면 raw를 빼고 rawTruncated만 참으로 돌려준다
 */
export function redactPgRaw(raw: Record<string, unknown>): { raw?: Record<string, unknown>; rawTruncated: boolean } {
  const redacted = redactValue(raw) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(redacted), 'utf8') > PG_RAW_MAX_BYTES) return { rawTruncated: true };
  return { raw: redacted, rawTruncated: false };
}

/** TICKET 온라인 예매, GOODS 굿즈, WALKUP 매표소 판매(ADR-0690) */
export type PaymentToolDomain = 'TICKET' | 'GOODS' | 'WALKUP';
export type PaymentToolAction = 'REFUND_RESEND' | 'RECORD_PG_REFUND';
export const PAYMENT_TOOL_DOMAINS: readonly PaymentToolDomain[] = ['TICKET', 'GOODS', 'WALKUP'] as const;
export type PaymentToolCancelStatus = 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELED' | 'FAILED';
export type PaymentToolJobStatus = 'PENDING_APPROVAL' | 'EXECUTING' | 'DONE' | 'FAILED' | 'REJECTED';

/** payment 원장에서 운영 도구가 읽는 정규화된 결제 한 행 */
export interface PaymentToolPayment {
  readonly paymentId: string;
  readonly orderId: string;
  readonly pg: PgName;
  /** payment.pg_payment_ref(토스 paymentKey·포트원 paymentId) */
  readonly paymentRef: string;
  readonly amount: number;
  readonly cancelledAmount: number;
  readonly status: PaymentLedgerStatus;
  /** 가상계좌 입금 결제인가(AWAITING_DEPOSIT 수출 사건이 있고 승인·부분취소·전액취소 상태) */
  readonly virtualAccountPaid: boolean;
}

/** payment_cancel 한 행(운영 도구가 읽는 안전한 칸). cancellationId는 멱등키에서 읽을 수 있어 선택이다 */
export interface PaymentToolCancelRow {
  readonly id?: string;
  readonly paymentId: string;
  readonly idemKey: string;
  readonly cancellationId?: string;
  readonly attempt: number;
  readonly amount: number;
  readonly status: PaymentToolCancelStatus;
  readonly expectedBalance: number;
  readonly failReason: string | null;
  readonly reason?: string;
  readonly fullCancel?: boolean;
  readonly createdAtMs: number;
  readonly canceledAtMs: number | null;
}

/** payment_ops_correction 한 행(원문·개인정보는 두지 않는다) */
export interface PaymentToolCorrection {
  readonly approvalId: string;
  readonly domain: PaymentToolDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly paymentId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly pg: PgName;
  readonly result: Record<string, unknown>;
  readonly createdAtMs: number;
  readonly correctedAtMs: number;
}

/** payment_ops_correction 쓰기 입력. pgCanceledTotal은 사전 확인에서 읽은 결제사 성공 취소 합이다 */
export interface PaymentToolCorrectionRecordInput {
  readonly approvalId: string;
  readonly domain: PaymentToolDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly paymentId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly pg: PgName;
  readonly pgCanceledTotal: number;
  readonly nowMs: number;
}

/**
 * payment_ops_correction 쓰기 결과.
 * APPROVAL_CONFLICT는 같은 approval_id가 먼저 커밋된 경합, ATTEMPT_CONFLICT는 (payment_id, cancellation_id, attempt) 유일 경합,
 * PRECONDITION_FAILED는 잠금 안 재확인 조건 불일치다
 */
export type PaymentToolCorrectionRecordResult =
  | { readonly status: 'RECORDED'; readonly correction: PaymentToolCorrection }
  | { readonly status: 'APPROVAL_CONFLICT'; readonly correction: PaymentToolCorrection }
  | { readonly status: 'ATTEMPT_CONFLICT' }
  | { readonly status: 'PRECONDITION_FAILED' };

/** PaymentTools 유스케이스가 쓰는 저장소 포트(운영은 Drizzle, 시험은 메모리 대역) */
export interface PaymentToolStore {
  readPayment(q: { readonly orderId?: string; readonly paymentId?: string }): Promise<PaymentToolPayment | undefined>;
  listCancelRows(paymentId: string): Promise<readonly PaymentToolCancelRow[]>;
  findCorrection(approvalId: string): Promise<PaymentToolCorrection | undefined>;
  findCorrectionByAttempt(paymentId: string, cancellationId: string, attempt: number): Promise<PaymentToolCorrection | undefined>;
  recordCorrection(input: PaymentToolCorrectionRecordInput): Promise<PaymentToolCorrectionRecordResult>;
}

/** ops-svc 내부 결제 도구 승인 사실(사유 글·precheck·개인정보는 싣지 않는다, ADR-0477 결정 1·4) */
export interface PaymentOpsApprovalFacts {
  readonly approvalId: string;
  readonly kind: 'PAYMENT_LEDGER_CORRECTION';
  readonly action: 'RECORD_PG_REFUND';
  readonly domain: PaymentToolDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly pg: PgName;
  readonly status: PaymentToolJobStatus;
  readonly requiredApprovals: number;
  readonly requestedBy: string;
  readonly approvals: readonly string[];
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly resultCode: string | null;
}

export interface PaymentOpsApprovalVerifier {
  verify(approvalId: string): Promise<PaymentOpsApprovalFacts | undefined>;
}

export interface PaymentToolsLog {
  info(o: Record<string, unknown>, msg?: string): void;
  warn(o: Record<string, unknown>, msg?: string): void;
  error(o: Record<string, unknown>, msg?: string): void;
}

/** 결제사 호출 보호기 가운데 도구가 쓰는 부분(차단기 확인·보호 실행) */
export interface PaymentToolGuard {
  circuitClosed(): boolean;
  admitsQuery(): boolean;
  run<T>(action: () => Promise<T>, isOutage: (answer: T) => boolean, kind: 'query'): Promise<T>;
}

/** 환불 재전송·원장 정리 사전 확인의 공통 입력 */
export interface PaymentToolCheckInput {
  readonly action: PaymentToolAction;
  readonly domain: PaymentToolDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

/** 원장 정리 실행 입력(ops 승인 ID 포함) */
export interface PaymentLedgerCorrectionInput {
  readonly approvalId: string;
  readonly domain: PaymentToolDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

/** 단건 원문 조회 입력(정확히 하나만 온다) */
export interface PaymentPgLookupQuery {
  readonly orderId?: string;
  readonly paymentId?: string;
}

/** 결제사 취소 요약의 성공 금액 합 */
export function successfulAmountTotal(summary: PgRawCancelSummary): number {
  return summary.successfulAmounts.reduce((sum, amount) => sum + amount, 0);
}

/** 알 수 없는 취소 요약 */
export function unknownCancelSummary(): PgRawCancelSummary {
  return { known: false, successfulAmounts: [], pending: true };
}

/** 결제사 어댑터가 준 취소 요약을 믿을 수 있는 모양으로 좁힌다. 모르는 모양은 known 거짓·pending 참이다 */
export function normalizeCancelSummary(value: unknown): PgRawCancelSummary {
  if (typeof value !== 'object' || value === null) return unknownCancelSummary();
  const row = value as { known?: unknown; successfulAmounts?: unknown; pending?: unknown };
  const amountsOk = Array.isArray(row.successfulAmounts) && row.successfulAmounts.every((amount): amount is number => typeof amount === 'number' && Number.isFinite(amount));
  if (row.known !== true || !amountsOk || typeof row.pending !== 'boolean') return unknownCancelSummary();
  return { known: true, successfulAmounts: [...(row.successfulAmounts as number[])], pending: row.pending };
}

/** 취소 ID·시도 번호의 결제사 멱등키(cancel-{id}, cancel-{id}-a{n}) */
export function paymentToolIdemKey(cancellationId: string, attempt: number): string {
  return confirmedCancelIdemKey(cancellationId, attempt);
}

/** payment_cancel 멱등키·시도 번호에서 취소 ID를 읽는다(도구가 만든 키가 아니면 앞머리만 뗀다) */
export function cancellationIdOfIdemKey(idemKey: string, attempt: number): string {
  const base = idemKey.startsWith('cancel-') ? idemKey.slice('cancel-'.length) : idemKey;
  if (attempt === 0) return base;
  const suffix = `-a${attempt}`;
  return base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
}

/**
 * 다시 보낼 수 있는 취소 행인가. 할 수 없으면 까닭의 이름표를 준다.
 * 티켓·굿즈는 답을 잃은 채 멈춘 취소(REQUESTED)를 같은 시도로 다시 보내므로 결제사가 늦게 처리할 시간을 기다린다.
 * 매표소는 결과를 모르면 스스로 계속 다시 하므로, 결제사가 거절한 것(FAILED)만 새 시도로 보낸다(ADR-0690)
 */
export function resendBlockOf(domain: PaymentToolDomain, target: PaymentToolCancelRow, sameCancellation: readonly PaymentToolCancelRow[], ageMs: number, minAgeMs: number): string | undefined {
  if (domain === 'WALKUP') {
    if (target.status !== 'FAILED' || target.failReason !== null) return 'CANCEL_STATUS';
    return sameCancellation.every((row) => row.status === 'FAILED' && row.attempt < target.attempt) ? undefined : 'CANCEL_CHAIN_BUSY';
  }
  if (target.status !== 'REQUESTED') return 'CANCEL_STATUS';
  if (sameCancellation.length > 0) return 'CANCEL_CHAIN_BUSY';
  return ageMs < minAgeMs ? 'CANCEL_TOO_RECENT' : undefined;
}

/** 그 행이 이 취소 ID의 사슬(시도)에 속하는가 */
export function isRowInCancellation(row: PaymentToolCancelRow, cancellationId: string): boolean {
  return row.cancellationId === cancellationId || cancellationIdOfIdemKey(row.idemKey, row.attempt) === cancellationId;
}

/** 조회 응답의 취소 행(안전한 정규화 칸만, ISO 시각) */
export interface PaymentPgCancelRowView {
  readonly idemKey: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly status: PaymentToolCancelStatus;
  readonly expectedBalance: number;
  readonly failReason: string | null;
  readonly createdAt: string;
  readonly canceledAt: string | null;
}

/** 조회 응답의 정규화 결제(가린 원문·개인정보 없음) */
export interface PaymentPgLookupPaymentView {
  readonly paymentId: string;
  readonly orderId: string;
  readonly pg: PgName;
  readonly paymentRef: string;
  readonly amount: number;
  readonly cancelledAmount: number;
  readonly status: PaymentLedgerStatus;
}

/** 조회 응답의 결제사 원문 조회 결과. 원문은 FOUND·상한 이하일 때만 가린 객체로 싣는다 */
export interface PaymentPgLookupLookupView {
  readonly outcome: 'FOUND' | 'NOT_FOUND' | 'UNAVAILABLE' | 'CIRCUIT_OPEN';
  readonly statusNormalized?: QueryStatus;
  readonly totalAmount?: number;
  readonly balanceAmount?: number;
  readonly cancelSummary: PgRawCancelSummary;
  readonly raw?: Record<string, unknown>;
  readonly rawTruncated: boolean;
}

/** 결제사 단건 조회 내부 응답(ops-svc 내부 경로) */
export interface PaymentPgLookupView {
  readonly payment: PaymentPgLookupPaymentView;
  readonly cancellations: readonly PaymentPgCancelRowView[];
  readonly lookup: PaymentPgLookupLookupView;
}
