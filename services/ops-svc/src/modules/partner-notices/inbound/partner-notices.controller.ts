// 받는 층: 파트너 긴급 공지 발송 이력·보내기(openapi /v1/ops/partner-notices*).
// operator·commander가 1인으로 보내고 재인증은 받지 않는다(x-peaket-roles). 보내기는 Idempotency-Key를 받고 202로 접수한다.
// 목록은 보낸 시각 최신순이고 eventId로 거를 수 있으며 Cache-Control: no-store다.
import { Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import {
  CreateOpsPartnerNoticeBody,
  CreateOpsPartnerNoticeHeader,
  CreateOpsPartnerNoticeResponse,
  ListOpsPartnerNoticesQueryParams,
  ListOpsPartnerNoticesResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, type Principal, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { PartnerNotices } from '../application/partner-notices.js';

const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? 'operator' });

@Controller('v1/ops/partner-notices')
export class PartnerNoticesController {
  constructor(private readonly notices: PartnerNotices) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsPartnerNoticesQueryParams, responses: { 200: ListOpsPartnerNoticesResponse } })
  async list(@ContractQuery(ListOpsPartnerNoticesQueryParams) query: z.output<typeof ListOpsPartnerNoticesQueryParams>, @CurrentPrincipal() me: Principal) {
    return this.notices.list({
      ...(query.eventId ? { eventId: query.eventId } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      limit: query.limit ?? 50,
    });
  }

  // 멱등 기록은 partner_notice의 (sent_by, idempotency_key)에 남긴다(공용 idempotency_record를 쓰지 않는다)
  @Post()
  @HttpCode(202)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'CREATE_PARTNER_NOTICE' })
  @ContractRouteSchema({ headers: CreateOpsPartnerNoticeHeader, body: CreateOpsPartnerNoticeBody, responses: { 202: CreateOpsPartnerNoticeResponse } })
  async create(
    @ContractBody(CreateOpsPartnerNoticeBody) body: z.output<typeof CreateOpsPartnerNoticeBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.notices.create(body, actorOf(me), { key: idem.key, requestHash: Buffer.from(idem.requestHash).toString('hex') });
    void reply.header('cache-control', 'no-store');
    return out;
  }
}
