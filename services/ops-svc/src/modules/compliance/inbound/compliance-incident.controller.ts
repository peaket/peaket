// 받는 층: 보안 사고(F-07-11, FR-063, openapi /v1/ops/compliance/incidents*).
// 목록·상세는 viewer·CS까지 SUMMARY, operator·commander는 FULL이다. 등록·신고 기록은 operator 이상,
// 해당 판단은 commander만, 종결은 operator·commander가 한다. 목록·상세는 private, no-store다.
import { Body, Controller, Get, Header, Headers, HttpCode, Post, Res } from '@nestjs/common';
import {
  CreateOpsComplianceIncidentBody,
  CreateOpsComplianceIncidentDeterminationBody,
  CreateOpsComplianceIncidentFilingBody,
  GetOpsComplianceIncidentResponse,
  ListOpsComplianceIncidentsQueryParams,
  ListOpsComplianceIncidentsResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, parseIdempotencyKey, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Incidents } from '../application/incidents.js';

/** 경로 ID는 UUID 형식까지 여기서 막지 않는다. 없는 ID는 404로 답한다(계약의 404) */
const IncidentIdParams = z.object({ incidentId: z.string() }).strict();
const IncidentCreateView = z.object({ incidentId: z.uuid() }).strict();
const IncidentDecisionView = z.object({ incidentId: z.uuid(), decidedAt: z.iso.datetime({ offset: true }) }).strict();
const IncidentClosureView = z.object({ incidentId: z.uuid(), closedAt: z.iso.datetime({ offset: true }) }).strict();
const FilingRecorded = z.object({}).strict();

const keyOf = (raw: string | undefined): string => {
  const key = parseIdempotencyKey(raw);
  if (!key) throw new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
  return key;
};
const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? '' });

@Controller('v1/ops/compliance/incidents')
export class ComplianceIncidentController {
  constructor(private readonly incidents: Incidents) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: ListOpsComplianceIncidentsResponse } })
  async list(@ContractQuery(ListOpsComplianceIncidentsQueryParams) q: z.output<typeof ListOpsComplianceIncidentsQueryParams>, @CurrentPrincipal() me: Principal) {
    return this.incidents.list(
      {
        ...(q.status && q.status.length > 0 ? { statuses: q.status } : {}),
        sort: q.sort,
        ...(q.cursor ? { cursor: q.cursor } : {}),
        limit: q.limit ?? 50,
      },
      me.role ?? '',
    );
  }

  @Post()
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ body: CreateOpsComplianceIncidentBody, responses: { 201: IncidentCreateView } })
  async create(
    @ContractBody(CreateOpsComplianceIncidentBody) body: z.output<typeof CreateOpsComplianceIncidentBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.incidents.create(body, actorOf(me), keyOf(rawKey));
    void reply.header('location', `/v1/ops/compliance/incidents/${out.incidentId}`);
    return { incidentId: out.incidentId };
  }

  @Get(':incidentId')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: IncidentIdParams, responses: { 200: GetOpsComplianceIncidentResponse } })
  async detail(@ContractParams(IncidentIdParams) params: z.output<typeof IncidentIdParams>, @CurrentPrincipal() me: Principal) {
    return this.incidents.detail(params.incidentId, actorOf(me));
  }

  @Post(':incidentId/filings')
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: IncidentIdParams, body: CreateOpsComplianceIncidentFilingBody, responses: { 201: FilingRecorded } })
  async file(
    @ContractParams(IncidentIdParams) params: z.output<typeof IncidentIdParams>,
    @ContractBody(CreateOpsComplianceIncidentFilingBody) body: z.output<typeof CreateOpsComplianceIncidentFilingBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') rawKey: string | undefined,
  ) {
    await this.incidents.file(params.incidentId, body, actorOf(me), keyOf(rawKey));
    return {};
  }

  @Post(':incidentId/determination')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: IncidentIdParams, body: CreateOpsComplianceIncidentDeterminationBody, responses: { 200: IncidentDecisionView } })
  async determine(
    @ContractParams(IncidentIdParams) params: z.output<typeof IncidentIdParams>,
    @ContractBody(CreateOpsComplianceIncidentDeterminationBody) body: z.output<typeof CreateOpsComplianceIncidentDeterminationBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') rawKey: string | undefined,
  ) {
    return this.incidents.determine(params.incidentId, body, actorOf(me), keyOf(rawKey));
  }

  @Post(':incidentId/closure')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: IncidentIdParams, responses: { 200: IncidentClosureView } })
  async close(
    @ContractParams(IncidentIdParams) params: z.output<typeof IncidentIdParams>,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') rawKey: string | undefined,
  ) {
    return this.incidents.close(params.incidentId, actorOf(me), keyOf(rawKey));
  }
}

