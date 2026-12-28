// 운영 콘솔 결제 도구 승인 업무 유스케이스(FEAT-payment-ops-tools-2026-12-18, ADR-0477, payment §4.1·§8, transfer-refund §3.2·§7.2).
// 요청: operator·commander가 Idempotency-Key와 본문으로 요청하면 결정적 승인 ID(UUID 판 8)를 만들고,
//       payment·도메인 사전 확인을 차례로 불러 둘 다 통과할 때만 approval_request·payment_ops_action·감사를 한 트랜잭션에 넣는다.
// 승인: 요청자가 아닌 commander가 act=APPROVAL 패스키 재인증 뒤 승인한다. PENDING_APPROVAL은 투표 한 행·EXECUTING·감사를 함께 쓰고,
//       FAILED는 새 투표 없이 같은 승인 ID로 다시 실행한다. 실행 실패(4xx·확인 불통과·연결 실패)는 FAILED와 안전한 resultCode로 남긴다.
// 반려: PENDING_APPROVAL에서만 요청자가 아닌 commander가 사유와 함께 반려한다. 철회·만료·상위 알림은 없다.
// 원문·사유 글·개인정보는 저장·감사·결과에 싣지 않는다.
import { ProblemError, type Clock } from '@peaket/platform';
import { z } from 'zod';
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import { ReauthUnavailable, type ApprovalReauthVerifier, type OpsActor } from '../../payouts/index.js';
import {
  assertCanDecidePaymentOps,
  canSeePaymentOpsApproval,
  isPaymentOpsPg,
  normalizeConfirmResult,
  normalizeDomainCheck,
  normalizeLedgerResult,
  normalizePaymentCheck,
  normalizeResendResult,
  paymentOpsActionOf,
  paymentOpsApprovalFacts,
  paymentOpsApprovalId,
  paymentOpsApprovalView,
  paymentOpsKindOf,
  PaymentOpsProblem,
  safeResultCode,
  safeSlug,
  type PaymentOpsAction,
  type PaymentOpsApprovalFacts,
  type PaymentOpsApprovalRecord,
  type PaymentOpsApprovalView,
  type PaymentOpsDomain,
  type PaymentOpsKind,
  type PaymentOpsPg,
  type PaymentOpsPrecheckSnapshot,
  type PaymentOpsResultSnapshot,
  type PaymentOpsTool,
} from '../domain/payment-ops.js';
import type {
  ApprovalVote,
  PaymentOpsApprovalStore,
  PaymentToolsClient,
  RefundOpsClient,
  RefundOpsConfirmInput,
  RefundOpsResendInput,
} from '../domain/ports.js';

export interface PaymentOpsApprovalsDeps {
  readonly store: PaymentOpsApprovalStore;
  readonly paymentTools: PaymentToolsClient;
  readonly refundOps: RefundOpsClient;
  readonly reauth: ApprovalReauthVerifier;
  readonly clock: Clock;
  readonly audit: AuditChain;
}

export interface PaymentOpsRequestInput {
  domain: PaymentOpsDomain;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  reason: string;
}

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const dependencyUnavailable = (): never => {
  throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
};

/** 가드: 도메인 규칙 오류를 ProblemError로, 재인증 확인기 장애를 503 reauth-unavailable로 바꾼다 */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PaymentOpsProblem) {
      throw new ProblemError({ type: e.type, status: e.status, title: e.title, ...(e.detail === undefined ? {} : { detail: e.detail }) });
    }
    if (e instanceof ReauthUnavailable) {
      throw new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다' });
    }
    throw e;
  }
}

const safeCheckCode = (code: unknown): string => safeResultCode(code) ?? 'PRECHECK_FAILED';

const auditOf = (recordType: string, r: PaymentOpsApprovalRecord, extra: Record<string, unknown>, nowMs: number): AuditRecord => ({
  recordType,
  recordId: r.approvalId,
  payload: {
    approvalId: r.approvalId,
    action: r.action,
    domain: r.domain,
    targetId: r.targetId,
    orderId: r.orderId,
    cancellationId: r.cancellationId,
    attempt: r.attempt,
    amount: r.amount,
    pg: r.pg,
    status: r.status,
    ...extra,
  },
  nowMs,
});

