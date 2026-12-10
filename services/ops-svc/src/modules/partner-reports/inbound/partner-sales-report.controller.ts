// 받는 층: 파트너 판매 요약(GET /v1/partner/events/{eventId}/report, openapi getPartnerEventReport, FR-068·POL-040, SCR-027 '판매 요약').
// gw-partner가 이 경로를 ops-svc로 보낸다. 파트너 두 역할만 부르고 Cache-Control: no-store다.
// 소속은 세션 테넌트와 core 판매 설정의 promoterId로만 본다(유스케이스). R3 전이면 404, 다른 파트너 회차는 403이다.
import { Controller, Get, Header } from '@nestjs/common';
import { GetPartnerEventReportParams, GetPartnerEventReportResponse } from '@peaket/contracts/openapi/partner';
import { ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { z } from 'zod';
import { GetPartnerSalesReport } from '../application/get-partner-sales-report.js';
import { rejectPartnerReport } from './partner-report-problem.js';

@Controller('v1/partner/events')
export class PartnerSalesReportController {
  constructor(private readonly report: GetPartnerSalesReport) {}

  @Get(':eventId/report')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventReportParams, responses: { 200: GetPartnerEventReportResponse } })
  async get(@ContractParams(GetPartnerEventReportParams) params: z.output<typeof GetPartnerEventReportParams>, @CurrentPrincipal() me: Principal) {
    if (!me.tenantId) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다', retryAfterSeconds: 60 });
    try {
      return await this.report.run(params.eventId, me.tenantId);
    } catch (e) {
      rejectPartnerReport(e);
    }
  }
}
