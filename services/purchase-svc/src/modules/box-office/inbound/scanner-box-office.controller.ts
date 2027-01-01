// 받는 층: 스캐너 앱의 매표소 경로(openapi /v1/scanner/box-offices·/v1/scanner/walkup-sales, ADR-0648, docs/security/authz-matrix.md §3.4).
// 역할·기기·세션은 플랫폼 스캐너 가드가 요청마다 확인한다. 회차와 담당자는 요청이 아니라 그 세션에서 읽는다.
// 응답 머리 Cache-Control: no-store는 앱 전체에 단다(app.module.ts).
import { Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Post, Put } from '@nestjs/common';
import {
  CreateScannerWalkupSaleBody,
  CreateScannerWalkupSaleHeader,
  CreateScannerWalkupSaleResponse,
  CreateScannerWalkupSaleTicketReissueBody,
  CreateScannerWalkupSaleTicketReissueHeader,
  CreateScannerWalkupSaleTicketReissueParams,
  CreateScannerWalkupSaleTicketReissueResponse,
  DeleteScannerWalkupSaleParams,
  DeleteScannerWalkupSaleResponse,
  GetScannerBoxOfficeParams,
  GetScannerBoxOfficeResponse,
  GetScannerWalkupSaleParams,
  GetScannerWalkupSaleResponse,
  ListScannerBoxOfficeSeatsParams,
  ListScannerBoxOfficeSeatsResponse,
  ListScannerWalkupSalesQueryParams,
  ListScannerWalkupSalesResponse,
  ListScannerWalkupSaleTicketsParams,
  ListScannerWalkupSaleTicketsResponse,
  PutScannerBoxOfficeBody,
  PutScannerBoxOfficeParams,
  PutScannerBoxOfficeResponse,
  PutScannerWalkupSaleCancellationBody,
  PutScannerWalkupSaleCancellationParams,
  PutScannerWalkupSaleCancellationResponse,
  PutScannerWalkupSalePaymentParams,
  PutScannerWalkupSalePaymentResponse,
  PutScannerWalkupSalePrintConfirmationParams,
  PutScannerWalkupSalePrintConfirmationResponse,
} from '@peaket/contracts/openapi/scanner';
import { CLOCK, type Clock, ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, Idempotent, IdempotencyRequest, type Principal, Roles, ScannerAuth } from '@peaket/platform';
import type { z } from 'zod';
import { BoxOffice } from '../application/box-office.js';
import { WalkupSales } from '../application/walkup-sales.js';
import type { WalkupActor, WalkupSale } from '../domain/walkup-sale.js';
import { answered } from './problem.js';
import { boxOfficeView, printView, saleView, seatView } from './views.js';

const LEAD: ['gate_lead'] = ['gate_lead'];
const SELLER: ['box_office'] = ['box_office'];
const BOTH: ['gate_lead', 'box_office'] = ['gate_lead', 'box_office'];

/** 세션에서 읽은 요청자. 대리 승인 세션은 gate_staff라 역할 가드가 이미 막았다 */
export function boxOfficeActorOf(me: Principal, eventId?: string): WalkupActor {
  const { role, deviceId } = me;
  if ((role !== 'gate_lead' && role !== 'box_office') || !me.eventId || !deviceId) throw new ForbiddenException();
  // 다른 회차의 매표소는 볼 수 없다
  if (eventId !== undefined && eventId !== me.eventId) throw new ForbiddenException();
  return { accountId: me.accountId, role, eventId: me.eventId, deviceId };
}

@Controller('v1/scanner/box-offices')
@ScannerAuth()
export class ScannerBoxOfficeController {
  constructor(private readonly office: BoxOffice) {}

