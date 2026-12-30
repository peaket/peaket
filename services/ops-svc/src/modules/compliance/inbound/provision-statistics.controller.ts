// 받는 층: 기관에 제공한 자료의 반기 현황(openapi getOpsProvisionStatistics, SCR-032 ⑥, FR-034, ADR-0679). 대상자 값은 읽지도 싣지도 않고 수만 준다.
import { Controller, Get, Header, Inject } from '@nestjs/common';
import { GetOpsProvisionStatisticsParams, GetOpsProvisionStatisticsResponse } from '@peaket/contracts/openapi/ops';
import { ContractParams, ContractRouteSchema, ProblemError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { halfYearOf, halfYearPeriod, type ProvisionStatisticsReader } from '../domain/provision-statistics.js';

/** 제공 대장을 세는 곳(ProvisionStatisticsReader) */
export const PROVISION_STATISTICS = Symbol('peaket.ops.provision-statistics');

@Controller('v1/ops/compliance/provision-statistics')
export class ProvisionStatisticsController {
  constructor(@Inject(PROVISION_STATISTICS) private readonly statistics: ProvisionStatisticsReader) {}

  @Get(':halfYear')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsProvisionStatisticsParams, responses: { 200: GetOpsProvisionStatisticsResponse } })
  async read(@ContractParams(GetOpsProvisionStatisticsParams) params: z.output<typeof GetOpsProvisionStatisticsParams>) {
    const half = halfYearOf(params.halfYear);
    if (!half) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    const { fromMs, toMs } = halfYearPeriod(half);
    const items = await this.statistics.provisionCounts({ fromMs, toMs });
    return { halfYear: params.halfYear, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), items: items.map((i) => ({ ...i })) };
  }
}
