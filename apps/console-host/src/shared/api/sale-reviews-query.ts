// 판매 승인 목록(GET /v1/ops/sale-reviews). 판매 승인 화면과 홈 구성(승인된 공연만 싣는다)이 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ListOpsSaleReviewsStatusItem } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from './ops-read';

const SALE_REVIEWS = '/v1/ops/sale-reviews';

export const saleReviewsQuery = (status: ListOpsSaleReviewsStatusItem) =>
  queryOptions({
    queryKey: apiKey(SALE_REVIEWS, { query: { status: [status], limit: 100 } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsSaleReviews({ status: [status], limit: 100 }, { signal })),
    ...FRESHNESS.decision,
  });

export const saleReviewListChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(SALE_REVIEWS) });
