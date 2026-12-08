// 받는 층: 결정 기록 목록·작성·한 건·고치기(openapi /v1/ops/decisions*, docs/features/analytics.md §10.3).
// 읽기는 viewer 이상, 작성·고치기는 commander만(x-peaket-roles). 작성은 Idempotency-Key를 받고 201·Location·ETag("1")로 답한다.
// 한 건·고치기 응답은 강한 ETag(판)를 싣고, 고치기는 If-Match를 필수로 받는다(guidelines §12). 응답은 Cache-Control: no-store다.
import { Controller, Get, Header, Headers, HttpCode, Patch, Post, Res } from '@nestjs/common';
import {
  CreateOpsDecisionBody,
  CreateOpsDecisionHeader,
  CreateOpsDecisionResponse,
  GetOpsDecisionParams,
  GetOpsDecisionResponse,
  ListOpsDecisionsQueryParams,
  ListOpsDecisionsResponse,
  UpdateOpsDecisionBody,
  UpdateOpsDecisionParams,
  UpdateOpsDecisionResponse,
} from '@peaket/contracts/openapi/ops';
import {
  ContractBody,
  ContractParams,
  ContractQuery,
  ContractRouteSchema,
  CurrentPrincipal,
  IdempotencyRequest,
  Idempotent,
  type Principal,
  Roles,
} from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DecisionRecords } from '../application/decision-records.js';
import { decisionView, etagOf } from '../domain/decision.js';

const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? 'commander' });
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

@Controller('v1/ops/decisions')
export class OpsDecisionsController {
  constructor(private readonly decisions: DecisionRecords) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsDecisionsQueryParams, responses: { 200: ListOpsDecisionsResponse } })
  async list(@ContractQuery(ListOpsDecisionsQueryParams) query: z.output<typeof ListOpsDecisionsQueryParams>) {
    const page = await this.decisions.list({
      ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.checkResult !== undefined ? { checkResult: query.checkResult } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
    return { items: page.items.map(decisionView), nextCursor: page.nextCursor };
  }

  // 멱등 기록은 공용 idempotency_record(작업 CREATE_OPS_DECISION)를 결정 행·감사와 같은 트랜잭션에 쓴다
  @Post()
  @HttpCode(201)
  @Roles(['commander'])
  @Idempotent({ operation: 'CREATE_OPS_DECISION' })
  @ContractRouteSchema({ headers: CreateOpsDecisionHeader, body: CreateOpsDecisionBody, responses: { 201: CreateOpsDecisionResponse } })
  async create(
    @ContractBody(CreateOpsDecisionBody) body: z.output<typeof CreateOpsDecisionBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const record = await this.decisions.create(body, actorOf(me), idem);
    void reply.header('cache-control', 'no-store').header('location', `/v1/ops/decisions/${record.decisionId}`).header('etag', etagOf(record.version));
    return decisionView(record);
  }

  @Get(':decisionId')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsDecisionParams, responses: { 200: GetOpsDecisionResponse } })
  async one(@ContractParams(GetOpsDecisionParams) params: { decisionId: string }, @Res({ passthrough: true }) reply: FastifyReply) {
    const record = await this.decisions.get(params.decisionId);
    void reply.header('etag', etagOf(record.version));
    return decisionView(record);
  }

  @Patch(':decisionId')
  @Roles(['commander'])
  @ContractRouteSchema({ params: UpdateOpsDecisionParams, body: UpdateOpsDecisionBody, responses: { 200: UpdateOpsDecisionResponse } })
  async update(
    @ContractParams(UpdateOpsDecisionParams) params: { decisionId: string },
    @ContractBody(UpdateOpsDecisionBody) body: z.output<typeof UpdateOpsDecisionBody>,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const record = await this.decisions.update(params.decisionId, body, one(headers['if-match']), actorOf(me));
    void reply.header('cache-control', 'no-store').header('etag', etagOf(record.version));
    return decisionView(record);
  }
}
