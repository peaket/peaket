// 고객 문의 HTTP(팬). openapi 태그 support의 /v1/inquiries 네 경로. Cache-Control: private, no-store.
// 본인 것만 보이고, 남의 문의·없는 문의는 같은 404다. 쓰기 둘은 Idempotency-Key를 플랫폼 멱등 모듈로 다룬다.
import { Controller, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, Roles, type IdempotencyRequest as Idem, type Principal } from '@peaket/platform';
import {
  CreateInquiryBody,
  CreateInquiryMessageBody,
  CreateInquiryMessageParams,
  CreateInquiryMessageResponse,
  CreateInquiryResponse,
  GetInquiryParams,
  GetInquiryResponse,
  ListInquiriesQueryParams,
  ListInquiriesResponse,
} from '@peaket/contracts/openapi/support';
import { z } from 'zod';
import { SupportInquiries } from '../application/support-inquiries.js';

@Controller('v1/inquiries')
export class SupportInquiriesController {
  constructor(private readonly inquiries: SupportInquiries) {}

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @Idempotent({ operation: 'CREATE_INQUIRY' })
  @ContractRouteSchema({ body: CreateInquiryBody, responses: { 201: CreateInquiryResponse } })
  async create(
    @ContractBody(CreateInquiryBody) body: z.output<typeof CreateInquiryBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, unknown>> {
    const made = await this.inquiries.create(me, idem, body);
    reply.header('Location', `/v1/inquiries/${String(made.inquiryId)}`);
    return made;
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 200: ListInquiriesResponse } })
  async list(@ContractQuery(ListInquiriesQueryParams) q: z.output<typeof ListInquiriesQueryParams>, @CurrentPrincipal() me: Principal): Promise<Record<string, unknown>> {
    return this.inquiries.list(me, { ...(q.status === undefined ? {} : { status: q.status }), page: q.page, limit: q.limit });
  }

  @Get(':inquiryId')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ params: GetInquiryParams, responses: { 200: GetInquiryResponse } })
  async get(@ContractParams(GetInquiryParams) p: z.output<typeof GetInquiryParams>, @CurrentPrincipal() me: Principal): Promise<Record<string, unknown>> {
    return this.inquiries.get(me, p.inquiryId);
  }

  @Post(':inquiryId/messages')
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @Idempotent({ operation: 'CREATE_INQUIRY_MESSAGE' })
  @ContractRouteSchema({ params: CreateInquiryMessageParams, body: CreateInquiryMessageBody, responses: { 201: CreateInquiryMessageResponse } })
  async append(
    @ContractParams(CreateInquiryMessageParams) p: z.output<typeof CreateInquiryMessageParams>,
    @ContractBody(CreateInquiryMessageBody) body: z.output<typeof CreateInquiryMessageBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
  ): Promise<Record<string, unknown>> {
    return this.inquiries.appendMessage(me, p.inquiryId, idem, body.body);
  }
}
