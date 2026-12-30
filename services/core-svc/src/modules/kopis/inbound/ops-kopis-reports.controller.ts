// 받는 층: 관제 파트너사 화면의 공연정보 전송 기록(openapi listOpsPromoterKopisReports, SCR-065, FR-054, ADR-0679).
import { Controller, Get, Header } from '@nestjs/common';
import { ContractParams, ContractQuery, ContractRouteSchema, Roles } from '@peaket/platform';
import { ListOpsPromoterKopisReportsParams, ListOpsPromoterKopisReportsQueryParams, ListOpsPromoterKopisReportsResponse } from '@peaket/contracts/openapi/ops';
import type { z } from 'zod';
import { PromoterKopisReports } from '../application/kopis-report-records.js';

const Params = ListOpsPromoterKopisReportsParams.strict();
const Query = ListOpsPromoterKopisReportsQueryParams.strict();

@Controller('v1/ops/promoters/:promoterId/kopis-reports')
export class OpsKopisReportsController {
  constructor(private readonly reports: PromoterKopisReports) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: Params, responses: { 200: ListOpsPromoterKopisReportsResponse } })
  async list(@ContractParams(Params) { promoterId }: z.output<typeof Params>, @ContractQuery(Query) { cursor, limit }: z.output<typeof Query>) {
    const page = await this.reports.page({ promoterId, cursor, limit });
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((r) => ({ ...r, startsAt: r.startsAt.toISOString(), sentAt: r.sentAt?.toISOString() ?? null })),
    };
  }
}
