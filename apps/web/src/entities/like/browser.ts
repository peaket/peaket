// 찜 목록의 서버 값(GET /v1/wishes). 홈의 찜한 공연 줄과 관심 공연 화면이 쓴다. 브라우저에서만 돌고 화면은 늦게 가져온다.
import { apiKey } from '@peaket/api-client/query/key';
import { lateSource, type LateSource } from '@peaket/api-client/query';
import { listWishes } from '@peaket/api-client/endpoints/identity';
import type { ListWishes200 } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { OWN_CHOICES, webQueryClient } from '@/shared/api/query-client';

export const wishListQuery = (limit: number) =>
  queryOptions({
    queryKey: apiKey('/v1/wishes', { query: { limit } }),
    queryFn: ({ signal }) => readFan(() => listWishes({ limit }, { signal })),
    ...OWN_CHOICES,
  });

/** 첫 화면이 늦게 듣는 찜 목록(useLateQuery). select는 화면 값으로 바꾸는 함수다 */
export const lateWishList = <T>(limit: number, select: (page: ListWishes200) => T): LateSource<T> => lateSource(webQueryClient(), { ...wishListQuery(limit), select });

const wishStateQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/wishes', { query: { productionIds: productionId } }),
    queryFn: ({ signal }) => readFan(() => listWishes({ productionIds: productionId }, { signal })),
    ...OWN_CHOICES,
  });

/** 공연 하나를 찜했는가(useLateQuery). toShown은 서버 값을 화면 값으로 바꾸는 함수다 */
export const lateWished = (productionId: string, toShown: (isWished: boolean) => boolean): LateSource<boolean> =>
  lateSource(webQueryClient(), { ...wishStateQuery(productionId), select: ({ items }) => toShown((items ?? []).some((c) => c.productionId === productionId)) });

/** 공연 상세에서 찜을 켜거나 껐다. 그 공연의 상태는 바로 바꾸고 목록은 다음에 여는 화면이 새로 받는다 */
export async function wishSet(productionId: string, on: boolean, client = webQueryClient()): Promise<void> {
  await wishesChanged(client);
  client.setQueryData<ListWishes200>(wishStateQuery(productionId).queryKey, { items: on ? [{ productionId }] : [] });
}

/** 찜을 바꿨다. 지금 보는 목록은 그대로 두고(해제한 공연을 그 자리에서 다시 찜할 수 있게) 다음에 여는 화면이 새로 받는다 */
export const wishesChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey('/v1/wishes'), refetchType: 'none' });
