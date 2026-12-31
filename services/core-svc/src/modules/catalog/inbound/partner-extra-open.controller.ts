// 받는 층: 파트너의 추가 오픈 보기·등록·취소(openapi /v1/partner/events/{eventId}/extra-opens·extra-open-cancellations, SCR-075, ADR-0707).
// 바꾸는 일은 파트너 관리자만 한다. 같은 요청을 다시 보내도 한 번만 적히므로 멱등 키를 받지 않는다.
import { Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { CreatePartnerEventExtraOpenBody, CreatePartnerEventExtraOpenCancellationResponse, CreatePartnerEventExtraOpenResponse, ListPartnerEventExtraOpensResponse } from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { ExtraOpens } from '../application/extra-opens.js';
import { admissionHoldFrom, type ExtraOpenRow } from '../domain/extra-open.js';
import { EventParams } from './event-summary.controller.js';
import { tenantOf } from './partner-production.controller.js';

/** 누가 했는지는 싣지 않는다. 취소한 쪽과 PEAKET이 적은 까닭만 준다 */
export const extraOpenView = ({ opensAt, cancelled }: ExtraOpenRow) => ({
  opensAt: opensAt.toISOString(),
  admissionHoldFrom: admissionHoldFrom(opensAt).toISOString(),
  status: cancelled ? 'CANCELLED' : 'SCHEDULED',
  ...(cancelled ? { cancelledBy: cancelled.side } : {}),
  ...(cancelled?.reason ? { cancelReason: cancelled.reason } : {}),
});

@Controller('v1/partner/events')
export class PartnerExtraOpenController {
  constructor(private readonly extraOpens: ExtraOpens) {}

  @Get(':eventId/extra-opens')
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ params: EventParams, responses: { 200: ListPartnerEventExtraOpensResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async list(@ContractParams(EventParams) { eventId }: z.output<typeof EventParams>, @CurrentPrincipal() me: Principal) {
    return { items: (await this.extraOpens.list(eventId.toLowerCase(), tenantOf(me))).map(extraOpenView) };
  }

  @Post(':eventId/extra-opens')
  @HttpCode(200)
  @ContractRouteSchema({ params: EventParams, body: CreatePartnerEventExtraOpenBody, responses: { 200: CreatePartnerEventExtraOpenResponse } })
  @Roles(['partner_admin'])
  async schedule(@ContractParams(EventParams) { eventId }: z.output<typeof EventParams>, @ContractBody(CreatePartnerEventExtraOpenBody) body: z.output<typeof CreatePartnerEventExtraOpenBody>, @CurrentPrincipal() me: Principal) {
    return extraOpenView(await this.extraOpens.schedule({ eventId: eventId.toLowerCase(), who: { tenantId: tenantOf(me), accountId: me.accountId }, opensAt: new Date(body.opensAt) }));
  }

  @Post(':eventId/extra-open-cancellations')
  @HttpCode(200)
  @ContractRouteSchema({ params: EventParams, responses: { 200: CreatePartnerEventExtraOpenCancellationResponse } })
  @Roles(['partner_admin'])
  async cancel(@ContractParams(EventParams) { eventId }: z.output<typeof EventParams>, @CurrentPrincipal() me: Principal) {
    return extraOpenView(await this.extraOpens.cancel({ eventId: eventId.toLowerCase(), who: { tenantId: tenantOf(me), accountId: me.accountId } }));
  }
}
