// 가짜 API의 홈·검색·공연 상세 경로
import { http, HttpResponse } from 'msw';
import type { Feature } from '../shared/feature.ts';
import { plainProblem, problemsFrom, unauthorized } from '../shared/problem.ts';
import { type IsSignedIn, withRequestOrigin } from '../shared/request.ts';
import { reviewSummary, RICH_DESCRIPTION } from './event-detail.ts';
import { homeFeed } from './home.ts';
import { placeholderSvg } from './placeholder.ts';
import { fanEligibility, presalePhases } from './sale.ts';
import { normSuggest, type SearchFilters, suggestQueryOk } from './search.ts';
import type { CatalogSource } from './source.ts';

export type CatalogOptions = {
  /** normal | empty */
  home: string;
  /** normal | stale | old | missing */
  ranking: string;
  /** normal | suspended(410) | rich(서식 있는 설명) */
  detail: string;
  /** none | presale-before | presale-now(정한 순간부터 1시간 뒤까지 선예매) */
  detailSale: string;
  /** eligible | ineligible | down */
  eligibility: string;
  /** 오픈까지 남은 초. 정한 순간에 고정한다. 빈 값이면 자료의 일정 */
  queueOpenIn: string;
};
export const CATALOG_DEFAULTS: CatalogOptions = { home: 'normal', ranking: 'normal', detail: 'normal', detailSale: 'none', eligibility: 'eligible', queueOpenIn: '' };

const HOUR = 60 * 60_000;
const EVENT_ID = /^[A-Za-z0-9-]{1,64}$/;
const SEARCH_PAGE_SIZE = 20;
const SEARCH_MAX_RESULTS = 1000;
const QUERY_MAX_LENGTH = 50;

const problem = problemsFrom({
  'not-found': [404, '찾을 수 없습니다'],
  'event-suspended': [410, '판매가 중지된 공연입니다'],
  'dependency-unavailable': [503, '잠시 후 다시 시도해 주세요', 1],
  'validation-failed': [400, '요청 값이 맞지 않습니다'],
  'query-too-short': [400, '검색어가 짧습니다'],
});
const notFound = () => plainProblem(404, 'Not Found');

