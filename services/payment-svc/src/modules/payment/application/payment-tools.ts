// 운영 결제 도구의 payment-svc 쪽 유스케이스(ADR-0477, docs/features/payment.md §4.1·§8).
// 도구 1: 결제사 단건 조회 원문을 가려 돌려준다(읽기 전용).
// 도구 2: 안 나간 환불 재전송 전에 payment 원장·취소 행·결제사 원문을 사전 확인한다(결제사 취소 호출 없음).
// 도구 3: 어긋난 원장 정리 전에 사전 확인하고, ops 승인 사실을 대조한 뒤 한 번만 원장·payment_cancel을 보정한다.
// 원문·개인정보는 응답의 가린 raw와 로그·저장의 안전한 필드 밖으로 내보내지 않는다.
import { type Clock, ProblemError } from '@peaket/platform';
import { isLowerUuid, type PaymentLedgerStatus } from '../domain/confirm-command.js';
import { PgCircuitOpenError } from '../domain/pg-circuit.js';
import type { PaymentGatewayPort, PgName, PgRawLookupResult, QueryStatus } from '../domain/payment-gateway.js';
import {
  cancellationIdOfIdemKey,
  isRowInCancellation,
  normalizeCancelSummary,
  PAYMENT_TOOL_DOMAINS,
  paymentToolIdemKey,
  redactPgRaw,
  successfulAmountTotal,
  unknownCancelSummary,
  type PaymentLedgerCorrectionInput,
  type PaymentOpsApprovalFacts,
  type PaymentOpsApprovalVerifier,
  type PaymentPgCancelRowView,
  type PaymentPgLookupLookupView,
  type PaymentPgLookupQuery,
  type PaymentPgLookupView,
  type PaymentToolAction,
  type PaymentToolCancelRow,
  type PaymentToolCheckInput,
  type PaymentToolCorrection,
  type PaymentToolCorrectionRecordInput,
  type PaymentToolDomain,
  type PaymentToolGuard,
  type PaymentToolPayment,
  type PaymentToolStore,
  type PaymentToolsLog,
} from '../domain/payment-tool.js';

/** 결제사 원문 조회 한 번의 시간 한도 10초 [가정](ADR-0477 결정 2) */
export const PG_RAW_LOOKUP_TIMEOUT_MS = 10_000;
/** 환불 재전송 사전 확인의 최소 경과 시간 24시간 [가정](D18-5) */
export const REFUND_RESEND_MIN_AGE_MS = 24 * 60 * 60 * 1000;
const ATTEMPT_MAX = 3;

export interface PaymentToolsDeps {
  readonly store: PaymentToolStore;
  readonly gateways: { of(pg: PgName): PaymentGatewayPort | undefined };
  readonly guards: { of(pg: PgName): PaymentToolGuard | undefined };
  readonly clock: Clock;
  readonly approvalVerifier?: PaymentOpsApprovalVerifier;
  readonly log?: PaymentToolsLog;
}

export type RefundResendCheckAnswer = {
  readonly eligible: boolean;
  readonly code?: string;
  readonly paymentId?: string;
  readonly orderId: string;
  readonly pg?: PgName;
  readonly status?: PaymentLedgerStatus;
  readonly cancelledAmount?: number;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly cancelSummary?: PgRawLookupResult['cancelSummary'];
};

export type LedgerCorrectionCheckAnswer = RefundResendCheckAnswer;

export interface PaymentToolsPort {
  getPgLookup(query: PaymentPgLookupQuery): Promise<PaymentPgLookupView>;
  refundResendCheck(input: PaymentToolCheckInput): Promise<RefundResendCheckAnswer>;
  ledgerCorrectionCheck(input: PaymentToolCheckInput): Promise<LedgerCorrectionCheckAnswer>;
  recordLedgerCorrection(input: PaymentLedgerCorrectionInput): Promise<Record<string, unknown>>;
}

type RawLookupOutcome =
  | { readonly outcome: 'FOUND'; readonly result: PgRawLookupResult & { outcome: 'FOUND' } }
  | { readonly outcome: 'NOT_FOUND' }
  | { readonly outcome: 'CIRCUIT_OPEN' }
  | { readonly outcome: 'UNAVAILABLE' };

