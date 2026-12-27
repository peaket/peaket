// F-04-12 조사 API(openapi 태그 investigations). 모든 경로는 요청마다 FRAUD_INVESTIGATOR 지정을 확인하고,
// 성공·거절을 접속기록에 남긴다. 응답은 Cache-Control: no-store다.
import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import {
  CreateOpsFraudCaseActionRequestBody,
  CreateOpsFraudCaseActionRequestParams,
  CreateOpsFraudCaseActionRequestResponse,
  CreateOpsFraudCaseClearanceBody,
  CreateOpsFraudCaseClearanceParams,
  CreateOpsFraudCaseClearanceResponse,
  CreateOpsEventFraudClusterRunParams,
  CreateOpsEventFraudClusterRunResponse,
  CreateOpsFraudCaseAppealRequestBody,
  CreateOpsFraudCaseAppealRequestParams,
  CreateOpsFraudCaseAppealRequestResponse,
  CreateOpsFraudCaseBody,
  CreateOpsFraudCaseIpRevealBody,
  CreateOpsFraudCaseIpRevealParams,
  CreateOpsFraudCaseIpRevealResponse,
  GetOpsEventFraudOverviewParams,
  GetOpsEventFraudOverviewResponse,
  GetOpsFraudCaseGraphParams,
  GetOpsFraudCaseGraphResponse,
  GetOpsFraudCaseParams,
  GetOpsFraudCaseReplayExportParams,
  GetOpsFraudCaseReplayExportQueryParams,
  GetOpsFraudCaseReplayExportResponse,
  GetOpsFraudCaseResponse,
  GetOpsFraudClusterParams,
  GetOpsFraudClusterResponse,
  ListOpsFraudCasesResponse,
  ListOpsFraudCaseAppealsParams,
  ListOpsFraudCaseAppealsResponse,
  ListOpsFraudClustersResponse,
  UpdateOpsFraudCaseBody,
  UpdateOpsFraudCaseParams,
  UpdateOpsFraudCaseResponse,
} from '@peaket/contracts/openapi/investigations';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, ProblemError, RequestValidationError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { OPS_ROLES, type AdminRole } from '../../admin-accounts/index.js';
import { etag, Investigations, type FraudActor } from '../application/investigations.js';
import { bareProblem } from '../application/bare-problem.js';
import { InvestigatorRoleGuard } from './investigator-role.guard.js';

const actorOf = (me: Principal): FraudActor => ({ accountId: me.accountId, role: me.role ?? 'viewer' });

const reject = (e: unknown): never => {
  if (e instanceof ProblemError) throw e;
  if (e && typeof e === 'object' && 'type' in e && 'status' in e) {
    const p = e as { type: string; status: number; message?: string };
    throw bareProblem(p.type, p.status, p.message ?? p.type);
  }
  throw e;
};

const ActionBody = CreateOpsFraudCaseActionRequestBody;
const ClearanceBody = CreateOpsFraudCaseClearanceBody;
/** 조사 원천 리플레이 파일의 미디어 형식(openapi 200 content). Content-Disposition은 붙이지 않는다. */
const REPLAY_MEDIA_TYPE = 'application/vnd.apache.arrow.file';

