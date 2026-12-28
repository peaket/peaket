// 받는 층: 파트너 콘솔의 매표소 판매 켜기와 현황(openapi /v1/partner/events/{eventId}/box-office, SCR-037, ADR-0648).
// 테넌트는 세션의 값만 쓰고, 회차 소유는 core-svc의 판매자로 확인한다. 남의 회차와 없는 회차는 같은 404다.
import { Controller, ForbiddenException, Get, HttpCode, Put } from '@nestjs/common';
import { GetPartnerEventBoxOfficeParams, GetPartnerEventBoxOfficeResponse, PutPartnerEventBoxOfficeBody, PutPartnerEventBoxOfficeParams, PutPartnerEventBoxOfficeResponse } from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, RequestValidationError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { BoxOffice } from '../application/box-office.js';
import { answered } from './problem.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Controller('v1/partner/events/:eventId/box-office')
export class PartnerBoxOfficeController {
  constructor(private readonly office: BoxOffice) {}

  @Get()
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventBoxOfficeParams, responses: { 200: GetPartnerEventBoxOfficeResponse } })
  async view(@ContractParams(GetPartnerEventBoxOfficeParams) p: z.output<typeof GetPartnerEventBoxOfficeParams>, @CurrentPrincipal() me: Principal) {
    return answered(this.office.partnerView(eventIdOf(p.eventId), tenantOf(me)));
  }

  @Put()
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

function eventIdOf(raw: string): string {
  if (!UUID.test(raw)) throw new RequestValidationError('회차 ID가 올바르지 않습니다');
  return raw;
}

function tenantOf(me: Principal): string {
  if (!me.tenantId) throw new ForbiddenException();
  return me.tenantId;
}
