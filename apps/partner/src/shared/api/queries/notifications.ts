// 셸의 알림함과 읽지 않은 수(ADR-0509). 셸이 첫 화면에 싣는 파일이라 실행부는 늦게 가져온다(docs/frontend.md §5.8).
import { FRESHNESS, pollEvery } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { PartnerNotificationPage, PartnerNotificationUnreadCount } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';

const UNREAD_POLL_MS = 60_000;

/** 읽지 않은 수. 화면이 보일 때만 1분마다 묻고, 다시 보이면 바로 묻는다. 자동 조회는 사람 입력이 아니다(ADR-0505) */
export const unreadCountQuery = queryOptions({
  queryKey: apiKey('/v1/partner/notification-unread-count'),
  queryFn: async ({ signal }) => {
    const { partnerApi, OPERATIONS } = await import('@/shared/api');
    return partnerApi().request<PartnerNotificationUnreadCount>(OPERATIONS.getPartnerNotificationUnreadCount, { signal });
  },
  staleTime: 0,
  refetchInterval: pollEvery(UNREAD_POLL_MS),
});

/** 알림함 목록. 열 때마다 새로 읽는다 */
export const noticesQuery = infiniteQueryOptions({
  queryKey: [...apiKey('/v1/partner/notifications'), 'pages'],
  queryFn: async ({ pageParam, signal }) => {
    const { partnerApi, OPERATIONS } = await import('@/shared/api');
    return partnerApi().request<PartnerNotificationPage>(OPERATIONS.listPartnerNotifications, { ...(pageParam === null ? {} : { query: { cursor: pageParam } }), signal });
  },
  initialPageParam: null as string | null,
  getNextPageParam: (page) => page.nextCursor,
  ...FRESHNESS.decision,
});
