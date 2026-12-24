// 받는 층: 검색 결과·자동완성(openapi listSearchResults·getSearchSuggestions, ADR-0094, docs/features/search.md §4~§6).
// 인증 없음, CDN 캐시. 검색어·필터·쪽은 계약 스키마가 먼저 검사한다(정의 밖 칸 400).
// 공개 캐시 머리는 200 JSON에만 단다. 오류(400·404·503 등)와 `/v1/search` 아래 정의 밖 경로는 no-store다(모듈 미들웨어, ADR-0271 결정 10, catalog-review 14.2.5).
import { Controller, Get, Res } from '@nestjs/common';
import { GetSearchSuggestionsQueryParams, GetSearchSuggestionsResponse, ListSearchResultsQueryParams, ListSearchResultsResponse } from '@peaket/contracts/openapi/catalog';
import { ContractQuery, ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import { placeIdsOf, SearchCatalog } from '../application/search.js';
import type { SearchOutcome, SearchSuggestions } from '../domain/search.js';

/** 검색 결과 캐시(초) [가정]. 키는 정규화한 입력·필터·쪽이다(응답 머리는 게이트웨이가 정규화한다) */
export const SEARCH_CACHE = 'public, max-age=30, stale-while-revalidate=30, stale-if-error=600';
/** 자동완성 캐시(초) [가정] */
export const SUGGESTION_CACHE = 'public, max-age=60, stale-while-revalidate=60, stale-if-error=600';

@Controller('v1/search')
export class SearchController {
  constructor(private readonly search: SearchCatalog) {}

  @Get('suggestions')
  @ContractRouteSchema({ responses: { 200: GetSearchSuggestionsResponse } })
  @Roles(['public'])
  async suggestions(@ContractQuery(GetSearchSuggestionsQueryParams) q: z.output<typeof GetSearchSuggestionsQueryParams>, @Res({ passthrough: true }) reply: FastifyReply): Promise<SearchSuggestions> {
    const { ready, ...out } = await this.search.suggestions(q.q);
    // 사전을 처음 읽기 전의 빈 후보는 캐시하지 않는다(ADR-0271 결정 14)
    void reply.header('cache-control', ready ? SUGGESTION_CACHE : 'no-store');
    return out;
  }

  @Get()
  @ContractRouteSchema({ responses: { 200: ListSearchResultsResponse } })
  @Roles(['public'])
  async results(@ContractQuery(ListSearchResultsQueryParams) q: z.output<typeof ListSearchResultsQueryParams>, @Res({ passthrough: true }) reply: FastifyReply): Promise<SearchOutcome> {
    const out = await this.search.search({
      q: q.q ?? '',
      ...(q.genre !== undefined ? { genre: q.genre } : {}),
      ...(q.placeId !== undefined ? { placeId: placeIdsOf(q.placeId) } : {}),
      ...(q.artistId !== undefined ? { artistId: q.artistId } : {}),
      ...(q.dateFrom !== undefined ? { dateFrom: q.dateFrom } : {}),
      ...(q.dateTo !== undefined ? { dateTo: q.dateTo } : {}),
      ...(q.status !== undefined ? { status: q.status } : {}),
      includePast: q.includePast,
      noConvert: q.noConvert,
      ...(q.sort !== undefined ? { sort: q.sort } : {}),
      page: q.page,
    });
    void reply.header('cache-control', SEARCH_CACHE);
    return out;
  }
}
