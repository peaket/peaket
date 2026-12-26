// 후기의 서버 값(SCR-002 ⑨ 요약, SCR-016 목록). 브라우저에서만 돌고, 화면은 늦게 가져온다(TanStack Query와 api-client 실행부가 함께 실린다).
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getEventReviewEligibility, getEventReviewSummary, getReview, listEventReviews, listReviews } from '@peaket/api-client/endpoints/reviews';
import type { Review, ReviewPage, ReviewSummary } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type Query, type QueryClient } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { mapReview, mapReviewPage, reviewSortParam, type Review as ShownReview, type ReviewItem, type ReviewSort } from './model';

const REVIEW_PAGE_SIZE = 10;

export const reviewSummaryQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/events/{eventId}/review-summary', { params: { eventId } }),
    queryFn: ({ signal }) => readFan(() => getEventReviewSummary(eventId, { signal })),
    ...FRESHNESS.publicContent,
  });

export interface ReviewList {
  items: ReviewItem[];
  nextCursor: string | null;
}

const listOf = ({ pages }: InfiniteData<ReviewPage>): ReviewList => {
  const mapped = pages.map(mapReviewPage);
  return { items: mapped.flatMap((page) => page.items ?? []), nextCursor: mapped.at(-1)?.nextCursor ?? null };
};

