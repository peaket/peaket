// 운영 결제 도구 2·3의 core-svc 내부 HTTP(FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/features/payment.md §4.1·§8).
// ops-svc만 부른다(내부 토큰 + x-peaket-caller: ops-svc). 결제사를 부르지 않고 굿즈 환급 사슬 확인·재전송·원장 확인만 한다.
// 응답은 캐시하지 않으며 같은 approvalId의 다시 실행은 저장 결과를 그대로 돌려준다.
import { Body, Controller, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ShopRefundOps } from '../application/shop-refund-ops.js';

const Action = z.enum(['REFUND_RESEND', 'RECORD_PG_REFUND']);

const CheckBody = z
  .object({
    action: Action,
    domain: z.literal('GOODS'),
    targetId: z.uuid(),
    orderId: z.uuid(),
    cancellationId: z.uuid(),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
  })
  .strict();

const ResendBody = z
  .object({
    approvalId: z.uuid(),
    orderId: z.uuid(),
    cancellationId: z.uuid(),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
  })
  .strict();

const ConfirmBody = z
  .object({
    approvalId: z.uuid(),
    requestedBy: z.string().min(1).max(128),
    approvedBy: z.string().min(1).max(128),
    orderId: z.uuid(),
    cancellationId: z.uuid(),
    amount: z.number().int().positive(),
    attempt: z.number().int().min(0).max(3),
  })
  .strict();

const CheckView = z.object({
  eligible: z.boolean(),
  code: z.string().optional(),
  targetId: z.string(),
  orderId: z.string(),
  amount: z.number().int(),
  cancellationId: z.string(),
  attempt: z.number().int(),
});

const ResendView = z.object({
  outcome: z.literal('REARMED'),
  kind: z.literal('REFUND_RESEND'),
  refundId: z.string(),
  cancellationId: z.string(),
  orderId: z.string(),
  amount: z.number().int(),
  attempt: z.number().int(),
  requeuedAt: z.string(),
});

const ConfirmView = z.object({
  outcome: z.literal('REFUNDED'),
  kind: z.literal('REFUND_CONFIRM'),
  refundId: z.string(),
  cancellationId: z.string(),
  orderId: z.string(),
  amount: z.number().int(),
  attempt: z.number().int(),
  itemIds: z.array(z.string()),
});

const callerForbidden = (): ProblemError => new ProblemError({ type: 'forbidden', status: 403, title: '권한이 없습니다', detail: 'ops-svc만 부를 수 있습니다' });
const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
const conflict = (code?: string): ProblemError =>
  new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '환불 도구를 실행할 수 없습니다', ...(code ? { detail: code } : {}) });

@Controller('internal/v1/shop/refund-ops/merch-refunds')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalMerchRefundOpsController {
  constructor(@Inject(ShopRefundOps) private readonly refunds: ShopRefundOps) {}

  @Post(':refundId/refund-checks')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CheckView } })
  async check(
    @Param('refundId') refundId: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') throw callerForbidden();
    const parsed = CheckBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const id = refundId.toLowerCase();
    if (parsed.data.targetId.toLowerCase() !== id) throw invalidBody();
    return this.refunds.check({
      action: parsed.data.action,
      targetId: id,
      orderId: parsed.data.orderId.toLowerCase(),
      cancellationId: parsed.data.cancellationId.toLowerCase(),
      attempt: parsed.data.attempt,
      amount: parsed.data.amount,
    });
  }

  @Post(':refundId/refund-resends')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: ResendView } })
  async resend(
    @Param('refundId') refundId: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') throw callerForbidden();
    const parsed = ResendBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const out = await this.refunds.resend({
      approvalId: parsed.data.approvalId.toLowerCase(),
      refundId: refundId.toLowerCase(),
      orderId: parsed.data.orderId.toLowerCase(),
      cancellationId: parsed.data.cancellationId.toLowerCase(),
      attempt: parsed.data.attempt,
      amount: parsed.data.amount,
    });
    if (out.status !== 'OK') throw conflict(out.code);
    return out.result;
  }

  @Post(':refundId/refund-confirmations')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: ConfirmView } })
  async confirm(
    @Param('refundId') refundId: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    if (request.headers['x-peaket-caller'] !== 'ops-svc') throw callerForbidden();
    const parsed = ConfirmBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const out = await this.refunds.confirm({
      approvalId: parsed.data.approvalId.toLowerCase(),
      refundId: refundId.toLowerCase(),
      requestedBy: parsed.data.requestedBy,
      approvedBy: parsed.data.approvedBy,
      orderId: parsed.data.orderId.toLowerCase(),
      cancellationId: parsed.data.cancellationId.toLowerCase(),
      attempt: parsed.data.attempt,
      amount: parsed.data.amount,
    });
    if (out.status !== 'OK') throw conflict(out.code);
    return out.result;
  }
}
