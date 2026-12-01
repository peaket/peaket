// 파트너 부정 예매 조치 집계 읽기(GET /v1/partner/events/{eventId}/fraud-report, FR-074, POL-046 ⑧, SCR-027 '부정 예매 조치').
// 소속 테넌트 회차만. 온세일 윈도우(판매 시작 + 1시간 [가정]) 전이거나 기록이 아직 없으면 404 fraud-report-not-ready다.
// 집계는 증거 묶음 PROMOTER CSV와 같은 계산·같은 칸 합치기이고, 하루 한 번 06:00 KST [가정]을 asOf로 적는다.
import { lastFraudReportAsOfMs, ONSALE_WINDOW_MS, promoterFraudReportOf, type PromoterFraudReport } from '../domain/partner-reports.js';
import { PartnerGoldFailure, PartnerReportProblem, type ClosedFraudCases, type PartnerEventOwners, type PartnerSalesGoldSource } from '../domain/ports.js';
import { assertPartnerEvent } from './assert-partner-event.js';

export class GetPartnerFraudReport {
  constructor(
    private readonly source: PartnerSalesGoldSource,
    private readonly owners: PartnerEventOwners | undefined,
    private readonly cases: ClosedFraudCases | undefined,
    private readonly now: () => number,
  ) {}

  async run(eventId: string, tenantId: string): Promise<PromoterFraudReport> {
    await assertPartnerEvent(this.owners, eventId, tenantId);
    if (!this.cases) throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);

    let openAtMs: number | null;
    try {
      openAtMs = await this.source.eventOpenAtMs(eventId);
    } catch (e) {
      if (e instanceof PartnerGoldFailure) throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);
      throw e;
    }
    const nowMs = this.now();
    if (openAtMs === null || nowMs < openAtMs + ONSALE_WINDOW_MS) {
      throw new PartnerReportProblem('fraud-report-not-ready', 404, '부정 예매 리포트가 아직 없습니다');
    }

    let closed;
    try {
      closed = await this.cases.listClosed(eventId);
    } catch {
      throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);
    }
    return promoterFraudReportOf({ eventId, asOfMs: lastFraudReportAsOfMs(nowMs), cases: closed });
  }
}
