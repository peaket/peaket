// 받는 층: 몰린 문의 묶어 답하기(openapi listOpsUnansweredInquiries·createOpsInquiryGroupReply, SCR-045, d5 §7.6, ADR-0709).
import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { CreateOpsInquiryGroupReplyResponse, ListOpsUnansweredInquiriesResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, CurrentPrincipal, idempotencyKeyInvalid, parseIdempotencyKey, ProblemError, Roles, type Principal } from '@peaket/platform';
import { z } from 'zod';
import { GROUP_REPLY_MAX, GroupReplies } from '../application/group-replies.js';
import { GROUP_REPLY_CATEGORIES } from '../domain/cs-case.js';

const CandidatesQuery = z
  .object({ category: z.enum(GROUP_REPLY_CATEGORIES).optional(), eventId: z.uuid().optional() })
  .strict()
  .refine((q) => q.category !== undefined || q.eventId !== undefined);

const GroupReplyBody = z
  .object({ caseIds: z.array(z.uuid().toLowerCase()).min(1).max(GROUP_REPLY_MAX), body: z.string().max(8_000) })
  .strict()
  .refine(({ caseIds }) => new Set(caseIds).size === caseIds.length);

@Controller('v1/ops')
export class InquiryGroupsController {
  constructor(private readonly groups: GroupReplies) {}

  @Get('unanswered-inquiries')
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent'])
  @ContractRouteSchema({ responses: { 200: ListOpsUnansweredInquiriesResponse } })
  async candidates(@Query() query: unknown) {
    const parsed = CandidatesQuery.safeParse(query);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '문의 유형이나 회차를 골라 주세요' });
    const { category, eventId } = parsed.data;
    return this.groups.candidates({ ...(category ? { category } : {}), ...(eventId ? { eventId } : {}) });
  }

  @Post('inquiry-group-replies')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent'])
  @ContractRouteSchema({ responses: { 200: CreateOpsInquiryGroupReplyResponse } })
  async send(@Body() body: unknown, @CurrentPrincipal() me: Principal, @Headers('idempotency-key') idempotencyKey: string | undefined) {
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    const parsed = GroupReplyBody.safeParse(body);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    return { results: await this.groups.send({ accountId: me.accountId, role: me.role ?? 'viewer' }, key, parsed.data.caseIds, parsed.data.body) };
  }
}