type PrecheckLookup =
  | { readonly ok: true; readonly summary: PgRawLookupResult['cancelSummary']; readonly balanceAmount: number | undefined; readonly raw?: Record<string, unknown> }
  | { readonly ok: false; readonly code: string; readonly summary?: PgRawLookupResult['cancelSummary'] };

type LedgerEvaluation =
  | {
      readonly ok: true;
      readonly payment: PaymentToolPayment;
      readonly target: PaymentToolCancelRow;
      readonly summary: PgRawLookupResult['cancelSummary'];
      readonly pgCanceledTotal: number;
    }
  | { readonly ok: false; readonly code: string; readonly payment?: PaymentToolPayment; readonly summary?: PgRawLookupResult['cancelSummary'] };

const badBody = (field: string): never => {
  throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail: field });
};
const badQuery = (field: string): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: field });
};
const approvalNotFound = (): never => {
  throw new ProblemError({ type: 'payment-ops-approval-not-found', status: 409, title: '결제 도구 승인을 찾지 못했습니다' });
};
const approvalMismatch = (): never => {
  throw new ProblemError({ type: 'payment-ops-approval-mismatch', status: 409, title: '결제 도구 승인 사실이 요청과 맞지 않습니다' });
};
const correctionConflict = (): never => {
  throw new ProblemError({ type: 'payment-ops-correction-conflict', status: 409, title: '같은 승인 ID에 다른 원장 정리 요청이 있습니다' });
};
const alreadyRecorded = (): never => {
  throw new ProblemError({ type: 'payment-ops-already-recorded', status: 409, title: '이미 기록한 원장 정리입니다' });
};
const precheckFailed = (code: string): never => {
  throw new ProblemError({ type: 'payment-ops-precheck-failed', status: 422, title: '결제 도구 사전 확인을 통과하지 못했습니다', detail: code });
};
const dependencyUnavailable = (): never => {
  throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
};

const isDomain = (v: unknown): v is PaymentToolDomain => typeof v === 'string' && (PAYMENT_TOOL_DOMAINS as readonly string[]).includes(v);
const isPgName = (v: unknown): v is PgName => v === 'TOSS' || v === 'PORTONE' || v === 'SIMULATOR';
const isFilledString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** 그 승인 ID의 원장 보정 승인이고 지금 실행 중인가. ops-svc 답이라 타입을 믿지 않고 값을 본다 */
const isExecutingCorrectionApproval = (facts: PaymentOpsApprovalFacts, approvalId: string): boolean =>
  facts.approvalId === approvalId && (facts.kind as unknown) === 'PAYMENT_LEDGER_CORRECTION' && (facts.action as unknown) === 'RECORD_PG_REFUND' && (facts.status as unknown) === 'EXECUTING';

/** 두 사람 승인인가: 올린 사람이 아닌 사람이 승인했다 */
const isApprovedByAnotherPerson = (facts: PaymentOpsApprovalFacts): boolean =>
  facts.requiredApprovals === 2 &&
  isFilledString(facts.requestedBy) &&
  Array.isArray(facts.approvals) &&
  facts.approvals.length >= 1 &&
  facts.approvals.every(isFilledString) &&
  facts.approvals.some((id) => id !== facts.requestedBy) &&
  isFilledString(facts.approvedBy) &&
  facts.approvedBy !== facts.requestedBy;

type CorrectionSubject = Pick<PaymentLedgerCorrectionInput, 'domain' | 'targetId' | 'orderId' | 'cancellationId' | 'attempt' | 'amount'>;

/** 승인 사실·저장한 보정이 요청한 보정과 같은 대상·금액인가 */
const isSameCorrection = (a: CorrectionSubject, b: CorrectionSubject): boolean =>
  a.domain === b.domain && a.targetId === b.targetId && a.orderId === b.orderId && a.cancellationId === b.cancellationId && a.attempt === b.attempt && a.amount === b.amount;
const isAttempt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= ATTEMPT_MAX;
const isPositiveAmount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const strOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const plainObjectOf = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

