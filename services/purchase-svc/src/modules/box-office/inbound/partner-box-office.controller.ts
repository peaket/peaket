// 받는 층: 파트너 콘솔의 매표소 판매 켜기, 현황, 판매 기록(openapi /v1/partner/events/{eventId}/box-office·box-office-sales, SCR-037, ADR-0648·0692).
// 테넌트는 세션의 값만 쓰고, 회차 소유는 core-svc의 판매자로 확인한다. 남의 회차와 없는 회차는 같은 404다.
import { Controller, ForbiddenException, Get, HttpCode, Put } from '@nestjs/common';
import { GetPartnerEventBoxOfficeParams, GetPartnerEventBoxOfficeResponse, ListPartnerEventBoxOfficeSalesParams, ListPartnerEventBoxOfficeSalesQueryParams, ListPartnerEventBoxOfficeSalesResponse, PutPartnerEventBoxOfficeBody, PutPartnerEventBoxOfficeParams, PutPartnerEventBoxOfficeResponse } from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, RequestValidationError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { BoxOffice } from '../application/box-office.js';
import { answered } from './problem.js';
import { partnerSaleView } from './views.js';

const DEFAULT_PAGE = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Controller('v1/partner/events/:eventId')
export class PartnerBoxOfficeController {
  constructor(private readonly office: BoxOffice) {}

  @Get('box-office')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventBoxOfficeParams, responses: { 200: GetPartnerEventBoxOfficeResponse } })
  async view(@ContractParams(GetPartnerEventBoxOfficeParams) p: z.output<typeof GetPartnerEventBoxOfficeParams>, @CurrentPrincipal() me: Principal) {
    return answered(this.office.partnerView(eventIdOf(p.eventId), tenantOf(me)));
  }

  @Get('box-office-sales')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: ListPartnerEventBoxOfficeSalesParams, query: ListPartnerEventBoxOfficeSalesQueryParams, responses: { 200: ListPartnerEventBoxOfficeSalesResponse } })
  async sales(
    @ContractParams(ListPartnerEventBoxOfficeSalesParams) p: z.output<typeof ListPartnerEventBoxOfficeSalesParams>,
    @ContractQuery(ListPartnerEventBoxOfficeSalesQueryParams) q: z.output<typeof ListPartnerEventBoxOfficeSalesQueryParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    const limit = q.limit ?? DEFAULT_PAGE;
    const after = q.cursor === undefined ? undefined : pageKeyOf(q.cursor);
    const sales = await answered(this.office.partnerSales({ eventId: eventIdOf(p.eventId), tenantId: tenantOf(me), limit, ...(after ? { after } : {}) }));
    const last = sales.length === limit ? sales.at(-1) : undefined;
    return { items: sales.map(partnerSaleView), nextCursor: last ? cursorOf(last) : null };
  }

  @Put('box-office')
  @HttpCode(200)
  @Roles(['partner_admin'])
  @ContractRouteSchema({ params: PutPartnerEventBoxOfficeParams, body: PutPartnerEventBoxOfficeBody, responses: { 200: PutPartnerEventBoxOfficeResponse } })
  async change(
    @ContractParams(PutPartnerEventBoxOfficeParams) p: z.output<typeof PutPartnerEventBoxOfficeParams>,
    @ContractBody(PutPartnerEventBoxOfficeBody) body: z.output<typeof PutPartnerEventBoxOfficeBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return answered(this.office.setEnabled({ eventId: eventIdOf(p.eventId), tenantId: tenantOf(me), enabled: body.enabled, accountId: me.accountId }));
  }
}

/** 다음 쪽의 자리: 만든 시각과 판매 번호를 감춘 글자(guidelines §3) */
const cursorOf = (sale: { createdAtMs: number; saleId: string }): string => Buffer.from(`${sale.createdAtMs}:${sale.saleId}`, 'utf8').toString('base64url');

function pageKeyOf(cursor: string): { createdAtMs: number; saleId: string } {
  const [createdAt = '', saleId = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
  if (!/^\d{1,15}$/.test(createdAt) || !UUID.test(saleId)) throw new RequestValidationError('다음 쪽 표시가 올바르지 않습니다', [{ parameter: 'cursor', code: 'format' }]);
  return { createdAtMs: Number(createdAt), saleId };
}

function eventIdOf(raw: string): string {
  if (!UUID.test(raw)) throw new RequestValidationError('회차 ID가 올바르지 않습니다', [{ parameter: 'eventId', code: 'format' }]);
  return raw;
}

function tenantOf(me: Principal): string {
  if (!me.tenantId) throw new ForbiddenException();
  return me.tenantId;
}
