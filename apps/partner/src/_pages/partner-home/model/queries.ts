'use client';
// 라이브 홈의 읽기 셋: 공연 목록(이어 받기, d5 §6.2), 할 일 카드, 내 임시저장 목록. 화면이 뜨기 전에 먼저 부른 답이 있으면 첫 읽기가 그것을 쓴다(CIFIX-WB ⑤).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { accountDraftsQuery } from '@/features/partner-draft/browser';
import type { PartnerHomePage, PartnerHomeQuery, PartnerHomeSummary } from '@/shared/api/partner-live';
import { usePagedList, type PagedList } from '@/shared/lib/use-paged-list';
import { takeFirstDrafts, takeFirstList, takeFirstTodo } from './first-requests';
import { getPartnerTodoSummary, listMyDrafts, listPartnerProductions } from './home-request';
import type { HomeFilterValues } from './live';

export type ProductionList = PagedList<PartnerHomeSummary, PartnerHomePage>;

export const todoSummaryQuery = queryOptions({
  queryKey: apiKey('/v1/partner/todo-summary'),
  queryFn: ({ signal }) => takeFirstTodo() ?? getPartnerTodoSummary(signal),
  ...FRESHNESS.account,
});

/** 초안 기능의 읽기와 열쇠가 같다(저장하거나 지우면 함께 새로 읽는다). 홈은 실행부를 첫 묶음에 실어 두므로 늦게 가져오지 않고 바로 부른다 */
export const myDraftsQuery = queryOptions({ ...accountDraftsQuery, queryFn: ({ signal }) => takeFirstDrafts() ?? listMyDrafts(signal) });

/** queryOf는 첫 쪽을 읽을 때 부른다('오늘'이 바뀌어도 더 보기는 같은 목록을 잇는다) */
export const useProductionList = (filters: HomeFilterValues, queryOf: () => PartnerHomeQuery) =>
  usePagedList<PartnerHomeSummary, PartnerHomePage>({
    queryKey: apiKey('/v1/partner/productions', { query: { filters: JSON.stringify(filters) } }),
    start: () => {
      const query = queryOf();
      // 미리 부른 목록은 조건 없는 첫 읽기에만 쓴다. 조건이 있으면 버린다(나중에 조건을 지웠을 때 묵은 목록을 보이지 않게)
      const early = takeFirstList();
      const isFirstScreen = Object.keys(query).length === 0;
      return (cursor, signal) => (cursor === undefined && isFirstScreen && early !== null ? early : listPartnerProductions({ ...query, ...(cursor ? { cursor } : {}) }, signal));
    },
    idOf: (p) => p.productionId,
  });
