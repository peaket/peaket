// 받는 층: 회차 취소 요청·판정·2인 확정(openapi /v1/ops/event-cancellations, BAT-425 GAT-130 잔여, BAT-420 GAT-110).
// commander 요청은 Idempotency-Key(작업 CREATE_EVENT_CANCELLATION)와 X-Reauth-Token(act APPROVAL·패스키)을 받는다.
// 목록·상세는 조회이고, 판정·확정 같은 쓰기는 application/event-cancellations.ts가 상태 전이를 맡는다.
import { Controller, Get, Header, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, type Principal, ProblemError, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { EventCancellations, type OpsActor } from '../application/event-cancellations.js';
import { FAULTS, Page, View, fail } from './views.js';

const RequestBody = z.object({ eventId: z.uuid(), kind: z.literal('CANCEL').optional(), reason: z.string().min(1) }).strict();
const JudgeBody = z.object({ fault: z.enum(FAULTS), reason: z.string().min(1), fanNoticeReason: z.string().min(1).max(200) }).strict();
const RejectBody = z.object({ reason: z.string().min(1) }).strict();
const FinalRejectBody = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();
/** pg를 비우거나 null로 보내면 작업 전체다(openapi createOpsEventCancellationPause) */
const PauseBody = z.object({ pg: z.enum(['TOSS', 'PORTONE', 'SIMULATOR']).nullish(), reason: z.string().min(1) }).strict();
const jobActionOf = ({ pg, reason }: z.output<typeof PauseBody>) => ({ reason, ...(pg ? { pg } : {}) });
const Params = z.object({ requestId: z.string().min(1) });

const actorOf = (me: Principal): OpsActor => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });
const reauthTokenOf = (request: FastifyRequest): string | undefined => {
  const token = request.headers['x-reauth-token'];
  return typeof token === 'string' ? token : undefined;
};
/** 목록 limit: 1~100만 받고 범위를 벗어나면 400이다. 값이 없으면 fallback을 쓴다 */
const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v ?? fallback);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
  return n;
};

@Controller('v1/ops/event-cancellations')
export class EventCancellationsController {
  constructor(private readonly cancellations: EventCancellations) {}

  @Post()
  @HttpCode(201)
  @Roles(['commander'])
  @Idempotent({ operation: 'CREATE_EVENT_CANCELLATION' })
  @ContractRouteSchema({ body: RequestBody, responses: { 201: View } })
  async request(
    @ContractBody(RequestBody) body: z.output<typeof RequestBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @IdempotencyRequest() idem: IdempotencyRequest,
  ) {
    try {
      return await this.cancellations.request(body, actorOf(me), reauthTokenOf(request), idem);
    } catch (err) {
      return fail(err);
    }
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: Page } })
  async list(@Query() q: Record<string, string | undefined>) {
    // 하나만 받는 조건이 두 번 오면 거절한다(ASVS v5.0.0-15.3.7). 고르면 거르지 않은 목록이 나갈 수 있다
    if (Object.values(q).some(Array.isArray)) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    return this.cancellations.list({ ...(q.eventId ? { eventId: q.eventId } : {}), ...(q.status ? { status: q.status.split(',') as never } : {}), limit: num(q.limit, 50) });
  }

  @Get(':requestId')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: Params, responses: { 200: View } })
  async get(@ContractParams(Params) params: z.output<typeof Params>) {
    try {
      return await this.cancellations.get(params.requestId);
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/judgement')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: Params, body: JudgeBody, responses: { 200: View } })
  async judge(@ContractParams(Params) params: z.output<typeof Params>, @ContractBody(JudgeBody) body: z.output<typeof JudgeBody>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.cancellations.judge(params.requestId, body, actorOf(me));
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/approvals')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: Params, responses: { 200: View } })
  async approve(@ContractParams(Params) params: z.output<typeof Params>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    try {
      return await this.cancellations.approve(params.requestId, actorOf(me), reauthTokenOf(request));
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/rejections')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: Params, body: RejectBody, responses: { 200: View } })
  async reject(@ContractParams(Params) params: z.output<typeof Params>, @ContractBody(RejectBody) body: z.output<typeof RejectBody>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.cancellations.reject(params.requestId, actorOf(me), body.reason);
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/final-rejections')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: Params, body: FinalRejectBody, responses: { 200: View } })
  async rejectFinally(@ContractParams(Params) params: z.output<typeof Params>, @ContractBody(FinalRejectBody) body: z.output<typeof FinalRejectBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    try {
      return await this.cancellations.rejectFinally(params.requestId, actorOf(me), body.reason, reauthTokenOf(request));
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/pauses')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: Params, body: PauseBody, responses: { 200: View } })
  async pause(@ContractParams(Params) params: z.output<typeof Params>, @ContractBody(PauseBody) body: z.output<typeof PauseBody>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.cancellations.pause(params.requestId, actorOf(me), jobActionOf(body));
    } catch (err) {
      return fail(err);
    }
  }

  @Post(':requestId/resumptions')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: Params, body: PauseBody, responses: { 200: View } })
  async resume(@ContractParams(Params) params: z.output<typeof Params>, @ContractBody(PauseBody) body: z.output<typeof PauseBody>, @CurrentPrincipal() me: Principal) {
    try {
      return await this.cancellations.resume(params.requestId, actorOf(me), jobActionOf(body));
    } catch (err) {
      return fail(err);
    }
  }
}
