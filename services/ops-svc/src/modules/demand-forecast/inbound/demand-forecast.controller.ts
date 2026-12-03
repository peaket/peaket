// 받는 층: 회차 수요 예측 조회(openapi GET /v1/ops/events/{eventId}/demand-forecast, getOpsEventDemandForecast, ADR-0078 결정 1).
// viewer 이상이 읽는다. 계산 자리는 ops-svc다(ADR-0416 결정 1. 규모 올리기 POST …/scale-changes는 규모의 원본인 core-svc가 받는다).
import { Controller, Get, Header } from '@nestjs/common';
import { GetOpsEventDemandForecastParams, GetOpsEventDemandForecastResponse } from '@peaket/contracts/openapi/ops';
import { ContractParams, ContractRouteSchema, Roles } from '@peaket/platform';
import { z } from 'zod';
import { DemandForecasts } from '../application/demand-forecasts.js';
import type { DemandForecast } from '../domain/demand-forecast.js';

@Controller('v1/ops/events')
export class DemandForecastController {
  constructor(private readonly forecasts: DemandForecasts) {}

  @Get(':eventId/demand-forecast')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: GetOpsEventDemandForecastResponse } })
  @Roles(['viewer', 'operator', 'commander'])
  async get(@ContractParams(GetOpsEventDemandForecastParams) params: z.output<typeof GetOpsEventDemandForecastParams>): Promise<DemandForecast> {
    return this.forecasts.get(params.eventId);
  }
}
