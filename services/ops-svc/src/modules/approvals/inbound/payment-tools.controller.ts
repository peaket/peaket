// 받는 층: 운영 콘솔 결제 도구(openapi /v1/ops/payment-tools/*, FEAT-payment-ops-tools-2026-12-18, ADR-0477, payment §4.1).
// 도구 1: GET /v1/ops/payment-tools/pg-lookups — operator·commander 조회, 감사 기록 실패 시 닫는다.
// 도구 2·3: POST /v1/ops/payment-tools/refund-resends|ledger-corrections — Idempotency-Key 필수, 202 승인 업무.
// 승인·반려는 공용 승인 경로(/v1/ops/approval-requests/{approvalId}/approvals|rejections)가 라우터로 나눈다.
import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { ContractBody, ContractRouteSchema, CurrentPrincipal, idempotencyKeyInvalid, parseIdempotencyKey, ProblemError, Roles, type Principal } from '@peaket/platform';
import { z } from 'zod';
import type { OpsActor } from '../../payouts/index.js';
import { PaymentOpsApprovals } from '../application/payment-ops-approvals.js';
import { PAYMENT_OPS_DOMAINS } from '../domain/payment-ops.js';

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const LookupQuery = z
  .object({ orderId: z.string().regex(LOWER_UUID).optional(), paymentId: z.string().regex(LOWER_UUID).optional() })
  .strict()
  .refine((v) => (v.orderId !== undefined) !== (v.paymentId !== undefined), { message: 'orderId 또는 paymentId 하나만' });

const PaymentToolBody = z
  .object({
    domain: z.enum(PAYMENT_OPS_DOMAINS),
    targetId: z.string().regex(LOWER_UUID),
    orderId: z.string().regex(LOWER_UUID),
    cancellationId: z.string().regex(LOWER_UUID),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    reason: z.string().min(1).max(2_000),
  })
  .strict();

const ApprovalView = z.record(z.string(), z.unknown());

const actorOf = (me: Principal): OpsActor => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });

@Controller('v1/ops/payment-tools')
export class PaymentToolsController {
  constructor(private readonly approvals: PaymentOpsApprovals) {}

  @Get('pg-lookups')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ responses: { 200: ApprovalView } })
  async lookup(@Query() query: Record<string, unknown>, @CurrentPrincipal() me: Principal) {
    const parsed = LookupQuery.safeParse(query);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    const input = parsed.data.orderId !== undefined ? { orderId: parsed.data.orderId } : { paymentId: parsed.data.paymentId! };
    return this.approvals.lookup(input, actorOf(me));
  }

  @Post('refund-resends')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ body: PaymentToolBody, responses: { 202: ApprovalView } })
  async refundResend(
    @ContractBody(PaymentToolBody) body: z.output<typeof PaymentToolBody>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.#request('refund-resends', body, idempotencyKey, me);
  }

  @Post('ledger-corrections')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ body: PaymentToolBody, responses: { 202: ApprovalView } })
  async ledgerCorrection(
    @ContractBody(PaymentToolBody) body: z.output<typeof PaymentToolBody>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.#request('ledger-corrections', body, idempotencyKey, me);
  }

  async #request(tool: 'refund-resends' | 'ledger-corrections', body: z.output<typeof PaymentToolBody>, idempotencyKey: string | undefined, me: Principal) {
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    if (body.reason.trim().length < 1) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    return this.approvals.request(
      tool,
      {
        domain: body.domain,
        targetId: body.targetId,
        orderId: body.orderId,
        cancellationId: body.cancellationId,
        attempt: body.attempt,
        amount: body.amount,
        reason: body.reason,
      },
      key,
      actorOf(me),
    );
  }
}
