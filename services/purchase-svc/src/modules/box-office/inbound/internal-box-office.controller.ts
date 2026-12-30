// 받는 층: 운영 콘솔이 매표소 판매를 다루는 내부 경로(ADR-0690·0691, docs/api/guidelines.md §8.1). ops-svc만 부른다.
// 누가 할 수 있는지, 두 사람 승인, 재인증, 감사 기록은 ops-svc가 맡는다. 계좌는 로그와 오류 글에 싣지 않는다.
import { Body, type CanActivate, Controller, type ExecutionContext, Get, HttpCode, Injectable, Param, Post, UseGuards } from '@nestjs/common';
import { CreateOpsPaperTicketCompensationAccountResponse, CreateOpsPaperTicketCompensationClaimResponse, CreateOpsPaperTicketPostponementRefundResponse, GetOpsPaperTicketResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { refundAccountShape } from '@peaket/validation/refund-account';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PaperTicketClaims } from '../application/paper-ticket-claims.js';
import { type WalkupRefundOpBlock, WalkupRefundOps } from '../application/walkup-refund-ops.js';
import { answered } from './problem.js';
import { compensationView, paperTicketView } from './views.js';

const Target = z.object({ orderId: z.uuid(), cancellationId: z.uuid(), attempt: z.number().int().min(0).max(3), amount: z.number().int().positive() });
const CheckBody = Target.extend({ action: z.enum(['REFUND_RESEND', 'RECORD_PG_REFUND']), domain: z.literal('WALKUP'), targetId: z.uuid() }).strict();
const ResendBody = Target.extend({ approvalId: z.uuid() }).strict();
const ConfirmBody = Target.omit({ cancellationId: true }).extend({ approvalId: z.uuid(), requestedBy: z.string().min(1).max(128), approvedBy: z.string().min(1).max(128) }).strict();
const Receipt = z.object({ amount: z.number().int().positive(), paidAt: z.iso.datetime({ offset: true }) }).strict();
const ClaimBody = z.object({ receipt: Receipt, receivedBy: z.uuid() }).strict();
const AccountBody = z.object({ account: z.object({ bankCode: z.string().max(20), accountNumber: z.string().max(64), holderName: z.string().max(200) }).strict(), sentBy: z.uuid() }).strict();
const Id = z.uuid();

const Echo = Target.pick({ orderId: true, cancellationId: true, amount: true });
const CheckAnswer = Echo.extend({ eligible: z.boolean(), code: z.string().optional(), targetId: z.string(), attempt: z.number().int() });
const ResendAnswer = Echo.extend({ outcome: z.literal('REARMED'), kind: z.literal('REFUND_RESEND'), paymentAttempt: z.number().int(), refundAttempt: z.number().int(), requeuedAt: z.string() });
const ConfirmAnswer = Echo.extend({ outcome: z.literal('REFUNDED'), kind: z.literal('REFUND_CONFIRM'), attempt: z.number().int() });

const invalidBody = () => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

function parsed<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw invalidBody();
  return result.data;
}

const lowerId = (raw: string): string => parsed(Id, raw).toLowerCase();

@Injectable()
export class OpsServiceOnly implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.switchToHttp().getRequest<FastifyRequest>().headers['x-peaket-caller'] === 'ops-svc') return true;
    throw new ProblemError({ type: 'forbidden', status: 403, title: '권한이 없습니다', detail: 'ops-svc만 부를 수 있습니다' });
  }
}

/** 운영 결제 도구의 매표소 몫. 주소와 답의 모양은 티켓·굿즈 도구와 같다(ADR-0477) */
@Controller('internal/v1/refund-ops/walkup-sales')
@UseGuards(InternalTokenGuard, OpsServiceOnly)
@Roles(['public'])
export class InternalWalkupRefundOpsController {
  constructor(private readonly refunds: WalkupRefundOps) {}

  @Post(':cancellationId/refund-checks')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CheckAnswer } })
  async check(@Param('cancellationId') id: string, @Body() body: unknown) {
    const cancellationId = lowerId(id);
    const { action, targetId, orderId, attempt, amount } = parsed(CheckBody, body);
    const blocked = await this.refunds.check(action, { cancellationId, orderId, attempt, amount });
    return { eligible: blocked === undefined, ...(blocked ? { code: blocked } : {}), targetId, orderId, amount, cancellationId, attempt };
  }

  @Post(':cancellationId/refund-resends')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: ResendAnswer } })
  async resend(@Param('cancellationId') id: string, @Body() body: unknown) {
    const cancellationId = lowerId(id);
    const { approvalId, orderId, attempt, amount } = parsed(ResendBody, body);
    const done = await this.refunds.resend({ approvalId, cancellationId, orderId, attempt, amount });
    if ('blocked' in done) throw conflict(done.blocked);
    return { outcome: 'REARMED', kind: 'REFUND_RESEND', cancellationId, orderId, amount, paymentAttempt: attempt, refundAttempt: attempt + 1, requeuedAt: new Date(done.requeuedAtMs).toISOString() };
  }

  @Post(':cancellationId/refund-confirmations')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: ConfirmAnswer } })
  async confirm(@Param('cancellationId') id: string, @Body() body: unknown) {
    const cancellationId = lowerId(id);
    const { approvalId, orderId, attempt, amount } = parsed(ConfirmBody, body);
    const { blocked } = await this.refunds.confirm({ approvalId, cancellationId, orderId, attempt, amount });
    if (blocked) throw conflict(blocked);
    return { outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', cancellationId, orderId, amount, attempt };
  }
}

const conflict = (code: WalkupRefundOpBlock) => new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '환불 도구를 실행할 수 없습니다', detail: code });

/** 종이 표를 산 사람의 접수 */
@Controller('internal/v1/box-office')
@UseGuards(InternalTokenGuard, OpsServiceOnly)
@Roles(['public'])
export class InternalPaperTicketsController {
  constructor(private readonly claims: PaperTicketClaims) {}

  @Get('paper-tickets/:ticketId')
  @ContractRouteSchema({ responses: { 200: GetOpsPaperTicketResponse } })
  async look(@Param('ticketId') id: string) {
    return paperTicketView(await answered(this.claims.look(lowerId(id))));
  }

  @Post('paper-tickets/:ticketId/postponement-refunds')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CreateOpsPaperTicketPostponementRefundResponse } })
  async refundPostponed(@Param('ticketId') id: string, @Body() body: unknown) {
    return paperTicketView(await answered(this.claims.refundPostponed({ ticketId: lowerId(id), ...claimOf(body) })));
  }

  @Post('paper-tickets/:ticketId/compensation-claims')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CreateOpsPaperTicketCompensationClaimResponse } })
  async claimCompensation(@Param('ticketId') id: string, @Body() body: unknown) {
    return compensationView(await answered(this.claims.claimCompensation({ ticketId: lowerId(id), ...claimOf(body) })));
  }

  @Post('compensations/:compensationId/account')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: CreateOpsPaperTicketCompensationAccountResponse } })
  async sendCompensation(@Param('compensationId') id: string, @Body() body: unknown) {
    const { account, sentBy } = parsed(AccountBody, body);
    if (!refundAccountShape(account).ok) throw invalidBody();
    return compensationView(await answered(this.claims.sendCompensation({ compensationId: lowerId(id), account, sentBy })));
  }
}

function claimOf(body: unknown) {
  const { receipt, receivedBy } = parsed(ClaimBody, body);
  return { receipt: { amount: receipt.amount, paidAtMs: Date.parse(receipt.paidAt) }, receivedBy };
}
