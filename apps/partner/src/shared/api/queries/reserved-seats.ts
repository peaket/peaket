// 유보석과 초대권의 읽기(SCR-075). 바꾼 뒤에는 rereadReservedSeats 하나만 부른다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';

const live = () => import('@/shared/api/partner-live');

export const reservedSeatBoardQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/reserved-seats', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).getReservedSeatBoard(eventId, signal),
    ...FRESHNESS.decision,
  });

/** 추가 오픈(ADR-0707). 유보석의 풀 시각과 짝이라 함께 다시 읽는다 */
export const extraOpensQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/extra-opens', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).listExtraOpens(eventId, signal),
    ...FRESHNESS.decision,
  });

/** 구역의 좌석. 팬이 계속 잡고 놓으므로 창을 열 때마다 새로 읽는다 */
export const reservableSeatsQuery = (eventId: string, sectionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/reservable-seats', { params: { eventId }, query: { sectionId } }),
    queryFn: async ({ signal }) => (await live()).listReservableSeats(eventId, sectionId, signal),
    ...FRESHNESS.decision,
  });

/** 받는 사람의 이름이 들어 떠나면 버린다. 볼 때마다 접속기록이 남아 저절로 다시 읽지 않는다 */
export const invitationsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/invitations', { params: { eventId } }),
    queryFn: async ({ signal }) => (await live()).listInvitations(eventId, signal),
    ...FRESHNESS.decision,
  });

export async function rereadReservedSeats(queryClient: QueryClient, eventId: string): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: reservedSeatBoardQuery(eventId).queryKey }),
    queryClient.invalidateQueries({ queryKey: invitationsQuery(eventId).queryKey }),
    queryClient.invalidateQueries({ queryKey: extraOpensQuery(eventId).queryKey }),
    // 구역을 빼면 그 회차의 모든 구역이다
    queryClient.invalidateQueries({ queryKey: apiKey('/v1/partner/events/{eventId}/reservable-seats', { params: { eventId } }) }),
  ]);
}
