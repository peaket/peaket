// useLateQuery(late.ts)가 늦게 가져오는 쪽. 캐시의 질의 하나를 들을 거리로 바꾼다.
import { QueryObserver, notifyManager, type QueryClient, type QueryKey, type QueryObserverOptions } from '@tanstack/react-query';
import type { LateRead } from './late';

/** 지금 값을 바로 한 번, 그 뒤 바뀔 때마다 알린다. 돌려준 함수로 그만 듣는다 */
export type LateSource<T> = (show: (read: LateRead<T>) => void) => () => void;

export function lateSource<TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  client: QueryClient,
  options: QueryObserverOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
): LateSource<TData> {
  const observer = new QueryObserver(client, options);
  // 캐시가 비워지면(로그아웃) 듣던 질의가 캐시에서 빠진다. 새 질의를 만들어 이어 듣게 한다
  const followCache = () => {
    const watched = observer.getCurrentQuery();
    const cached: unknown = client.getQueryCache().get(watched.queryHash);
    if (cached !== watched) observer.setOptions(options);
  };
  const read = (): LateRead<TData> => {
    const { data, isError, isFetching, error } = observer.getCurrentResult();
    if (data !== undefined) return { status: 'ready', data };
    // 실패한 뒤 다시 묻는 동안은 받는 중이다
    return isError && !isFetching ? { status: 'error', error, retry: () => void observer.refetch() } : { status: 'loading' };
  };
  return (show) => {
    // useQuery처럼 바뀜을 한 박자 모아 알린다. 바로 알리면 캐시를 비우는 도중에 followCache가 아직 남은 질의를 본다
    const stop = observer.subscribe(
      notifyManager.batchCalls(() => {
        followCache();
        show(read());
      }),
    );
    show(read());
    return stop;
  };
}
