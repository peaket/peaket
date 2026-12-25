// 판매 승인 현황의 읽기(openapi getPartnerProductionSaleReview). 요청과 변경 취소를 이 값으로 정하므로 열 때마다 새로 묻고, 쓰던 폼을 덮지 않게 창 초점으로는 다시 묻지 않는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import type { SaleReviewStatusLike } from './sale-review-live';

export const saleReviewQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/productions/{productionId}/sale-review', { params: { productionId } }),
    queryFn: async ({ signal }) => {
      const { partnerApi, OPERATIONS } = await import('@/shared/api');
      return partnerApi().request<SaleReviewStatusLike>(OPERATIONS.getPartnerProductionSaleReview, { params: { productionId }, signal });
    },
    ...FRESHNESS.decision,
  });
