'use client';
// SCR-062 라이브 경로(F-07-12). ?state=가 없을 때 목록과 할 일을 따로 읽어 HomeLiveView에 넘긴다.
// 한쪽이 실패해도 다른 쪽은 그리고, 실패한 것만 다시 읽는다(ADR-0520 결정 1).
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { problemMessage } from '@/shared/api/problem';
import type { PartnerHomeQuery, PartnerHomeTodo } from '@/shared/api/partner-live';
import { asyncReadOf, type AsyncState } from '@/shared/ui/Async';
import { homeFiltersOf, homeHrefOf, homeQueryOf, homeRowsOf, todoCardsOf, type HomeFilterValues, type TodoCard } from '../model/live';
import { todoSummaryQuery, useProductionList, type ProductionList } from '../model/queries';
import { HomeLiveView, type HomeViewMode } from './live-view';
import { MyDrafts } from './MyDrafts';

const queryOf = (filters: HomeFilterValues) => homeQueryOf(filters, new Date()) as PartnerHomeQuery;

const modeOf = (list: ProductionList): HomeViewMode => {
  if (list.status === 'loading') return 'loading';
  if (list.status === 'failed') return 'error';
  return list.items.length === 0 ? 'empty' : 'ready';
};

/** 읽는 중이면 undefined, 읽지 못했으면 null이다(HomeLiveView의 todo) */
const todoOf = (read: AsyncState<PartnerHomeTodo>): TodoCard[] | null | undefined => {
  if (read.status === 'loading') return undefined;
  return read.status === 'error' ? null : todoCardsOf(read.data);
};

const failureText = (error: unknown): string =>
  (error as { status?: number } | undefined)?.status === 400 ? '조건을 다시 확인해 주세요' : problemMessage(error, '잠시 뒤 다시 시도해 주세요.');

/** 서버가 읽은 검색 값(주소 그대로). 클라이언트 훅(useSearchParams)을 기다리지 않고 첫 화면부터 같은 조건으로 부른다(CIFIX-WB ⑤) */
export function LivePartnerHome({ qs }: { qs: string }) {
  const router = useRouter();
  const params = useMemo(() => new URLSearchParams(qs), [qs]);
  const filters = homeFiltersOf(params);
  const { list, reload, readMore } = useProductionList(filters, () => queryOf(filters));
  const todo = asyncReadOf(useQuery(todoSummaryQuery));
  const isReady = list.status === 'ready';

  return (
    <HomeLiveView
      mode={modeOf(list)}
      rows={isReady ? homeRowsOf({ items: [...list.items], nextCursor: list.nextCursor }) : []}
      message={list.status === 'failed' ? failureText(list.error) : null}
      onRetry={reload}
      todo={todoOf(todo)}
      onRetryTodo={todo.reload}
      filters={filters}
      hasConditions={Object.keys(queryOf(filters)).length > 0}
      onSearch={(next) => router.push(homeHrefOf(next, params))}
      more={isReady && list.nextCursor !== null ? list.more : null}
      onMore={readMore}
      drafts={<MyDrafts />}
    />
  );
}
