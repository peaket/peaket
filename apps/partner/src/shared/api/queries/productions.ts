// 공연 하나와 그것에 딸린 자료의 읽기(docs/frontend.md §3.1.1). 공연 문맥의 화면들과 상품 폼이 같은 상세를 나눠 쓴다.
// 이 자료를 바꾸는 쓰기는 끝난 뒤 맨 아래의 production… 함수를 부른다. 어느 화면이 낡는지는 여기서만 정한다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { PartnerProductionOverview, PartnerProductionWithEtag } from '@/shared/api/partner-live';
import { problemName } from '@/shared/api/problem';

/** 공연 상세와 그 판(ETag). 고치는 화면만 판을 쓴다 */
export const productionWithEtagQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/productions/{productionId}', { params: { productionId } }),
    queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getPartnerProductionWithEtag(productionId, signal),
    ...FRESHNESS.account,
  });

const detailOf = ({ detail }: PartnerProductionWithEtag): PartnerProductionOverview => detail;

export const productionQuery = (productionId: string) => queryOptions({ ...productionWithEtagQuery(productionId), select: detailOf });

/** 승인받은 적이 있는 내 공연(최근 50개 [가정]). 지난 회차를 겹쳐 볼 공연을 고를 때 쓴다 */
export const approvedProductionsQuery = queryOptions({
  queryKey: apiKey('/v1/partner/productions', { query: { hasApprovalHistory: true, limit: 50 } }),
  queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).listPartnerProductions({ hasApprovalHistory: true, limit: 50 }, signal),
  ...FRESHNESS.account,
});

/** 저장된 좌석맵. 아직 만들지 않았으면(404 seatmap-not-created) null이다. 없는 공연(not-found)은 던진다. 에디터의 저장이 알리지 않아도 되게 열 때마다 새로 읽는다 */
export const seatmapQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/productions/{productionId}/seatmap', { params: { productionId } }),
    queryFn: async ({ signal }): Promise<Record<string, unknown> | null> => {
      const { partnerApi, OPERATIONS } = await import('@/shared/api');
      try {
        return await partnerApi().request<Record<string, unknown>>(OPERATIONS.getPartnerProductionSeatmap, { params: { productionId }, signal });
      } catch (e) {
        if (problemName(e) === 'seatmap-not-created') return null;
        throw e;
      }
    },
    ...FRESHNESS.decision,
    // 좌석이 수만 개라 앞 값과 하나씩 견주지 않는다
    structuralSharing: false,
  });

const relatedKeys = (productionId: string) => [
  apiKey('/v1/partner/productions/{productionId}/sale-review', { params: { productionId } }),
  apiKey('/v1/partner/productions'),
  apiKey('/v1/partner/todo-summary'),
];

/** 공연이 바뀌었다(회차·이미지·좌석맵·판매 승인). 보고 있는 값은 바로 다시 받고, 다 받으면 끝난다 */
export async function productionChanged(client: QueryClient, productionId: string): Promise<void> {
  const keys = [productionWithEtagQuery(productionId).queryKey, ...relatedKeys(productionId)];
  await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** 공연을 저장했고 서버가 새 상세를 줬다. 먼저 보낸 읽기의 늦은 답이 덮지 않게 끊고 넣는다 */
export async function productionSaved(client: QueryClient, productionId: string, saved: PartnerProductionWithEtag): Promise<void> {
  const { queryKey } = productionWithEtagQuery(productionId);
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, saved);
  await Promise.all(relatedKeys(productionId).map((related) => client.invalidateQueries({ queryKey: related })));
}

/** 다른 쓰기의 답으로 공연의 한 부분을 알았다. 보이는 값만 고치고, 다음에 여는 화면이 다시 받는다 */
export async function productionPatched(client: QueryClient, productionId: string, patch: (detail: PartnerProductionOverview) => PartnerProductionOverview): Promise<void> {
  const { queryKey } = productionWithEtagQuery(productionId);
  // 쓰기보다 먼저 떠난 다시 읽기의 답이 덮지 않게 끊는다. 처음 읽는 중이면 고칠 값이 없으니 그대로 읽게 둔다
  if (client.getQueryData(queryKey)) await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, (old) => old && { ...old, detail: patch(old.detail) });
  for (const stale of [queryKey, ...relatedKeys(productionId)]) void client.invalidateQueries({ queryKey: stale, refetchType: 'none' });
}

/** 새 공연을 등록했다 */
export function productionCreated(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/productions') });
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/todo-summary') });
}

/** 공연을 지웠다. 목록에서 빼고, 지운 공연을 다시 열면 앞서 받은 값이 아니라 서버의 답을 보인다 */
export function productionDeleted(client: QueryClient, productionId: string): void {
  client.removeQueries({ queryKey: productionWithEtagQuery(productionId).queryKey });
  productionCreated(client);
}

/** 공연을 지금 서버에서 다시 읽는다. 쓰기보다 먼저 떠난 읽기의 답을 받지 않게 끊고 묻는다 */
export async function rereadProduction(client: QueryClient, productionId: string): Promise<PartnerProductionOverview> {
  const query = productionWithEtagQuery(productionId);
  await client.cancelQueries({ queryKey: query.queryKey });
  return detailOf(await client.fetchQuery({ ...query, staleTime: 0 }));
}