function assertCheckInput(input: PaymentToolCheckInput, action: PaymentToolAction): void {
  if (typeof input !== 'object' || input === null) badBody('body');
  if (input.action !== action) badBody('action');
  if (!isDomain(input.domain)) badBody('domain');
  if (typeof input.targetId !== 'string' || !isLowerUuid(input.targetId)) badBody('targetId');
  if (typeof input.orderId !== 'string' || !isLowerUuid(input.orderId)) badBody('orderId');
  if (typeof input.cancellationId !== 'string' || !isLowerUuid(input.cancellationId)) badBody('cancellationId');
  if (!isAttempt(input.attempt)) badBody('attempt');
  if (!isPositiveAmount(input.amount)) badBody('amount');
}

function assertCorrectionInput(input: PaymentLedgerCorrectionInput): void {
  if (typeof input !== 'object' || input === null) badBody('body');
  if (typeof input.approvalId !== 'string' || !isLowerUuid(input.approvalId)) badBody('approvalId');
  if (!isDomain(input.domain)) badBody('domain');
  if (typeof input.targetId !== 'string' || !isLowerUuid(input.targetId)) badBody('targetId');
  if (typeof input.orderId !== 'string' || !isLowerUuid(input.orderId)) badBody('orderId');
  if (typeof input.cancellationId !== 'string' || !isLowerUuid(input.cancellationId)) badBody('cancellationId');
  if (!isAttempt(input.attempt)) badBody('attempt');
  if (!isPositiveAmount(input.amount)) badBody('amount');
}

function assertLookupQuery(query: PaymentPgLookupQuery): void {
  if (typeof query !== 'object' || query === null) badQuery('query');
  const hasOrder = query.orderId !== undefined;
  const hasPayment = query.paymentId !== undefined;
  if (hasOrder === hasPayment) badQuery('orderId|paymentId');
  if (hasOrder && (typeof query.orderId !== 'string' || !isLowerUuid(query.orderId))) badQuery('orderId');
  if (hasPayment && (typeof query.paymentId !== 'string' || !isLowerUuid(query.paymentId))) badQuery('paymentId');
}

/** 포트원 원문의 주문 참조. customData의 orderId가 있으면 그것을, 없으면 결제 ID 앞 pay-를 떼어 쓴다 */
function portoneOrderRefOf(raw: Record<string, unknown>): string | undefined {
  const customData = raw.customData;
  if (typeof customData === 'string') {
    try {
      const parsed: unknown = JSON.parse(customData);
      const orderId = plainObjectOf(parsed)?.orderId;
      if (typeof orderId === 'string' && orderId.length > 0) return orderId;
    } catch {
      // 결제 ID에서 읽는다
    }
  }
  const fromCustom = plainObjectOf(customData)?.orderId;
  if (typeof fromCustom === 'string' && fromCustom.length > 0) return fromCustom;
  const id = strOf(raw.id);
  if (id === undefined || !id.startsWith('pay-')) return undefined;
  return id.slice('pay-'.length);
}

/** 결제사 원문의 주문·결제 참조가 원장과 같은가(다른 결제의 답을 쓰지 않는다) */
function rawRefsMatch(payment: PaymentToolPayment, raw: Record<string, unknown> | undefined): boolean {
  if (raw === undefined) return false;
  if (payment.pg === 'TOSS' || payment.pg === 'SIMULATOR') {
    return strOf(raw.paymentKey) === payment.paymentRef && strOf(raw.orderId) === payment.orderId;
  }
  if (strOf(raw.id) !== payment.paymentRef) return false;
  return portoneOrderRefOf(raw) === payment.orderId;
}

function normalizeRawLookupResult(answer: unknown): RawLookupOutcome {
  const row = plainObjectOf(answer);
  if (row === undefined) return { outcome: 'UNAVAILABLE' };
  if (row.outcome === 'NOT_FOUND') return { outcome: 'NOT_FOUND' };
  if (row.outcome !== 'FOUND') return { outcome: 'UNAVAILABLE' };
  const raw = plainObjectOf(row.raw);
  const statusNormalized = strOf(row.statusNormalized) as QueryStatus | undefined;
  const totalAmount = typeof row.totalAmount === 'number' && Number.isFinite(row.totalAmount) ? row.totalAmount : undefined;
  const balanceAmount = typeof row.balanceAmount === 'number' && Number.isFinite(row.balanceAmount) ? row.balanceAmount : undefined;
  const result: PgRawLookupResult & { outcome: 'FOUND' } = {
    outcome: 'FOUND',
    ...(raw === undefined ? {} : { raw }),
    ...(statusNormalized === undefined ? {} : { statusNormalized }),
    ...(totalAmount === undefined ? {} : { totalAmount }),
    ...(balanceAmount === undefined ? {} : { balanceAmount }),
    cancelSummary: normalizeCancelSummary(row.cancelSummary),
  };
  return { outcome: 'FOUND', result };
}

