// 첫 화면 JS에 TanStack Query를 싣지 않는 화면(소비자 웹의 정적 공연 페이지)이 같은 캐시를 읽는 길(docs/frontend.md §3.1.1 '첫 화면 JS', §5.8).
// 화면은 이 파일(react만 가져온다)로 듣고, 질의·캐시는 load가 import()로 늦게 가져온다. 그 밖의 화면은 보통의 useQuery를 쓴다.
import { useCallback, useEffect, useState } from 'react';
import type { LateSource } from './late-source';

export type LateRead<T> = { status: 'loading'; data: null } | { status: 'ready'; data: T } | { status: 'error'; data: null };

const LOADING = { status: 'loading', data: null } as const;
const FAILED = { status: 'error', data: null } as const;

/** key가 바뀌면 새 질의를 듣는다. 그 순간부터 loading이라 앞 key의 값을 새 key의 것처럼 보이지 않는다 */
export function useLateQuery<T>(key: string, load: (key: string) => Promise<LateSource<T>>): LateRead<T> {
  const [seen, setSeen] = useState<{ key: string; read: LateRead<T> }>({ key, read: LOADING });
  // load는 모듈에 둔 함수를 넘긴다. 그리는 자리에서 만든 함수면 그릴 때마다 다시 듣는다
  const listen = useCallback(() => {
    let isWatching = true;
    let stop: (() => void) | undefined;
    const show = (read: LateRead<T>) => {
      if (isWatching) setSeen({ key, read });
    };
    load(key).then(
      (source) => {
        if (!isWatching) return;
        const update = () => show(source.read());
        stop = source.subscribe(update);
        update();
      },
      () => show(FAILED),
    );
    return () => {
      isWatching = false;
      stop?.();
    };
  }, [key, load]);
  useEffect(listen, [listen]);
  return seen.key === key ? seen.read : LOADING;
}
