// 받는 층: 스캐너 앱의 초대권(openapi /v1/scanner/invitations, SCR-074, ADR-0712 결정 3).
// 역할·기기·세션은 플랫폼 스캐너 가드가 요청마다 확인한다. 회차는 요청이 아니라 그 세션에서 읽는다.
import { Controller, ForbiddenException, Get, HttpCode, Post, Put } from '@nestjs/common';
import {
  CreateScannerInvitationTicketReissueBody,
  CreateScannerInvitationTicketReissueParams,
  CreateScannerInvitationTicketReissueResponse,
  ListScannerInvitationsResponse,
  ListScannerInvitationTicketsParams,
  ListScannerInvitationTicketsResponse,
  PutScannerInvitationPrintConfirmationParams,
  PutScannerInvitationPrintConfirmationResponse,
} from '@peaket/contracts/openapi/scanner';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles, ScannerAuth } from '@peaket/platform';
import type { z } from 'zod';
import { paperTicketPrintView } from '../../box-office/index.js';
import { InvitationTickets } from '../application/invitation-tickets.js';
import type { InvitationStaff } from '../domain/invitation.js';
import { answered } from './problem.js';
import { scannerInvitationView } from './views.js';

const LEAD: ['gate_lead'] = ['gate_lead'];
const BOTH: ['gate_lead', 'box_office'] = ['gate_lead', 'box_office'];

@Controller('v1/scanner/invitations')
@ScannerAuth()
export class ScannerInvitationsController {
  constructor(private readonly tickets: InvitationTickets) {}

  @Get()
  @Roles(BOTH)
  @ContractRouteSchema({ responses: { 200: ListScannerInvitationsResponse } })
  async list(@CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.tickets.list(staffOf(me)))).map(scannerInvitationView) };
  }

  @Get(':invitationId/tickets')
  @Roles(BOTH)
  @ContractRouteSchema({ params: ListScannerInvitationTicketsParams, responses: { 200: ListScannerInvitationTicketsResponse } })
  async print(@ContractParams(ListScannerInvitationTicketsParams) p: z.output<typeof ListScannerInvitationTicketsParams>, @CurrentPrincipal() me: Principal) {
    return { items: [paperTicketPrintView(await answered(this.tickets.print(p.invitationId, staffOf(me))))] };
  }

  @Put(':invitationId/print-confirmation')
  @HttpCode(200)
  @Roles(BOTH)
  @ContractRouteSchema({ params: PutScannerInvitationPrintConfirmationParams, responses: { 200: PutScannerInvitationPrintConfirmationResponse } })
  async printed(@ContractParams(PutScannerInvitationPrintConfirmationParams) p: z.output<typeof PutScannerInvitationPrintConfirmationParams>, @CurrentPrincipal() me: Principal) {
    return scannerInvitationView(await answered(this.tickets.confirmPrint(p.invitationId, staffOf(me))));
  }

  @Post(':invitationId/ticket-reissues')
  @HttpCode(200)
  @Roles(LEAD)
  @ContractRouteSchema({ params: CreateScannerInvitationTicketReissueParams, body: CreateScannerInvitationTicketReissueBody, responses: { 200: CreateScannerInvitationTicketReissueResponse } })
  async reissue(
    @ContractParams(CreateScannerInvitationTicketReissueParams) p: z.output<typeof CreateScannerInvitationTicketReissueParams>,
    @ContractBody(CreateScannerInvitationTicketReissueBody) body: z.output<typeof CreateScannerInvitationTicketReissueBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return { items: [paperTicketPrintView(await answered(this.tickets.reissue(p.invitationId, staffOf(me), body.reason)))] };
  }
}

function staffOf(me: Principal): InvitationStaff {
  if (!me.eventId || !me.deviceId) throw new ForbiddenException();
  return { accountId: me.accountId, eventId: me.eventId, deviceId: me.deviceId };
}
