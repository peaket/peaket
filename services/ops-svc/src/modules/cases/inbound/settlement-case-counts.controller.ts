// 받는 층: 정산 건(지급·대사·판매자 확인)의 종류별 열린 수(openapi getOpsSettlementCaseCounts, SCR-049, d5 §7.10, ADR-0679).
// CS 처리함을 못 여는 열람자도 정산 지급 화면에서 밀린 일이 있는지 본다. 건의 내용과 대상은 싣지 않는다.
import { Controller, Get, Header, Inject } from '@nestjs/common';
import { GetOpsSettlementCaseCountsResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import { SETTLEMENT_OPS_KINDS, type CsCaseStore } from '../domain/cs-case.js';

export const SETTLEMENT_CASE_COUNTS = Symbol('ops.SETTLEMENT_CASE_COUNTS');

@Controller('v1/ops/settlement-case-counts')
export class SettlementCaseCountsController {
  constructor(@Inject(SETTLEMENT_CASE_COUNTS) private readonly store: Pick<CsCaseStore, 'countOpen'>) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ responses: { 200: GetOpsSettlementCaseCountsResponse } })
  async counts() {
    const kinds = [...SETTLEMENT_OPS_KINDS];
    const open = await this.store.countOpen(kinds);
    return { items: kinds.map((kind) => ({ kind, openCount: open.get(kind) ?? 0 })) };
  }
}
