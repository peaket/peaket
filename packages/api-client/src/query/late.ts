// 첫 화면 JS에 TanStack Query를 싣지 않는 화면(소비자 웹의 정적 공연 페이지)이 같은 캐시를 읽는 길(docs/frontend.md §3.1.1 '첫 화면 JS', §5.8).
// 화면은 이 파일(react만 가져온다)로 듣고, 질의·캐시는 load가 import()로 늦게 가져온다. 그 밖의 화면은 보통의 useQuery를 쓴다.
import { useEffect, useState } from 'react';
import type { LateSource } from './late-source';

export type LateRead<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: unknown; retry: () => void };

/** 기다리는 동안 늘 같은 객체다. 그릴 때마다 새로 만들면 이 값을 의존성으로 쓰는 효과와 useMemo가 매번 다시 돌아, 값을 부모에 올리는 화면이 끝없이 다시 그려진다 */
const LOADING = { status: 'loading' } as const;

/**
 * key가 바뀌면 새 질의를 듣는다. 그 순간부터 loading이라 앞 key의 값을 새 key의 것처럼 보이지 않는다.
 * load가 null이면 묻지 않고 loading에 머문다(물을 것이 아직 없을 때)
 */
export function useLateQuery<T>(key: string, load: ((key: string) => Promise<LateSource<T>>) | null): LateRead<T> {
  const [seen, setSeen] = useState<{ key: string; read: LateRead<T> }>();
  const [attempt, setAttempt] = useState(0);
  // load는 모듈에 둔 함수를 넘긴다. 그리는 자리에서 만든 함수면 그릴 때마다 다시 듣는다
  useEffect(() => {
    if (!load) return;
    let isWatching = true;
    let stop: (() => void) | undefined;
    const show = (read: LateRead<T>) => setSeen({ key, read });
    load(key).then(
      (watch) => {
        if (isWatching) stop = watch(show);
      },
      // 늦게 싣는 덩어리를 받지 못했다. 다시 시도하면 처음부터 받는다
      (error: unknown) => isWatching && show({ status: 'error', error, retry: () => setAttempt(attempt + 1) }),
    );
    return () => {
      isWatching = false;
      stop?.();
    };
  }, [key, load, attempt]);
  return seen?.key === key ? seen.read : LOADING;
}
