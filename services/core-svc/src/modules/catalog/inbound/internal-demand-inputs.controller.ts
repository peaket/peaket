// 받는 층: ops-svc가 수요 예측 입력을 읽는 내부 HTTP 경로(ADR-0416 결정 2, ADR-0078 결정 1).
// GET /internal/v1/events/{eventId}/demand-inputs → { eventId, subscribers, currentScale }. 계정은 싣지 않는다.
// 클러스터 안에서만 닿고(게이트웨이 HTTPRoute에 없다) 서비스 사이 토큰으로 한 번 더 좁힌다. 없는 회차는 404, 응답은 no-store다.
import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { GetDemandInputs, type DemandInputs } from '../application/demand-inputs.js';
import { notFound } from '../application/problems.js';
import { InternalToken401Guard } from './internal-sale-config.controller.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 내부 응답 모양. openapi 계약이 아니라 core·ops 사이의 닫힌 스키마다(ops http-core-demand-inputs.ts가 같은 모양을 읽는다) */
const DemandInputsResponse = z
  .object({ eventId: z.string(), subscribers: z.number().int().nonnegative(), currentScale: z.enum(['LARGE', 'MEDIUM', 'SMALL']).nullable() })
  .strict();

@Controller('internal/v1/events')
@UseGuards(InternalToken401Guard)
export class InternalDemandInputsController {
  constructor(private readonly inputs: GetDemandInputs) {}

  @Get(':eventId/demand-inputs')
  @ContractRouteSchema({ responses: { 200: DemandInputsResponse } })
  @Roles(['public'])
  async get(@Param('eventId') eventId: string, @Res({ passthrough: true }) reply: FastifyReply): Promise<DemandInputs> {
    void reply.header('cache-control', 'no-store');
    if (typeof eventId !== 'string' || !UUID.test(eventId)) throw notFound();
    return this.inputs.get(eventId);
  }
}
