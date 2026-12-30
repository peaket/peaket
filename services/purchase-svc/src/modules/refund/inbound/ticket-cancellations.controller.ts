// 받는 층: 표 여러 장 취소(openapi createTicketCancellations, ADR-0672). 재인증 토큰 하나로 표마다 한 장 취소와 같은 절차를 돌고, 결과를 표마다 준다.
// 요청이 받아들여지면 일부가 거절돼도 202다. 거절한 표에는 한 장 취소와 같은 오류 이름을 싣는다.
import { Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { Bulkhead, ContractBody, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, type IdempotencyRequest as Idem, Idempotent, type Principal, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { WRITE_BULKHEAD } from '../../../write-bulkhead.js';
import { CancelTickets, type TicketOutcome } from '../application/cancel-tickets.js';
import { REAUTH_GATE, type ReauthGate } from '../domain/ports.js';
import { acceptedCancellationOf, CancelHeaders, CancellationView, ExpectedRefundAmount, problemOf, RefundAccountBody, requireCancelReauth, requireRefundAccountShape } from './cancellation-http.js';

/** 한 번에 고르는 표의 상한. 주문 하나의 좌석 상한과 같다 */
const MAX_TICKETS = 10;
const Body = z
  .object({
    tickets: z
      .array(z.object({ ticketId: z.uuid().toLowerCase(), expectedRefundAmount: ExpectedRefundAmount.optional() }).strict())
      .min(1)
      .max(MAX_TICKETS)
      .refine((tickets) => new Set(tickets.map((t) => t.ticketId)).size === tickets.length, '같은 표를 두 번 고를 수 없습니다'),
    refundAccount: RefundAccountBody.optional(),
  })
  .strict();
const Outcome = z.object({ ticketId: z.string(), cancellation: CancellationView.optional(), problem: z.string().optional() }).strict();
const Response = z.object({ results: z.array(Outcome) }).strict();

function outcomeOf({ ticketId, result }: TicketOutcome): z.output<typeof Outcome> {
  // 처리됐는지 모르거나 시작하지 않은 표는 잠시 뒤 다시 하게 한다. 이미 처리됐으면 다시 할 때 처음 결과로 이어진다
  if (result.status === 'NOT_ATTEMPTED' || result.status === 'FAILED') return { ticketId, problem: 'dependency-unavailable' };
  const cancellation = acceptedCancellationOf(result);
  return cancellation ? { ticketId, cancellation } : { ticketId, problem: problemOf(result.status).slug };
}

@Controller('v1/ticket-cancellations')
export class TicketCancellationsController {
  constructor(
    private readonly cancel: CancelTickets,
    @Inject(REAUTH_GATE) private readonly reauth: ReauthGate,
  ) {}

  @Post()
  @HttpCode(202)
  @Bulkhead(WRITE_BULKHEAD)
  @Roles(['fan'], { scopes: ['ticket:buy'] })
  @Idempotent({ operation: 'CANCEL_TICKET' })
  @ContractRouteSchema({ headers: CancelHeaders, body: Body, responses: { 202: Response } })
  async cancelAll(
    @ContractBody(Body) body: z.output<typeof Body>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
    @Req() request: FastifyRequest,
  ): Promise<z.output<typeof Response>> {
    const { tickets, refundAccount } = body;
    requireRefundAccountShape(refundAccount);
    await requireCancelReauth(this.reauth, { me, request, withAccount: refundAccount !== undefined });
    const outcomes = await this.cancel.execute({ accountId: me.accountId, requestId: idem.key, tickets, ...(refundAccount === undefined ? {} : { refundAccount }) });
    for (const { ticketId, result } of outcomes) {
      if (result.status === 'FAILED') request.log.error({ err: result.error, ticketId }, '여러 장 취소 가운데 한 장이 예상하지 못한 오류로 멈췄다');
    }
    return { results: outcomes.map(outcomeOf) };
  }
}
