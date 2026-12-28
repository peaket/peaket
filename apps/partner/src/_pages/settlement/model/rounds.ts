// SCR-027 실제 공연의 회차 고르기 값(d5 §6.10). 서버의 회차를 하위 탭이 고르는 목록으로 바꾸고, 처음 고를 회차를 정한다.
// 하위 탭마다 볼 수 있는 때가 다르다: 명단은 판매 시작, 부정 예매 조치는 판매 시작 1시간 뒤, 판매 요약과 정산서는 회차 종료 다음 영업일이다(d5 §6.10, POL-040, settlement §4.1).
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';
import { saleNotStartedOf, type SaleNotStarted } from '@/shared/lib/sale-start';

/** 온세일 윈도우 [가정]. 이 시간이 지나야 부정 예매 조치를 집계한다(ops-svc partner-reports의 ONSALE_WINDOW_MS와 같은 값) */
const FRAUD_REPORT_AFTER_OPEN_MS = 3_600_000;

export interface SettlementRound {
  eventId: string;
  /** '10/25(일) 18:00 KST'. 취소된 회차는 뒤에 ' · 취소됨'이 붙는다 */
  label: string;
  /** 판매를 시작했으면 null */
  notStarted: SaleNotStarted | null;
  /** 아직 끝나지 않았으면 끝나는 시각(ISO). 끝났거나 취소됐으면 null */
  endsAt: string | null;
  /** 부정 예매 조치를 아직 집계하지 않으면 집계를 시작하는 시각(ISO), 집계하면 null. 판매를 시작하지 않은 회차는 notStarted가 먼저다 */
  fraudReportFrom: string | null;
}

/** 시작 시각 순. 계약은 응답의 차례를 정하지 않는다. 취소된 회차도 정산·환불을 보아야 하므로 빼지 않는다 */
export function settlementRoundsOf(detail: Pick<PartnerProductionOverview, 'events' | 'saleReview' | 'hasApprovalHistory'>, nowMs: number): SettlementRound[] {
  return [...detail.events]
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((e) => {
      const isCancelled = e.status === 'CANCELLED';
      const fraudReportAt = Date.parse(e.openAt) + FRAUD_REPORT_AFTER_OPEN_MS;
      return {
        eventId: e.eventId,
        label: `${kstStamp(e.startsAt)}${isCancelled ? ' · 취소됨' : ''}`,
        notStarted: saleNotStartedOf(e, detail, nowMs),
        endsAt: !isCancelled && nowMs < Date.parse(e.endsAt) ? e.endsAt : null,
        fraudReportFrom: !isCancelled && nowMs < fraudReportAt ? new Date(fraudReportAt).toISOString() : null,
      };
    });
}

/** 주소의 ?round=가 이 공연의 회차면 그 회차, 아니면 첫 회차다. 회차가 없으면 undefined */
export function startRoundOf(rounds: readonly SettlementRound[], round: string | undefined): string | undefined {
  return (rounds.find((r) => r.eventId === round) ?? rounds[0])?.eventId;
}
