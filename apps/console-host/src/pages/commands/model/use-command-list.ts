// SCR-030 명령 기록의 화면 상태와 걸러 보기. 읽기는 연결 화면의 syncCommands가 하고, 여기서 고른 상태·유형은 서버 목록에도 싣는다(F-07-4 T2).
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandListFilters, CommandSync } from './command-sync';
import { ALL_COMMANDS, appendPage, commandFilterOf, filterCommands, mergeFirstPage, serverFilterOf, type CommandFilter, type CommandPage, type CommandRow } from './commands';

const NO_ROWS: readonly CommandRow[] = [];

export function useCommandList(search: string, syncRef: RefObject<CommandSync | null>) {
  const [filter, setFilter] = useState<CommandFilter>(() => commandFilterOf(new URLSearchParams(search)) ?? ALL_COMMANDS);
  const [query, setQuery] = useState('');
  /** 받은 목록. 아직 한 번도 받지 못했으면 null('0건'이 아니다) */
  const [page, setPage] = useState<CommandPage | null>(null);
  /** 마지막 읽기가 실패했다. 앞서 받은 줄은 그대로 둔다 */
  const [isStale, setStale] = useState(false);
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');
  /** 첫 조회부터 실을 서버 조건. 연결 화면이 다시 이을 때도 지금 조건으로 잇는다 */
  const serverFilter = useRef<CommandListFilters>(serverFilterOf(filter));

  const changeFilter = useCallback(
    (next: CommandFilter) => {
      setFilter(next);
      setMore('idle');
      serverFilter.current = serverFilterOf(next);
      syncRef.current?.setFilters(serverFilter.current);
    },
    [syncRef],
  );

  // 이미 이 화면에 있을 때 다른 화면의 링크(?state=·?type=)로 다시 들어오면 그 조건으로 바꾼다. 조건이 없는 주소로 옮길 때는 고른 것을 둔다
  const readSearch = useRef(search);
  useEffect(() => {
    if (readSearch.current === search) return;
    readSearch.current = search;
    const fromAddress = commandFilterOf(new URLSearchParams(search));
    if (fromAddress) changeFilter(fromAddress);
  }, [search, changeFilter]);

  const onList = useCallback((first: CommandPage) => {
    setPage((prev) => mergeFirstPage(prev, first));
    setStale(false);
  }, []);
  const onListError = useCallback(() => setStale(true), []);

  const loadMore = async () => {
    const cursor = page?.nextCursor;
    if (!cursor || !syncRef.current) return;
    setMore('loading');
    try {
      const next = await syncRef.current.more(cursor);
      if (next) setPage((prev) => (prev ? appendPage(prev, next) : next));
      setMore('idle');
    } catch {
      setMore('failed');
    }
  };

  const items = page?.items ?? NO_ROWS;
  const rows = useMemo(() => filterCommands(items, { ...filter, query }), [items, filter, query]);
  return { rows, isKnown: page !== null, isStale, hasMore: Boolean(page?.nextCursor), more, loadMore, filter, changeFilter, query, setQuery, serverFilter, onList, onListError };
}

export type CommandListState = ReturnType<typeof useCommandList>;
