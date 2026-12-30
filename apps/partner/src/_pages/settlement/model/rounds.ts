// SCR-027 실제 공연의 회차 고르기 값(d5 §6.10). 서버의 회차를 하위 탭이 고르는 목록으로 바꾸고, 처음 고를 회차를 정한다.
// 하위 탭마다 볼 수 있는 때가 다르다: 명단은 판매 시작, 부정 예매 조치는 판매 시작 1시간 뒤, 공연 결과는 판매 시작 다음 영업일, 정산서는 회차 종료 다음 영업일이다(d5 §6.10, POL-040, settlement §4.1).
import type { PartnerHomeEvent, PartnerProductionOverview } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';
import { saleNotStartedOf, type SaleNotStarted } from '@/shared/lib/sale-start';

/** 온세일 윈도우 [가정]. 이 시간이 지나야 부정 예매 조치를 집계한다(ops-svc partner-reports의 ONSALE_WINDOW_MS와 같은 값) */
const FRAUD_REPORT_AFTER_OPEN_MS = 3_600_000;

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;
/** 오픈 결과를 여는 시각(한국 시각 10시 [가정]) */
const RESULT_OPENS_MS = 10 * 3_600_000;

/** 오픈 결과를 볼 수 있는 가장 이른 시각: 판매를 시작한 다음 날 10시. 주말과 공휴일은 서버가 안다 */
const earliestResultAt = (openAtMs: number): number => (Math.floor((openAtMs + KST_OFFSET_MS) / DAY_MS) + 1) * DAY_MS - KST_OFFSET_MS + RESULT_OPENS_MS;

export interface SettlementRound {
  eventId: string;
  /** '10/25(일) 18:00 KST'. 취소된 회차는 뒤에 ' · 취소됨'이 붙는다 */
  label: string;
  /** 판매를 시작했으면 null */
  notStarted: SaleNotStarted | null;
  /** 아직 끝나지 않았으면 끝나는 시각(ISO). 끝났거나 취소됐으면 null */
  endsAt: string | null;
  /** 오픈 결과가 나올 수 없는 때면 가장 이르게 볼 수 있는 시각(ISO), 나올 수 있으면 null */
  resultFrom: string | null;
  /** 부정 예매 조치를 아직 집계하지 않으면 집계를 시작하는 시각(ISO), 집계하면 null. 판매를 시작하지 않은 회차는 notStarted가 먼저다 */
  fraudReportFrom: string | null;
}

/** 시작 시각 순. 계약은 응답의 차례를 정하지 않는다. 취소된 회차도 정산·환불을 보아야 하므로 빼지 않는다 */
export function settlementRoundsOf(detail: Pick<PartnerProductionOverview, 'events' | 'saleReview' | 'hasApprovalHistory'>, nowMs: number): SettlementRound[] {
  return [...detail.events]
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((e) => {
      const isCancelled = e.status === 'CANCELLED';
      const resultAt = earliestResultAt(Date.parse(e.openAt));
      const fraudReportAt = Date.parse(e.openAt) + FRAUD_REPORT_AFTER_OPEN_MS;
      return {
        eventId: e.eventId,
        label: `${kstStamp(e.startsAt)}${isCancelled ? ' · 취소됨' : ''}`,
        notStarted: saleNotStartedOf(e, detail, nowMs),
        endsAt: !isCancelled && nowMs < Date.parse(e.endsAt) ? e.endsAt : null,
        resultFrom: !isCancelled && nowMs < resultAt ? new Date(resultAt).toISOString() : null,
        fraudReportFrom: !isCancelled && nowMs < fraudReportAt ? new Date(fraudReportAt).toISOString() : null,
      };
    });
}

/** 겹쳐 볼 수 있는 회차: 지금 보는 회차가 아니고 오픈 결과가 나왔을 것. 최근 것부터 */
export function pastRoundsOf(events: readonly PartnerHomeEvent[], currentEventId: string, nowMs: number): PartnerHomeEvent[] {
  return events
    .filter((e) => e.eventId !== currentEventId && !e.pending && e.status !== 'CANCELLED' && nowMs >= earliestResultAt(Date.parse(e.openAt)))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
}

/** 주소의 ?round=가 이 공연의 회차면 그 회차, 아니면 첫 회차다. 회차가 없으면 undefined */
export function startRoundOf(rounds: readonly SettlementRound[], round: string | undefined): string | undefined {
  return (rounds.find((r) => r.eventId === round) ?? rounds[0])?.eventId;
}
