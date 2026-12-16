// 팬 조회(SCR-066, F-06-5)의 core 쪽 읽기: 계정의 문의 목록. ops-svc만 부른다(내부 토큰).
// 문의 본문·제목은 싣지 않는다. ops-svc가 cs_case.target_ref(문의 ID)와 맞춰 그 계정의 문의·건을 가른다.
// 응답은 Cache-Control: no-store이고, 없는 계정도 빈 목록 200이다(문의가 없는 것과 같은 답).
import { Controller, Get, Inject, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { InquiryStore } from '../domain/ports.js';
import { INQUIRY_STORE } from '../support.tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 200;

@Controller('internal/v1/fans')
@UseGuards(InternalTokenGuard)
export class InternalFanInquiriesController {
  constructor(@Inject(INQUIRY_STORE) private readonly store: InquiryStore) {}

  @Get(':accountId/inquiries')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: z.record(z.string(), z.unknown()) } })
  async list(@Param('accountId') accountId: string, @Query('limit') rawLimit: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    if (!UUID.test(accountId)) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    // limit을 안 주면 200건까지 준다. 숫자가 아니면 NaN으로 만들어 아래 검사에서 400이 되게 한다.
    const limit = rawLimit === undefined || rawLimit === '' ? MAX : /^[0-9]+$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    // 저장소는 계정 ID를 소문자로 보관한다. 대문자로 들어온 경로도 같은 계정으로 찾게 맞춘다.
    const page = await this.store.listByAccount(accountId.toLowerCase(), { page: 1, limit });
    return {
      items: page.items.map((i) => ({
        inquiryId: i.id,
        category: i.category,
        status: i.status,
        caseId: i.caseId,
        createdAt: new Date(i.createdAtMs).toISOString(),
      })),
      total: page.total,
    };
  }
}
