// 받는 층: 날짜별 판매표(openapi getPartnerEventDailySales, GET /v1/partner/events/{eventId}/daily-sales, FR-026, SCR-026, ADR-0720).
// 테넌트는 세션의 값만 쓴다. 남의 회차와 없는 회차는 같은 404다. 산 사람의 정보는 읽지도 싣지도 않는다.
import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { GetPartnerEventDailySalesParams, GetPartnerEventDailySalesQueryParams, GetPartnerEventDailySalesResponse } from '@peaket/contracts/openapi/partner';
import { ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, RequestValidationError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { DailySales, type DailySalesView, type SalesPeriod } from '../application/daily-sales.js';
import { DailySalesProblem, type DailySalesProblemType } from '../domain/problems.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PROBLEMS: Readonly<Record<DailySalesProblemType, { status: number; title: string }>> = {
  'not-found': { status: 404, title: '찾을 수 없습니다' },
  'dependency-unavailable': { status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' },
};

@Controller('v1/partner/events/:eventId')
export class PartnerDailySalesController {
  constructor(private readonly sales: DailySales) {}

  @Get('daily-sales')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventDailySalesParams, query: GetPartnerEventDailySalesQueryParams, responses: { 200: GetPartnerEventDailySalesResponse } })
  async view(
    @ContractParams(GetPartnerEventDailySalesParams) { eventId }: z.output<typeof GetPartnerEventDailySalesParams>,
    @ContractQuery(GetPartnerEventDailySalesQueryParams) query: z.output<typeof GetPartnerEventDailySalesQueryParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    if (!UUID.test(eventId)) throw new RequestValidationError('회차 ID가 올바르지 않습니다');
    if (!me.tenantId) throw new ForbiddenException();
    try {
      return viewOf(await this.sales.view({ eventId, tenantId: me.tenantId, ...periodOf(query) }));
    } catch (err) {
      if (err instanceof DailySalesProblem) throw new ProblemError({ type: err.type, ...PROBLEMS[err.type] });
      throw err;
    }
  }
}

function periodOf({ from, to }: z.output<typeof GetPartnerEventDailySalesQueryParams>): SalesPeriod {
  if (from !== undefined && to !== undefined && from > to) throw new RequestValidationError('마지막 날이 첫날보다 이릅니다');
  return { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
}

const viewOf = ({ asOfMs, ...view }: DailySalesView) => ({ ...view, asOf: new Date(asOfMs).toISOString() });
