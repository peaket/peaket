// 받는 층: 파트너 공연 결과·겹쳐 볼 회차의 판매 속도·권고에 답하기(openapi getPartnerEventReport·getPartnerEventSalesPace·putPartnerRecommendationResponse,
// FR-068·POL-040, ADR-0705, SCR-027 '공연 결과'). 읽기는 파트너 두 역할, 답은 파트너 관리자만이고 Cache-Control: no-store다.
// 소속은 세션 테넌트와 core 판매 설정의 promoterId로만 본다(유스케이스).
import { Controller, Get, Header, Put } from '@nestjs/common';
import {
  GetPartnerEventReportParams,
  GetPartnerEventReportResponse,
  GetPartnerEventSalesPaceParams,
  GetPartnerEventSalesPaceResponse,
  PutPartnerRecommendationResponseBody,
  PutPartnerRecommendationResponseParams,
  PutPartnerRecommendationResponseResponse,
} from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { z } from 'zod';
import { AnswerRecommendation } from '../application/answer-recommendation.js';
import { GetPartnerSalesReport } from '../application/get-partner-sales-report.js';
import { rejectPartnerReport } from './partner-report-problem.js';

function tenantOf(me: Principal): string {
  if (!me.tenantId) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다', retryAfterSeconds: 60 });
  return me.tenantId;
}

@Controller('v1/partner/events')
export class PartnerSalesReportController {
  constructor(
    private readonly report: GetPartnerSalesReport,
    private readonly answers: AnswerRecommendation,
  ) {}

  @Get(':eventId/report')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventReportParams, responses: { 200: GetPartnerEventReportResponse } })
  async get(@ContractParams(GetPartnerEventReportParams) params: z.output<typeof GetPartnerEventReportParams>, @CurrentPrincipal() me: Principal) {
    return this.report.run(params.eventId, tenantOf(me)).catch(rejectPartnerReport);
  }

  @Get(':eventId/report-pace')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: GetPartnerEventSalesPaceParams, responses: { 200: GetPartnerEventSalesPaceResponse } })
  async pace(@ContractParams(GetPartnerEventSalesPaceParams) params: z.output<typeof GetPartnerEventSalesPaceParams>, @CurrentPrincipal() me: Principal) {
    return this.report.pace(params.eventId, tenantOf(me)).catch(rejectPartnerReport);
  }

  @Put(':eventId/recommendations/:recommendationId')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin'])
  @ContractRouteSchema({ params: PutPartnerRecommendationResponseParams, body: PutPartnerRecommendationResponseBody, responses: { 200: PutPartnerRecommendationResponseResponse } })
  async answer(
    @ContractParams(PutPartnerRecommendationResponseParams) params: z.output<typeof PutPartnerRecommendationResponseParams>,
    @ContractBody(PutPartnerRecommendationResponseBody) body: z.output<typeof PutPartnerRecommendationResponseBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.answers.run({ ...params, response: body.response }, { tenantId: tenantOf(me), accountId: me.accountId, role: me.role ?? 'partner_admin' }).catch(rejectPartnerReport);
  }
}
