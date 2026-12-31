// 받는 층: 스캐너 앱의 '예매 찾기'(openapi /v1/scanner/paper-exchange, ADR-0708, docs/security/authz-matrix.md §3.4).
// 매표 담당과 현장 책임자가 쓰고, 다시 뽑기는 현장 책임자만 한다. 매표소 판매를 켜지 않은 회차에서도 된다.
import { Controller, HttpCode, Post, Put } from '@nestjs/common';
import {
  CreateScannerPaperExchangeBody,
  CreateScannerPaperExchangeHeader,
  CreateScannerPaperExchangeLookupBody,
  CreateScannerPaperExchangeLookupResponse,
  CreateScannerPaperExchangeReissueBody,
  CreateScannerPaperExchangeReissueHeader,
  CreateScannerPaperExchangeReissueResponse,
  CreateScannerPaperExchangeResponse,
  PutScannerPaperExchangePrintConfirmationBody,
} from '@peaket/contracts/openapi/scanner';
import { ContractBody, ContractRouteSchema, CurrentPrincipal, Idempotent, type Principal, Roles, ScannerAuth } from '@peaket/platform';
import { z } from 'zod';
import { PaperExchanges } from '../application/paper-exchanges.js';
import { answered } from './problem.js';
import { boxOfficeActorOf } from './scanner-box-office.controller.js';
import { exchangeTicketView, printView } from './views.js';

const NoBody = z.object({}).strict();
const LEAD: ['gate_lead'] = ['gate_lead'];
const BOTH: ['gate_lead', 'box_office'] = ['gate_lead', 'box_office'];

@Controller('v1/scanner/paper-exchange')
@ScannerAuth()
export class ScannerPaperExchangeController {
  constructor(private readonly exchanges: PaperExchanges) {}

  @Post('lookups')
  @HttpCode(200)
  @Roles(BOTH)
  @ContractRouteSchema({ body: CreateScannerPaperExchangeLookupBody, responses: { 200: CreateScannerPaperExchangeLookupResponse } })
  async find(@ContractBody(CreateScannerPaperExchangeLookupBody) body: z.output<typeof CreateScannerPaperExchangeLookupBody>, @CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.exchanges.find(boxOfficeActorOf(me), body.booker))).map(exchangeTicketView) };
  }

  // 멱등 키가 없어도 같은 종이를 다시 준다(인쇄를 확인하기 전까지). 키는 계약의 규칙대로 받는다
  @Post()
  @HttpCode(200)
  @Roles(BOTH)
  @Idempotent({ operation: 'EXCHANGE_FOR_PAPER' })
  @ContractRouteSchema({ headers: CreateScannerPaperExchangeHeader, body: CreateScannerPaperExchangeBody, responses: { 200: CreateScannerPaperExchangeResponse } })
  async exchange(@ContractBody(CreateScannerPaperExchangeBody) body: z.output<typeof CreateScannerPaperExchangeBody>, @CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.exchanges.exchange({ actor: boxOfficeActorOf(me), claim: body.booker, ticketIds: body.ticketIds }))).map(printView) };
  }

  @Post('reissues')
  @HttpCode(200)
  @Roles(LEAD)
  @Idempotent({ operation: 'REISSUE_EXCHANGED_PAPER' })
  @ContractRouteSchema({ headers: CreateScannerPaperExchangeReissueHeader, body: CreateScannerPaperExchangeReissueBody, responses: { 200: CreateScannerPaperExchangeReissueResponse } })
  async reissue(@ContractBody(CreateScannerPaperExchangeReissueBody) body: z.output<typeof CreateScannerPaperExchangeReissueBody>, @CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.exchanges.exchange({ actor: boxOfficeActorOf(me), claim: body.booker, ticketIds: body.ticketIds, reissueReason: body.reason }))).map(printView) };
  }

  @Put('print-confirmation')
  @HttpCode(204)
  @Roles(BOTH)
  @ContractRouteSchema({ body: PutScannerPaperExchangePrintConfirmationBody, responses: { 204: NoBody } })
  async printed(@ContractBody(PutScannerPaperExchangePrintConfirmationBody) body: z.output<typeof PutScannerPaperExchangePrintConfirmationBody>, @CurrentPrincipal() me: Principal): Promise<void> {
    await answered(this.exchanges.confirmPrint(boxOfficeActorOf(me), body.ticketIds));
  }
}