// payment-svc 내부 조회 응답(가린 원문·정규화 행)의 모양만 받는다. 모양이 틀리면 503으로 닫는다
const LookupSchema = z.object({
  payment: z.object({
    paymentId: z.string(),
    orderId: z.string(),
    pg: z.enum(['TOSS', 'PORTONE', 'SIMULATOR']),
    paymentRef: z.string(),
    amount: z.number(),
    cancelledAmount: z.number(),
    status: z.string(),
  }),
  cancellations: z.array(
    z.object({
      idemKey: z.string(),
      cancellationId: z.string().optional(),
      attempt: z.number(),
      amount: z.number(),
      status: z.string(),
      expectedBalance: z.number(),
      failReason: z.string().nullable(),
      createdAt: z.string(),
      canceledAt: z.string().nullable(),
    }),
  ),
  lookup: z.object({
    outcome: z.enum(['FOUND', 'NOT_FOUND', 'UNAVAILABLE', 'CIRCUIT_OPEN']),
    statusNormalized: z.string().optional(),
    totalAmount: z.number().optional(),
    balanceAmount: z.number().optional(),
    cancelSummary: z.object({ known: z.boolean(), successfulAmounts: z.array(z.number()), pending: z.boolean() }),
    raw: z.record(z.string(), z.unknown()).optional(),
    rawTruncated: z.boolean(),
  }),
});

type ExecOutcome =
  | { readonly ok: true; readonly result: PaymentOpsResultSnapshot }
  | { readonly ok: false; readonly code: string; readonly result: PaymentOpsResultSnapshot };

const conflict = (): never => {
  throw new ProblemError({ type: 'approval-conflict', status: 409, title: '다른 사람이 먼저 처리했습니다' });
};

export class PaymentOpsApprovals {
  constructor(private readonly d: PaymentOpsApprovalsDeps) {}

  /** 도구 1: 결제사 단건 조회 원문(가림·상한)·정규화 행을 돌려주고 열람을 감사에 남긴다. 감사 실패 시 닫는다 */
  async lookup(query: { orderId?: string; paymentId?: string }, actor: OpsActor): Promise<z.output<typeof LookupSchema>> {
    let raw: unknown;
    try {
      raw = await this.d.paymentTools.lookup(query);
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      dependencyUnavailable();
    }
    const parsed = LookupSchema.safeParse(raw);
    if (!parsed.success) return dependencyUnavailable();
    const result = parsed.data!;
    const payload = {
      actorId: actor.accountId,
      actorRole: actor.role,
      paymentId: result.payment.paymentId,
      orderId: result.payment.orderId,
      outcome: result.lookup.outcome,
      rawPresent: result.lookup.raw !== undefined,
      rawTruncated: result.lookup.rawTruncated === true,
    };
    try {
      await this.d.audit.append({
        recordType: 'PAYMENT_TOOL_LOOKUP_VIEWED',
        recordId: result.payment.paymentId || result.payment.orderId,
        payload,
        nowMs: this.d.clock.now(),
      });
    } catch {
      dependencyUnavailable();
    }
    return result;
  }

