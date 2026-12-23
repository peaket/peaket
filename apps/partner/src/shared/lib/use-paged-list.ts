'use client';
// 커서로 이어 읽는 목록. 첫 쪽을 읽고 [ 더 보기 ]로 잇고, 처리한 뒤에는 보던 만큼 다시 읽는다.
// 조건(key)이 바뀌면 앞 조건의 읽기를 끊고 늦은 답을 버린다. 이어 읽기나 다시 읽기가 실패해도 보던 줄은 남는다.
import { useCallback, useEffect, useRef, useState } from 'react';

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
      /** 처리한 뒤 다시 읽기에 실패한 까닭. 줄은 앞서 읽은 것이다 */
      refreshError: unknown;
    };

export interface PagedListOptions<T, P> {
  /** 조건이 같은지 견주는 글 */
  key: string;
  /** 첫 쪽을 읽을 때 한 번 불러 조건을 정한다. 이어 읽기도 같은 조건을 쓴다('오늘'이 바뀌어도 같은 목록을 잇는다) */
  start: () => PageReader<P>;
  idOf: (item: T) => string;
}

export interface PagedListControl<T, P> {
  list: PagedList<T, P>;
  /** 처음부터 새로 읽는다(그동안 읽는 중이다) */
  reload: () => void;
  readMore: () => void;
  /** 줄을 둔 채 보던 만큼 다시 읽는다. 새 줄을 주고, 읽지 못했거나 그사이 다른 읽기로 바뀌면 null이다 */
  refresh: () => Promise<readonly T[] | null>;
}

const LOADING = { status: 'loading' } as const;

export function usePagedList<T, P extends ListPage<T>>(options: PagedListOptions<T, P>): PagedListControl<T, P> {
  const { key } = options;
  const [read, setRead] = useState<{ key: string; list: PagedList<T, P> }>({ key, list: LOADING });
  const latest = useRef(options);
  latest.current = options;
  const list = read.key === key ? read.list : LOADING;
  const listRef = useRef<PagedList<T, P>>(list);
  listRef.current = list;
  /** 지금 도는 읽기. 새 읽기가 앞의 것을 끊는다 */
  const running = useRef<{ abort: AbortController; kind: 'first' | 'more' | 'refresh' } | null>(null);
  const reader = useRef<PageReader<P> | null>(null);

  const begin = useCallback((kind: 'first' | 'more' | 'refresh') => {
    running.current?.abort.abort();
    const mine = { abort: new AbortController(), kind };
    running.current = mine;
    const { key: startedKey } = latest.current;
    return {
      signal: mine.abort.signal,
      /** 이 읽기가 아직 지금 것일 때만 그린다 */
      settle(next: PagedList<T, P>): boolean {
        if (mine.abort.signal.aborted) return false;
        running.current = null;
        setRead({ key: startedKey, list: next });
        return true;
      },
      show: (next: PagedList<T, P>) => setRead({ key: startedKey, list: next }),
    };
  }, []);

  const reload = useCallback(() => {
    const turn = begin('first');
    const readPage = latest.current.start();
    reader.current = readPage;
    turn.show(LOADING);
    readPage(undefined, turn.signal).then(
      (page) => turn.settle(readyOf(page.items, page, page.nextCursor)),
      (error: unknown) => turn.settle({ status: 'failed', error }),
    );
  }, [begin]);

  const readMore = useCallback(() => {
    const now = listRef.current;
    // 읽는 중이면 두지 않는다. 다시 읽는 중에 이으면 옛 줄 뒤에 새 줄이 붙는다
    if (now.status !== 'ready' || now.nextCursor === null || running.current !== null || reader.current === null) return;
    const turn = begin('more');
    turn.show({ ...now, more: 'loading' });
    reader.current(now.nextCursor, turn.signal).then(
      (page) => turn.settle({ ...now, items: appendNew(now.items, page.items, latest.current.idOf), nextCursor: page.nextCursor, more: 'idle' }),
      () => turn.settle({ ...now, more: 'failed' }),
    );
  }, [begin]);

  const refresh = useCallback(async () => {
    const now = listRef.current;
    const readPage = reader.current;
    if (now.status !== 'ready' || readPage === null) {
      reload();
      return null;
    }
    const turn = begin('refresh');
    if (now.more === 'loading') turn.show({ ...now, more: 'idle' });
    try {
      const firstPage = await readPage(undefined, turn.signal);
      let items = appendNew<T>([], firstPage.items, latest.current.idOf);
      let { nextCursor } = firstPage;
      while (nextCursor !== null && items.length < now.items.length) {
        const page = await readPage(nextCursor, turn.signal);
        items = appendNew(items, page.items, latest.current.idOf);
        nextCursor = page.nextCursor;
      }
      return turn.settle(readyOf(items, firstPage, nextCursor)) ? items : null;
    } catch (error) {
      turn.settle({ ...now, more: 'idle', refreshError: error ?? new Error('다시 읽기 실패') });
      return null;
    }
  }, [begin, reload]);

  useEffect(() => {
    reload();
    return () => running.current?.abort.abort();
  }, [key, reload]);

  return { list, reload, readMore, refresh };

  function readyOf(items: readonly T[], firstPage: P, nextCursor: string | null): PagedList<T, P> {
    return { status: 'ready', items, firstPage, nextCursor, more: 'idle', refreshError: null };
  }
}

/** 그사이 순서가 밀려 다시 온 줄은 앞의 것만 둔다 */
function appendNew<T>(before: readonly T[], next: readonly T[], idOf: (item: T) => string): readonly T[] {
  const seen = new Set(before.map(idOf));
  return [...before, ...next.filter((item) => !seen.has(idOf(item)))];
}
