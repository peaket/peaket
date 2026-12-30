// 받는 층: payment-svc가 읽는 운영 결제 도구 승인 사실(GET /internal/v1/payment-ops-actions/{approvalId}, ADR-0477 결정 1·4).
// 내부 토큰 가드만 통과시키고, 결제 도구 승인만 정해진 정확한 칸으로 200을 돌려준다. 없거나 다른 종류면 404, 늘 no-store다.
// 사유 글·사전 확인 원문·개인정보는 싣지 않는다.
import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import { ContractParams, ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { PaymentOpsApprovals } from '../application/payment-ops-approvals.js';

const ApprovalParams = z.object({ approvalId: z.string().min(1).max(64) });
const PaymentOpsFacts = z
  .object({
    approvalId: z.string(),
    kind: z.enum(['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']),
    action: z.enum(['REFUND_RESEND', 'RECORD_PG_REFUND']),
    domain: z.enum(['TICKET', 'GOODS', 'WALKUP']),
    targetId: z.string(),
    orderId: z.string(),
    cancellationId: z.string(),
    attempt: z.number().int(),
    amount: z.number().int(),
    pg: z.enum(['TOSS', 'PORTONE', 'SIMULATOR']),
    status: z.enum(['PENDING_APPROVAL', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED']),
    requiredApprovals: z.literal(2),
    requestedBy: z.string(),
    approvals: z.array(z.string()),
    approvedBy: z.string().nullable(),
    approvedAt: z.string().nullable(),
    resultCode: z.string().nullable(),
  })
  .strict();

@Controller('internal/v1/payment-ops-actions')
@UseGuards(InternalTokenGuard)
export class InternalPaymentOpsController {
  constructor(private readonly approvals: PaymentOpsApprovals) {}

  @Get(':approvalId')
  @Roles(['public'])
  @ContractRouteSchema({ params: ApprovalParams, responses: { 200: PaymentOpsFacts } })
  async facts(@ContractParams(ApprovalParams) params: z.output<typeof ApprovalParams>, @Res({ passthrough: true }) reply: FastifyReply): Promise<z.output<typeof PaymentOpsFacts>> {
    void reply.header('cache-control', 'no-store');
    const facts = await this.approvals.facts(params.approvalId);
    if (!facts) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    return facts;
  }
}
