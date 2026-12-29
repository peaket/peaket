// 받는 층: SCR-066 팬 조회 경로(F-06-5, openapi /v1/ops/fan-lookups·/v1/ops/fan-searches·/v1/ops/fans*).
// 역할은 platform RolesGuard가 identity GetAdminAuthz로 판정한다(찾기·조회·열람·건은 operator·commander·CS 둘, 목록 다섯은 CS 둘, viewer는 모두 403).
// 모든 응답은 Cache-Control: no-store다(가린 값·원문이 공용 캐시에 남지 않게). 원문은 열람 POST 응답에만 싣는다.
import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  CreateOpsFanLookupResponse,
  CreateOpsFanSearchResponse,
  CreateOpsFanUnmaskingResponse,
  GetOpsFanOrderRefundBasisResponse,
  GetOpsFanResponse,
  ListOpsFanCasesResponse,
  ListOpsFanOrdersResponse,
  ListOpsFanQueueEntriesResponse,
  ListOpsFanTicketsResponse,
  ListOpsFanTransfersResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FanLookup, type PageInput } from '../application/fan-lookup.js';
import { FanLookupProblem, type FanActor, type UnmaskField } from '../domain/fan-lookup.js';
import { clientIpOf } from './client-ip.js';

const VIEW_ROLES = ['operator', 'commander', 'cs_agent', 'cs_lead'] as const;
const CS_ROLES = ['cs_agent', 'cs_lead'] as const;

/** 찾기 본문(openapi OpsFanLookupCreate). 칸 이름 셋 밖은 400이고, 값이 정확히 하나인지는 유스케이스가 본다 */
const LookupBody = z
  .object({
    orderNo: z.string().min(1).max(40).optional(),
    reservationNo: z.string().min(1).max(40).optional(),
    memberCode: z.string().min(1).max(40).optional(),
  })
  .strict();
/** 이름·전화·이메일 찾기 본문(openapi OpsFanSearchCreate). 정확히 한 칸인지와 값의 길이는 유스케이스가 본다. 여기서는 너무 긴 값만 막는다 */
const SearchBody = z
  .object({
    name: z.string().max(60).optional(),
    phone: z.string().max(20).optional(),
    email: z.string().max(254).optional(),
  })
  .strict();
/** 열람 본문(openapi OpsFanUnmaskingCreate). 사유의 길이는 422로 답해야 해서 여기서는 모양만 본다 */
const UnmaskBody = z
  .object({
    fields: z.array(z.enum(['NAME', 'PHONE', 'EMAIL'] as const)).min(1).max(3),
    orderId: z.string().min(1).max(64).optional(),
    reason: z.string().max(8_000).optional(),
  })
  .strict();

const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

const badQuery = (title: string): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title });
};

function pageOf(q: Record<string, string | string[] | undefined>): PageInput {
  const cursor = one(q.cursor);
  const raw = one(q.limit);
  if (raw === undefined || raw === '') return { ...(cursor !== undefined ? { cursor } : {}) };
  if (!/^[0-9]+$/.test(raw)) badQuery('limit이 올바르지 않습니다');
  const limit = Number(raw);
  if (limit < 1 || limit > 100) badQuery('limit은 1~100입니다');
  return { ...(cursor !== undefined ? { cursor } : {}), limit };
}

function reject(e: unknown): never {
  if (e instanceof FanLookupProblem) {
    throw new ProblemError({ type: e.type, status: e.status, title: e.title, ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}) });
  }
  throw e;
}

const actorOf = (me: Principal): FanActor => ({ accountId: me.accountId, role: me.role ?? 'viewer' });

@Controller('v1/ops')
export class OpsFansController {
  constructor(private readonly fans: FanLookup) {}

  @Post('fan-lookups')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...VIEW_ROLES])
  @ContractRouteSchema({ responses: { 200: CreateOpsFanLookupResponse } })
  async lookup(@Body() body: unknown, @CurrentPrincipal() me: Principal) {
    const parsed = LookupBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    try {
      return await this.fans.find(actorOf(me), parsed.data);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fan-searches')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...VIEW_ROLES])
  @ContractRouteSchema({ responses: { 200: CreateOpsFanSearchResponse } })
  async search(@Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest) {
    const parsed = SearchBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    try {
      return await this.fans.search(actorOf(me), parsed.data, clientIpOf(req));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId')
  @Header('Cache-Control', 'no-store')
  @Roles([...VIEW_ROLES])
  @ContractRouteSchema({ responses: { 200: GetOpsFanResponse } })
  async detail(@Param('accountId') accountId: string, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.detail(actorOf(me), accountId);
    } catch (e) {
      reject(e);
    }
  }

  @Post('fans/:accountId/unmaskings')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...VIEW_ROLES])
  @ContractRouteSchema({ responses: { 200: CreateOpsFanUnmaskingResponse } })
  async unmask(@Param('accountId') accountId: string, @Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const parsed = UnmaskBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const input = {
      fields: parsed.data.fields as readonly UnmaskField[],
      reason: parsed.data.reason ?? '',
      ...(parsed.data.orderId !== undefined ? { orderId: parsed.data.orderId } : {}),
    };
    try {
      // 접속지는 입구가 다시 쓴 손님 주소(게이트웨이 파드 주소가 아니다). 비면 유스케이스가 503으로 거절한다
      const out = await this.fans.unmask(actorOf(me), accountId, input, clientIpOf(req));
      // 원문이 실린 응답은 브라우저·중간 캐시에 남기지 않는다(화면은 메모리에만 둔다)
      void reply.header('pragma', 'no-cache');
      return out;
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/orders')
  @Header('Cache-Control', 'no-store')
  @Roles([...CS_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsFanOrdersResponse } })
  async orders(@Param('accountId') accountId: string, @Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.orders(actorOf(me), accountId, pageOf(q));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/refund-bases/:orderId')
  @Header('Cache-Control', 'no-store')
  @Roles([...CS_ROLES])
  @ContractRouteSchema({ responses: { 200: GetOpsFanOrderRefundBasisResponse } })
  async refundBasis(@Param('accountId') accountId: string, @Param('orderId') orderId: string, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.orderRefundBasis(actorOf(me), accountId, orderId);
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/tickets')
  @Header('Cache-Control', 'no-store')
  @Roles([...CS_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsFanTicketsResponse } })
  async tickets(@Param('accountId') accountId: string, @Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.tickets(actorOf(me), accountId, pageOf(q));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/transfers')
  @Header('Cache-Control', 'no-store')
  @Roles([...CS_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsFanTransfersResponse } })
  async transfers(@Param('accountId') accountId: string, @Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.transfers(actorOf(me), accountId, pageOf(q));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/queue-entries')
  @Header('Cache-Control', 'no-store')
  @Roles([...CS_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsFanQueueEntriesResponse } })
  async queueEntries(@Param('accountId') accountId: string, @Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.queueEntries(actorOf(me), accountId, one(q.caseId), pageOf(q));
    } catch (e) {
      reject(e);
    }
  }

  @Get('fans/:accountId/cases')
  @Header('Cache-Control', 'no-store')
  @Roles([...VIEW_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsFanCasesResponse } })
  async cases(@Param('accountId') accountId: string, @Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.fans.cases(actorOf(me), accountId, pageOf(q));
    } catch (e) {
      reject(e);
    }
  }
}
