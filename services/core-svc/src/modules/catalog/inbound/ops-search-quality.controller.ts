// 받는 층: 결과 0건 검색어 주간 목록(openapi listOpsSearchZeroResultQueries, docs/features/search.md §11, ADR-0414, BUILD_ORDER HOT-280 잔여).
// viewer·operator·commander가 읽는다(openapi x-peaket-roles, authz-matrix §5.5). 응답은 no-store이고 가린 검색어와 횟수만 싣는다.
import { Controller, Get, Header } from '@nestjs/common';
import { ListOpsSearchZeroResultQueriesQueryParams, ListOpsSearchZeroResultQueriesResponse } from '@peaket/contracts/openapi/ops';
import { ContractQuery, ContractRouteSchema, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { ZeroQueryReport, type ZeroQueryWeek } from '../application/zero-queries.js';

@Controller('v1/ops/search')
export class OpsSearchQualityController {
  constructor(private readonly report: ZeroQueryReport) {}

  @Get('zero-result-queries')
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: ListOpsSearchZeroResultQueriesResponse } })
  @Roles(['viewer', 'operator', 'commander'])
  async zeroResultQueries(@ContractQuery(ListOpsSearchZeroResultQueriesQueryParams) q: z.output<typeof ListOpsSearchZeroResultQueriesQueryParams>): Promise<ZeroQueryWeek> {
    return this.report.week(q.weekStart);
  }
}
