// 받는 층: 예매 취소 견적·취소(openapi getTicketCancellationQuote·createTicketCancellation, GAT-070·GAT-080).
// 팬 쿠키·gw-fan의 Origin 검사·재인증 토큰을 쓰고, 취소는 Idempotency-Key를 cancellationId로 쓴다.
// 취소는 본문 검사 뒤에 X-Reauth-Token을 ReauthGate로 본다(docs/features/transfer-refund.md §3.1 '팬 취소의 재인증 확인').
// 구매 세션 서명은 이 처리기에서 쓰지 않는다: 취소 화면은 며칠 뒤 열려 살아 있는 구매 세션이 없고, 재인증 토큰이 세션·계정·act·op에 묶여 한 번만 쓰인다(ADR-0328).
// 작업 묶음·받는 쪽 작업은 본문에 환급 계좌가 있으면 FAN_HIGH_RISK·TICKET_CANCEL_REFUND_ACCOUNT, 없으면 FAN_SENSITIVE·TICKET_CANCEL이다(ADR-0293). 거절은 403 reauth-required, 확인 못 함은 503 reauth-unavailable이다.
// 확인기를 꽂지 않은 조립은 닫힌 대역(unavailableReauth, 늘 403)이다. 견적은 재인증이 필요 없어 연다.
// 환불 계좌 규칙(BUILD_ORDER GAT-090, docs/features/payment.md §6): 견적은 refundAccountRequired를 싣고 결제 수단을 읽지 못하면 503 dependency-unavailable이다.
// 취소는 재인증 뒤 Saga 앞에서 다시 읽어, 계좌가 필요한데 없으면 422 refund-account-required, 읽지 못하면 503 dependency-unavailable이다(둘 다 아무것도 쓰지 않는다).
// 계좌 대기(202 REFUND_PENDING)는 refundAccountRequired 참을 싣는다.
import { Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { Bulkhead, CLOCK, type Clock, ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, type IdempotencyRequest as Idem, Idempotent, type Principal, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CancelTicket } from '../application/cancel-ticket.js';
import type { CancelTicketResult } from '../domain/cancellation.js';
import { QuoteCancellation, type QuoteCancellationResult } from '../application/quote-cancellation.js';
import { WRITE_BULKHEAD } from '../../../write-bulkhead.js';
import { REAUTH_GATE, type ReauthGate } from '../domain/ports.js';
import { acceptedCancellationOf, CancelHeaders, CancellationView, ExpectedRefundAmount, problemOf, RefundAccountBody, requireCancelReauth, requireRefundAccountShape } from './cancellation-http.js';

const TicketParams = z.object({ ticketId: z.uuid() }).strict();
const QuoteResponse = z
  .object({
    ticketId: z.string(),
    daysBefore: z.int().min(0),
    within24h: z.boolean(),
    deductionRate: z.number(),
    basis: z.string(),
    ticketPrice: z.int().min(0),
    deductionAmount: z.int().min(0),
    refundAmount: z.int().min(0),
    refundAfterEntryClose: z.boolean(),
    refundAccountRequired: z.boolean(),
    refundFees: z.array(z.object({ daysLeft: z.object({ gte: z.int(), lte: z.int() }).strict(), rate: z.int() }).strict()),
    postponement: z.object({ postponedTo: z.string(), refundWindowClosesAt: z.string() }).strict().optional(),
  })
  .strict();
const CancelBody = z.object({ refundAccount: RefundAccountBody.optional(), expectedRefundAmount: ExpectedRefundAmount.optional() }).strict();

@Controller('v1/tickets')
export class TicketCancellationController {
  constructor(
    private readonly quote: QuoteCancellation,
    private readonly cancel: CancelTicket,
    @Inject(REAUTH_GATE) private readonly reauth: ReauthGate,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get(':ticketId/cancellation-quote')
  @Roles(['fan'])
  @ContractRouteSchema({ params: TicketParams, responses: { 200: QuoteResponse } })
  async quoteOf(@ContractParams(TicketParams) params: z.output<typeof TicketParams>, @CurrentPrincipal() me: Principal): Promise<z.output<typeof QuoteResponse>> {
    const r: QuoteCancellationResult = await this.quote.execute({ accountId: me.accountId, ticketId: params.ticketId, nowMs: this.clock.now() });
    if (r.status !== 'OK') throw problemOf(r.status);
    const { postponement, orderId: _orderId, deductionBp: _deductionBp, refundFees, ...rest } = r.quote;
    const quote = { ...rest, refundFees: [...refundFees] };
    if (!postponement) return quote;
    return { ...quote, postponement: { postponedTo: new Date(postponement.postponedToMs).toISOString(), refundWindowClosesAt: new Date(postponement.refundWindowClosesAtMs).toISOString() } };
  }

  @Post(':ticketId/cancellation')
  @HttpCode(202)
  @Bulkhead(WRITE_BULKHEAD)
  @Roles(['fan'], { scopes: ['ticket:buy'] })
  @Idempotent({ operation: 'CANCEL_TICKET' })
  // 구매 세션 서명(@PurchaseSigned)을 달지 않는다: 취소 화면은 며칠 뒤 열려 살아 있는 구매 세션이 없다(ADR-0328).
  @ContractRouteSchema({ params: TicketParams, headers: CancelHeaders, body: CancelBody, responses: { 202: CancellationView } })
  async cancelOf(
    @ContractParams(TicketParams) params: z.output<typeof TicketParams>,
    @ContractBody(CancelBody) body: z.output<typeof CancelBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
    @Req() request: FastifyRequest,
  ): Promise<z.output<typeof CancellationView>> {
    // 계좌 모양은 재인증 앞에서 본다(틀리면 토큰을 쓰지 않고 400 invalid-body, 결제 수단 읽기·Saga 0). 맞으면 본문 그대로 넘긴다(payment-svc가 같은 규칙으로 다시 본다)
    const { refundAccount } = body;
    requireRefundAccountShape(refundAccount);
    await requireCancelReauth(this.reauth, { me, request, withAccount: refundAccount !== undefined });
    const r: CancelTicketResult = await this.cancel.execute({
      accountId: me.accountId,
      ticketId: params.ticketId,
      cancellationId: idem.key,
      reason: 'USER',
      nowMs: this.clock.now(),
      deadlineMs: 5_000,
      ...(refundAccount !== undefined ? { refundAccount } : {}),
      ...(body.expectedRefundAmount !== undefined ? { expectedRefundAmount: body.expectedRefundAmount } : {}),
    });
    const accepted = acceptedCancellationOf(r);
    if (accepted) return accepted;
    throw problemOf(r.status);
  }
}

/** 확인기를 꽂지 않은 조립의 닫힌 기본값(늘 403). 견적은 이 대역을 쓰지 않는다 */
export const unavailableReauth: ReauthGate = { verify: async () => false };
