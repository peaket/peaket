// 받는 층: 파트너 부정 예매 조치 집계(GET /v1/partner/events/{eventId}/fraud-report, openapi getPartnerEventFraudReport,
// FR-074·POL-046 ⑧, SCR-027 '부정 예매 조치'). gw-partner가 이 경로를 ops-svc로 보낸다(실시간 판매 현황과 같은 길).
// 파트너 두 역할만 부르고 Cache-Control: no-store다. 온세일 윈도우 전이면 404 fraud-report-not-ready다.
import { Controller, Get, Header } from '@nestjs/common';
import { GetPartnerEventFraudReportParams, GetPartnerEventFraudReportResponse } from '@peaket/contracts/openapi/partner';
import { ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { z } from 'zod';
import { GetPartnerFraudReport } from '../application/get-partner-fraud-report.js';
import { rejectPartnerReport } from './partner-report-problem.js';

@Controller('v1/partner/events')
export class PartnerFraudReportController {
  constructor(private readonly report: GetPartnerFraudReport) {}

  @Get(':eventId/fraud-report')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventFraudReportParams, responses: { 200: GetPartnerEventFraudReportResponse } })
  async get(@ContractParams(GetPartnerEventFraudReportParams) params: z.output<typeof GetPartnerEventFraudReportParams>, @CurrentPrincipal() me: Principal) {
    if (!me.tenantId) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다', retryAfterSeconds: 60 });
    try {
      return await this.report.run(params.eventId, me.tenantId);
    } catch (e) {
      rejectPartnerReport(e);
    }
  }
}