export class PaymentTools implements PaymentToolsPort {
  constructor(private readonly deps: PaymentToolsDeps) {}

  /** 도구 1: 결제사 단건 조회 원문(가림·상한)과 정규화 결제·취소 행·취소 요약. 상태를 바꾸지 않는다 */
  async getPgLookup(query: PaymentPgLookupQuery): Promise<PaymentPgLookupView> {
    assertLookupQuery(query);
    const payment = await this.deps.store.readPayment({
      ...(query.orderId === undefined ? {} : { orderId: query.orderId }),
      ...(query.paymentId === undefined ? {} : { paymentId: query.paymentId }),
    });
    if (payment === undefined) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    const rows = await this.deps.store.listCancelRows(payment.paymentId);
    const answered = await this.#lookupRaw(payment);
    const lookup: PaymentPgLookupLookupView =
      answered.outcome === 'FOUND'
        ? this.#lookupViewOf(answered.result)
        : { outcome: answered.outcome, cancelSummary: unknownCancelSummary(), rawTruncated: false };
    return {
      payment: {
        paymentId: payment.paymentId,
        orderId: payment.orderId,
        pg: payment.pg,
        paymentRef: payment.paymentRef,
        amount: payment.amount,
        cancelledAmount: payment.cancelledAmount,
        status: payment.status,
      },
      cancellations: rows.map((row) => this.#cancelRowViewOf(row)),
      lookup,
    };
  }

  /** 도구 2: 안 나간 것이 확인된 환불 재전송 사전 확인. 결제사를 새로 취소하지 않는다 */
  async refundResendCheck(input: PaymentToolCheckInput): Promise<RefundResendCheckAnswer> {
    assertCheckInput(input, 'REFUND_RESEND');
    const payment = await this.deps.store.readPayment({ orderId: input.orderId });
    if (payment === undefined) return this.#ineligible(input, 'PAYMENT_NOT_FOUND');
    if (payment.status !== 'APPROVED' && payment.status !== 'PARTIAL_CANCELED') return this.#ineligible(input, 'PAYMENT_STATE', payment);
    if (payment.virtualAccountPaid) return this.#ineligible(input, 'VIRTUAL_ACCOUNT_PAID', payment);
    const rows = await this.deps.store.listCancelRows(payment.paymentId);
    const target = rows.find((row) => row.idemKey === paymentToolIdemKey(input.cancellationId, input.attempt));
    if (target === undefined) return this.#ineligible(input, 'CANCEL_ROW_MISSING', payment);
    if (target.status !== 'REQUESTED') return this.#ineligible(input, 'CANCEL_STATUS', payment);
    if (target.amount !== input.amount) return this.#ineligible(input, 'CANCEL_AMOUNT_MISMATCH', payment);
    const others = rows.filter((row) => row !== target);
    if (others.some((row) => isRowInCancellation(row, input.cancellationId))) return this.#ineligible(input, 'CANCEL_CHAIN_BUSY', payment);
    if (others.some((row) => row.status === 'REQUESTED' || row.status === 'CANCEL_PENDING')) return this.#ineligible(input, 'CANCEL_IN_PROGRESS', payment);
    if (payment.amount - payment.cancelledAmount !== target.expectedBalance) return this.#ineligible(input, 'EXPECTED_BALANCE_MISMATCH', payment);
    if (this.deps.clock.now() - target.createdAtMs < REFUND_RESEND_MIN_AGE_MS) return this.#ineligible(input, 'CANCEL_TOO_RECENT', payment);

    const looked = await this.#precheckLookup(payment);
    if (!looked.ok) return this.#ineligible(input, looked.code, payment, looked.summary);
    if (successfulAmountTotal(looked.summary) !== payment.cancelledAmount) return this.#ineligible(input, 'PG_CANCEL_SUM_MISMATCH', payment, looked.summary);
    if (looked.balanceAmount !== payment.amount - payment.cancelledAmount) return this.#ineligible(input, 'PG_BALANCE_MISMATCH', payment, looked.summary);
    return this.#eligible(input, payment, looked.summary);
  }

  /** 도구 3: 어긋난 원장 정리 payment 사전 확인(결제사 성공 취소 합과 원장·행 금액의 차이를 본다) */
  async ledgerCorrectionCheck(input: PaymentToolCheckInput): Promise<LedgerCorrectionCheckAnswer> {
    assertCheckInput(input, 'RECORD_PG_REFUND');
    const evaluated = await this.#evaluateLedgerCorrection(input);
    if (!evaluated.ok) return this.#ineligible(input, evaluated.code, evaluated.payment, evaluated.summary);
    return this.#eligible(input, evaluated.payment, evaluated.summary);
  }

  /** 도구 3 실행: ops 승인 사실 대조 → 저장 결과 재사용/대조 → 사전 확인 → 한 트랜잭션 원장 보정 */
  async recordLedgerCorrection(input: PaymentLedgerCorrectionInput): Promise<Record<string, unknown>> {
    assertCorrectionInput(input);
    const verifier = this.deps.approvalVerifier;
    if (verifier === undefined) dependencyUnavailable();
    let facts: PaymentOpsApprovalFacts | undefined;
    try {
      facts = await verifier!.verify(input.approvalId);
    } catch {
      dependencyUnavailable();
    }
    if (facts === undefined) approvalNotFound();
    const verified = facts as PaymentOpsApprovalFacts;
    this.#assertApprovalFacts(verified, input);

    const existing = await this.deps.store.findCorrection(input.approvalId);
    if (existing !== undefined) return this.#storedOrConflict(existing, input, verified);

    const evaluated = await this.#evaluateLedgerCorrection(input);
    if (!evaluated.ok) {
      // 이미 CANCELED로 닫힌 행을 다른 승인으로 다시 보정하는 경합은 409 already-recorded다(시험 P-T80 ⑪)
      if (evaluated.code === 'CANCEL_ALREADY_CANCELED') alreadyRecorded();
      precheckFailed(evaluated.code);
    }
    const loaded = evaluated as Extract<LedgerEvaluation, { ok: true }>;
    if (verified.pg !== loaded.payment.pg) approvalMismatch();

    const nowMs = this.deps.clock.now();
    const recordInput: PaymentToolCorrectionRecordInput = {
      approvalId: input.approvalId,
      domain: input.domain,
      targetId: input.targetId,
      orderId: input.orderId,
      paymentId: loaded.payment.paymentId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
      pg: loaded.payment.pg,
      pgCanceledTotal: loaded.pgCanceledTotal,
      nowMs,
    };
    const recorded = await this.deps.store.recordCorrection(recordInput);
    switch (recorded.status) {
      case 'RECORDED':
        this.#logRecorded(input, loaded.payment, recorded.correction);
        return recorded.correction.result;
      case 'APPROVAL_CONFLICT':
        return this.#storedOrConflict(recorded.correction, input, verified);
      case 'ATTEMPT_CONFLICT':
        return alreadyRecorded();
      case 'PRECONDITION_FAILED':
        return precheckFailed('PRECONDITION_FAILED');
    }
  }

  // ---- 안쪽 ----

  async #lookupRaw(payment: PaymentToolPayment): Promise<RawLookupOutcome> {
    const gateway = this.deps.gateways.of(payment.pg);
    const rawQuery = gateway?.rawQuery;
    if (gateway === undefined || typeof rawQuery !== 'function' || payment.paymentRef === '') return { outcome: 'UNAVAILABLE' };
    const guard = this.deps.guards.of(payment.pg);
    if (guard === undefined || !guard.circuitClosed() || !guard.admitsQuery()) return { outcome: 'CIRCUIT_OPEN' };
    try {
      const answer = await guard.run(
        () => rawQuery.call(gateway, payment.paymentRef, { timeoutMs: PG_RAW_LOOKUP_TIMEOUT_MS }),
        (result: PgRawLookupResult) => result.outcome === 'UNAVAILABLE',
        'query',
      );
      return normalizeRawLookupResult(answer);
    } catch (err) {
      if (err instanceof PgCircuitOpenError) return { outcome: 'CIRCUIT_OPEN' };
      return { outcome: 'UNAVAILABLE' };
    }
  }