  @Get(':eventId')
  @Roles(BOTH)
  @ContractRouteSchema({ params: GetScannerBoxOfficeParams, responses: { 200: GetScannerBoxOfficeResponse } })
  async view(@ContractParams(GetScannerBoxOfficeParams) p: z.output<typeof GetScannerBoxOfficeParams>, @CurrentPrincipal() me: Principal) {
    return boxOfficeView(await answered(this.office.view(boxOfficeActorOf(me, p.eventId).eventId)));
  }

  @Put(':eventId')
  @HttpCode(200)
  @Roles(LEAD)
  @ContractRouteSchema({ params: PutScannerBoxOfficeParams, body: PutScannerBoxOfficeBody, responses: { 200: PutScannerBoxOfficeResponse } })
  async change(
    @ContractParams(PutScannerBoxOfficeParams) p: z.output<typeof PutScannerBoxOfficeParams>,
    @ContractBody(PutScannerBoxOfficeBody) body: z.output<typeof PutScannerBoxOfficeBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    const actor = boxOfficeActorOf(me, p.eventId);
    return boxOfficeView(await answered(body.status === 'OPEN' ? this.office.open(actor) : this.office.close(actor)));
  }

  @Get(':eventId/seats')
  @Roles(BOTH)
  @ContractRouteSchema({ params: ListScannerBoxOfficeSeatsParams, responses: { 200: ListScannerBoxOfficeSeatsResponse } })
  async seats(@ContractParams(ListScannerBoxOfficeSeatsParams) p: z.output<typeof ListScannerBoxOfficeSeatsParams>, @CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.office.freeSeats(boxOfficeActorOf(me, p.eventId).eventId))).map(seatView) };
  }
}

@Controller('v1/scanner/walkup-sales')
@ScannerAuth()
export class ScannerWalkupSalesController {
  constructor(
    private readonly sales: WalkupSales,
    private readonly office: BoxOffice,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @Roles(BOTH)
  @ContractRouteSchema({ query: ListScannerWalkupSalesQueryParams, responses: { 200: ListScannerWalkupSalesResponse } })
  async list(@ContractQuery(ListScannerWalkupSalesQueryParams) q: z.output<typeof ListScannerWalkupSalesQueryParams>, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    const [sales, event] = await answered(Promise.all([this.sales.list(actor, q.status), this.office.event(actor.eventId)]));
    const refunds = await answered(this.sales.customerRefundQuotes(sales, actor));
    return { items: (await answered(this.sales.withViewMarks(actor.eventId, sales))).map((s) => saleView(s, actor, this.clock.now(), event.eventStartsAtMs, refunds.get(s.saleId))) };
  }

  @Post()
  @HttpCode(201)
  @Roles(SELLER)
  @Idempotent({ operation: 'CREATE_WALKUP_SALE' })
  @ContractRouteSchema({ headers: CreateScannerWalkupSaleHeader, body: CreateScannerWalkupSaleBody, responses: { 201: CreateScannerWalkupSaleResponse } })
  async hold(@ContractBody(CreateScannerWalkupSaleBody) body: z.output<typeof CreateScannerWalkupSaleBody>, @IdempotencyRequest() idem: IdempotencyRequest, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.hold({ actor, seatIds: body.seatIds, idempotencyKey: idem.key }), actor);
  }

