// 받는 층: 회차 규모 올리기(openapi POST /v1/ops/events/{eventId}/scale-changes, ADR-0078 결정 1, POL-030).
// 올리기는 operator 이상, 간격 예외는 재인증한 commander만 쓴다. 수요 예측 조회(GET …/demand-forecast)는 ops-svc가 받는다(ADR-0416 결정 1).
import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import { CreateOpsEventScaleChangeBody, GetOpsEventDemandForecastParams } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ChangeEventScale } from '../application/change-event-scale.js';

const ScaleChangeResponse = z.object({ applied: z.literal(true) }).strict();

@Controller('v1/ops/events')
export class OpsEventController {
  constructor(private readonly scaleChange: ChangeEventScale) {}

  @Post(':eventId/scale-changes')
  @ContractRouteSchema({ responses: { 200: ScaleChangeResponse } })
  @Roles(['operator', 'commander'])
  @HttpCode(200)
  async scale(@ContractParams(GetOpsEventDemandForecastParams) params: z.output<typeof GetOpsEventDemandForecastParams>, @ContractBody(CreateOpsEventScaleChangeBody) body: z.output<typeof CreateOpsEventScaleChangeBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest): Promise<{ applied: true }> {
    const token = request.headers['x-reauth-token'];
    return this.scaleChange.run({
      eventId: params.eventId,
      scale: body.scale,
      reason: body.reason,
      intervalException: body.intervalException,
      role: me.role,
      accountId: me.accountId,
      sessionId: me.sessionId,
      reauthToken: typeof token === 'string' ? token : undefined,
    });
  }
}
