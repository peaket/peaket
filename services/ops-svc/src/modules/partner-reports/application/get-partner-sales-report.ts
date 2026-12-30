// 파트너 공연 결과 읽기(GET /v1/partner/events/{eventId}/report[/pace], FR-068, POL-040, ADR-0667·0705, SCR-027 '공연 결과').
// 소속 테넌트 회차만. 마감(R1)이 아직이거나 데이터 품질 검사에 걸렸으면 404 sales-report-not-ready다. 까닭은 관제 콘솔의 공연 리포트에만 나온다.
// 원천을 읽지 못하면 503 dependency-unavailable(Retry-After 60)이다.
import { salesPaceOf, salesReportOf, type PartnerSalesGoldRow, type PartnerSalesPace, type PartnerSalesReport } from '../domain/partner-reports.js';
import { PartnerGoldFailure, PartnerReportProblem, type PartnerEventOwners, type PartnerRecommendationBook, type PartnerSalesGoldSource } from '../domain/ports.js';
import { assertPartnerEvent } from './assert-partner-event.js';

export class GetPartnerSalesReport {
  constructor(
    private readonly source: PartnerSalesGoldSource,
    private readonly owners: PartnerEventOwners | undefined,
    private readonly recommendations?: Pick<PartnerRecommendationBook, 'list'>,
  ) {}

  async run(eventId: string, tenantId: string): Promise<PartnerSalesReport> {
    await assertPartnerEvent(this.owners, eventId, tenantId);
    const row = await this.#opened(eventId);
    return salesReportOf(row, (await this.recommendations?.list(eventId)) ?? []);
  }

  /** 겹쳐 볼 지난 회차의 판매 속도. 견줄 회차도 같은 파트너의 것이어야 한다 */
  async pace(eventId: string, tenantId: string): Promise<PartnerSalesPace> {
    await assertPartnerEvent(this.owners, eventId, tenantId);
    return salesPaceOf(await this.#opened(eventId));
  }

  async #opened(eventId: string): Promise<PartnerSalesGoldRow> {
    let row;
    try {
      row = await this.source.salesReport(eventId);
    } catch (e) {
      if (e instanceof PartnerGoldFailure) throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);
      throw e;
    }
    if (!row?.isQualityOk) throw new PartnerReportProblem('sales-report-not-ready', 404, '공연 결과가 아직 없습니다');
    return row;
  }
}
