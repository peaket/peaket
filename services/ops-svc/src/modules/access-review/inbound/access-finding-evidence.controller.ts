// 받는 층: 이상 건 근거 읽기(OPS-275 ⑯, openapi GET /v1/ops/compliance/access-findings/{findingId}/evidence).
// commander만(RolesGuard가 identity GetAdminAuthz로 먼저 본다). 응답은 Cache-Control: no-store다(접속기록 요약이 공용 캐시에 남지 않게).
import { Controller, Get, Header, Param } from '@nestjs/common';
import { GetOpsComplianceAccessFindingEvidenceResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import { AccessFindingEvidenceQuery, AccessReviewProblem } from '../application/access-finding-evidence.js';

@Controller('v1/ops/compliance')
export class AccessFindingEvidenceController {
  constructor(private readonly query: AccessFindingEvidenceQuery) {}

  @Get('access-findings/:findingId/evidence')
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ responses: { 200: GetOpsComplianceAccessFindingEvidenceResponse } })
  async evidence(@Param('findingId') findingId: string, @CurrentPrincipal() me: Principal) {
    try {
      const e = await this.query.get(me.role, findingId);
      return {
        findingId: e.findingId,
        rule: e.rule,
        accessCount: e.accessCount,
        targetCountTotal: e.targetCountTotal,
        firstOccurredAt: new Date(e.firstOccurredAtMs).toISOString(),
        lastOccurredAt: new Date(e.lastOccurredAtMs).toISOString(),
        accessIds: [...e.accessIds],
        kstHours: [...e.kstHours],
        sourceNetworks: [...e.sourceNetworks],
        updatedAt: new Date(e.updatedAtMs).toISOString(),
      };
    } catch (err) {
      if (err instanceof AccessReviewProblem) throw new ProblemError({ type: err.type, status: err.status, title: err.title });
      throw err;
    }
  }
}
