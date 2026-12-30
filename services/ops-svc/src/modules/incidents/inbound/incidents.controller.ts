// 받는 층: 인시던트 목록·선언·포스트모템 초안(openapi /v1/ops/incidents*, POL-022, C-T34, ADR-0704).
// 읽기는 viewer 이상, 선언은 commander만이다. 초안은 서버가 정한 이름의 첨부로 준다.
import { Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import { CreateOpsIncidentBody, CreateOpsIncidentHeader, CreateOpsIncidentResponse, GetOpsIncidentPostmortemParams, ListOpsIncidentsQueryParams, ListOpsIncidentsResponse } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Incidents } from '../application/incidents.js';

/** 계약은 text/markdown 글 하나다. 계약 생성기는 JSON 응답의 스키마만 만든다 */
const PostmortemMarkdown = z.string();

@Controller('v1/ops/incidents')
export class IncidentsController {
  constructor(private readonly incidents: Incidents) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsIncidentsQueryParams, responses: { 200: ListOpsIncidentsResponse } })
  async list(@ContractQuery(ListOpsIncidentsQueryParams) query: z.output<typeof ListOpsIncidentsQueryParams>) {
    return { items: await this.incidents.list(query.eventId) };
  }

  @Post()
  @HttpCode(201)
  @Roles(['commander'])
  @Idempotent({ operation: 'CREATE_OPS_INCIDENT' })
  @ContractRouteSchema({ headers: CreateOpsIncidentHeader, body: CreateOpsIncidentBody, responses: { 201: CreateOpsIncidentResponse } })
  async declare(
    @ContractBody(CreateOpsIncidentBody) body: z.output<typeof CreateOpsIncidentBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const declared = await this.incidents.declare(
      {
        summary: body.summary,
        isReportedFromOutside: body.isReportedFromOutside === true,
        ...(body.commandId !== undefined ? { commandId: body.commandId } : {}),
        ...(body.eventId !== undefined ? { eventId: body.eventId } : {}),
        ...(body.noticedAt !== undefined ? { noticedAtMs: Date.parse(body.noticedAt) } : {}),
      },
      me.accountId,
      idem,
    );
    void reply.header('cache-control', 'no-store').header('location', `/v1/ops/incidents/${declared.incidentId}/postmortem`);
    return declared;
  }

  @Get(':incidentId/postmortem')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsIncidentPostmortemParams, responses: { 200: PostmortemMarkdown } })
  async postmortem(@ContractParams(GetOpsIncidentPostmortemParams) params: { incidentId: string }, @Res({ passthrough: true }) reply: FastifyReply) {
    const draft = await this.incidents.draft(params.incidentId);
    void reply.type('text/markdown; charset=utf-8').header('content-disposition', `attachment; filename="postmortem-${params.incidentId}.md"`);
    return draft;
  }
}
