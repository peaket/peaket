'use client';
// SCR-062 라이브 경로(F-07-12). ?state=가 없을 때 목록과 할 일을 따로 읽어 HomeLiveView에 넘긴다.
// 한쪽이 실패해도 다른 쪽은 그리고, 실패한 것만 다시 읽는다(ADR-0520 결정 1).
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { problemMessage } from '@/shared/api/problem';
import type { PartnerHomeQuery } from '@/shared/api/partner-live';
import { useAsync } from '@/shared/ui/Async';
import { takeFirstTodo } from '../model/first-requests';
import { getPartnerTodoSummary } from '../model/home-request';
import { homeFiltersOf, homeHrefOf, homeQueryOf, homeRowsOf, todoCardsOf, type HomeFilterValues } from '../model/live';
import { useProductionList, type ProductionList } from '../model/use-production-list';
import { HomeLiveView, type HomeViewMode } from './live-view';

const queryOf = (filters: HomeFilterValues) => homeQueryOf(filters, new Date()) as PartnerHomeQuery;

const modeOf = (list: ProductionList): HomeViewMode => {
  if (list.status === 'loading') return 'loading';
  if (list.status === 'failed') return 'error';
  return list.items.length === 0 ? 'empty' : 'ready';
};

const failureText = (error: unknown): string =>
  (error as { status?: number } | undefined)?.status === 400 ? '조건을 다시 확인해 주세요' : problemMessage(error, '잠시 뒤 다시 시도해 주세요.');

/** 서버가 읽은 검색 값(주소 그대로). 클라이언트 훅(useSearchParams)을 기다리지 않고 첫 화면부터 같은 조건으로 부른다(CIFIX-WB ⑤) */
export function LivePartnerHome({ qs }: { qs: string }) {
  const router = useRouter();
  const params = useMemo(() => new URLSearchParams(qs), [qs]);
  const filters = homeFiltersOf(params);
  const { list, reload, readMore } = useProductionList(JSON.stringify(filters), () => queryOf(filters));
  const todo = useAsync('todo-summary', (signal) => takeFirstTodo() ?? getPartnerTodoSummary(signal));
  const isReady = list.status === 'ready';

  return (
    <HomeLiveView
      mode={modeOf(list)}
      rows={isReady ? homeRowsOf({ items: [...list.items], nextCursor: list.nextCursor }) : []}
      message={list.status === 'failed' ? failureText(list.error) : null}
      onRetry={reload}
      todo={todo.status === 'loading' ? undefined : todo.status === 'error' ? null : todoCardsOf(todo.data)}
      onRetryTodo={todo.reload}
      filters={filters}
      hasConditions={Object.keys(queryOf(filters)).length > 0}
      onSearch={(next) => router.push(homeHrefOf(next, params))}
      more={isReady && list.nextCursor !== null ? list.more : null}
      onMore={readMore}
    />
  );
}
