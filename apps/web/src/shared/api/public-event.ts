// 회차 공개 요약(GET /v1/events/{eventId}, 쿠키 없는 CDN 응답)의 질의. 팬 웹의 여러 화면이 같은 회차를 나눠 읽는다.
// 스태프 호스트는 같은 출처로 읽는 entities/event-summary/browser.ts의 읽기 도구를 쓴다(ADR-0490).
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getEvent } from '@peaket/api-client/endpoints/catalog';
import type { EventPublicSummary } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { ensureBrowserApi } from '.';
import { webQueryClient } from './query-client';

export { webQueryClient };

export const publicEventQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/events/{eventId}', { params: { eventId } }),
    queryFn: async ({ signal }) => {
      ensureBrowserApi();
      return (await getEvent(eventId, { signal })).data;
    },
    ...FRESHNESS.publicContent,
  });

export const latePublicEvent = (eventId: string): LateSource<EventPublicSummary> => lateSource(webQueryClient(), publicEventQuery(eventId));

/** 티켓 화면에 적을 회차의 공연 정보. 표의 응답에는 회차 번호만 있다. 읽지 못해도 화면은 계속되므로 던지지 않고 null을 준다 */
export const eventOfTicket = (client: QueryClient, eventId: string | undefined): Promise<EventPublicSummary | null> =>
  eventId ? client.fetchQuery(publicEventQuery(eventId)).catch(() => null) : Promise.resolve(null);