const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined);
/** 목록 질의를 계약(openapi listOpsFraudClusters·listOpsFraudCases)대로 본다. 틀린 값이 DB까지 가면 500이나 조용한 빈 목록이 된다 */
const uuidParam = (raw: string | string[] | undefined, name: string): string | undefined => {
  const v = one(raw);
  if (v !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new RequestValidationError(`${name}가 ID 모양이 아닙니다`);
  return v;
};
const limitParam = (raw: string | string[] | undefined): number => {
  const v = one(raw);
  if (v === undefined) return 50;
  if (!/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > 100) throw new RequestValidationError('limit은 1부터 100까지입니다');
  return Number(v);
};
const CASE_STATUSES: readonly string[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'CLEARED', 'OBJECTED', 'REVERSED'];
const CLUSTER_SORTS = ['SCORE_DESC', 'PURCHASE_RATIO_DESC', 'LATEST'] as const;
const listOf = (v: string | string[] | undefined): string[] | undefined => {
  if (v === undefined) return undefined;
  return (Array.isArray(v) ? v : String(v).split(',')).map((s) => s.trim()).filter(Boolean);
};

@Controller('v1/ops')
// 본문은 @ContractBody만 본다. @ContractRouteSchema에 body를 주면 Fastify가 가드보다 먼저 검사해, 권한 없는 사람이 403이 아니라 400을 받고 거절 기록도 남지 않는다
@UseGuards(InvestigatorRoleGuard)
export class InvestigationsController {
  constructor(private readonly investigations: Investigations) {}

  @Get('events/:eventId/fraud-overview')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: GetOpsEventFraudOverviewParams, responses: { 200: GetOpsEventFraudOverviewResponse } })
  async overview(@ContractParams(GetOpsEventFraudOverviewParams) params: { eventId: string }, @CurrentPrincipal() me: Principal) {
    try {
      return await this.investigations.overview(actorOf(me), params.eventId);
    } catch (e) {
      reject(e);
    }
  }

  @Post('events/:eventId/fraud-cluster-runs')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CREATE_FRAUD_CLUSTER_RUN' })
  @ContractRouteSchema({ params: CreateOpsEventFraudClusterRunParams, responses: { 202: CreateOpsEventFraudClusterRunResponse } })
  async rerun(
    @ContractParams(CreateOpsEventFraudClusterRunParams) params: { eventId: string },
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() _idem: IdempotencyRequest,
  ) {
    try {
      return await this.investigations.rerun(actorOf(me), params.eventId);
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-clusters')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ responses: { 200: ListOpsFraudClustersResponse } })
  async listClusters(@Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      const eventId = uuidParam(q.eventId, 'eventId');
      if (!eventId) throw new RequestValidationError('eventId가 필요합니다');
      const sort = (one(q.sort) ?? 'SCORE_DESC') as (typeof CLUSTER_SORTS)[number];
      if (!CLUSTER_SORTS.includes(sort)) throw new RequestValidationError('모르는 정렬입니다');
      return await this.investigations.listClusters(actorOf(me), {
        eventId,
        sort,
        ...(one(q.cursor) ? { cursor: one(q.cursor)! } : {}),
        limit: limitParam(q.limit),
      });
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-clusters/:clusterId')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: GetOpsFraudClusterParams, responses: { 200: GetOpsFraudClusterResponse } })
  async getCluster(@ContractParams(GetOpsFraudClusterParams) params: { clusterId: string }, @CurrentPrincipal() me: Principal) {
    try {
      return await this.investigations.getCluster(actorOf(me), params.clusterId);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fraud-cases')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CREATE_FRAUD_CASE' })
  @ContractRouteSchema({ responses: { 201: GetOpsFraudCaseResponse } })
  async createCase(
    @ContractBody(CreateOpsFraudCaseBody) body: { clusterId: string; reasonCategory?: string },
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const out = await this.investigations.createCase(actorOf(me), body, idem);
      void reply.header('location', out.location);
      return out.view;
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-cases')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ responses: { 200: ListOpsFraudCasesResponse } })
  async listCases(@Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      const status = listOf(q.status);
      if (status?.some((x) => !CASE_STATUSES.includes(x))) throw new RequestValidationError('모르는 사건 상태입니다');
      const eventId = uuidParam(q.eventId, 'eventId');
      return await this.investigations.listCases(actorOf(me), {
        ...(eventId ? { eventId } : {}),
        ...(status ? { status: status as never } : {}),
        ...(one(q.cursor) ? { cursor: one(q.cursor)! } : {}),
        limit: limitParam(q.limit),
      });
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-cases/:caseId')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: GetOpsFraudCaseParams, responses: { 200: GetOpsFraudCaseResponse } })
  async getCase(
    @ContractParams(GetOpsFraudCaseParams) params: { caseId: string },
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const out = await this.investigations.getCase(actorOf(me), params.caseId);
      void reply.header('etag', etag(out.version));
      return out.view;
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-cases/:caseId/appeals')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: ListOpsFraudCaseAppealsParams, responses: { 200: ListOpsFraudCaseAppealsResponse } })
  async caseAppeals(@ContractParams(ListOpsFraudCaseAppealsParams) params: { caseId: string }, @CurrentPrincipal() me: Principal) {
    try {
      return await this.investigations.caseAppeals(actorOf(me), params.caseId);
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-cases/:caseId/replay-export')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({
    params: GetOpsFraudCaseReplayExportParams,
    query: GetOpsFraudCaseReplayExportQueryParams,
    responses: { 200: GetOpsFraudCaseReplayExportResponse },
  })
  async replayExport(
    @ContractParams(GetOpsFraudCaseReplayExportParams) params: { caseId: string },
    @ContractQuery(GetOpsFraudCaseReplayExportQueryParams) query: { fromMs?: number; toMs?: number },
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    try {
      const out = await this.investigations.replayExport(actorOf(me), params.caseId, query, {
        mode: one(headers['sec-fetch-mode']),
        site: one(headers['sec-fetch-site']),
        origin: one(headers.origin),
      });
      void reply.header('Content-Type', REPLAY_MEDIA_TYPE).header('Cache-Control', 'no-store').send(Buffer.from(out.bytes));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fraud-cases/:caseId/graph')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: GetOpsFraudCaseGraphParams, responses: { 200: GetOpsFraudCaseGraphResponse } })
  async graph(@ContractParams(GetOpsFraudCaseGraphParams) params: { caseId: string }, @CurrentPrincipal() me: Principal) {
    try {
      return await this.investigations.graph(actorOf(me), params.caseId);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fraud-cases/:caseId/ip-reveals')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: CreateOpsFraudCaseIpRevealParams, responses: { 200: CreateOpsFraudCaseIpRevealResponse } })
  async ipReveal(
    @ContractParams(CreateOpsFraudCaseIpRevealParams) params: { caseId: string },
    @ContractBody(CreateOpsFraudCaseIpRevealBody) body: { nodeIds: string[]; reason: string },
    @CurrentPrincipal() me: Principal,
  ) {
    try {
      return await this.investigations.ipReveal(actorOf(me), params.caseId, body);
    } catch (e) {
      reject(e);
    }
  }

  @Patch('fraud-cases/:caseId')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: UpdateOpsFraudCaseParams, responses: { 200: z.looseObject({}) } })
  async patchCase(
    @ContractParams(UpdateOpsFraudCaseParams) params: { caseId: string },
    @ContractBody(UpdateOpsFraudCaseBody) body: Parameters<Investigations['patchCase']>[3],
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const out = await this.investigations.patchCase(actorOf(me), params.caseId, one(headers['if-match']), body);
      void reply.header('etag', etag(out.version));
      return out.view;
    } catch (e) {
      reject(e);
    }
  }

  @Post('fraud-cases/:caseId/appeal-requests')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CREATE_FRAUD_APPEAL_REQUEST' })
  @ContractRouteSchema({
    params: CreateOpsFraudCaseAppealRequestParams,
    responses: { 201: CreateOpsFraudCaseAppealRequestResponse },
  })
  async appeal(
    @ContractParams(CreateOpsFraudCaseAppealRequestParams) params: { caseId: string },
    @ContractBody(CreateOpsFraudCaseAppealRequestBody) body: Parameters<Investigations['appeal']>[3],
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
  ) {
    try {
      return await this.investigations.appeal(actorOf(me), params.caseId, idem, body);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fraud-cases/:caseId/action-requests')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CREATE_FRAUD_ACTION_REQUEST' })
  @ContractRouteSchema({ params: CreateOpsFraudCaseActionRequestParams, responses: { 201: CreateOpsFraudCaseActionRequestResponse } })
  async actionRequest(
    @ContractParams(CreateOpsFraudCaseActionRequestParams) params: z.output<typeof CreateOpsFraudCaseActionRequestParams>,
    @ContractBody(ActionBody) body: z.output<typeof ActionBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
  ) {
    try {
      return await this.investigations.actionRequest(actorOf(me), params.caseId, idem, body);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fraud-cases/:caseId/clearance')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CLEAR_FRAUD_CASE' })
  @ContractRouteSchema({ params: CreateOpsFraudCaseClearanceParams, responses: { 200: CreateOpsFraudCaseClearanceResponse } })
  async clearance(
    @ContractParams(CreateOpsFraudCaseClearanceParams) params: z.output<typeof CreateOpsFraudCaseClearanceParams>,
    @ContractBody(ClearanceBody) body: z.output<typeof ClearanceBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const out = await this.investigations.clearance(actorOf(me), params.caseId, one(headers['if-match']), idem, body);
      void reply.header('etag', etag(out.version));
      return out.view;
    } catch (e) {
      reject(e);
    }
  }
}
