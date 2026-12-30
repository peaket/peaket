// 받는 층: 운영 콘솔의 종이 표 접수(openapi /v1/ops/paper-tickets*, /v1/ops/paper-ticket-compensations*, ADR-0691, SCR-045).
// 접수는 CS 담당자와 책임자, 배상 계좌는 책임자가 패스키 재인증 뒤 넣는다. 응답은 Cache-Control: no-store다.
import { Controller, Get, Header, Headers, HttpCode, Post } from '@nestjs/common';
import {
  CreateOpsPaperTicketCompensationAccountBody,
  CreateOpsPaperTicketCompensationAccountParams,
  CreateOpsPaperTicketCompensationAccountResponse,
  CreateOpsPaperTicketCompensationClaimBody,
  CreateOpsPaperTicketCompensationClaimParams,
  CreateOpsPaperTicketCompensationClaimResponse,
  CreateOpsPaperTicketPostponementRefundBody,
  CreateOpsPaperTicketPostponementRefundParams,
  CreateOpsPaperTicketPostponementRefundResponse,
  GetOpsPaperTicketParams,
  GetOpsPaperTicketResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import type { OpsActor } from '../../payouts/index.js';
import { PaperTicketDesk } from '../application/paper-ticket-desk.js';

function actorOf(me: Principal): OpsActor {
  if (!me.role) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다', retryAfterSeconds: 60 });
  return { accountId: me.accountId, sessionId: me.sessionId, role: me.role };
}

@Controller('v1/ops/paper-tickets')
export class PaperTicketsController {
  constructor(private readonly desk: PaperTicketDesk) {}

  @Get(':ticketId')
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: GetOpsPaperTicketParams, responses: { 200: GetOpsPaperTicketResponse } })
  look(@ContractParams(GetOpsPaperTicketParams) p: z.output<typeof GetOpsPaperTicketParams>) {
    return this.desk.look(p.ticketId.toLowerCase());
  }

  @Post(':ticketId/postponement-refunds')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: CreateOpsPaperTicketPostponementRefundParams, body: CreateOpsPaperTicketPostponementRefundBody, responses: { 200: CreateOpsPaperTicketPostponementRefundResponse } })
  refundPostponed(
    @ContractParams(CreateOpsPaperTicketPostponementRefundParams) p: z.output<typeof CreateOpsPaperTicketPostponementRefundParams>,
    @ContractBody(CreateOpsPaperTicketPostponementRefundBody) body: z.output<typeof CreateOpsPaperTicketPostponementRefundBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.desk.refundPostponed({ ticketId: p.ticketId.toLowerCase(), receipt: body.receipt }, actorOf(me));
  }

  @Post(':ticketId/compensation-claims')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: CreateOpsPaperTicketCompensationClaimParams, body: CreateOpsPaperTicketCompensationClaimBody, responses: { 200: CreateOpsPaperTicketCompensationClaimResponse } })
  claimCompensation(
    @ContractParams(CreateOpsPaperTicketCompensationClaimParams) p: z.output<typeof CreateOpsPaperTicketCompensationClaimParams>,
    @ContractBody(CreateOpsPaperTicketCompensationClaimBody) body: z.output<typeof CreateOpsPaperTicketCompensationClaimBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.desk.claimCompensation({ ticketId: p.ticketId.toLowerCase(), receipt: body.receipt }, actorOf(me));
  }
}

@Controller('v1/ops/paper-ticket-compensations')
export class PaperTicketCompensationsController {
  constructor(private readonly desk: PaperTicketDesk) {}

  @Post(':compensationId/account')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_lead'])
  @ContractRouteSchema({ params: CreateOpsPaperTicketCompensationAccountParams, body: CreateOpsPaperTicketCompensationAccountBody, responses: { 200: CreateOpsPaperTicketCompensationAccountResponse } })
  sendCompensation(
    @ContractParams(CreateOpsPaperTicketCompensationAccountParams) p: z.output<typeof CreateOpsPaperTicketCompensationAccountParams>,
    @ContractBody(CreateOpsPaperTicketCompensationAccountBody) account: z.output<typeof CreateOpsPaperTicketCompensationAccountBody>,
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.desk.sendCompensation({ compensationId: p.compensationId.toLowerCase(), account }, actorOf(me), reauthToken);
  }
}
