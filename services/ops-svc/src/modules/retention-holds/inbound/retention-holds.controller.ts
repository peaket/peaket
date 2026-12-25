// 받는 층: 보전 표시(openapi /v1/ops/retention-holds*, ADR-0586). 역할은 공용 RolesGuard가, 풀기의 다른 사람 확인은 유스케이스가 본다.
import { Controller, Get, Header, Headers, HttpCode, Post, Req } from '@nestjs/common';
import {
  CreateOpsRetentionHoldBody,
  CreateOpsRetentionHoldReleaseConfirmationParams,
  CreateOpsRetentionHoldReleaseConfirmationResponse,
  CreateOpsRetentionHoldReleaseRequestBody,
  CreateOpsRetentionHoldReleaseRequestParams,
  CreateOpsRetentionHoldReleaseRequestResponse,
  CreateOpsRetentionHoldResponse,
  ListOpsRetentionHoldsQueryParams,
  ListOpsRetentionHoldsResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, idempotencyKeyInvalid, parseIdempotencyKey, Roles, type Principal } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { clientIpOf } from '../../fan-lookup/index.js';
import { RetentionHolds, type RetentionHoldActor } from '../application/retention-holds.js';

const actorOf = (me: Principal, request: FastifyRequest): RetentionHoldActor => ({ accountId: me.accountId, role: me.role ?? 'viewer', sourceIp: clientIpOf(request) });

@Controller('v1/ops/retention-holds')
export class RetentionHoldsController {
  constructor(private readonly holds: RetentionHolds) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: ListOpsRetentionHoldsResponse } })
  async list(@ContractQuery(ListOpsRetentionHoldsQueryParams) q: z.output<typeof ListOpsRetentionHoldsQueryParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    return this.holds.list(
      {
        ...(q.status ? { statuses: q.status } : {}),
        ...(q.targetKind ? { targetKind: q.targetKind } : {}),
        ...(q.targetId ? { targetId: q.targetId } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
        limit: q.limit ?? 50,
      },
      actorOf(me, request),
    );
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ body: CreateOpsRetentionHoldBody, responses: { 201: CreateOpsRetentionHoldResponse } })
  async create(@ContractBody(CreateOpsRetentionHoldBody) body: z.output<typeof CreateOpsRetentionHoldBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    const raw = request.headers['idempotency-key'];
    const key = parseIdempotencyKey(typeof raw === 'string' ? raw : undefined);
    if (!key) throw idempotencyKeyInvalid();
    return this.holds.create(body, actorOf(me, request), key);
  }

  @Post(':holdId/release-requests')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: CreateOpsRetentionHoldReleaseRequestParams, body: CreateOpsRetentionHoldReleaseRequestBody, responses: { 200: CreateOpsRetentionHoldReleaseRequestResponse } })
  async requestRelease(
    @ContractParams(CreateOpsRetentionHoldReleaseRequestParams) params: { holdId: string },
    @ContractBody(CreateOpsRetentionHoldReleaseRequestBody) body: { note: string },
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    return this.holds.requestRelease(params.holdId, body.note, actorOf(me, request));
  }

  @Post(':holdId/release-confirmations')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['commander', 'cs_lead'])
  @ContractRouteSchema({ params: CreateOpsRetentionHoldReleaseConfirmationParams, responses: { 200: CreateOpsRetentionHoldReleaseConfirmationResponse } })
  async confirmRelease(
    @ContractParams(CreateOpsRetentionHoldReleaseConfirmationParams) params: { holdId: string },
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    return this.holds.confirmRelease(params.holdId, { ...actorOf(me, request), sessionId: me.sessionId }, reauthToken);
  }
}
