// 회차 알림 신청의 서버 값(GET /v1/subscriptions). 홈의 종 토글이 회차들의 상태를, 관심 공연 화면이 목록을 읽는다.
// 브라우저에서만 돌고 화면은 늦게 가져온다.
import { apiKey } from '@peaket/api-client/query/key';
import { lateSource, type LateSource } from '@peaket/api-client/query';
import { listSubscriptions } from '@peaket/api-client/endpoints/identity';
import type { ListSubscriptions200, SubscriptionState } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { ensureBrowserApi, withFanRefresh } from '@/shared/api';
import { OWN_CHOICES, webQueryClient } from '@/shared/api/query-client';
import { browserClock } from '@/shared/lib/clock';

/** 회차들의 신청 상태. eventIds는 쉼표로 이은 회차 ID(최대 50개, openapi listSubscriptions) */
export const subscriptionStatesQuery = (eventIds: string) =>
  queryOptions({
    queryKey: apiKey('/v1/subscriptions', { query: { eventIds } }),
    queryFn: async ({ signal }) => {
      ensureBrowserApi();
      const sent = performance.now();
      const { data, headers } = await withFanRefresh(() => listSubscriptions({ eventIds }, { signal }));
      // 캐시하지 않는 응답이라 Date가 지금 서버 시각이다(docs/frontend.md §3.3 '그 밖의 화면')
      browserClock().addDateHeader(headers.get('date'), sent, performance.now());
      return data;
    },
    ...OWN_CHOICES,
  });

const openEventsOf = ({ items }: ListSubscriptions200): ReadonlySet<string> => new Set((items ?? []).flatMap((s) => (s.eventId && s.open ? [s.eventId] : [])));

/** 첫 화면이 늦게 듣는 '오픈 알림을 신청한 회차'(useLateQuery) */
export const lateOpenAlerts = (eventIds: string): LateSource<ReadonlySet<string>> => lateSource(webQueryClient(), { ...subscriptionStatesQuery(eventIds), select: openEventsOf });

/** 회차 하나의 신청 상태(useLateQuery) */
export const lateSubscriptions = (eventId: string): LateSource<readonly SubscriptionState[]> => lateSource(webQueryClient(), { ...subscriptionStatesQuery(eventId), select: ({ items }) => items ?? [] });

/** 신청을 켜거나 끈 것이 서버에 남았다. 받아 둔 회차 상태에 바뀐 칸만 넣고, 목록은 다음에 여는 화면이 새로 받는다 */
export function subscriptionChanged(client: QueryClient, eventId: string, change: Partial<SubscriptionState>): void {
  const path = apiKey('/v1/subscriptions')[0];
  void client.invalidateQueries({ queryKey: [path], refetchType: 'none' });
  client.setQueriesData<ListSubscriptions200>(
    {
      queryKey: [path],
      predicate: ({ queryKey: [, params] }) => ((params as { eventIds?: string } | undefined)?.eventIds ?? '').split(',').includes(eventId),
    },
    (old) => old && { ...old, items: [...(old.items ?? []).filter((s) => s.eventId !== eventId), { ...old.items?.find((s) => s.eventId === eventId), eventId, ...change }] },
  );
}