  async #precheckLookup(payment: PaymentToolPayment): Promise<PrecheckLookup> {
    const answered = await this.#lookupRaw(payment);
    switch (answered.outcome) {
      case 'CIRCUIT_OPEN':
        return { ok: false, code: 'PG_CIRCUIT_OPEN' };
      case 'UNAVAILABLE':
        return { ok: false, code: 'PG_UNAVAILABLE' };
      case 'NOT_FOUND':
        return { ok: false, code: 'PG_NOT_FOUND' };
      case 'FOUND':
        break;
    }
    const result = answered.result;
    const summary = normalizeCancelSummary(result.cancelSummary);
    if (!summary.known) return { ok: false, code: 'PG_CANCEL_UNKNOWN', summary };
    if (summary.pending) return { ok: false, code: 'PG_CANCEL_PENDING', summary };
    if (!rawRefsMatch(payment, result.raw)) return { ok: false, code: 'PG_REF_MISMATCH', summary };
    return { ok: true, summary, balanceAmount: result.balanceAmount, ...(result.raw === undefined ? {} : { raw: result.raw }) };
  }

  async #evaluateLedgerCorrection(input: Pick<PaymentLedgerCorrectionInput, 'orderId' | 'cancellationId' | 'attempt' | 'amount'>): Promise<LedgerEvaluation> {
    const payment = await this.deps.store.readPayment({ orderId: input.orderId });
    if (payment === undefined) return { ok: false, code: 'PAYMENT_NOT_FOUND' };
    if (payment.status !== 'APPROVED' && payment.status !== 'PARTIAL_CANCELED') return { ok: false, code: 'PAYMENT_STATE', payment };
    const rows = await this.deps.store.listCancelRows(payment.paymentId);
    const target = rows.find((row) => row.idemKey === paymentToolIdemKey(input.cancellationId, input.attempt));
    if (target === undefined) return { ok: false, code: 'CANCEL_ROW_MISSING', payment };
    if (target.status === 'CANCELED') return { ok: false, code: 'CANCEL_ALREADY_CANCELED', payment };
    if (target.status !== 'REQUESTED' && target.status !== 'CANCEL_PENDING' && target.status !== 'FAILED') return { ok: false, code: 'CANCEL_STATUS', payment };
    if (target.amount !== input.amount) return { ok: false, code: 'CANCEL_AMOUNT_MISMATCH', payment };
    const others = rows.filter((row) => row !== target);
    if (others.some((row) => isRowInCancellation(row, input.cancellationId) && row.status === 'CANCELED')) return { ok: false, code: 'CANCEL_CHAIN_BUSY', payment };
    if (others.some((row) => row.status === 'REQUESTED' || row.status === 'CANCEL_PENDING')) return { ok: false, code: 'CANCEL_IN_PROGRESS', payment };

    const looked = await this.#precheckLookup(payment);
    if (!looked.ok) return { ok: false, code: looked.code, payment, ...(looked.summary === undefined ? {} : { summary: looked.summary }) };
    const summary = looked.summary;
    const pgCanceledTotal = successfulAmountTotal(summary);
    if (pgCanceledTotal < payment.cancelledAmount) return { ok: false, code: 'PG_BELOW_LEDGER', payment, summary };
    if (pgCanceledTotal === payment.cancelledAmount) return { ok: false, code: 'LEDGER_ALREADY_MATCHES', payment, summary };
    if (payment.cancelledAmount + target.amount > pgCanceledTotal) return { ok: false, code: 'GAP_TOO_SMALL', payment, summary };
    if (target.amount > payment.amount - payment.cancelledAmount) return { ok: false, code: 'ROW_EXCEEDS_REMAINING', payment, summary };
    if (looked.balanceAmount !== payment.amount - pgCanceledTotal) return { ok: false, code: 'PG_BALANCE_MISMATCH', payment, summary };
    return { ok: true, payment, target, summary, pgCanceledTotal };
  }

  #assertApprovalFacts(facts: PaymentOpsApprovalFacts, input: PaymentLedgerCorrectionInput): void {
    const valid = typeof facts === 'object' && facts !== null && isExecutingCorrectionApproval(facts, input.approvalId) && isApprovedByAnotherPerson(facts) && isSameCorrection(facts, input) && isPgName(facts.pg);
    if (!valid) approvalMismatch();
  }

  #storedOrConflict(correction: PaymentToolCorrection, input: PaymentLedgerCorrectionInput, facts: PaymentOpsApprovalFacts): Record<string, unknown> {
    if (!isSameCorrection(correction, input) || correction.pg !== facts.pg) correctionConflict();
    return correction.result;
  }

  #lookupViewOf(result: PgRawLookupResult & { outcome: 'FOUND' }): PaymentPgLookupLookupView {
    const summary = normalizeCancelSummary(result.cancelSummary);
    const raw = plainObjectOf(result.raw);
    const redacted = raw === undefined ? { rawTruncated: false } : redactPgRaw(raw);
    return {
      outcome: 'FOUND',
      ...(result.statusNormalized === undefined ? {} : { statusNormalized: result.statusNormalized }),
      ...(result.totalAmount === undefined ? {} : { totalAmount: result.totalAmount }),
      ...(result.balanceAmount === undefined ? {} : { balanceAmount: result.balanceAmount }),
      cancelSummary: summary,
      ...(redacted.raw === undefined ? {} : { raw: redacted.raw }),
      rawTruncated: redacted.rawTruncated,
    };
  }

  #cancelRowViewOf(row: PaymentToolCancelRow): PaymentPgCancelRowView {
    return {
      idemKey: row.idemKey,
      cancellationId: row.cancellationId ?? cancellationIdOfIdemKey(row.idemKey, row.attempt),
      attempt: row.attempt,
      amount: row.amount,
      status: row.status,
      expectedBalance: row.expectedBalance,
      failReason: row.failReason,
      createdAt: new Date(row.createdAtMs).toISOString(),
      canceledAt: row.canceledAtMs === null ? null : new Date(row.canceledAtMs).toISOString(),
    };
  }

  #factsOf(input: PaymentToolCheckInput, payment?: PaymentToolPayment, summary?: PgRawLookupResult['cancelSummary']) {
    return {
      ...(payment === undefined ? {} : { paymentId: payment.paymentId, pg: payment.pg, status: payment.status, cancelledAmount: payment.cancelledAmount }),
      orderId: payment?.orderId ?? input.orderId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
      ...(summary === undefined ? {} : { cancelSummary: summary }),
    };
  }

  #eligible(input: PaymentToolCheckInput, payment: PaymentToolPayment, summary: PgRawLookupResult['cancelSummary']): RefundResendCheckAnswer {
    return {
      eligible: true,
      paymentId: payment.paymentId,
      orderId: payment.orderId,
      pg: payment.pg,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
      status: payment.status,
      cancelledAmount: payment.cancelledAmount,
      cancelSummary: summary,
    };
  }

  #ineligible(input: PaymentToolCheckInput, code: string, payment?: PaymentToolPayment, summary?: PgRawLookupResult['cancelSummary']): RefundResendCheckAnswer {
    return { eligible: false, code, ...this.#factsOf(input, payment, summary) };
  }

  #logRecorded(input: PaymentLedgerCorrectionInput, payment: PaymentToolPayment, correction: PaymentToolCorrection): void {
    try {
      this.deps.log?.info(
        {
          kind: 'payment-ledger-correction-recorded',
          approvalId: input.approvalId,
          paymentId: payment.paymentId,
          orderId: input.orderId,
          cancellationId: input.cancellationId,
          attempt: input.attempt,
          amount: input.amount,
          outcome: 'RECORDED',
          recordedAt: new Date(correction.correctedAtMs).toISOString(),
        },
        '결제 원장 정리를 기록했다',
      );
    } catch {
      // 로그 때문에 원장 정리 결과가 바뀌지 않는다
    }
  }
}
