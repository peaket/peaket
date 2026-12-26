// 검색 결과(GET /v1/search, 인증 없는 CDN 응답)의 질의. 조건마다 하나라 뒤로 가기나 본 쪽으로 돌아가면 60초 안에는 다시 묻지 않는다.
// 계약의 매개변수로 키를 만들어, 결과가 같은 주소(예: 필터 시트를 연 주소)는 같은 질의다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { listSearchResults } from '@peaket/api-client/endpoints/catalog';
import { queryOptions } from '@tanstack/react-query';
import { ensureBrowserApi } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { readQuery, toApiParams, toResultView, type ResultView } from '../model/search';

/** 주소의 쿼리(search)로 찾은 결과를 늦게 듣는다(useLateQuery) */
export function lateSearch(search: string): LateSource<ResultView> {
  const params = toApiParams(readQuery(new URLSearchParams(search)));
  return lateSource(
    webQueryClient(),
    queryOptions({
      queryKey: apiKey('/v1/search', { query: params }),
      queryFn: async ({ signal }) => {
        ensureBrowserApi();
        return (await listSearchResults(params, { signal })).data;
      },
      select: toResultView,
      ...FRESHNESS.publicContent,
    }),
  );
}
