'use client';
// SCR-062 라이브 경로(F-07-12). ?state=가 없을 때 목록·할 일 API를 부르고 HomeLiveView에 넘긴다.
// 할 일 API가 실패해도 목록은 그린다(Promise.allSettled). 필터 400은 조건 안내로 바꾼다.
import { useEffect, useState } from 'react';
import type { PartnerHomeQuery } from '@/shared/api/partner-live';
import { getPartnerTodoSummary, listPartnerProductions } from '../model/home-request';
import { homeQueryOf, homeRowsOf, todoCardsOf, type HomeRow, type TodoCard } from '../model/live';
import { HomeLiveView, type HomeViewMode } from './live-view';

interface Loaded {
  mode: HomeViewMode;
  rows: HomeRow[];
  todo: TodoCard[] | null | undefined;
  message: string | null;
}

const LOADING: Loaded = { mode: 'loading', rows: [], todo: undefined, message: null };

const queryOf = (qs: string): PartnerHomeQuery => {
  const params = new URLSearchParams(qs);
  return homeQueryOf(
    {
      ...(params.get('saleReview') ? { saleReview: params.get('saleReview')! } : {}),
      ...(params.get('saleStatus') ? { saleStatus: params.get('saleStatus')! } : {}),
      ...(params.get('period') ? { period: params.get('period')! } : {}),
      ...(params.get('q') ? { q: params.get('q')! } : {}),
    },
    new Date(),
  ) as PartnerHomeQuery;
};

/** 조건 없는 첫 화면의 목록·할 일 요청. 화면 청크가 실행되는 즉시 시작해 하이드레이션을 기다리지 않는다(CIFIX-WB ⑤) */
type HomeRequests = [PromiseSettledResult<Awaited<ReturnType<typeof listPartnerProductions>>>, PromiseSettledResult<Awaited<ReturnType<typeof getPartnerTodoSummary>>>];
let firstPage: { qs: string; requests: Promise<HomeRequests> } | null = null;
// 첫 화면(조건 없음)만 미리 부른다. 조건이 붙은 주소는 화면이 읽은 값을 그대로 쓴다
if (typeof window !== 'undefined' && window.location.search === '') {
  firstPage = { qs: '', requests: Promise.allSettled([listPartnerProductions(queryOf('')), getPartnerTodoSummary()]) };
}

/** 첫 화면 선반입 한 번만 꺼낸다. 다른 조건이면 부르지 않고 그 자리에서 새로 부른다 */
function takeFirstPage(qs: string): Promise<HomeRequests> | null {
  const p = firstPage;
  if (p === null || p.qs !== qs) return null;
  firstPage = null;
  return p.requests;
}

/** 서버가 읽은 검색 값(주소 그대로). 클라이언트 훅(useSearchParams)을 기다리지 않고 첫 화면부터 같은 조건으로 부른다(CIFIX-WB ⑤) */
export function LivePartnerHome({ qs }: { qs: string }) {
  const [loaded, setLoaded] = useState<Loaded>(LOADING);

  useEffect(() => {
    const controller = new AbortController();
    const query = queryOf(qs);
    const prefetched = takeFirstPage(qs);
    setLoaded(LOADING);
    void (prefetched ?? Promise.allSettled([listPartnerProductions(query, controller.signal), getPartnerTodoSummary(controller.signal)])).then(([list, todo]) => {
      if (controller.signal.aborted) return;
      const cards = todo.status === 'fulfilled' ? todoCardsOf(todo.value) : null;
      if (list.status === 'rejected') {
        const status = (list.reason as { status?: number } | undefined)?.status;
        setLoaded({ mode: 'error', rows: [], todo: cards, message: status === 400 ? '조건을 다시 확인해 주세요' : null });
        return;
      }
      const rows = homeRowsOf(list.value);
      setLoaded({ mode: rows.length === 0 ? 'empty' : 'ready', rows, todo: cards, message: null });
    });
    return () => controller.abort();
  }, [qs]);

  return <HomeLiveView mode={loaded.mode} rows={loaded.rows} todo={loaded.todo} message={loaded.message} />;
}