/** 후기 목록. [더 보기]로 이어 받은 쪽까지 하나의 값이다. 정렬마다 따로 둔다 */
export const reviewListQuery = (eventId: string, sort: ReviewSort) => {
  const query = { sort: reviewSortParam(sort), limit: REVIEW_PAGE_SIZE };
  return infiniteQueryOptions({
    // 이어 받는 질의는 값의 꼴이 한 쪽짜리 질의와 달라 같은 키를 쓰면 안 된다
    queryKey: [...apiKey('/v1/events/{eventId}/reviews', { params: { eventId }, query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readFan(() => listEventReviews(eventId, { ...query, ...(pageParam ? { cursor: pageParam } : {}) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
    select: listOf,
    ...FRESHNESS.publicContent,
  });
};

const HIDDEN = { status: 'HIDDEN' } as const;

/** 가려진 내 후기와 까닭(POL-024·044, ADR-0591). [더 보기]로 이어 받은 쪽까지 하나의 값이다 */
export const hiddenReviewsQuery = infiniteQueryOptions({
  queryKey: [...apiKey('/v1/reviews', { query: HIDDEN }), 'pages'],
  queryFn: ({ pageParam, signal }) => readFan(() => listReviews({ ...HIDDEN, ...(pageParam ? { cursor: pageParam } : {}) }, { signal })),
  initialPageParam: null as string | null,
  getNextPageParam: (last) => last.nextCursor ?? null,
  select: ({ pages }) => pages.flatMap((page) => page.items ?? []),
  ...FRESHNESS.account,
});

/** 이 회차에 후기를 쓸 수 있는가. 이미 썼으면 mine이 고칠 내 후기다(가려져 고칠 수 없으면 쓸 수도 없다) */
export type WritePermit = { canWrite: false } | { canWrite: true; mine?: ShownReview };

/** 쓰기 창을 열 때마다 새로 묻는다. 이미 쓴 회차면 그 후기까지 받는다 */
export const reviewWriteQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/events/{eventId}/review-eligibility', { params: { eventId } }),
    queryFn: async ({ signal }): Promise<WritePermit> => {
      const { eligible, reason, myReviewId } = await readFan(() => getEventReviewEligibility(eventId, { signal }));
      if (eligible) return { canWrite: true };
      if (reason !== 'ALREADY_WRITTEN' || !myReviewId) return { canWrite: false };
      const mine = mapReview(await readFan(() => getReview(myReviewId, { signal })));
      return mine?.kind === 'review' && !mine.restricted ? { canWrite: true, mine } : { canWrite: false };
    },
    ...FRESHNESS.decision,
  });

const reads = (resource: 'reviews' | 'review-summary') => ({
  predicate: ({ queryKey: [path] }: Query): boolean => typeof path === 'string' && path.startsWith('/v1/events/') && path.endsWith(`/${resource}`),
});

/** 목록은 서버가 늘 지금 값을 준다. 후기는 공연 단위라(같은 공연의 다른 회차에도 보인다) 받아 둔 목록을 모두 다시 받게 한다 */
const invalidateLists = (client: QueryClient): Promise<void> => client.invalidateQueries(reads('reviews'));

/** 요약에 보이는 최근 후기의 수(openapi ReviewSummary.recent) */
const RECENT_MAX = 2;
/** 요약은 개인 값을 싣지 않는다(openapi Review.mine) */
const inSummary = (review: Review): Review => ({ ...review, mine: false, reportedByMe: false });

/**
 * 받아 둔 요약을 고친다. 요약은 브라우저와 CDN이 60초 들고 있어 쓴 직후 다시 물으면 옛 값이 온다. 그래서 무효화하지 않는다:
 * 고친 때부터 60초(FRESHNESS.publicContent)는 다시 묻지 않고, 그 뒤에는 새 값이 온다. 가던 요청은 옛 값으로 덮지 않게 먼저 끊는다.
 * totals는 쓰기의 답에 있는 지금의 평균과 개수다. 답에 없으면(지우기) 그대로 둔다
 */
async function patchSummaries(client: QueryClient, queries: readonly Query[], change: (recent: Review[]) => Review[], totals?: Review['summary']): Promise<void> {
  await Promise.all(
    queries.map(async ({ queryKey, state }) => {
      if (state.data === undefined) return;
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData<ReviewSummary>(queryKey, (old) => old && { ...old, ...totals, recent: change(old.recent ?? []) });
    }),
  );
}

const summaries = (client: QueryClient): Query[] => client.getQueryCache().findAll(reads('review-summary'));
/** 한 공연의 요약. eventIds는 그 공연의 회차들이다(요약은 공연 단위라 어느 회차로 물어도 같은 값이다) */
function summariesOf(client: QueryClient, eventIds: readonly string[]): Query[] {
  const paths: unknown[] = eventIds.map((id) => apiKey('/v1/events/{eventId}/review-summary', { params: { eventId: id } })[0]);
  return summaries(client).filter(({ queryKey: [path] }) => paths.includes(path));
}

/** 내 후기를 썼다. created는 서버의 답이고, eventIds는 같은 공연의 회차들이다 */
export async function reviewCreated(client: QueryClient, { summary, ...created }: Review, eventIds: readonly string[]): Promise<void> {
  // 바로 숨겨진 후기(통보한 글과 같은 내용)는 남에게 보이는 요약에 넣지 않는다
  const added = created.status === 'HIDDEN' ? [] : [inSummary(created)];
  await patchSummaries(client, summariesOf(client, eventIds), (recent) => [...added, ...recent.filter((r) => r.reviewId !== created.reviewId)].slice(0, RECENT_MAX), summary);
  await invalidateLists(client);
}

/** 내 후기를 고쳤다. updated는 서버의 답이고, eventIds는 같은 공연의 회차들이다. 바로 숨겨졌으면 요약에서 뺀다 */
export async function reviewUpdated(client: QueryClient, { summary, ...updated }: Review, eventIds: readonly string[]): Promise<void> {
  const replaced = updated.status === 'HIDDEN' ? [] : [inSummary(updated)];
  await patchSummaries(client, summariesOf(client, eventIds), (recent) => recent.flatMap((r) => (r.reviewId === updated.reviewId ? replaced : [r])), summary);
  await invalidateLists(client);
}

/** 후기를 지웠다 */
export async function reviewDeleted(client: QueryClient, reviewId: string): Promise<void> {
  await patchSummaries(client, summaries(client), (recent) => recent.filter((r) => r.reviewId !== reviewId));
  await invalidateLists(client);
}

/** 운영자가 후기를 가리거나 되돌렸다. 무엇이 바뀌었는지는 목록이 준다 */
export const reviewModerated = invalidateLists;

/** 정적 공연 페이지가 늦게 듣는 후기 요약(useLateQuery) */
export const lateReviewSummary = (eventId: string): LateSource<ReviewSummary> => lateSource(webQueryClient(), reviewSummaryQuery(eventId));
