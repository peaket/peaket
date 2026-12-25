'use client';
// 커서로 이어 읽는 목록(docs/frontend.md §3.1.1 '이어 받는 질의'). 첫 쪽을 읽고 [ 더 보기 ]로 잇고, 처리한 뒤에는 보던 쪽만큼 다시 읽는다.
// 조건(queryKey)이 바뀌면 앞 조건의 읽기를 끊고 늦은 답을 버린다. 이어 읽기나 다시 읽기가 실패해도 보던 줄은 남는다.
import { useCallback, useMemo, useRef } from 'react';
import { FRESHNESS } from '@peaket/api-client/query';
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryKey } from '@tanstack/react-query';

export interface ListPage<T> {
  items: readonly T[];
  nextCursor: string | null;
}

export type PageReader<P> = (cursor: string | undefined, signal: AbortSignal) => Promise<P>;

export type PagedList<T, P> =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | {
      status: 'ready';
      items: readonly T[];
      /** 첫 쪽. 합계처럼 쪽마다 같은 값을 여기서 읽는다 */
      firstPage: P;
      nextCursor: string | null;
      more: 'idle' | 'loading' | 'failed';
      /** 줄을 둔 채 처음부터 다시 읽는 중인가. 그동안은 이어 읽지 않는다 */
      isRefreshing: boolean;
      /** 처리한 뒤 다시 읽기에 실패한 까닭. 줄은 앞서 읽은 것이다 */
      refreshError: unknown;
    };

export interface PagedListOptions<T, P> {
  /** 거르는 조건까지 넣은 키(apiKey). 조건이 다르면 다른 목록이다 */
  queryKey: QueryKey;
  /** 첫 쪽을 읽을 때 한 번 불러 조건을 정한다. 이어 읽기도 같은 조건을 쓴다('오늘'이 바뀌어도 같은 목록을 잇는다) */
  start: () => PageReader<P>;
  /** 줄마다의 ID. 순서가 밀려 다시 온 줄을 가려낸다. ID가 없는 자료면 빼고, 온 대로 모두 보인다 */
  idOf?: (item: T) => string;
  /** 'decision'은 돈·배송 처리처럼 지금 값으로 정하는 목록과 개인정보가 든 목록이다. 화면을 떠나면 버린다 */
  freshness?: 'account' | 'decision';
}

export interface PagedListControl<T, P> {
  list: PagedList<T, P>;
  /** 처음부터 새로 읽는다(그동안 읽는 중이다) */
  reload: () => void;
  readMore: () => void;
  /** 줄을 둔 채 보던 쪽만큼 다시 읽는다. 새 줄을 주고, 읽지 못했거나 그사이 조건이 바뀌면 null이다 */
  refresh: () => Promise<readonly T[] | null>;
}

/** 읽은 쪽이 여럿이면 다시 읽기도 그만큼이라, 창을 오가는 것만으로는 다시 읽지 않는다 */
const NOT_ON_RETURN = { refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export function usePagedList<T, P extends ListPage<T>>(options: PagedListOptions<T, P>): PagedListControl<T, P> {
  const queryClient = useQueryClient();
  // 값의 꼴이 한 쪽짜리 질의와 달라 키를 가른다
  const listKey = [...options.queryKey, 'pages'];
  const condition = JSON.stringify(listKey);
  const latest = useRef({ ...options, condition, listKey });
  latest.current = { ...options, condition, listKey };
  /** 지금 목록을 읽는 함수. 첫 쪽에서 정한 조건을 이어 읽기까지 쓴다 */
  const reader = useRef<{ condition: string; readPage: PageReader<P> } | null>(null);

  const query = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam, signal }) => {
      if (pageParam === undefined || reader.current?.condition !== condition) reader.current = { condition, readPage: latest.current.start() };
      return reader.current.readPage(pageParam, signal);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    ...FRESHNESS[options.freshness ?? 'account'],
    ...NOT_ON_RETURN,
  });

  const { data, fetchNextPage, refetch } = query;
  const items = useMemo(() => (data ? itemsOf(data, latest.current.idOf) : []), [data]);

  const reload = useCallback(() => void queryClient.resetQueries({ queryKey: latest.current.listKey, exact: true }), [queryClient]);

  const readMore = useCallback(() => {
    // 읽는 중이면 두지 않는다. 같은 틱에 두 번 눌러도 한 번만 간다
    if (queryClient.getQueryState(latest.current.listKey)?.fetchStatus === 'idle') void fetchNextPage();
  }, [queryClient, fetchNextPage]);

  const refresh = useCallback(async () => {
    const started = latest.current.condition;
    const result = await refetch();
    if (latest.current.condition !== started || result.isError || result.data === undefined) return null;
    return itemsOf(result.data, latest.current.idOf);
  }, [refetch]);

  return { list: listOf(), reload, readMore, refresh };

  function listOf(): PagedList<T, P> {
    if (data === undefined) return query.isError ? { status: 'failed', error: query.error } : { status: 'loading' };
    return {
      status: 'ready',
      items,
      firstPage: data.pages[0]!,
      nextCursor: data.pages.at(-1)!.nextCursor,
      more: moreOf(),
      isRefreshing: query.isRefetching,
      refreshError: query.isRefetchError ? query.error : null,
    };
  }

  function moreOf(): 'idle' | 'loading' | 'failed' {
    if (query.isFetchingNextPage) return 'loading';
    return query.isFetchNextPageError ? 'failed' : 'idle';
  }
}

/** 읽은 쪽들의 줄. 그사이 순서가 밀려 다시 온 줄은 앞의 것만 둔다 */
function itemsOf<T, P extends ListPage<T>>({ pages }: InfiniteData<P, unknown>, idOf: ((item: T) => string) | undefined): readonly T[] {
  if (!idOf) return pages.flatMap((page) => page.items);
  const byId = new Map<string, T>();
  for (const page of pages) for (const item of page.items) if (!byId.has(idOf(item))) byId.set(idOf(item), item);
  return [...byId.values()];
}
