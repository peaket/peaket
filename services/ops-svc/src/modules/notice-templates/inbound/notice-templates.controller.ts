// 받는 층: 대기실 공지 템플릿 목록·만들기·고치기·승인(openapi /v1/ops/notice-templates*).
// 읽기·쓰기는 operator·commander, 승인은 commander만이다. 승인은 X-Reauth-Token(act APPROVAL, 패스키)을 새로 확인한다.
// PATCH·승인은 If-Match를 읽어 없으면 428, 다르면 412다(guidelines §12). 응답은 ETag(판)와 no-store를 싣는다.
import { Controller, Get, Header, Headers, HttpCode, Patch, Post, Res } from '@nestjs/common';
import {
  CreateOpsNoticeTemplateApprovalParams,
  CreateOpsNoticeTemplateApprovalResponse,
  CreateOpsNoticeTemplateBody,
  CreateOpsNoticeTemplateHeader,
  CreateOpsNoticeTemplateResponse,
  ListOpsNoticeTemplatesQueryParams,
  ListOpsNoticeTemplatesResponse,
  UpdateOpsNoticeTemplateBody,
  UpdateOpsNoticeTemplateParams,
  UpdateOpsNoticeTemplateResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, type Principal, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { NoticeTemplates } from '../application/notice-templates.js';
import { etagOf } from '../domain/notice-template.js';

const actorOf = (me: Principal) => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

@Controller('v1/ops/notice-templates')
export class NoticeTemplatesController {
  constructor(private readonly templates: NoticeTemplates) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsNoticeTemplatesQueryParams, responses: { 200: ListOpsNoticeTemplatesResponse } })
  async list(@ContractQuery(ListOpsNoticeTemplatesQueryParams) query: z.output<typeof ListOpsNoticeTemplatesQueryParams>, @CurrentPrincipal() me: Principal) {
    return this.templates.list({
      ...(query.status ? { status: query.status } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      limit: query.limit ?? 50,
    });
  }

  // 멱등 기록은 notice_template의 (created_by, idempotency_key)에 남긴다(공용 idempotency_record를 쓰지 않는다)
  @Post()
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'CREATE_NOTICE_TEMPLATE' })
  @ContractRouteSchema({ headers: CreateOpsNoticeTemplateHeader, body: CreateOpsNoticeTemplateBody, responses: { 201: CreateOpsNoticeTemplateResponse } })
  async create(
    @ContractBody(CreateOpsNoticeTemplateBody) body: z.output<typeof CreateOpsNoticeTemplateBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.templates.create(body, actorOf(me), { key: idem.key, requestHash: Buffer.from(idem.requestHash).toString('hex') });
    void reply.header('etag', etagOf(out.version));
    return out;
  }

  @Patch(':templateId')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: UpdateOpsNoticeTemplateParams, body: UpdateOpsNoticeTemplateBody, responses: { 200: UpdateOpsNoticeTemplateResponse } })
  async update(
    @ContractParams(UpdateOpsNoticeTemplateParams) params: z.output<typeof UpdateOpsNoticeTemplateParams>,
    @ContractBody(UpdateOpsNoticeTemplateBody) body: z.output<typeof UpdateOpsNoticeTemplateBody>,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.templates.update(params.templateId, body, one(headers['if-match']), actorOf(me));
    void reply.header('etag', etagOf(out.version));
    return out;
  }

  @Post(':templateId/approvals')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: CreateOpsNoticeTemplateApprovalParams, responses: { 200: CreateOpsNoticeTemplateApprovalResponse } })
  async approve(
    @ContractParams(CreateOpsNoticeTemplateApprovalParams) params: z.output<typeof CreateOpsNoticeTemplateApprovalParams>,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.templates.approve(params.templateId, one(headers['if-match']), actorOf(me), one(headers['x-reauth-token']));
    void reply.header('etag', etagOf(out.version));
    return out;
  }
}
