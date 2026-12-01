// 받는 층: 홈 구성 읽기·저장(openapi /v1/ops/home-layout, getOpsHomeLayout·putOpsHomeLayout).
// 읽기는 viewer 이상, 저장은 operator·commander만 한다. 저장은 If-Match를 읽어 없으면 428, 다르면 412다(guidelines §12).
// 응답은 ETag(판)와 no-store를 싣는다. 422는 못 바꾼 까닭(판매 승인 전 공연·기간·없는 배너 이미지)을 detail에 둔다.
import { Controller, Get, Header, Headers, Put, Res } from '@nestjs/common';
import { GetOpsHomeLayoutResponse, PutOpsHomeLayoutBody, PutOpsHomeLayoutResponse } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { HomeLayout } from '../application/home-layout.js';
import { etagOf } from '../domain/home-layout.js';

const actorOf = (me: Principal) => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

@Controller('v1/ops/home-layout')
export class HomeLayoutController {
  constructor(private readonly layout: HomeLayout) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ responses: { 200: GetOpsHomeLayoutResponse } })
  async get(@Res({ passthrough: true }) reply: FastifyReply) {
    const out = await this.layout.get();
    void reply.header('etag', etagOf(out.version));
    return out;
  }

  @Put()
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ body: PutOpsHomeLayoutBody, responses: { 200: PutOpsHomeLayoutResponse } })
  async save(
    @ContractBody(PutOpsHomeLayoutBody) body: z.output<typeof PutOpsHomeLayoutBody>,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const out = await this.layout.save(body, one(headers['if-match']), actorOf(me));
    void reply.header('etag', etagOf(out.version));
    return out;
  }
}