  /** 도구 2·3 요청(202). 같은 계정·키·같은 본문은 기존 승인 업무이고, 다르면 422다 */
  async request(tool: PaymentOpsTool, input: PaymentOpsRequestInput, idempotencyKey: string, actor: OpsActor): Promise<PaymentOpsApprovalView> {
    return guard(async () => {
      const kind = paymentOpsKindOf(tool);
      const reason = input.reason.trim();
      if (reason.length < 1 || reason.length > 2_000) throw new PaymentOpsProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
      const approvalId = paymentOpsApprovalId(kind, actor.accountId, idempotencyKey);
      const existing = await this.d.store.find(approvalId);
      if (existing) {
        if (!this.#sameRequest(existing, kind, input, reason)) {
          throw new PaymentOpsProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
        }
        return paymentOpsApprovalView(existing, actor);
      }

      const action = paymentOpsActionOf(kind);
      const checkInput = {
        action,
        domain: input.domain,
        targetId: input.targetId,
        orderId: input.orderId,
        cancellationId: input.cancellationId,
        attempt: input.attempt,
        amount: input.amount,
      };
      const paymentRaw = await this.#checkCall(() =>
        kind === 'PAYMENT_REFUND_RESEND' ? this.d.paymentTools.refundResendCheck(checkInput) : this.d.paymentTools.ledgerCorrectionCheck(checkInput),
      );
      const payment = normalizePaymentCheck(paymentRaw);
      if (!payment || payment.eligible !== true) {
        throw new PaymentOpsProblem('payment-ops-precheck-failed', 422, '결제 도구 사전 확인을 통과하지 못했습니다', safeCheckCode(payment?.code ?? (paymentRaw as { code?: unknown } | undefined)?.code));
      }
      if (!isPaymentOpsPg(payment.pg)) dependencyUnavailable();

      const domainRaw = await this.#checkCall(() => this.d.refundOps.check(checkInput));
      const domain = normalizeDomainCheck(domainRaw);
      if (!domain || domain.eligible !== true) {
        throw new PaymentOpsProblem('payment-ops-precheck-failed', 422, '결제 도구 사전 확인을 통과하지 못했습니다', safeCheckCode(domain?.code ?? (domainRaw as { code?: unknown } | undefined)?.code));
      }

      const nowMs = this.d.clock.now();
      const now = new Date(nowMs);
      const precheck: PaymentOpsPrecheckSnapshot = { payment, domain };
      const record: PaymentOpsApprovalRecord = {
        approvalId,
        kind,
        targetRef: input.targetId,
        amount: input.amount,
        reasonCode: action,
        reasonText: reason,
        requestedBy: actor.accountId,
        requesterRole: actor.role,
        requiredApprovals: 2,
        status: 'PENDING_APPROVAL',
        closeReason: null,
        approverId: null,
        createdAt: now,
        updatedAt: now,
        version: 1,
        action,
        domain: input.domain,
        targetId: input.targetId,
        orderId: input.orderId,
        cancellationId: input.cancellationId,
        attempt: input.attempt,
        pg: payment.pg as PaymentOpsPg,
        precheck,
        result: null,
        resultCode: null,
        executedAt: null,
        approvals: [],
        approvedAt: null,
      };
      const audit = auditOf('PAYMENT_OPS_REQUESTED', record, { requesterId: actor.accountId, reasonLength: reason.length }, nowMs);
      const inserted = await this.d.store.insert(record, audit);
      if (inserted === 'open-conflict') {
        throw new PaymentOpsProblem('payment-ops-request-open', 409, '같은 대상에 열린 결제 도구 요청이 있습니다');
      }
      if (!inserted.created) {
        if (!this.#sameRequest(inserted.record, kind, input, reason)) {
          throw new PaymentOpsProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
        }
        return paymentOpsApprovalView(inserted.record, actor);
      }
      return paymentOpsApprovalView(inserted.record, actor);
    });
  }

  #sameRequest(r: PaymentOpsApprovalRecord, kind: PaymentOpsKind, input: PaymentOpsRequestInput, reason: string): boolean {
    return (
      r.kind === kind &&
      r.domain === input.domain &&
      r.targetId === input.targetId &&
      r.orderId === input.orderId &&
      r.cancellationId === input.cancellationId &&
      r.attempt === input.attempt &&
      r.amount === input.amount &&
      r.reasonText === reason
    );
  }

  async #checkCall(fn: () => Promise<unknown>): Promise<unknown> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ProblemError && e.status === 503 && e.slug === 'dependency-unavailable') throw e;
      dependencyUnavailable();
    }
  }

  async list(
    filter: { status?: readonly string[] | undefined; awaitingMyApproval?: boolean | undefined; requestedByMe?: boolean | undefined; limit: number },
    actor: OpsActor,
  ): Promise<{ items: PaymentOpsApprovalView[]; nextCursor: null }> {
    const rows = await this.d.store.list({
      ...(filter.status ? { status: filter.status } : {}),
      // commander가 아니면 자기 요청만 본다. 남의 요청이 limit을 채워 내 요청이 밀리지 않게 저장소에서 거른다
      ...(filter.requestedByMe || actor.role !== 'commander' ? { requesterId: actor.accountId } : {}),
      ...(filter.awaitingMyApproval ? { awaitingApprover: actor.accountId } : {}),
      limit: filter.limit,
    });
    return { items: rows.filter((r) => canSeePaymentOpsApproval(r, actor)).map((r) => paymentOpsApprovalView(r, actor)), nextCursor: null };
  }

  async get(approvalId: string, actor: OpsActor): Promise<PaymentOpsApprovalView> {
    const r = await this.d.store.find(approvalId);
    if (!r || !canSeePaymentOpsApproval(r, actor)) throw notFound();
    return paymentOpsApprovalView(r, actor);
  }

  async exists(approvalId: string): Promise<boolean> {
    return (await this.d.store.find(approvalId)) !== undefined;
  }

  /** payment-svc 내부 사실 조회. 없거나 결제 도구 승인이 아니면 undefined(404) */
  async facts(approvalId: string): Promise<PaymentOpsApprovalFacts | undefined> {
    const r = await this.d.store.find(approvalId);
    return r ? paymentOpsApprovalFacts(r) : undefined;
  }

  async approve(approvalId: string, actor: OpsActor, reauthToken: string | undefined): Promise<PaymentOpsApprovalView> {
    return guard(async () => {
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      assertCanDecidePaymentOps(r, actor, 'approve');
      let verified: { accountId: string; factors: string[] };
      try {
        verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId, act: 'APPROVAL' });
      } catch (e) {
        if (e instanceof ReauthUnavailable) throw e;
        if (e instanceof ProblemError && e.slug === 'reauth-unavailable') {
          throw new PaymentOpsProblem('reauth-unavailable', 503, '재인증 검증기를 쓸 수 없습니다');
        }
        if (e instanceof ProblemError) throw e;
        throw new PaymentOpsProblem('reauth-unavailable', 503, '재인증 검증기를 쓸 수 없습니다');
      }
      if (verified.accountId !== actor.accountId || !Array.isArray(verified.factors) || !verified.factors.includes('passkey')) {
        throw new PaymentOpsProblem('reauth-required', 403, '다시 인증해 주세요');
      }

      const nowMs = this.d.clock.now();
      const now = new Date(nowMs);
      let executing: PaymentOpsApprovalRecord;
      if (r.status === 'PENDING_APPROVAL') {
        // 투표·EXECUTING·감사를 한 트랜잭션에 쓴다. payment는 이 사실(EXECUTING·2인·승인 시각)을 대조한다
        const vote: ApprovalVote = { approvalId, approverId: actor.accountId, requesterId: r.requestedBy, approvedAt: now, reason: null };
        executing = { ...r, status: 'EXECUTING', closeReason: null, approverId: actor.accountId, updatedAt: now, version: r.version + 1 };
        const saved = await this.d.store.save(executing, auditOf('PAYMENT_OPS_EXECUTING', executing, { approverId: actor.accountId }, nowMs), vote);
        if (!saved) conflict();
        executing = { ...executing, approvals: [actor.accountId], approvedAt: now };
      } else if (r.status === 'FAILED') {
        // 실패 뒤 재승인: 첫 투표가 이미 있다. 새 투표 없이 같은 승인 ID로 다시 실행한다
        executing = { ...r, status: 'EXECUTING', closeReason: null, updatedAt: now, version: r.version + 1 };
        const saved = await this.d.store.save(executing, auditOf('PAYMENT_OPS_EXECUTING', executing, { approverId: actor.accountId, retried: true }, nowMs));
        if (!saved) return this.#settled(approvalId, actor);
      } else {
        // 실행 중에 겹친 승인: 상태·투표를 바꾸지 않고 같은 실행을 다시 부른다(각 서비스가 승인 ID로 멱등이다)
        executing = r;
      }

      const outcome = await this.#execute(executing);
      if (outcome.ok) {
        const doneMs = this.d.clock.now();
        const doneAt = new Date(doneMs);
        const done: PaymentOpsApprovalRecord = {
          ...executing,
          status: 'DONE',
          closeReason: null,
          result: outcome.result,
          resultCode: null,
          executedAt: doneAt,
          updatedAt: doneAt,
          version: executing.version + 1,
        };
        const saved = await this.d.store.save(done, auditOf('PAYMENT_OPS_APPROVED', done, { approverId: actor.accountId }, doneMs));
        if (!saved) return this.#settled(approvalId, actor);
        return paymentOpsApprovalView((await this.d.store.find(approvalId)) ?? done, actor);
      }
      const failedMs = this.d.clock.now();
      const failed: PaymentOpsApprovalRecord = {
        ...executing,
        status: 'FAILED',
        closeReason: outcome.code,
        result: outcome.result,
        resultCode: outcome.code,
        executedAt: null,
        updatedAt: new Date(failedMs),
        version: executing.version + 1,
      };
      const saved = await this.d.store.save(failed, auditOf('PAYMENT_OPS_FAILED', failed, { approverId: actor.accountId, resultCode: outcome.code }, failedMs));
      if (!saved) return this.#settled(approvalId, actor);
      return paymentOpsApprovalView((await this.d.store.find(approvalId)) ?? failed, actor);
    });
  }

  /** 겹친 요청이 먼저 저장했을 때: 이미 DONE이면 그 결과, 아니면 409 */
  async #settled(approvalId: string, actor: OpsActor): Promise<PaymentOpsApprovalView> {
    const latest = await this.d.store.find(approvalId);
    if (latest?.status === 'DONE') return paymentOpsApprovalView(latest, actor);
    throw conflict();
  }

  /** 승인 직전 상태를 다시 확인하고 정해진 차례로 실행한다. 부분 결과를 실패 결과에 남긴다 */
  async #execute(r: PaymentOpsApprovalRecord): Promise<ExecOutcome> {
    let payment: Record<string, unknown> | null = null;
    let domain: Record<string, unknown> | null = null;
    const failed = (code: string): ExecOutcome => ({ ok: false, code, result: { outcome: 'FAILED', payment, domain, code } });
    const codeOf = (e: unknown): string => {
      if (e instanceof PaymentOpsProblem) return failableCode(e.type === 'payment-ops-precheck-failed' ? e.detail : undefined, 'RESULT_UNKNOWN');
      if (e instanceof ProblemError) {
        if (e.status >= 500) return 'RESULT_UNKNOWN';
        return safeSlug(e.slug) ?? 'RESULT_UNKNOWN';
      }
      return 'RESULT_UNKNOWN';
    };
    const checkInput = {
      action: r.action,
      domain: r.domain,
      targetId: r.targetId,
      orderId: r.orderId,
      cancellationId: r.cancellationId,
      attempt: r.attempt,
      amount: r.amount,
    };

    if (r.action === 'REFUND_RESEND') {
      try {
        const checked = await this.d.paymentTools.refundResendCheck(checkInput);
        payment = normalizePaymentCheck(checked);
        if (!payment || payment.eligible !== true) return failed(safeCheckCode(payment?.code ?? (checked as { code?: unknown } | undefined)?.code));
      } catch (e) {
        return failed(codeOf(e));
      }
      try {
        const checked = await this.d.refundOps.check(checkInput);
        domain = normalizeDomainCheck(checked);
        if (!domain || domain.eligible !== true) return failed(safeCheckCode(domain?.code ?? (checked as { code?: unknown } | undefined)?.code));
      } catch (e) {
        return failed(codeOf(e));
      }
      try {
        const resent = await this.d.refundOps.resend({
          domain: r.domain,
          targetId: r.targetId,
          approvalId: r.approvalId,
          orderId: r.orderId,
          cancellationId: r.cancellationId,
          attempt: r.attempt,
          amount: r.amount,
        } satisfies RefundOpsResendInput);
        domain = normalizeResendResult(resent);
        if (!domain) return failed('RESULT_UNKNOWN');
      } catch (e) {
        return failed(codeOf(e));
      }
      return { ok: true, result: { outcome: 'DONE', payment, domain } };
    }

    // 도구 3: 도메인 사전 확인 → payment 원장 보정 → 도메인 확인
    try {
      const checked = await this.d.refundOps.check(checkInput);
      domain = normalizeDomainCheck(checked);
      if (!domain || domain.eligible !== true) return failed(safeCheckCode(domain?.code ?? (checked as { code?: unknown } | undefined)?.code));
    } catch (e) {
      return failed(codeOf(e));
    }
    try {
      const recorded = await this.d.paymentTools.ledgerCorrection({
        approvalId: r.approvalId,
        domain: r.domain,
        targetId: r.targetId,
        orderId: r.orderId,
        cancellationId: r.cancellationId,
        attempt: r.attempt,
        amount: r.amount,
      });
      payment = normalizeLedgerResult(recorded);
      if (!payment) return failed('RESULT_UNKNOWN');
    } catch (e) {
      return failed(codeOf(e));
    }
    try {
      const approvedBy = r.approverId ?? r.approvals[0] ?? '';
      const confirmed = await this.d.refundOps.confirm({
        domain: r.domain,
        targetId: r.targetId,
        approvalId: r.approvalId,
        requestedBy: r.requestedBy,
        approvedBy,
        orderId: r.orderId,
        cancellationId: r.cancellationId,
        attempt: r.attempt,
        amount: r.amount,
      } satisfies RefundOpsConfirmInput);
      domain = normalizeConfirmResult(confirmed);
      if (!domain) return failed('RESULT_UNKNOWN');
    } catch (e) {
      return failed(codeOf(e));
    }
    return { ok: true, result: { outcome: 'DONE', payment, domain } };
  }

  async reject(approvalId: string, actor: OpsActor, reason: string): Promise<PaymentOpsApprovalView> {
    return guard(async () => {
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      assertCanDecidePaymentOps(r, actor, 'reject');
      const text = reason.trim();
      if (text.length < 1 || text.length > 2_000) throw new PaymentOpsProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
      const nowMs = this.d.clock.now();
      const next: PaymentOpsApprovalRecord = {
        ...r,
        status: 'REJECTED',
        approverId: actor.accountId,
        closeReason: text,
        updatedAt: new Date(nowMs),
        version: r.version + 1,
      };
      const saved = await this.d.store.save(next, auditOf('PAYMENT_OPS_REJECTED', next, { approverId: actor.accountId, reasonLength: text.length }, nowMs));
      if (!saved) conflict();
      return paymentOpsApprovalView(next, actor);
    });
  }
}

const failableCode = (code: string | undefined, fallback: string): string => safeSlug(code) ?? safeResultCode(code) ?? fallback;
