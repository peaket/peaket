// 파트너 부정 예매 조치 집계 읽기(GET /v1/partner/events/{eventId}/fraud-report, FR-074, POL-046 ⑧, SCR-027 '부정 예매 조치').
// 소속 테넌트 회차만. 온세일 윈도우(판매 시작 + 1시간 [가정]) 전이면 404 fraud-report-not-ready다.
// 판매 시작 시각은 소속을 확인할 때 읽은 core 판매 설정의 값이다. 사건은 조사 저장소에만 있어 야간 집계(gold)를 읽지 않는다.
// 집계는 증거 묶음 PROMOTER CSV와 같은 계산·같은 칸 합치기이고, 하루 한 번 06:00 KST [가정]을 asOf로 적는다.
import { lastFraudReportAsOfMs, ONSALE_WINDOW_MS, promoterFraudReportOf, type PromoterFraudReport } from '../domain/partner-reports.js';
import { PartnerReportProblem, type ClosedFraudCases, type PartnerEventOwners } from '../domain/ports.js';
import { assertPartnerEvent } from './assert-partner-event.js';

export class GetPartnerFraudReport {
  constructor(
    private readonly owners: PartnerEventOwners | undefined,
    private readonly cases: ClosedFraudCases | undefined,
    private readonly now: () => number,
  ) {}

  async run(eventId: string, tenantId: string): Promise<PromoterFraudReport> {
    const { opensAtMs } = await assertPartnerEvent(this.owners, eventId, tenantId);
    if (!this.cases || opensAtMs === undefined) throw new PartnerReportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', 60);

    const nowMs = this.now();
    if (nowMs < opensAtMs + ONSALE_WINDOW_MS) {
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
