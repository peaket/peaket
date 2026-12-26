// 공연장 필터의 목록. 홈 피드(GET /v1/home, 인증 없는 CDN 응답)의 공연장 줄을 쓴다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getHome } from '@peaket/api-client/endpoints/catalog';
import { queryOptions } from '@tanstack/react-query';
import { ensureBrowserApi } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { placesOf, type PlaceInfo } from '../model/places';

const placesQuery = queryOptions({
  queryKey: apiKey('/v1/home'),
  queryFn: async ({ signal }) => {
    ensureBrowserApi();
    return (await getHome({ signal })).data;
  },
  select: placesOf,
  ...FRESHNESS.publicContent,
});

export const latePlaces = (): LateSource<PlaceInfo[]> => lateSource(webQueryClient(), placesQuery);
