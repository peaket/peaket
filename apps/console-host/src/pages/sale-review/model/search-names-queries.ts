// SCR-048 검색 이름 관리의 질의(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { artistTargetsOf, placeTargetsOf } from './search-names';

const ARTISTS = '/v1/ops/artists';
const PLACES = '/v1/ops/places';
const LIMIT = 20;

// 받은 판을 If-Match로 보내므로 찾을 때마다 새로 묻는다
export const artistNamesQuery = (q: string) =>
  queryOptions({
    queryKey: apiKey(ARTISTS, { query: { q, limit: LIMIT } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsArtists({ q, limit: LIMIT }, { signal })),
    select: (page) => artistTargetsOf(page.items),
    ...FRESHNESS.decision,
  });

export const placeNamesQuery = (q: string) =>
  queryOptions({
    queryKey: apiKey(PLACES, { query: { q, limit: LIMIT } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsPlaces({ q, limit: LIMIT }, { signal })),
    select: (page) => placeTargetsOf(page.items),
    ...FRESHNESS.decision,
  });

export const directoryChanged = async (client: QueryClient): Promise<void> => {
  await Promise.all([client.invalidateQueries({ queryKey: apiKey(ARTISTS) }), client.invalidateQueries({ queryKey: apiKey(PLACES) })]);
};

/** 결과가 0건이었던 검색어의 주간 목록(search.md §11) */
export const zeroResultQuery = (weekStart: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/search/zero-result-queries', { query: { weekStart } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsSearchZeroResultQueries({ weekStart }, { signal })),
    ...FRESHNESS.account,
  });
