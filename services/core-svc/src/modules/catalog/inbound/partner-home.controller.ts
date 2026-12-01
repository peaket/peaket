// 받는 층: F-07-12 파트너 홈·공연 목록·개요·판매자 정보 읽기(SCR-062·063, HOT-260)와
// F-07-3 판매자 정보 변경 요청(SCR-020, openapi createPartnerSellerProfileChangeRequest)을 구현한다.
// partner_admin·partner_member만 읽고, 변경 요청은 partner_admin만 낸다. 테넌트는 identity가 준 값만 쓴다(authz-matrix §3.3).
// 응답은 성공·오류 모두 no-store다.
import { Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  CreatePartnerSellerProfileChangeRequestBody,
  CreatePartnerSellerProfileChangeRequestResponse,
  GetPartnerProductionResponse,
  GetPartnerSellerProfileResponse,
  GetPartnerTodoSummaryResponse,
  ListPartnerProductionsQueryParams,
  ListPartnerProductionsResponse,
} from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, Idempotent, IdempotencyRequest, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { notFound } from '../application/problems.js';
import { PartnerHomeRead, type PartnerProductionDetail, type PartnerProductionPage, type PartnerSellerProfile, type PartnerTodoSummary } from '../application/partner-home.js';
import type { SellerChangeState } from '../domain/seller-profile.js';
import { tenantOf } from './partner-production.controller.js';

/** 계약의 공연 ID 경로 칸(문자열). 모양이 틀린 ID도 저장소가 없는 공연으로 답한다(같은 404). */
export const PartnerHomeParams = z.object({ productionId: z.string() }).strict();

@Controller('v1/partner')
export class PartnerHomeController {
  constructor(private readonly read: PartnerHomeRead) {}

  @Get('productions')
  @ContractRouteSchema({ responses: { 200: ListPartnerProductionsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @Header('Cache-Control', 'no-store')
  async list(
    @ContractQuery(ListPartnerProductionsQueryParams.strict()) query: z.output<typeof ListPartnerProductionsQueryParams>,
    @CurrentPrincipal() me: Principal,
  ): Promise<PartnerProductionPage> {
    return this.read.list(tenantOf(me), {
      limit: query.limit ?? 20,
      ...(query.saleReview !== undefined ? { saleReview: query.saleReview } : {}),
      ...(query.hasApprovalHistory !== undefined ? { hasApprovalHistory: query.hasApprovalHistory } : {}),
      ...(query.saleStatus !== undefined ? { saleStatus: query.saleStatus } : {}),
      ...(query.from !== undefined ? { from: query.from } : {}),
      ...(query.to !== undefined ? { to: query.to } : {}),
      ...(query.q !== undefined ? { q: query.q } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    });
  }

  @Get('todo-summary')
  @ContractRouteSchema({ responses: { 200: GetPartnerTodoSummaryResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @Header('Cache-Control', 'no-store')
  todo(@CurrentPrincipal() me: Principal): Promise<PartnerTodoSummary> {
    return this.read.todo(tenantOf(me));
  }

  @Get('productions/:productionId')
  @ContractRouteSchema({ responses: { 200: GetPartnerProductionResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @Header('Cache-Control', 'no-store')
  async detail(
    @ContractParams(PartnerHomeParams) params: z.output<typeof PartnerHomeParams>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PartnerProductionDetail> {
    const found = await this.read.detail(params.productionId, tenantOf(me));
    if (!found) throw notFound();
    // 수정(PATCH)의 If-Match가 쓸 강한 ETag. 화면이 GET에서 받아 그대로 되돌려 준다(계약 getPartnerProduction)
    reply.header('ETag', `"${found.version}"`);
    return found;
  }

  @Get('seller-profile')
  @ContractRouteSchema({ responses: { 200: GetPartnerSellerProfileResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @Header('Cache-Control', 'no-store')
  async seller(@CurrentPrincipal() me: Principal): Promise<PartnerSellerProfile> {
    const found = await this.read.seller(tenantOf(me));
    if (!found) throw notFound();
    return found;
  }

  /**
   * 계약 createPartnerSellerProfileChangeRequest: 파트너 관리자만, 검토 중 요청이 있으면 409, 상호·대표자 변경은 재확인 대상이다.
   * 같은 Idempotency-Key·같은 본문은 처음 접수 결과(202)를 그대로 돌려준다(guidelines §4).
   */
  @Post('seller-profile/change-requests')
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: CreatePartnerSellerProfileChangeRequestResponse } })
  @Roles(['partner_admin'])
  @Idempotent({ operation: 'CREATE_PARTNER_SELLER_PROFILE_CHANGE' })
  @Header('Cache-Control', 'no-store')
  async requestSellerChange(
    @ContractBody(CreatePartnerSellerProfileChangeRequestBody) body: z.output<typeof CreatePartnerSellerProfileChangeRequestBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() once: IdempotencyRequest,
  ): Promise<SellerChangeState> {
    return this.read.requestSellerChange(
      tenantOf(me),
      me.accountId,
      {
        changes: body.changes.map((c) => ({ field: c.field, newValue: c.newValue })),
        ...(body.evidenceRef !== undefined ? { evidenceRef: body.evidenceRef } : {}),
      },
      once,
    );
  }
}
