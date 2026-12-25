// 부가 상품과 상품 정산의 읽기, 그리고 그 자료를 바꾼 뒤 무엇이 낡는지(docs/frontend.md §3.1.1).
// 배송·반품 목록과 정산서 목록은 열 때마다 새로 읽으므로(use-paged-list의 'decision') 여기서 알리지 않는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { PartnerProductDetail } from '@/shared/api/partner-live';

/** 상품 하나. 고치는 폼의 처음 값과 저장할 판이라 열 때마다 새로 읽는다 */
export const productQuery = (productId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/products/{productId}', { params: { productId } }),
    queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getProduct(productId, signal),
    ...FRESHNESS.decision,
  });

/** 상품을 만들거나 고쳤다. 서버가 준 새 값을 넣고 목록을 다시 받게 한다 */
export function productSaved(client: QueryClient, saved: PartnerProductDetail): void {
  client.setQueryData(productQuery(saved.productId).queryKey, saved);
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/products') });
}

/** 송장·반품·현장 수령을 처리했다. 주문 현황의 집계가 바뀐다 */
export function merchOrdersChanged(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/merch-order-stats') });
}

/** 정산서에 이의를 냈다. 할 일 카드의 이의 기한 줄이 바뀐다 */
export function settlementDisputed(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/todo-summary') });
}
