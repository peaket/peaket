// 받는 층: 법정 자료 요청(F-07-11, FR-034, openapi /v1/ops/compliance/data-requests*).
// 읽기는 operator·commander·CS 두 역할, 쓰기는 operator·commander, 승인·거부는 commander만이다.
// 추출 요청·승인은 X-Reauth-Token(act AUTHORITY_DATA, 패스키 포함)을 서비스가 확인한다.
// 목록·상세는 private, no-store다. CS는 view SUMMARY만 받는다(서버가 칸을 뺀다).
import { Body, Controller, Get, Header, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  CreateOpsComplianceDataRequestApprovalBody,
  CreateOpsComplianceDataRequestApprovalResponse,
  CreateOpsComplianceDataRequestBody,
  CreateOpsComplianceDataRequestExtractionRequestBody,
  CreateOpsComplianceDataRequestExtractionRequestResponse,
  CreateOpsComplianceDataRequestRejectionBody,
  CreateOpsComplianceDataRequestRejectionResponse,
  CreateOpsComplianceDataRequestResponse,
  CreateOpsComplianceDataRequestSubmissionBody,
  CreateOpsComplianceDataRequestSubmissionResponse,
  CreateOpsComplianceDataRequestDisposalDemandBody,
  CreateOpsComplianceDataRequestDisposalDemandResponse,
  GetOpsComplianceDataRequestResponse,
  ListOpsComplianceDataRequestsQueryParams,
  ListOpsComplianceDataRequestsResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, parseIdempotencyKey, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { clientIpOf } from '../../fan-lookup/index.js';
import { DataRequests } from '../application/data-requests.js';

/** 경로 ID는 UUID 형식까지 여기서 막지 않는다. 없는 ID는 404로 답한다(계약의 404) */
const RequestIdParams = z.object({ requestId: z.string() }).strict();
/** 본문 없이 승인하면 자동 추출이다(본문이 생기기 전의 부름과 같다) */
const ApprovalBody = CreateOpsComplianceDataRequestApprovalBody.nullish();

const keyOf = (raw: string | undefined): string => {
  const key = parseIdempotencyKey(raw);
  if (!key) throw new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
  return key;
};
const actorOf = (me: Principal) => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? '' });

@Controller('v1/ops/compliance/data-requests')
export class ComplianceDataRequestController {
  constructor(private readonly requests: DataRequests) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: ListOpsComplianceDataRequestsResponse } })
  async list(@ContractQuery(ListOpsComplianceDataRequestsQueryParams) q: z.output<typeof ListOpsComplianceDataRequestsQueryParams>, @CurrentPrincipal() me: Principal) {
    return this.requests.list(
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
  @ContractRouteSchema({ body: CreateOpsComplianceDataRequestBody, responses: { 201: CreateOpsComplianceDataRequestResponse } })
  async create(
    @ContractBody(CreateOpsComplianceDataRequestBody) body: z.output<typeof CreateOpsComplianceDataRequestBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.requests.create(body, actorOf(me), keyOf(rawKey));
    void reply.header('location', `/v1/ops/compliance/data-requests/${out.requestId}`);
    return out;
  }

  @Get(':requestId')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: RequestIdParams, responses: { 200: GetOpsComplianceDataRequestResponse } })
  async detail(@ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    return this.requests.detail(params.requestId, actorOf(me), { sourceIp: clientIpOf(request) });
  }

  @Post(':requestId/extraction-requests')
  @HttpCode(202)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: RequestIdParams, body: CreateOpsComplianceDataRequestExtractionRequestBody, responses: { 202: CreateOpsComplianceDataRequestExtractionRequestResponse } })
  async requestExtraction(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @ContractBody(CreateOpsComplianceDataRequestExtractionRequestBody) body: z.output<typeof CreateOpsComplianceDataRequestExtractionRequestBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('x-reauth-token') reauthToken: string | undefined,
  ) {
    return this.requests.requestExtraction(params.requestId, body, actorOf(me), reauthToken);
  }

  @Post(':requestId/approvals')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: RequestIdParams, body: ApprovalBody, responses: { 200: CreateOpsComplianceDataRequestApprovalResponse } })
  async approve(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @CurrentPrincipal() me: Principal,
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @ContractBody(ApprovalBody) body: z.output<typeof ApprovalBody>,
  ) {
    return this.requests.approve(params.requestId, actorOf(me), reauthToken, body?.fileSource);
  }

  @Post(':requestId/rejections')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: RequestIdParams, body: CreateOpsComplianceDataRequestRejectionBody, responses: { 200: CreateOpsComplianceDataRequestRejectionResponse } })
  async reject(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @ContractBody(CreateOpsComplianceDataRequestRejectionBody) body: z.output<typeof CreateOpsComplianceDataRequestRejectionBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.requests.reject(params.requestId, body, actorOf(me));
  }

  @Post(':requestId/submission')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: RequestIdParams, body: CreateOpsComplianceDataRequestSubmissionBody, responses: { 200: CreateOpsComplianceDataRequestSubmissionResponse } })
  async submit(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @ContractBody(CreateOpsComplianceDataRequestSubmissionBody) body: z.output<typeof CreateOpsComplianceDataRequestSubmissionBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.requests.submit(params.requestId, body, actorOf(me));
  }

  @Post(':requestId/disposal-demand')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: RequestIdParams, body: CreateOpsComplianceDataRequestDisposalDemandBody, responses: { 200: CreateOpsComplianceDataRequestDisposalDemandResponse } })
  async demandDisposal(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @ContractBody(CreateOpsComplianceDataRequestDisposalDemandBody) body: z.output<typeof CreateOpsComplianceDataRequestDisposalDemandBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.requests.demandDisposal(params.requestId, body, actorOf(me));
  }
}
