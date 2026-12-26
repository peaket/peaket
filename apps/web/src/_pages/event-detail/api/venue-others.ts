// 같은 공연장의 공연(공개 검색, 60초 CDN)의 질의. VenueOthers.tsx가 화면에 가까워지면 늦게 싣는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { listSearchResults } from '@peaket/api-client/endpoints/catalog';
import type { ProductionCard } from '@peaket/api-client/model';
import { ensureBrowserApi } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';

export const lateVenueProductions = (placeId: string): LateSource<readonly ProductionCard[]> =>
  lateSource(webQueryClient(), {
    queryKey: apiKey('/v1/search', { query: { placeId } }),
    queryFn: async ({ signal }) => {
      ensureBrowserApi();
      return (await listSearchResults({ placeId }, { signal })).data;
    },
    select: ({ items }) => items ?? [],
    ...FRESHNESS.publicContent,
  });
