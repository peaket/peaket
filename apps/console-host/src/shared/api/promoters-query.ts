// 파트너사 목록(GET /v1/ops/promoters). 파트너사 화면, 관리 계정의 초대, 스캐너 기기가 같은 값을 나눠 쓴다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from './ops-read';

/** search는 상호 찾기. 비우면 모두다 */
export function promotersQuery(search = '') {
  const query = { limit: 100, ...(search ? { q: search } : {}) };
  return queryOptions({
    queryKey: apiKey('/v1/ops/promoters', { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsPromoters(query, { signal })),
    ...FRESHNESS.account,
  });
}

/** 파트너사를 등록했거나 목록에 보이는 칸(계약 변경 대기 등)이 바뀌었다 */
export const promotersChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey('/v1/ops/promoters') });
