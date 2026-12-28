// 공연 자료의 원천. 기본은 고정 자료이고, 시연 목록(demo.mjs)이 같은 모양으로 갈아 끼운다. 그림 주소는 {MOCK}으로 시작한다
import { eventDetail } from './event-detail.ts';
import { homeFeed, rankingFile } from './home.ts';
import { type SearchFilters, searchResults, suggestions } from './search.ts';

const PLACEHOLDER = '{MOCK}';

export type EventDetail = NonNullable<ReturnType<typeof eventDetail>>;
export type Picture = { kind: 'png' | 'jpeg' | 'webp'; bytes: Uint8Array };
export type CatalogSource = {
  homeFeed(): object;
  /** freshness: normal, stale(하루 밀림), old(이틀 밀림) */
  rankings(freshness: string): object;
  /** openAt을 주면 그 회차의 오픈 시각을 바꾼다 */
  eventDetail(eventId: string, openAt?: number): EventDetail | undefined;
  search(filters: SearchFilters): object;
  suggestions(q: string): object;
  /** 없으면 자리 그림을 낸다 */
  picture(name: string): Picture | undefined;
};

export function fixtureSource(now: () => number): CatalogSource {
  return {
    homeFeed: () => homeFeed(PLACEHOLDER, 'normal', new Date(now())),
    rankings: (freshness) => rankingFile(PLACEHOLDER, freshness, new Date(now())),
    eventDetail: (eventId, openAt) => eventDetail(PLACEHOLDER, eventId, new Date(now()), openAt),
    search: (filters) => searchResults(PLACEHOLDER, filters),
    suggestions: (q) => suggestions(PLACEHOLDER, q),
    picture: () => undefined,
  };
}