export function createCatalogMock({ now, options, source, isSignedIn }: { now: () => number; options: CatalogOptions; source: CatalogSource; isSignedIn: IsSignedIn }) {
  let openAtOverride: number | undefined;
  let presaleEndsAt = 0;

  /** 회차의 공연 상세(바꾼 오픈 시각과 판매 단계까지) */
  function eventDetail(eventId: string) {
    const detail = EVENT_ID.test(eventId) ? source.eventDetail(eventId, openAtOverride) : undefined;
    if (!detail || !options.detailSale.startsWith('presale-')) return detail;
    return { ...detail, salePhases: presalePhases(detail, options.detailSale === 'presale-now' ? presaleEndsAt : undefined) };
  }

  const handlers = [
    http.get('/v1/home', ({ request }) => HttpResponse.json(options.home === 'empty' ? homeFeed('', 'empty', new Date(now())) : withRequestOrigin(source.homeFeed(), request))),

    http.get('/v1/home/rankings.json', ({ request }) => (options.ranking === 'missing' ? notFound() : HttpResponse.json(withRequestOrigin(source.rankings(options.ranking), request)))),

    http.get<{ eventId: string }>('/v1/events/:eventId', ({ request, params }) => {
      const detail = eventDetail(params.eventId);
      if (!detail) return problem('not-found');
      if (options.detail === 'suspended') return problem('event-suspended');

      const body = options.detail === 'rich' ? { ...detail, description: RICH_DESCRIPTION } : detail;
      // 캐시 태그는 회차·공연 둘이고 소문자다(core-svc event-summary.controller.ts와 같다, ADR-0200 결정 5)
      const tags = `event:${detail.eventId.toLowerCase()},production:${detail.productionId.toLowerCase()}`;
      return HttpResponse.json(withRequestOrigin(body, request), { headers: { 'cache-control': 'public, max-age=300, stale-if-error=86400', 'x-peaket-cache-tag': tags } });
    }),

    http.get<{ eventId: string }>('/v1/events/:eventId/sale-eligibility', ({ request, params }) => {
      const detail = eventDetail(params.eventId);
      if (!detail) return problem('not-found');
      if (!isSignedIn(request)) return unauthorized();
      if (options.eligibility === 'down') return problem('dependency-unavailable');
      return HttpResponse.json(fanEligibility(detail, options.eligibility === 'eligible'), { headers: { 'cache-control': 'private, no-store' } });
    }),

    http.get<{ eventId: string }>('/v1/events/:eventId/review-summary', ({ params }) => {
      const summary = EVENT_ID.test(params.eventId) ? reviewSummary(params.eventId) : undefined;
      return summary ? HttpResponse.json(summary, { headers: { 'cache-control': 'public, max-age=60' } }) : problem('not-found');
    }),

    http.get('/v1/search/suggestions', ({ request }) => {
      const raw = new URL(request.url).searchParams.get('q') ?? '';
      const q = normSuggest(raw);
      if (q.length > QUERY_MAX_LENGTH) return problem('validation-failed');
      if (!suggestQueryOk(q)) return problem('query-too-short');
      return HttpResponse.json(withRequestOrigin(source.suggestions(raw), request), { headers: { 'cache-control': 'public, max-age=60' } });
    }),

    http.get('/v1/search', ({ request }) => {
      const filters = searchFilters(new URL(request.url).searchParams);
      if (!filters) return problem('validation-failed');
      return HttpResponse.json(withRequestOrigin(source.search(filters), request), { headers: { 'cache-control': 'public, max-age=30, stale-while-revalidate=30, stale-if-error=600' } });
    }),

    http.get<{ name: string; file: string }>('/img/:name/:file', ({ params }) => {
      const width = /^(\d{3,4})\.(?:avif|webp)$/.exec(params.file)?.[1];
      if (!width || !/^[a-z0-9-]{1,40}$/.test(params.name)) return notFound();
      const headers = { 'cache-control': 'public, max-age=60' };
      const picture = source.picture(params.name);
      if (picture) return new HttpResponse(new Uint8Array(picture.bytes), { headers: { ...headers, 'content-type': `image/${picture.kind}` } });
      return new HttpResponse(placeholderSvg(Math.min(Number(width), 1280)), { headers: { ...headers, 'content-type': 'image/svg+xml' } });
    }),
  ];

  function onStateChange(query: URLSearchParams) {
    if (query.has('queueOpenIn')) {
      const seconds = Number(options.queueOpenIn);
      openAtOverride = options.queueOpenIn !== '' && Number.isFinite(seconds) ? now() + seconds * 1000 : undefined;
    }
    if (query.get('detailSale') === 'presale-now') presaleEndsAt = now() + HOUR;
  }

  return { handlers, onStateChange, eventDetail } satisfies Feature & { eventDetail: unknown };
}

/** 검색 조건. 계약의 쪽 규칙(limit 20, 1,000건까지)에 어긋나면 undefined. 모르는 상태·정렬은 없는 것으로 본다 */
function searchFilters(query: URLSearchParams): SearchFilters | undefined {
  const page = Number(query.get('page') ?? '1');
  if (Number(query.get('limit') ?? SEARCH_PAGE_SIZE) !== SEARCH_PAGE_SIZE || !Number.isInteger(page) || page < 1 || page * SEARCH_PAGE_SIZE > SEARCH_MAX_RESULTS) return undefined;
  const text = (name: string) => query.get(name) ?? undefined;
  const oneOf = <T extends string>(name: string, values: readonly T[]) => values.find((v) => v === query.get(name));
  return {
    q: (query.get('q') ?? '').slice(0, QUERY_MAX_LENGTH),
    genre: text('genre'),
    status: oneOf('status', ['UPCOMING', 'ON_SALE', 'SOLD_OUT', 'ENDED']),
    placeId: text('placeId'),
    artistId: text('artistId'),
    dateFrom: text('dateFrom'),
    dateTo: text('dateTo'),
    includePast: query.get('includePast') === 'true',
    noConvert: query.get('noConvert') === 'true',
    sort: oneOf('sort', ['RELEVANCE', 'OPEN_SOON', 'POPULAR']),
    page,
  };
}
