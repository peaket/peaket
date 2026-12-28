// 파트너사 목록(GET /v1/ops/promoters). 관리 계정의 초대와 스캐너 기기는 첫 쪽을, 파트너사 화면은 이어 받는 목록을 쓴다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from './ops-read';

/** search는 상호 찾기. 비우면 모두다 */
export function promotersQuery(search = '') {
  const query = { limit: 100, ...(search ? { q: search } : {}) };
  return queryOptions({
    queryKey: apiKey('/v1/ops/promoters', { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsPromoters(query, { signal })),
    ...FRESHNESS.account,
  });
}

/** 이어 받는 목록(파트너사 화면) */
export function promoterPagesQuery(search = '') {
  const query = { limit: 100, ...(search ? { q: search } : {}) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/promoters', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsPromoters({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    ...FRESHNESS.account,
  });
}

/** 파트너사를 등록했거나 목록에 보이는 칸(계약 변경 대기 등)이 바뀌었다 */
export const promotersChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey('/v1/ops/promoters') });
