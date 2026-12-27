// 파트너 판매 요약 읽기(GET /v1/partner/events/{eventId}/report, FR-068, POL-040, SCR-027 '판매 요약').
// 소속 테넌트 회차만. gold.partner_sales_gold는 R3 현재 판만 담으므로 행이 없으면 R3 전이라 404 sales-report-not-ready다.
// 원천을 읽지 못하면 503 dependency-unavailable(Retry-After 60)이고, 응답은 계약 PartnerSalesReport로 직렬화한다.
import { salesReportOf, type PartnerSalesReport } from '../domain/partner-reports.js';
import { PartnerGoldFailure, PartnerReportProblem, type PartnerEventOwners, type PartnerSalesGoldSource } from '../domain/ports.js';
import { assertPartnerEvent } from './assert-partner-event.js';

export class GetPartnerSalesReport {
  constructor(
    private readonly source: PartnerSalesGoldSource,
    private readonly owners: PartnerEventOwners | undefined,
  ) {}

  async run(eventId: string, tenantId: string): Promise<PartnerSalesReport> {
    await assertPartnerEvent(this.owners, eventId, tenantId);
    let row;
    try {
      row = await this.source.salesReport(eventId);
    } catch (e) {
      if (e instanceof PartnerGoldFailure) throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);
      throw e;
    }
    if (!row) throw new PartnerReportProblem('sales-report-not-ready', 404, '판매 요약이 아직 없습니다');
    return salesReportOf(row);
  }
}
