// SCR-030 명령 목록의 화면 상태와 걸러 보기. 읽기는 연결 화면의 syncCommands가 하고, 여기서 고른 상태·유형은 서버 목록에도 싣는다(F-07-4 T2).
import { type RefObject, useMemo, useRef, useState } from 'react';
import { filterCommands, type commandListFilterOf, type CommandRow, type CommandStateValue } from './commands';
import type { CommandListFilters, CommandSync } from './command-sync';

export type CommandListLoad = { kind: 'loading' } | { kind: 'ready'; items: CommandRow[]; nextCursor: string | null } | { kind: 'error'; message: string };

export function useCommandList(urlFilter: ReturnType<typeof commandListFilterOf>, syncRef: RefObject<CommandSync | null>) {
  const [load, setLoad] = useState<CommandListLoad>({ kind: 'loading' });
  const [stateFilter, setStateFilter] = useState<CommandStateValue | 'ALL'>(() => (urlFilter.state.length === 1 ? urlFilter.state[0]! : 'ALL'));
  const [typeFilter, setTypeFilter] = useState<string | 'ALL'>(() => (urlFilter.type.length === 1 ? urlFilter.type[0]! : 'ALL'));
  const [query, setQuery] = useState('');
  /** 서버 목록 필터: 처음엔 목록 주소의 값, 화면에서 고르면 그 값. type은 계약이 한 값만 받아 여럿이면 비운다 */
  const listFilter = useRef<CommandListFilters>({
    ...(urlFilter.state.length > 0 ? { state: urlFilter.state } : {}),
    ...(urlFilter.type.length === 1 ? { type: urlFilter.type[0]! } : {}),
  });

  const items = load.kind === 'ready' ? load.items : [];
  const filtered = useMemo(() => filterCommands(items, { state: stateFilter, type: typeFilter, query }), [items, stateFilter, typeFilter, query]);

  /** 화면에서 필터를 바꾸면 주소에서 읽은 초기 필터 대신 그 값을 서버 목록에도 싣는다 */
  const changeStateFilter = (value: CommandStateValue | 'ALL') => {
    setStateFilter(value);
    const next: CommandListFilters = {
      ...(value !== 'ALL' ? { state: [value] } : {}),
      ...(listFilter.current.type ? { type: listFilter.current.type } : {}),
    };
    listFilter.current = next;
    syncRef.current?.setFilters(next);
  };
  const changeTypeFilter = (value: string | 'ALL') => {
    setTypeFilter(value);
    const next: CommandListFilters = {
      ...(listFilter.current.state ? { state: listFilter.current.state } : {}),
      ...(value !== 'ALL' ? { type: value } : {}),
    };
    listFilter.current = next;
    syncRef.current?.setFilters(next);
  };

  return { load, setLoad, listFilter, items, filtered, stateFilter, changeStateFilter, typeFilter, changeTypeFilter, query, setQuery };
}

export type CommandListState = ReturnType<typeof useCommandList>;
