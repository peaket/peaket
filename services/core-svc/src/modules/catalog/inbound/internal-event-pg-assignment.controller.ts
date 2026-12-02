// 받는 층: ops-svc 운영 명령 12(PG_ASSIGN)가 회차 결제사 지정 정본(event.pg_primary·pg_fallback)을 고치는 내부 HTTP 경로(F-07-4).
// 판매 설정 읽기·판매 중지·재개와 같은 내부 토큰 가드(InternalToken401Guard)를 쓴다. 게이트웨이 HTTPRoute에 없고 클러스터 안에서만 닿는다.
// 모르는 회차는 404, 모르는 결제사 값·기본과 같은 대체는 422 invalid-pg-assignment다. 응답은 always no-store이고 감사 로그는 유스케이스가 남긴다.
import { Body, Controller, HttpCode, Param, Put, Res, UseGuards } from '@nestjs/common';
import { ContractBody, ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AssignEventPg } from '../application/assign-event-pg.js';
import { notFound } from '../application/problems.js';
import { InternalToken401Guard } from './internal-sale-config.controller.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 내부 본문(openapi 계약이 아니라 core-svc 안의 닫힌 스키마다). 값 검사는 유스케이스가 422로 한다 */
const PgAssignmentBody = z
  .object({
    primary: z.string().min(1).max(20),
    fallback: z.string().min(1).max(20).optional(),
    commandId: z.string().min(1).max(200).optional(),
  })
  .strict();
const PgAssignmentResponse = z
  .object({
    eventId: z.uuid(),
    primary: z.enum(['TOSS', 'PORTONE']),
    fallback: z.enum(['TOSS', 'PORTONE']).nullable(),
  })
  .strict();

@Controller('internal/v1/events')
@UseGuards(InternalToken401Guard)
export class InternalEventPgAssignmentController {
  constructor(private readonly assign: AssignEventPg) {}

  @Put(':eventId/pg-assignment')
  @HttpCode(200)
  @ContractRouteSchema({ body: PgAssignmentBody, responses: { 200: PgAssignmentResponse } })
  @Roles(['public'])
  async put(
    @Param('eventId') eventId: string,
    @ContractBody(PgAssignmentBody) body: z.output<typeof PgAssignmentBody>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.output<typeof PgAssignmentResponse>> {
    void reply.header('cache-control', 'no-store');
    if (typeof eventId !== 'string' || !UUID.test(eventId)) throw notFound();
    return this.assign.run({
      eventId,
      primary: body.primary,
      ...(body.fallback !== undefined ? { fallback: body.fallback } : {}),
      ...(body.commandId !== undefined ? { commandId: body.commandId } : {}),
    });
  }
}
