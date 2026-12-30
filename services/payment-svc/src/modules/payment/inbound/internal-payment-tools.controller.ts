// 내부 HTTP: ops-svc가 부르는 운영 결제 도구 경로(ADR-0477, docs/features/payment.md §4.1·§8).
// 모두 내부 토큰 가드와 x-peaket-caller: ops-svc를 요구하고, 응답은 no-store다. 원문·개인정보를 로그·응답 요약에 싣지 않는다.
// GET  /internal/v1/payment-tools/pg-lookups
// POST /internal/v1/payment-tools/refund-resend-checks
// POST /internal/v1/payment-tools/ledger-correction-checks
// POST /internal/v1/payment-tools/ledger-corrections
import { Body, Controller, Get, HttpCode, Inject, Optional, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { PaymentToolsPort } from '../application/payment-tools.js';
import type { PaymentLedgerCorrectionInput, PaymentPgLookupQuery, PaymentToolCheckInput } from '../domain/payment-tool.js';

/** 쓰임새 주입 토큰. 모듈 조립(start.ts)이 PaymentTools(또는 지연 위임)를 넘긴다 */
export const PAYMENT_TOOLS = Symbol.for('peaket.payment.payment-tools');

type Reply = { header(name: string, value: string): unknown };
type HttpRequest = { headers: Record<string, string | readonly string[] | undefined> };

const LookupQuery = z
  .object({
    orderId: z.string().optional(),
    paymentId: z.string().optional(),
  })
  .strict();

const RefundResendBody = z
  .object({
    action: z.literal('REFUND_RESEND'),
    domain: z.enum(['TICKET', 'GOODS', 'WALKUP']),
    targetId: z.string().min(1),
    orderId: z.string().min(1),
    cancellationId: z.string().min(1),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
  })
  .strict();

const LedgerCorrectionCheckBody = z
  .object({
    action: z.literal('RECORD_PG_REFUND'),
    domain: z.enum(['TICKET', 'GOODS', 'WALKUP']),
    targetId: z.string().min(1),
    orderId: z.string().min(1),
    cancellationId: z.string().min(1),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
  })
  .strict();

const LedgerCorrectionBody = z
  .object({
    approvalId: z.string().min(1),
    domain: z.enum(['TICKET', 'GOODS', 'WALKUP']),
    targetId: z.string().min(1),
    orderId: z.string().min(1),
    cancellationId: z.string().min(1),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
  })
  .strict();

const CancelSummarySchema = z.object({ known: z.boolean(), successfulAmounts: z.array(z.number()), pending: z.boolean() });
const LookupResponse = z.object({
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
      cancellationId: z.string(),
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
    cancelSummary: CancelSummarySchema,
    raw: z.record(z.string(), z.unknown()).optional(),
    rawTruncated: z.boolean(),
  }),
});
const CheckResponse = z.object({
  eligible: z.boolean(),
  code: z.string().optional(),
  paymentId: z.string().optional(),
  orderId: z.string(),
  pg: z.enum(['TOSS', 'PORTONE', 'SIMULATOR']).optional(),
  status: z.string().optional(),
  cancelledAmount: z.number().optional(),
  cancellationId: z.string(),
  attempt: z.number(),
  amount: z.number(),
  cancelSummary: CancelSummarySchema.optional(),
});
const CorrectionResponse = z.object({
  outcome: z.literal('RECORDED'),
  approvalId: z.string(),
  paymentId: z.string(),
  orderId: z.string(),
  cancellationId: z.string(),
  attempt: z.number(),
  targetId: z.string(),
  amount: z.number(),
  paymentStatus: z.enum(['PARTIAL_CANCELED', 'CANCELED']),
  cancelledAmount: z.number(),
  rowStatus: z.literal('CANCELED'),
  recordedAt: z.string(),
});

const invalidQuery = (): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
};
const invalidBody = (): never => {
  throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
};
const callerForbidden = (): never => {
  throw new ProblemError({ type: 'forbidden', status: 403, title: '권한이 없습니다', detail: 'ops-svc만 부를 수 있습니다' });
};
const toolsUnavailable = (): never => {
  throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
};

@Controller('internal/v1/payment-tools')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalPaymentToolsController {
  constructor(@Optional() @Inject(PAYMENT_TOOLS) private readonly tools?: PaymentToolsPort) {}

  @Get('pg-lookups')
  @ContractRouteSchema({ responses: { 200: LookupResponse } })
  async lookup(@Query() query: Record<string, unknown>, @Req() request: HttpRequest, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') callerForbidden();
    const parsed = LookupQuery.safeParse(query);
    if (!parsed.success) invalidQuery();
    if (this.tools === undefined) toolsUnavailable();
    return this.tools!.getPgLookup(parsed.data as PaymentPgLookupQuery);
  }

  @Post('refund-resend-checks')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CheckResponse } })
  async refundResendCheck(@Body() body: unknown, @Req() request: HttpRequest, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') callerForbidden();
    if (this.tools === undefined) toolsUnavailable();
    const parsed = RefundResendBody.safeParse(body);
    if (!parsed.success) invalidBody();
    return this.tools!.refundResendCheck(parsed.data as PaymentToolCheckInput);
  }

  @Post('ledger-correction-checks')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CheckResponse } })
  async ledgerCorrectionCheck(@Body() body: unknown, @Req() request: HttpRequest, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') callerForbidden();
    if (this.tools === undefined) toolsUnavailable();
    const parsed = LedgerCorrectionCheckBody.safeParse(body);
    if (!parsed.success) invalidBody();
    return this.tools!.ledgerCorrectionCheck(parsed.data as PaymentToolCheckInput);
  }

  @Post('ledger-corrections')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CorrectionResponse } })
  async ledgerCorrections(@Body() body: unknown, @Req() request: HttpRequest, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') callerForbidden();
    if (this.tools === undefined) toolsUnavailable();
    const parsed = LedgerCorrectionBody.safeParse(body);
    if (!parsed.success) invalidBody();
    return this.tools!.recordLedgerCorrection(parsed.data as PaymentLedgerCorrectionInput);
  }
}
