// 후기의 서버 값(SCR-002 ⑨ 요약, SCR-016 목록). 브라우저에서만 돌고, 화면은 늦게 가져온다(TanStack Query와 api-client 실행부가 함께 실린다).
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import {
  getEventReviewSummary,
  getGetEventReviewSummaryQueryKey,
  getListEventReviewsQueryKey,
  listEventReviews,
} from '@peaket/api-client/endpoints/reviews';
import type { ReviewPage, ReviewSummary } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type Query, type QueryClient } from '@tanstack/react-query';
import { ensureBrowserApi, withFanRefresh } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { mapReviewPage, reviewSortParam, type ReviewItem, type ReviewSort } from './model';

const REVIEW_PAGE_SIZE = 10;

export const reviewSummaryQuery = (eventId: string) =>
  queryOptions({
    queryKey: getGetEventReviewSummaryQueryKey(eventId),
    queryFn: async ({ signal }) => {
      ensureBrowserApi();
      return (await withFanRefresh(() => getEventReviewSummary(eventId, { signal }))).data;
    },
    ...FRESHNESS.publicContent,
  });

export interface ReviewList {
  items: ReviewItem[];
  nextCursor: string | null;
}

const listOf = ({ pages }: InfiniteData<ReviewPage>): ReviewList => {
  const mapped = pages.map(mapReviewPage);
  return { items: mapped.flatMap((page) => page.items), nextCursor: mapped.at(-1)?.nextCursor ?? null };
};

/** 후기 목록. [더 보기]로 이어 받은 쪽까지 하나의 값이다. 정렬마다 따로 둔다 */
export const reviewListQuery = (eventId: string, sort: ReviewSort) => {
  const query = { sort: reviewSortParam(sort), limit: REVIEW_PAGE_SIZE };
  return infiniteQueryOptions({
    // 이어 받는 질의는 값의 꼴이 한 쪽짜리 질의와 달라 같은 키를 쓰면 안 된다
    queryKey: [...getListEventReviewsQueryKey(eventId, query), 'pages'],
    queryFn: async ({ pageParam, signal }) => {
      ensureBrowserApi();
      return (await withFanRefresh(() => listEventReviews(eventId, { ...query, ...(pageParam ? { cursor: pageParam } : {}) }, { signal }))).data;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
    select: listOf,
    ...FRESHNESS.publicContent,
  });
};

const isReviewRead = ({ queryKey: [path] }: Query): boolean => typeof path === 'string' && /^\/v1\/events\/[^/]+\/(?:reviews|review-summary)$/.test(path);

/** 후기를 쓰거나 고치거나 지우거나 가린 뒤. 후기는 공연 단위라(같은 공연의 다른 회차에도 보인다) 받아 둔 목록과 요약을 모두 낡은 것으로 본다 */
export const invalidateReviews = (client: QueryClient): Promise<void> => client.invalidateQueries({ predicate: isReviewRead });

/** 정적 공연 페이지가 늦게 듣는 후기 요약(useLateQuery) */
export const lateReviewSummary = (eventId: string): LateSource<ReviewSummary> => lateSource(webQueryClient(), reviewSummaryQuery(eventId));