  @Get(':saleId')
  @Roles(BOTH)
  @ContractRouteSchema({ params: GetScannerWalkupSaleParams, responses: { 200: GetScannerWalkupSaleResponse } })
  async one(@ContractParams(GetScannerWalkupSaleParams) p: z.output<typeof GetScannerWalkupSaleParams>, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.get(p.saleId, actor), actor);
  }

  @Delete(':saleId')
  @HttpCode(200)
  @Roles(BOTH)
  @ContractRouteSchema({ params: DeleteScannerWalkupSaleParams, responses: { 200: DeleteScannerWalkupSaleResponse } })
  async abandon(@ContractParams(DeleteScannerWalkupSaleParams) p: z.output<typeof DeleteScannerWalkupSaleParams>, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.abandon(p.saleId, actor), actor);
  }

  @Put(':saleId/payment')
  @HttpCode(202)
  @Roles(SELLER)
  @ContractRouteSchema({ params: PutScannerWalkupSalePaymentParams, responses: { 202: PutScannerWalkupSalePaymentResponse } })
  async pay(@ContractParams(PutScannerWalkupSalePaymentParams) p: z.output<typeof PutScannerWalkupSalePaymentParams>, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.startPayment(p.saleId, actor), actor);
  }

  @Get(':saleId/tickets')
  @Roles(BOTH)
  @ContractRouteSchema({ params: ListScannerWalkupSaleTicketsParams, responses: { 200: ListScannerWalkupSaleTicketsResponse } })
  async tickets(@ContractParams(ListScannerWalkupSaleTicketsParams) p: z.output<typeof ListScannerWalkupSaleTicketsParams>, @CurrentPrincipal() me: Principal) {
    return { items: (await answered(this.sales.tickets(p.saleId, boxOfficeActorOf(me)))).map(printView) };
  }

  @Put(':saleId/print-confirmation')
  @HttpCode(200)
  @Roles(BOTH)
  @ContractRouteSchema({ params: PutScannerWalkupSalePrintConfirmationParams, responses: { 200: PutScannerWalkupSalePrintConfirmationResponse } })
  async printed(@ContractParams(PutScannerWalkupSalePrintConfirmationParams) p: z.output<typeof PutScannerWalkupSalePrintConfirmationParams>, @CurrentPrincipal() me: Principal) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.confirmPrint(p.saleId, actor), actor);
  }

  @Post(':saleId/ticket-reissues')
  @HttpCode(200)
  @Roles(LEAD)
  @Idempotent({ operation: 'REISSUE_WALKUP_TICKETS' })
  @ContractRouteSchema({ params: CreateScannerWalkupSaleTicketReissueParams, headers: CreateScannerWalkupSaleTicketReissueHeader, body: CreateScannerWalkupSaleTicketReissueBody, responses: { 200: CreateScannerWalkupSaleTicketReissueResponse } })
  async reissue(
    @ContractParams(CreateScannerWalkupSaleTicketReissueParams) p: z.output<typeof CreateScannerWalkupSaleTicketReissueParams>,
    @ContractBody(CreateScannerWalkupSaleTicketReissueBody) body: z.output<typeof CreateScannerWalkupSaleTicketReissueBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    // 되풀이해도 한 번만 새로 뽑는다: 인쇄를 확인하기 전에는 같은 세대의 표를 다시 준다
    return { items: (await answered(this.sales.reissue(p.saleId, boxOfficeActorOf(me), body.reason))).map(printView) };
  }

  @Put(':saleId/cancellation')
  @HttpCode(200)
  @Roles(BOTH)
  @ContractRouteSchema({ params: PutScannerWalkupSaleCancellationParams, body: PutScannerWalkupSaleCancellationBody, responses: { 200: PutScannerWalkupSaleCancellationResponse } })
  async cancel(
    @ContractParams(PutScannerWalkupSaleCancellationParams) p: z.output<typeof PutScannerWalkupSaleCancellationParams>,
    @ContractBody(PutScannerWalkupSaleCancellationBody) body: z.output<typeof PutScannerWalkupSaleCancellationBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    const actor = boxOfficeActorOf(me);
    return this.#view(this.sales.cancel({ saleId: p.saleId, actor, reason: body.reason, ...(body.note ? { note: body.note } : {}) }), actor);
  }

  async #view(work: Promise<WalkupSale>, actor: WalkupActor) {
    const sale = await answered(work);
    const [event, refunds, [shown]] = await answered(Promise.all([this.office.event(sale.eventId), this.sales.customerRefundQuotes([sale], actor), this.sales.withViewMarks(sale.eventId, [sale])]));
    return saleView(shown ?? sale, actor, this.clock.now(), event.eventStartsAtMs, refunds.get(sale.saleId));
  }
}
