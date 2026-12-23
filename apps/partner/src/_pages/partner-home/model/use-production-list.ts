'use client';
// 라이브 홈의 공연 목록 읽기: 조건마다 첫 쪽을 읽고 [ 더 보기 ]로 이어 붙인다(커서, d5 §6.2).
// 조건이 바뀌면 앞 조건의 읽기를 끊고 늦은 답을 버린다.
import { useEffect, useRef, useState } from 'react';
import type { PartnerHomePage, PartnerHomeQuery, PartnerHomeSummary } from '@/shared/api/partner-live';
import { takeFirstList } from './first-requests';
import { listPartnerProductions } from './home-request';

export type ProductionList =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | { status: 'ready'; items: readonly PartnerHomeSummary[]; nextCursor: string | null; more: 'idle' | 'loading' | 'failed' };

const LOADING: ProductionList = { status: 'loading' };

/** 그사이 순서가 밀려 다시 온 공연은 앞의 것만 둔다 */
function appendNew(before: readonly PartnerHomeSummary[], next: readonly PartnerHomeSummary[]): PartnerHomeSummary[] {
  const seen = new Set(before.map((x) => x.productionId));
  return [...before, ...next.filter((x) => !seen.has(x.productionId))];
}

/** conditionKey는 조건이 같은지 견주는 글이다. 쿼리는 첫 쪽을 읽을 때 정하고 더 보기도 그것을 쓴다('오늘'이 바뀌어도 같은 목록을 잇는다) */
export function useProductionList(conditionKey: string, queryOf: () => PartnerHomeQuery) {
  const [read, setRead] = useState<{ key: string; list: ProductionList }>({ key: conditionKey, list: LOADING });
  const reading = useRef<{ abort: AbortController; query: PartnerHomeQuery } | null>(null);
  // 같은 틱에 두 번 눌러도 한 번만 간다
  const isReadingMore = useRef(false);

  function follow(request: Promise<PartnerHomePage>, abort: AbortController, onPage: (page: PartnerHomePage) => ProductionList, onFailed: (error: unknown) => ProductionList) {
    const settle = (list: ProductionList) => {
      if (abort.signal.aborted) return;
      isReadingMore.current = false;
      setRead({ key: conditionKey, list });
    };
    request.then(
      (page) => settle(onPage(page)),
      (error: unknown) => settle(onFailed(error)),
    );
  }

  function readFirst() {
    reading.current?.abort.abort();
    const abort = new AbortController();
    const query = queryOf();
    reading.current = { abort, query };
    isReadingMore.current = false;
    setRead({ key: conditionKey, list: LOADING });
    // 미리 부른 목록은 조건 없는 첫 읽기에만 쓴다. 조건이 있으면 버린다(나중에 조건을 지웠을 때 묵은 목록을 보이지 않게)
    const early = takeFirstList();
    const hasConditions = Object.keys(query).length > 0;
    follow(
      early !== null && !hasConditions ? early : listPartnerProductions(query, abort.signal),
      abort,
      ({ items, nextCursor }) => ({ status: 'ready', items, nextCursor, more: 'idle' }),
      (error) => ({ status: 'failed', error }),
    );
  }

  const list = read.key === conditionKey ? read.list : LOADING;

  function readMore() {
    if (list.status !== 'ready' || list.nextCursor === null || reading.current === null || isReadingMore.current) return;
    isReadingMore.current = true;
    const { abort, query } = reading.current;
    setRead({ key: conditionKey, list: { ...list, more: 'loading' } });
    follow(
      listPartnerProductions({ ...query, cursor: list.nextCursor }, abort.signal),
      abort,
      (page) => ({ status: 'ready', items: appendNew(list.items, page.items), nextCursor: page.nextCursor, more: 'idle' }),
      () => ({ ...list, more: 'failed' }),
    );
  }

  useEffect(() => {
    readFirst();
    return () => reading.current?.abort.abort();
    // 조건이 바뀔 때만 다시 읽는다. 안에서 부르는 함수는 그때의 조건을 쓴다
  }, [conditionKey]);

  return { list, reload: readFirst, readMore };
}
