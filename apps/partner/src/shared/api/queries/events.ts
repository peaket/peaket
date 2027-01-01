// 회차 하나의 운영 자료(취소 요청·정산서·보고·현장 운영·판매 현황) 읽기(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import type { PartnerEventCancellationStatus, SalesPeriod } from '@/shared/api/partner-live';
import { isProblem, problemName } from '@/shared/api/problem';

const live = () => import('@/shared/api/partner-live');

/** 그 회차의 취소·연기 요청 상태. 요청이 없으면(404 event-cancellation-not-requested) null이다. 없는 회차(not-found)는 던진다 */
export const cancellationQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/cancellation', { params: { eventId } }),
    queryFn: async ({ signal }): Promise<PartnerEventCancellationStatus | null> => {
      const { getEventCancellation } = await live();
      try {
        return await getEventCancellation(eventId, signal);
      } catch (e) {
        if (isProblem(e) && problemName(e) === 'event-cancellation-not-requested') return null;
        throw e;
      }
    },
    ...FRESHNESS.decision,
  });

/** 결제사별 정산서. 이의를 낼 수 있는지를 이 값으로 정한다 */
export const eventSettlementsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/settlements', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).listEventSettlements(eventId, signal),
    ...FRESHNESS.decision,
  });

/** 회차 취소·연기로 먼저 보낸 배상금의 합과 돌려받은 금액 */
export const eventCompensationQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/settlement-compensation', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getEventCompensation(eventId, signal),
    ...FRESHNESS.decision,
  });

/** 날짜별 판매표. 서버가 1분마다 새로 센다 */
export const dailySalesQuery = (eventId: string, period: SalesPeriod) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/daily-sales', { params: { eventId }, query: { ...period } }),
    queryFn: async ({ signal }) => (await live()).getPartnerEventDailySales(eventId, period, signal),
    ...FRESHNESS.account,
  });

/** 공연 결과(확정 집계) */
export const salesReportQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/report', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerEventReport(eventId, signal),
    ...FRESHNESS.account,
  });

/** 겹쳐 볼 지난 회차의 판매 속도 */
export const salesPaceQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/report-pace', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerEventSalesPace(eventId, signal),
    ...FRESHNESS.account,
  });

/** 부정 예매 조치 집계 */
export const fraudReportQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/fraud-report', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerEventFraudReport(eventId, signal),
    ...FRESHNESS.account,
  });

/** 명단 내려받기 기록의 첫 쪽. 방금 내려받은 것이 보이게 열 때마다 새로 읽고, 내려받은 사람의 이름이 들어 떠나면 버린다 */
export const attendeeExportsQuery = (eventId: string, limit: number) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/attendee-exports', { params: { eventId }, query: { limit } }),
    queryFn: async ({ signal }) => (await live()).listAttendeeExports(eventId, { limit }, signal),
    ...FRESHNESS.decision,
  });

/** 실시간 판매 현황. 떠난 화면의 옛 집계를 다시 보이지 않게 버리고, 다시 보이면 바로 묻는다(주기는 화면이 정한다) */
export const liveSnapshotQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/live-snapshot', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerLiveSnapshot(eventId, signal),
    staleTime: 0,
    gcTime: 0,
  });

/** 현장 운영 현황(기기 배치의 판도 여기서 읽는다). 다시 보이면 바로 묻는다 */
export const gateStatusQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/gate-status', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerEventGateStatus(eventId, signal),
    staleTime: 0,
    gcTime: 0,
  });

/** 매표소 판매(ADR-0648). 켤 수 있는지를 이 값으로 정해 열 때마다 새로 읽는다 */
export const boxOfficeQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/box-office', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getPartnerBoxOffice(eventId, signal),
    ...FRESHNESS.decision,
  });
