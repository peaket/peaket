// 판매 승인 목록(GET /v1/ops/sale-reviews). 판매 승인 화면과 홈 구성(승인된 공연만 싣는다)이 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ListOpsSaleReviewsStatusItem } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from './ops-read';

const SALE_REVIEWS = '/v1/ops/sale-reviews';

export const saleReviewsQuery = (status: ListOpsSaleReviewsStatusItem) =>
  queryOptions({
    queryKey: apiKey(SALE_REVIEWS, { query: { status: [status], limit: 100 } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsSaleReviews({ status: [status], limit: 100 }, { signal })),
    ...FRESHNESS.decision,
  });

/** 판매 승인 화면의 목록. 아래로 이어 받는다 */
export function saleReviewPagesQuery(status: ListOpsSaleReviewsStatusItem) {
  const query = { status: [status], limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(SALE_REVIEWS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsSaleReviews({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    ...FRESHNESS.decision,
  });
}

/** 한 파트너사의 공연이 지나온 판매 승인. 판매 승인을 요청한 적 없는 공연은 없다(SCR-065) */
export function promoterSaleReviewsQuery(promoterId: string) {
  const query = { status: ['SUBMITTED', 'APPROVED', 'REJECTED', 'SUSPENDED'] satisfies ListOpsSaleReviewsStatusItem[], promoterId, limit: 20 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(SALE_REVIEWS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsSaleReviews({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => pages.flatMap((p) => p.items),
    ...FRESHNESS.decision,
  });
}

export const saleReviewListChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(SALE_REVIEWS) });
