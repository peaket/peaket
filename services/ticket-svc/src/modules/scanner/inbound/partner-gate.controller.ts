// 받는 층: 파트너 현장 운영 조회(openapi getPartnerEventGateStatus·listPartnerEventFlags, SCR-037, FR-066·FR-067).
// 테넌트는 세션의 tenantId만 쓰고(ADR-0172), 회차 소유는 core 판매 설정의 promoterId로 확인한다. 다른 파트너 회차는 404다.
// 응답에 개인정보·원문 IP를 싣지 않는다(openapi GateStatus '개인정보 없음').
import { Controller, ForbiddenException, Get, Res } from '@nestjs/common';
import {
  GetPartnerEventGateStatusParams,
  GetPartnerEventGateStatusResponse,
  ListPartnerEventFlagsParams,
  ListPartnerEventFlagsQueryParams,
  ListPartnerEventFlagsResponse,
} from '@peaket/contracts/openapi/partner';
import { ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, ProblemError, RequestValidationError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { PartnerGate } from '../application/partner-gate.js';
import { ScannerGateInputError } from '../domain/scanner-gate.js';
import { PartnerGateNotFound, type PartnerGateFlagPage } from '../domain/partner-gate.js';
import { ScannerShiftInputError } from '../domain/scanner-shift.js';

function reject(e: unknown): never {
  if (e instanceof PartnerGateNotFound) throw new ProblemError({ type: 'not-found', detail: '없는 회차이거나 이 파트너의 회차가 아닙니다' });
  if (e instanceof ScannerShiftInputError) throw new RequestValidationError('회차 ID가 올바르지 않습니다', [{ parameter: 'eventId', code: 'format' }]);
  if (e instanceof ScannerGateInputError) throw new RequestValidationError('목록 조건이 올바르지 않습니다');
  throw e;
}

@Controller('v1/partner/events')
export class PartnerGateController {
  constructor(private readonly gate: PartnerGate) {}

  @Get(':eventId/gate-status')
  @ContractRouteSchema({ params: GetPartnerEventGateStatusParams, responses: { 200: GetPartnerEventGateStatusResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async status(
    @ContractParams(GetPartnerEventGateStatusParams) params: z.output<typeof GetPartnerEventGateStatusParams>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.output<typeof GetPartnerEventGateStatusResponse>> {
    void reply.header('cache-control', 'no-store');
    if (!me.tenantId) throw new ForbiddenException();
    try {
      return await this.gate.status({ eventIdRaw: params.eventId, tenantId: me.tenantId });
    } catch (e) {
      reject(e);
    }
  }

  @Get(':eventId/flags')
  @ContractRouteSchema({ params: ListPartnerEventFlagsParams, query: ListPartnerEventFlagsQueryParams, responses: { 200: ListPartnerEventFlagsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async flags(
    @ContractParams(ListPartnerEventFlagsParams) params: z.output<typeof ListPartnerEventFlagsParams>,
    @ContractQuery(ListPartnerEventFlagsQueryParams) query: z.output<typeof ListPartnerEventFlagsQueryParams>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PartnerGateFlagPage> {
    void reply.header('cache-control', 'no-store');
    if (!me.tenantId) throw new ForbiddenException();
    try {
      return await this.gate.flags({ eventIdRaw: params.eventId, tenantId: me.tenantId, cursor: query.cursor, limit: query.limit });
    } catch (e) {
      reject(e);
    }
  }
}
