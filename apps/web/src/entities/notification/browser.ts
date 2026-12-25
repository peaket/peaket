// 내 알림의 서버 값. 머리의 배지·팝오버와 알림함(SCR-072)이 같은 캐시를 읽어, 한쪽에서 읽음으로 바꾸면 다른 쪽도 바로 바뀐다.
// 브라우저에서만 돌고 화면은 늦게 가져온다. 개인 알림은 브라우저 저장소에 남기지 않는다(d5 §5.36).
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import {
  createNotificationRead,
  createNotificationReadAll,
  getGetNotificationUnreadCountQueryKey,
  getListNotificationsQueryKey,
  getNotificationUnreadCount,
  listNotifications,
} from '@peaket/api-client/endpoints/identity';
import type { GetNotificationUnreadCount200, ListNotifications200 } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type Query, type QueryClient } from '@tanstack/react-query';
import { readFan, withFanRefresh } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { appendNotificationPage, notificationItems, type NotificationItem } from './model';

const PAGE_SIZE = 20;
/** 팝오버에 보일 최근 알림 수 */
const RECENT = { limit: 5 };

const itemsOf = ({ items }: ListNotifications200): NotificationItem[] => notificationItems(items, Date.now());

export interface NotificationInbox {
  items: NotificationItem[];
  unreadCount: number;
}

const inboxOf = ({ pages }: InfiniteData<ListNotifications200>): NotificationInbox => ({
  items: pages.map(itemsOf).reduce(appendNotificationPage, []),
  unreadCount: pages.at(-1)?.unreadCount ?? 0,
});

export interface InboxFilter {
  unreadOnly: boolean;
  /** 쉼표로 이은 분류. 없으면 전체다 */
  category: string | undefined;
}

/** 알림함 목록. [더 보기]로 이어 받은 쪽까지 하나의 값이고 탭·분류마다 따로 둔다 */
export const inboxQuery = ({ unreadOnly, category }: InboxFilter) => {
  const params = { limit: PAGE_SIZE, ...(unreadOnly ? { unreadOnly } : {}), ...(category ? { category } : {}) };
  return infiniteQueryOptions({
    queryKey: [...getListNotificationsQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => readFan(() => listNotifications({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }, { signal })),
    initialPageParam: null as string | null,
    // 서버가 같은 커서를 다시 주면 목록이 끝난 것으로 본다(무한 [더 보기]를 막는다)
    getNextPageParam: ({ nextCursor }, _pages, _cursor, asked) => (nextCursor && !asked.includes(nextCursor) ? nextCursor : null),
    select: inboxOf,
    ...FRESHNESS.account,
  });
};

const recentQuery = queryOptions({
  queryKey: getListNotificationsQueryKey(RECENT),
  queryFn: ({ signal }) => readFan(() => listNotifications(RECENT, { signal })),
  select: itemsOf,
  ...FRESHNESS.account,
});

const unreadCountQuery = queryOptions({
  queryKey: getGetNotificationUnreadCountQueryKey(),
  queryFn: ({ signal }) => readFan(() => getNotificationUnreadCount({ signal })),
  select: ({ count }) => count,
  ...FRESHNESS.account,
});

/** 머리 배지와 팝오버가 늦게 듣는 값(useLateQuery) */
export const lateUnreadCount = (): LateSource<number> => lateSource(webQueryClient(), unreadCountQuery);
export const lateRecentNotifications = (): LateSource<NotificationItem[]> => lateSource(webQueryClient(), recentQuery);

/** 팝오버를 열었다. 받은 지 30초가 지난 값만 새로 받는다 */
export function refreshHeader(): void {
  for (const { queryKey } of [unreadCountQuery, recentQuery]) void webQueryClient().refetchQueries({ queryKey, exact: true, stale: true }, { cancelRefetch: false });
}

type Inbox = InfiniteData<ListNotifications200>;
const pagesOf = (data: ListNotifications200 | Inbox): ListNotifications200[] => ('pages' in data ? data.pages : [data]);
const ALL = Symbol('모든 알림');

/** 받아 둔 모든 목록과 배지에서 읽음으로 바꾼다. 안 읽음 목록에서는 뺀다(서버 unreadOnly와 같은 모양). 되돌리는 함수를 준다 */
async function markRead(client: QueryClient, target: string | typeof ALL): Promise<() => void> {
  // 첫 답을 기다리는 질의는 끊지 않는다. 끊으면 답 없이 멈춘다
  const loaded = (queryKey: readonly unknown[]): Query[] => client.getQueryCache().findAll({ queryKey, predicate: ({ state }) => state.data !== undefined });
  const lists = loaded([getListNotificationsQueryKey()[0]]);
  const touched = [...lists, ...loaded(unreadCountQuery.queryKey)];
  await Promise.all(touched.map(({ queryKey }) => client.cancelQueries({ queryKey, exact: true })));
  const before = touched.map(({ queryKey, state }) => [queryKey, state.data] as const);

  const isTarget = ({ notificationId, readAt }: ListNotifications200['items'][number]): boolean => !readAt && (target === ALL || notificationId === target);
  const wasUnread = lists.some(({ state }) => pagesOf(state.data as ListNotifications200 | Inbox).some(({ items }) => items.some(isTarget)));
  const left = (count: number): number => (target === ALL ? 0 : Math.max(0, count - Number(wasUnread)));
  const readAt = new Date().toISOString();

  for (const { queryKey } of lists) {
    const isUnreadOnly = (queryKey[1] as { unreadOnly?: boolean } | undefined)?.unreadOnly === true;
    const change = (page: ListNotifications200): ListNotifications200 => ({
      ...page,
      items: isUnreadOnly ? page.items.filter((item) => !isTarget(item)) : page.items.map((item) => (isTarget(item) ? { ...item, readAt } : item)),
      // 모두 읽으면 안 읽음 목록에는 더 볼 쪽이 없다
      ...(isUnreadOnly && target === ALL ? { nextCursor: null } : {}),
      unreadCount: left(page.unreadCount),
    });
    client.setQueryData<ListNotifications200 | Inbox>(queryKey, (old) => old && ('pages' in old ? { ...old, pages: old.pages.map(change) } : change(old)));
  }
  client.setQueryData<GetNotificationUnreadCount200>(unreadCountQuery.queryKey, (old) => old && { ...old, count: left(old.count) });
  return () => {
    for (const [queryKey, data] of before) client.setQueryData(queryKey, data);
  };
}

async function readThen(client: QueryClient, target: string | typeof ALL, send: () => Promise<unknown>): Promise<void> {
  const undo = await markRead(client, target);
  try {
    await withFanRefresh(send);
  } catch (e) {
    undo();
    throw e;
  }
}

/** 읽음으로 바꾼다. 화면부터 바꾸고, 서버가 거절하면 되돌리고 던진다 */
export const readNotification = (id: string, client = webQueryClient()): Promise<void> => readThen(client, id, () => createNotificationRead(id));
export const readAllNotifications = (client: QueryClient): Promise<void> => readThen(client, ALL, () => createNotificationReadAll());
