// 검색 도메인: 검색 문서·질의·결과와 순위(ADR-0094, docs/features/search.md §3~§6, BUILD_ORDER HOT-270·HOT-280).
// 정규화·낱자·초성 비교는 packages/search-normalize를 쓴다. DB·프레임워크를 모르는 순수 함수만 둔다.
import {
  compareMatch,
  GRADE,
  indexNames,
  matchGrade,
  nameKeys,
  normalize,
  queryKeys,
  qwertyToHangul,
  searchIndexed,
  type Grade,
  type IndexedName,
  type NameItem,
  type NameKeys,
  type NameMatch,
  type QueryKeys,
} from '@peaket/search-normalize';
import { type CardSaleStatus, type EventSaleState, type Genre, cardSaleStatus, representativeEvent, saleEndsAt } from './production.js';

export const SEARCH_PAGE_SIZE = 20;
export const SEARCH_MAX_PAGE = 50;
export const SEARCH_TOTAL_CAP = 1_000;
export const SUGGESTION_MAX = 8;
export const SUGGESTION_QUOTA = { PRODUCTION: 5, ARTIST: 2, PLACE: 1 } as const;
export const RELATED_MAX = 6;

export interface SearchArtist {
  artistId: string;
  name: string;
}

/** 검색 읽기 모델 한 줄. 공개 공연만 들어온다(판매 승인·판매 중지 아님) */
export interface SearchDocument {
  productionId: string;
  eventId?: string;
  title: string;
  aliases: string[];
  genre: Genre;
  placeId?: string;
  placeName?: string;
  artists: SearchArtist[];
  posterUrl?: string;
  posterAlt?: string;
  periodStart?: string;
  periodEnd?: string;
  nextOpenAt?: string | null;
  nextOpenEventId?: string | null;
  saleStatus: CardSaleStatus;
  saleEndsAt?: string;
  minPrice?: number;
  badges?: string[];
  /** 관련 공연·인기 순위에 쓰는 관심도(찜 수 등). 작을수록 뒤 */
  popularity: number;
}

export interface SearchQuery {
  q: string;
  genre?: Genre;
  /** 공연장 ID 목록. 하나라도 일치하면 결과에 넣는다 */
  placeId?: readonly string[];
  artistId?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: CardSaleStatus;
  includePast: boolean;
  noConvert: boolean;
  sort?: 'RELEVANCE' | 'OPEN_SOON' | 'POPULAR';
  page: number;
  now: Date;
}

export interface SearchCard {
  productionId: string;
  eventId?: string;
  title: string;
  genre: Genre;
  posterUrl?: string;
  posterAlt?: string;
  placeName?: string;
  periodStart?: string;
  periodEnd?: string;
  nextOpenAt?: string | null;
  nextOpenEventId?: string | null;
  saleStatus: CardSaleStatus;
  saleEndsAt?: string;
  minPrice?: number;
  badges?: string[];
}

export interface SearchOutcome {
  items: SearchCard[];
  page: number;
  limit: number;
  total: number;
  totalCapped: boolean;
  totalPages: number;
  query: { normalized: string; converted?: { from: string; to: string } | null };
  didYouMean: string | null;
  relaxedTotal: number | null;
  filterNames?: { placeName: string | null; placeNames: string[]; artistName: string | null };
  related?: { basis: { kind: 'ARTIST' | 'PLACE' | 'UPCOMING_POPULAR'; id?: string | null; name?: string | null }; items: SearchCard[] } | null;
}

export interface SuggestionItem {
  kind: 'PRODUCTION' | 'ARTIST' | 'PLACE';
  label: string;
  matches?: { start: number; length: number }[];
  productionId?: string;
  eventId?: string;
  posterUrl?: string;
  nextOpenAt?: string | null;
  saleStatus?: 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT';
  artistId?: string;
  placeId?: string;
}

export interface SearchSuggestions {
  query: string;
  items: SuggestionItem[];
}

/** 검색 포트. 메모리·DB 어댑터가 같은 순위 규칙(아래 assembleSearch)을 쓴다 */
export interface SearchIndex {
  /** 한 번의 검색. 후보만 읽는다(ADR-0271 결정 4). 연결 묶음이 넘치거나 질의 시간 상한을 넘으면 SearchUnavailable을 던진다 */
  search(q: SearchQuery): Promise<SearchOutcome>;
  /**
   * 공연 ID들로 카드만 읽는다(찜 목록, F-05-8). 공개 공연이 아니면 결과에 없다.
   * DB 어댑터는 search_document_source_at(지금 값)을 읽어 읽기 모델 동기화 지연 없이 답한다
   */
  cardsByIds(ids: readonly string[]): Promise<SearchCard[]>;
}

export const SEARCH_INDEX = Symbol('SEARCH_INDEX');

// searchIndexed의 한/영 변환과 같은 입력 다듬기(제로폭·한글 채움 문자를 지운다)
const INVISIBLE = /[​-‍⁠﻿ᅟᅠㅤ]/g;
const SALE_RANK: Record<CardSaleStatus, number> = { ON_SALE: 0, UPCOMING: 1, SOLD_OUT: 2, ENDED: 3 };
const collator = new Intl.Collator('ko');
const byTitle = (a: { title: string; productionId: string }, b: { title: string; productionId: string }) => collator.compare(a.title, b.title) || (a.productionId < b.productionId ? -1 : a.productionId > b.productionId ? 1 : 0);
/** 문서 → 결과 카드 */
export const card = (d: SearchDocument): SearchCard => ({
  productionId: d.productionId,
  ...(d.eventId !== undefined ? { eventId: d.eventId } : {}),
  title: d.title,
  genre: d.genre,
  ...(d.posterUrl !== undefined ? { posterUrl: d.posterUrl } : {}),
  ...(d.posterAlt !== undefined ? { posterAlt: d.posterAlt } : {}),
  ...(d.placeName !== undefined ? { placeName: d.placeName } : {}),
  ...(d.periodStart !== undefined ? { periodStart: d.periodStart } : {}),
  ...(d.periodEnd !== undefined ? { periodEnd: d.periodEnd } : {}),
  ...(d.nextOpenAt !== undefined ? { nextOpenAt: d.nextOpenAt } : {}),
  ...(d.nextOpenEventId !== undefined ? { nextOpenEventId: d.nextOpenEventId } : {}),
  saleStatus: d.saleStatus,
  ...(d.saleEndsAt !== undefined ? { saleEndsAt: d.saleEndsAt } : {}),
  ...(d.minPrice !== undefined ? { minPrice: d.minPrice } : {}),
  ...(d.badges !== undefined ? { badges: d.badges } : {}),
});

/** 이름과 다른 이름·공연장·아티스트 이름을 함께 맞춘다. 결과 등급은 가장 좋은 하나 */
const searchNamesOf = (d: SearchDocument): string[] => [d.title, ...d.aliases, ...(d.placeName ? [d.placeName] : []), ...d.artists.map((a) => a.name)];

/** 문서의 이름 색인(공연명·다른 이름·공연장·아티스트). 요청마다 만들지 않게 어댑터가 들고 있는다(COV2-07). 차례는 뜻이 없다(matchGrades는 공연마다 등급만 본다) */
export type DocumentIndex = ReadonlyArray<IndexedName<NameItem>>;

/** 이름 하나의 비교 값을 이미 들고 있으면 돌려주는 함수(파드의 자동완성 사전, ADR-0271 결정 23). 없으면 undefined이고 그때는 새로 만든다 */
export type NameKeysLookup = (name: string) => NameKeys | undefined;

/**
 * keysOf를 주면 이름 비교 값을 거기서 먼저 찾는다. 비교 값은 이름 글의 순수 함수(nameKeys)라 같은 글이면 같은 값이고,
 * 판이 바뀌어 이름이 달라진 줄은 새 글로 찾으므로 옛 이름으로 맞지 않는다
 */
export function indexDocuments(docs: readonly SearchDocument[], keysOf?: NameKeysLookup): DocumentIndex {
  const keyOf = keysOf ? (name: string) => keysOf(name) ?? nameKeys(name) : nameKeys;
  return docs.map((d) => {
    const names = searchNamesOf(d);
    return { item: { id: d.productionId, name: d.title, aliases: names.slice(1) }, keys: names.map((n) => keyOf(n)) };
  });
}

/** 입력 하나의 등급과, 한/영 변환으로 찾았으면 그 변환 값(실제로 찾은 값. 아니면 null) */
export interface Graded {
  grades: Map<string, Grade>;
  converted: string | null;
}

/** 비교 값 하나로 공연마다 가장 좋은 일치 등급 */
function gradesOf(index: DocumentIndex, qk: QueryKeys): Map<string, Grade> {
  const out = new Map<string, Grade>();
  for (const x of index) {
    let best: Grade = GRADE.NONE;
    for (const k of x.keys) {
      const g = matchGrade(qk, k);
      if (g < best) best = g;
    }
    if (best !== GRADE.NONE) out.set(x.item.id, best);
  }
  return out;
}

/**
 * 색인에서 공연마다 가장 좋은 일치 등급. 로마자만 쳤고 0건이면 한/영 변환으로 다시 찾는다(noConvert면 하지 않는다).
 * 차례는 searchIndexed와 같다: 친 그대로의 변환 → (0건이면) 소문자 값의 변환. 변환 값을 만들 수 없으면 그 단계를 건너뛴다(ADR-0271 결정 24)
 */
export function matchGrades(index: DocumentIndex, q: string, noConvert: boolean): Graded {
  const qk = queryKeys(q);
  const first = gradesOf(index, qk);
  if (noConvert || first.size > 0) return { grades: first, converted: null };
  const raw = q.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!/^[a-zA-Z ]+$/.test(raw)) return { grades: first, converted: null };
  const asTyped = qwertyToHangul(raw);
  const exact = asTyped === null ? first : gradesOf(index, queryKeys(asTyped));
  if (exact.size > 0) return { grades: exact, converted: asTyped };
  if (raw === qk.norm) return { grades: exact, converted: null };
  const lower = qwertyToHangul(qk.norm);
  const last = lower === null ? exact : gradesOf(index, queryKeys(lower));
  return { grades: last, converted: last.size > 0 ? lower : null };
}

/** 한 글자 입력의 변환 단계 하나(친 그대로 → 한/영 변환 → 소문자 변환). matchGrades와 같은 차례다 */
export interface MatchStage {
  /** 그 단계의 비교 값 */
  keys: QueryKeys;
  /** 그 단계의 검색어(친 그대로 단계는 입력, 변환 단계는 변환 값) */
  value: string;
  /** 그 단계가 결과를 냈을 때 query.converted에 실을 값. 친 그대로 단계는 null */
  converted: string | null;
}

/**
 * 한 글자 입력의 변환 단계 목록(친 그대로 → 한/영 변환 → 소문자 변환). 차례·건너뜀·중복 제거가 matchGrades와 같다:
 * 변환 값을 만들 수 없는 단계는 건너뛰고(ADR-0271 결정 24), 소문자 단계는 친 그대로의 값이 정규화 값과 다를 때만 본다.
 * 두 글자 이상은 중간 일치가 실제 결과라 이 길을 쓰지 않는다(docs/features/search.md §3.2 ④, ADR-0271 결정 25)
 */
export function matchStagesOf(q: string, noConvert: boolean): MatchStage[] {
  const qk = queryKeys(q);
  const out: MatchStage[] = [{ keys: qk, value: q, converted: null }];
  if (noConvert) return out;
  const raw = q.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!/^[a-zA-Z ]+$/.test(raw)) return out;
  const add = (to: string | null): void => {
    if (to === null) return;
    const keys = queryKeys(to);
    // 같은 비교 값이 되는 단계(예: 'A'의 두 변환)는 앞 단계 하나로 족하다
    if (out.some((s) => s.keys.nospace === keys.nospace && s.keys.jamo === keys.jamo && s.keys.chosung === keys.chosung)) return;
    out.push({ keys, value: to, converted: to });
  };
  add(qwertyToHangul(raw));
  if (raw === qk.norm) return out;
  add(qwertyToHangul(qk.norm));
  return out;
}

/** 이름 하나의 한 단계 등급(이름 줄 우선 등급). 사전의 비교 값이 있으면 그 값을 쓰고, 없으면 새로 만든다 */
export function nameGradeOf(qk: QueryKeys, name: string, keysOf?: NameKeysLookup): Grade {
  return matchGrade(qk, keysOf?.(name) ?? nameKeys(name));
}

/** 로마자만인 입력이 한/영 변환으로 찾았는지. 변환하지 않았으면 null */
function convertedQuery(q: string, converted: string | null, hit: boolean): { from: string; to: string } | null {
  if (converted === null || !hit) return null;
  const raw = q.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return converted === normalize(q) ? null : { from: raw, to: converted };
}

/** 기간이 [from, to]와 하루라도 겹치는가. 기간 칸이 없으면 필터를 건 것으로 보고 뺀다 */
const overlapDates = (d: SearchDocument, from?: string, to?: string): boolean => {
  if (from === undefined && to === undefined) return true;
  if (d.periodStart === undefined || d.periodEnd === undefined) return false;
  if (from !== undefined && d.periodEnd < from) return false;
  if (to !== undefined && d.periodStart > to) return false;
  return true;
};

const hasFilters = (q: SearchQuery): boolean => q.genre !== undefined || (q.placeId?.length ?? 0) > 0 || q.artistId !== undefined || q.dateFrom !== undefined || q.dateTo !== undefined || q.status !== undefined;

function filterDocs(docs: readonly SearchDocument[], q: SearchQuery, grades: Map<string, Grade> | null): SearchDocument[] {
  return docs.filter((d) => {
    if (!q.includePast && d.saleStatus === 'ENDED') return false;
    if (q.genre !== undefined && d.genre !== q.genre) return false;
    if (q.placeId !== undefined && q.placeId.length > 0 && (d.placeId === undefined || !q.placeId.includes(d.placeId))) return false;
    if (q.artistId !== undefined && !d.artists.some((a) => a.artistId === q.artistId)) return false;
    if (q.status !== undefined && d.saleStatus !== q.status) return false;
    if (!overlapDates(d, q.dateFrom, q.dateTo)) return false;
    if (grades !== null && !grades.has(d.productionId)) return false;
    return true;
  });
}

type SortKey = NonNullable<SearchQuery['sort']>;
const sortOf = (q: SearchQuery): SortKey => q.sort ?? (q.q.trim() === '' ? 'OPEN_SOON' : 'RELEVANCE');

/** 정렬 차례(ADR-0268 결정 3). 마지막은 가나다 → ID라 늘 하나의 차례가 된다 */
function comparatorOf(sort: SortKey, grades: Map<string, Grade>): (a: SearchDocument, b: SearchDocument) => number {
  return (a, b) => {
    if (sort === 'RELEVANCE') {
      const g = (grades.get(a.productionId) ?? GRADE.NONE) - (grades.get(b.productionId) ?? GRADE.NONE);
      if (g !== 0) return g;
      const s = SALE_RANK[a.saleStatus] - SALE_RANK[b.saleStatus];
      if (s !== 0) return s;
      if (a.popularity !== b.popularity) return b.popularity - a.popularity;
      return byTitle(a, b);
    }
    if (sort === 'POPULAR') {
      if (a.popularity !== b.popularity) return b.popularity - a.popularity;
      const s = SALE_RANK[a.saleStatus] - SALE_RANK[b.saleStatus];
      return s !== 0 ? s : byTitle(a, b);
    }
    const an = a.nextOpenAt ?? a.periodStart ?? '9999-12-31';
    const bn = b.nextOpenAt ?? b.periodStart ?? '9999-12-31';
    return an < bn ? -1 : an > bn ? 1 : byTitle(a, b);
  };
}

/**
 * 정렬 차례로 앞의 k개만(정렬한 배열의 앞 k개와 같다). 비교는 가나다 → ID로 끝나 늘 하나의 차례라 답이 같다.
 * 후보가 수천~수만이고 보이는 것은 그 쪽까지(쪽 × 20, 많아야 1,000)이므로 전부 정렬하지 않는다(BAT-166 측정 §5 3·4, ADR-0271 결정 23)
 */
export function firstSorted<T>(items: readonly T[], cmp: (a: T, b: T) => number, k: number): T[] {
  if (k <= 0) return [];
  if (items.length <= k) return [...items].sort(cmp);
  const out: T[] = [];
  for (const x of items) {
    if (out.length === k && cmp(x, out[k - 1]!) >= 0) continue;
    // 들어갈 자리(같은 것 뒤, 이분 탐색)
    let lo = 0;
    let hi = out.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cmp(out[mid]!, x) <= 0) lo = mid + 1;
      else hi = mid;
    }
    out.splice(lo, 0, x);
    if (out.length > k) out.pop();
  }
  return out;
}

/** 정확도 순의 맨 위(관련 공연의 근거). sorted는 요청 정렬의 앞부분(첫째를 담는다). 요청 정렬이 정확도 순이면 정렬한 첫째이고, 아니면 한 번 훑어 고른다(같은 후보를 두 번 정렬하지 않는다, ADR-0271 결정 23) */
function topOf(filtered: readonly SearchDocument[], sorted: readonly SearchDocument[], q: SearchQuery, grades: Map<string, Grade>): SearchDocument | undefined {
  if (sortOf(q) === 'RELEVANCE') return sorted[0];
  const cmp = comparatorOf('RELEVANCE', grades);
  let top: SearchDocument | undefined;
  for (const d of filtered) if (top === undefined || cmp(d, top) < 0) top = d;
  return top;
}

/** 편집 거리(넣기·빼기·바꾸기의 최소 횟수) */
function distance(x: readonly string[], y: readonly string[]): number {
  const dp = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const cur = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return dp[y.length]!;
}

/**
 * 오타 제안 하나(docs/features/search.md §4.4·§5.5 2). 초성 첫 글자가 같고 낱자 길이가 ±2 안인 이름만 낱자 단위 편집 거리로 견주고,
 * 거리 기준은 '입력의 낱자 길이 ÷ 4(몫), 최소 1' [가정]이다. 가장 가까운 이름 하나, 같으면 가나다 → 대상 ID(이름 목록의 차례와 상관없이 같은 답)
 */
export function didYouMeanOf(titles: Iterable<{ title: string; productionId: string }>, q: string): string | null {
  return didYouMeanIndexed(Array.from(titles, (t) => titleKeyOf(t)), q);
}

/** 오타 제안에 쓰는 공연명 하나의 비교 값(초성 첫 글자와 낱자 배열). 사전이 한 번 만들어 둔다(요청마다 모든 공연명에 만들지 않게, ADR-0271 결정 23) */
export interface TitleKey {
  title: string;
  productionId: string;
  head: string | undefined;
  jamo: readonly string[];
}

/** keys를 주지 않으면 공연명에서 새로 만든다 */
export function titleKeyOf(t: { title: string; productionId: string }, keys?: NameKeys): TitleKey {
  const k = keys ?? nameKeys(t.title);
  return { title: t.title, productionId: t.productionId, head: k.chosung[0], jamo: [...k.jamo] };
}

/** didYouMeanOf와 같은 답을 미리 만든 공연명 비교 값으로 */
export function didYouMeanIndexed(titles: Iterable<TitleKey>, q: string): string | null {
  const qk = nameKeys(q);
  const qj = [...qk.jamo];
  if (qj.length === 0) return null;
  const limit = Math.max(1, Math.floor(qj.length / 4));
  const head = qk.chosung[0];
  let best: { title: string; productionId: string; d: number } | null = null;
  for (const t of titles) {
    const tj = t.jamo;
    if (t.head !== head || Math.abs(tj.length - qj.length) > 2) continue;
    const v = distance(qj, tj);
    if (v > limit) continue;
    if (best === null || v < best.d || (v === best.d && byTitle(t, best) < 0)) best = { title: t.title, productionId: t.productionId, d: v };
  }
  return best?.title ?? null;
}

/** 인기 공연(관련 공연의 다가오는 인기 근거): 끝나지 않은 공연, 판매 차례 → 관심도 → 가나다 → ID */
function popular(docs: readonly SearchDocument[], exclude?: string): SearchCard[] {
  return [...docs]
    .filter((d) => d.productionId !== exclude && d.saleStatus !== 'ENDED')
    .sort((a, b) => SALE_RANK[a.saleStatus] - SALE_RANK[b.saleStatus] || b.popularity - a.popularity || byTitle(a, b))
    .slice(0, RELATED_MAX)
    .map(card);
}

/** 관련 공연을 찾는 원천(메모리는 모든 문서, DB 어댑터는 근거마다 6개 [가정]의 정렬 질의, ADR-0271 결정 13) */
export interface RelatedSource {
  /** 그 아티스트의 다른 공연(가나다 → ID 차례, 6개까지) */
  byArtist(artistId: string, exclude: string): Promise<SearchCard[]> | SearchCard[];
  /** 그 공연장의 오픈 예정 공연(가나다 → ID 차례, 6개까지) */
  byPlace(placeId: string, exclude: string): Promise<SearchCard[]> | SearchCard[];
  /** 다가오는 인기 공연(6개까지) */
  popular(exclude?: string): Promise<SearchCard[]> | SearchCard[];
}

export const memoryRelated = (docs: readonly SearchDocument[]): RelatedSource => ({
  byArtist: (artistId, exclude) => docs.filter((d) => d.productionId !== exclude && d.artists.some((a) => a.artistId === artistId)).sort(byTitle).slice(0, RELATED_MAX).map(card),
  byPlace: (placeId, exclude) => docs.filter((d) => d.productionId !== exclude && d.placeId === placeId && d.saleStatus === 'UPCOMING').sort(byTitle).slice(0, RELATED_MAX).map(card),
  popular: (exclude) => popular(docs, exclude),
});

/**
 * 관련 공연(docs/features/search.md §6): 결과가 0건이면 다가오는 인기 공연. 결과가 있으면 맨 위 결과의 아티스트의 다른 공연, 없으면 그 공연장의 오픈 예정 공연이고,
 * 남는 공연이 없으면 자리를 숨긴다(null). 검색어 없는 목록은 맞은 이름이 없으므로 관련 공연이 없다(0건일 때만 인기 공연)
 */
export async function relatedOf(src: RelatedSource, ranked: RankedSearch): Promise<SearchOutcome['related']> {
  const top = ranked.top;
  if (!top) return { basis: { kind: 'UPCOMING_POPULAR' }, items: await src.popular() };
  if (!ranked.hasQuery) return null;
  const artist = top.artists[0];
  if (artist) {
    const items = await src.byArtist(artist.artistId, top.productionId);
    if (items.length > 0) return { basis: { kind: 'ARTIST', id: artist.artistId, name: artist.name }, items };
  }
  if (top.placeId && top.placeName) {
    const items = await src.byPlace(top.placeId, top.productionId);
    if (items.length > 0) return { basis: { kind: 'PLACE', id: top.placeId, name: top.placeName }, items };
  }
  return null;
}

function relatedSync(src: RelatedSource, ranked: RankedSearch): SearchOutcome['related'] {
  const top = ranked.top;
  if (!top) return { basis: { kind: 'UPCOMING_POPULAR' }, items: src.popular() as SearchCard[] };
  if (!ranked.hasQuery) return null;
  const artist = top.artists[0];
  if (artist) {
    const items = src.byArtist(artist.artistId, top.productionId) as SearchCard[];
    if (items.length > 0) return { basis: { kind: 'ARTIST', id: artist.artistId, name: artist.name }, items };
  }
  if (top.placeId && top.placeName) {
    const items = src.byPlace(top.placeId, top.productionId) as SearchCard[];
    if (items.length > 0) return { basis: { kind: 'PLACE', id: top.placeId, name: top.placeName }, items };
  }
  return null;
}

/** 순위를 매긴 결과(0건 제안·관련 공연·필터 이름은 어댑터가 채운다) */
export interface RankedSearch {
  outcome: Omit<SearchOutcome, 'didYouMean' | 'related' | 'filterNames'>;
  /** 맨 위 결과(정확도 순). 결과가 없으면 undefined */
  top: SearchDocument | undefined;
  hasQuery: boolean;
  /** 0건 제안이 필요하다(검색어가 있고 결과가 0건) */
  needsDidYouMean: boolean;
}

/** 모든 문서에서 찾는다(메모리 어댑터·단위 시험). index를 주면 이름 색인을 다시 만들지 않는다 */
export function searchDocuments(docs: readonly SearchDocument[], q: SearchQuery, index?: DocumentIndex): SearchOutcome {
  if (q.page > SEARCH_MAX_PAGE) throw new Error('page');
  const query = q.q.trim();
  const graded = query === '' ? { grades: new Map<string, Grade>(), converted: null } : matchGrades(index ?? indexDocuments(docs), query, q.noConvert);
  const ranked = rankMatched(docs, q, graded);
  const placeIds = q.placeId ?? [];
  const placeNames = placeIds.flatMap((id) => {
    const name = docs.find((d) => d.placeId === id)?.placeName;
    return name ? [name] : [];
  });
  const placeName = placeIds.length === 1 ? (placeNames[0] ?? null) : null;
  const artistName = q.artistId !== undefined ? (docs.flatMap((d) => d.artists).find((a) => a.artistId === q.artistId)?.name ?? null) : null;
  return finishSearch(ranked, q, {
    didYouMean: ranked.needsDidYouMean ? didYouMeanOf(docs, query) : null,
    related: relatedSync(memoryRelated(docs), ranked),
    filterNames: { placeName, placeNames, artistName },
  });
}

/** 순위 결과에 0건 제안·관련 공연·필터 이름을 붙인다(필터 이름은 공연장·아티스트 필터를 건 때만) */
export function finishSearch(
  ranked: RankedSearch,
  q: SearchQuery,
  extra: { didYouMean: string | null; related: SearchOutcome['related']; filterNames: { placeName: string | null; placeNames: string[]; artistName: string | null } },
): SearchOutcome {
  return {
    ...ranked.outcome,
    didYouMean: extra.didYouMean,
    ...((q.placeId?.length ?? 0) > 0 || q.artistId !== undefined ? { filterNames: extra.filterNames } : {}),
    related: extra.related,
  };
}

/**
 * 순위·필터·쪽(ADR-0268 결정 3·6). 두 어댑터가 이 함수 하나를 쓴다(ADR-0271 결정 4).
 * matched: 검색어가 있으면 그 후보 공연(등급이 있는 공연을 모두 담은 것), 없으면 모든 공연. grades: 후보의 일치 등급.
 * 필터를 푼 수(relaxedTotal)는 필터 없이 센 후보 수다
 */
export function rankMatched(matched: readonly SearchDocument[], q: SearchQuery, graded: Graded): RankedSearch {
  if (q.page > SEARCH_MAX_PAGE) throw new Error('page');
  const { grades } = graded;
  const query = q.q.trim();
  const docs = matched;
  const filtered = filterDocs(docs, q, query === '' ? null : grades);
  // 이 쪽까지의 앞부분만 차례대로 고른다(전체 수는 거른 수에서 센다)
  const sorted = firstSorted(filtered, comparatorOf(sortOf(q), grades), q.page * SEARCH_PAGE_SIZE);
  const total = Math.min(filtered.length, SEARCH_TOTAL_CAP);
  const pageItems = sorted.slice((q.page - 1) * SEARCH_PAGE_SIZE, q.page * SEARCH_PAGE_SIZE).map(card);
  const relaxed = filtered.length === 0 && hasFilters(q) ? filterDocs(docs, { ...q, genre: undefined, placeId: undefined, artistId: undefined, dateFrom: undefined, dateTo: undefined, status: undefined }, query === '' ? null : grades).length : null;
  const top = topOf(filtered, sorted, q, grades);
  return {
    outcome: {
      items: pageItems,
      page: q.page,
      limit: SEARCH_PAGE_SIZE,
      total,
      totalCapped: filtered.length > SEARCH_TOTAL_CAP,
      totalPages: Math.ceil(total / SEARCH_PAGE_SIZE),
      query: { normalized: normalize(query), converted: convertedQuery(query, graded.converted, filtered.length > 0) },
      relaxedTotal: relaxed,
    },
    top,
    hasQuery: query !== '',
    needsDidYouMean: filtered.length === 0 && query !== '',
  };
}

/** 정규화한 이름에서 검색어가 처음 나오는 위치(UTF-16). 정규화가 글자 수를 바꾸면 위치가 어긋나므로 undefined */
function positions(label: string, q: string): { start: number; length: number }[] | undefined {
  const n = normalize(label);
  const nq = normalize(q);
  if (nq === '') return undefined;
  const at = n.indexOf(nq);
  if (at < 0) return undefined;
  // 정규화가 글자 수를 바꾸지 않는 경우에만 UTF-16 위치를 그대로 쓴다
  if ([...n].length !== [...label].length) return undefined;
  return [{ start: at, length: nq.length }];
}

const suggestionCard = (d: SearchDocument): SuggestionItem => ({
  kind: 'PRODUCTION',
  label: d.title,
  productionId: d.productionId,
  ...(d.eventId !== undefined ? { eventId: d.eventId } : {}),
  ...(d.posterUrl !== undefined ? { posterUrl: d.posterUrl } : {}),
  ...(d.nextOpenAt !== undefined ? { nextOpenAt: d.nextOpenAt } : {}),
  ...(d.saleStatus !== 'ENDED' ? { saleStatus: d.saleStatus } : {}),
});

/** 자동완성에 묻지 않는 입력(빈 값, 로마자·숫자만 한 글자)인가 */
function suggestInput(input: string): { q: string; normalized: string; skip: boolean } {
  const q = input.trim();
  const normalized = normalize(q);
  return { q, normalized, skip: normalized === '' || (/^[a-zA-Z0-9 ]+$/.test(q) && normalized.length < 2) };
}

/** 메모리 원천의 자동완성(§4). 공연·아티스트·공연장 이름을 함께 찾고 DB를 부르지 않는다 */
export function suggestDocuments(docs: readonly SearchDocument[], input: string): SearchSuggestions {
  const { q, normalized, skip } = suggestInput(input);
  if (skip) return { query: normalized, items: [] };
  const live = docs.filter((d) => d.saleStatus !== 'ENDED');
  const productions = searchIndexed(indexNames(live.map((d) => ({ id: d.productionId, name: d.title, aliases: d.aliases }))), q);
  const artistMap = new Map<string, { artistId: string; name: string }>();
  for (const d of live) for (const a of d.artists) artistMap.set(a.artistId, a);
  const artists = searchIndexed(indexNames([...artistMap.values()].map((a) => ({ id: a.artistId, name: a.name, aliases: [] }))), q);
  const placeMap = new Map<string, { placeId: string; name: string }>();
  for (const d of live) if (d.placeId && d.placeName) placeMap.set(d.placeId, { placeId: d.placeId, name: d.placeName });
  const places = searchIndexed(indexNames([...placeMap.values()].map((p) => ({ id: p.placeId, name: p.name, aliases: [] }))), q);
  return assembleSuggestions(q, normalized, productions, artists, places, new Map(live.map((d) => [d.productionId, d])));
}

/** 공연 5·아티스트 2·공연장 1을 먼저 채우고 빈 몫은 다른 종류로 채운다(§4.1). 각 목록은 등급 → 가나다 → ID 차례다 */
function assembleSuggestions(
  q: string,
  normalized: string,
  productions: ReadonlyArray<NameMatch<NameItem>>,
  artists: ReadonlyArray<NameMatch<NameItem>>,
  places: ReadonlyArray<NameMatch<NameItem>>,
  byId: ReadonlyMap<string, SearchDocument>,
): SearchSuggestions {
  const prodItems = productions.slice(0, SUGGESTION_QUOTA.PRODUCTION).map((m) => ({ ...suggestionCard(byId.get(m.item.id)!), matches: positions(m.item.name, q) }));
  const artistItems = artists.slice(0, SUGGESTION_QUOTA.ARTIST).map((m) => ({ kind: 'ARTIST' as const, label: m.item.name, artistId: m.item.id, matches: positions(m.item.name, q) }));
  const placeItems = places.slice(0, SUGGESTION_QUOTA.PLACE).map((m) => ({ kind: 'PLACE' as const, label: m.item.name, placeId: m.item.id, matches: positions(m.item.name, q) }));
  const items: SuggestionItem[] = [...prodItems, ...artistItems, ...placeItems];
  // 빈 몫을 채울 만큼만 카드와 일치 위치를 만든다(나머지 일치 전체에 만들지 않는다, ADR-0271 결정 23)
  const room = SUGGESTION_MAX - items.length;
  const rest: Array<{ kind: Kind; m: NameMatch<NameItem> }> = [
    ...productions.slice(SUGGESTION_QUOTA.PRODUCTION, SUGGESTION_QUOTA.PRODUCTION + room).map((m) => ({ kind: 'PRODUCTION' as const, m })),
    ...artists.slice(SUGGESTION_QUOTA.ARTIST, SUGGESTION_QUOTA.ARTIST + room).map((m) => ({ kind: 'ARTIST' as const, m })),
    ...places.slice(SUGGESTION_QUOTA.PLACE, SUGGESTION_QUOTA.PLACE + room).map((m) => ({ kind: 'PLACE' as const, m })),
  ].slice(0, room);
  for (const { kind, m } of rest) {
    const matches = positions(m.item.name, q);
    if (kind === 'PRODUCTION') items.push({ ...suggestionCard(byId.get(m.item.id)!), matches });
    else if (kind === 'ARTIST') items.push({ kind, label: m.item.name, artistId: m.item.id, matches });
    else items.push({ kind, label: m.item.name, placeId: m.item.id, matches });
  }
  return { query: normalized, items };
}

/** 메모리 어댑터가 공연·회차에서 문서를 만든다. DB 어댑터는 같은 모양을 SQL에서 만든다 */
export function documentOf(o: {
  productionId: string;
  eventId?: string;
  title: string;
  aliases?: readonly string[];
  genre: Genre;
  placeId?: string | null;
  placeName?: string | null;
  artists?: readonly SearchArtist[];
  posterUrl?: string;
  posterAlt?: string;
  events: readonly { id: string; openAt: Date; startsAt: Date; endsAt: Date; status: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED'; sale: EventSaleState }[];
  now: Date;
  minPrice?: number;
  popularity?: number;
}): SearchDocument | undefined {
  const rows = o.events.filter((e) => e.status !== 'CANCELLED').map((e) => ({ event: { id: e.id, productionId: o.productionId, venueId: null, openAt: e.openAt, startsAt: e.startsAt, status: e.status }, sale: e.sale }));
  if (rows.length === 0) return undefined;
  const rep = representativeEvent(rows, o.now);
  const next = rows.filter((r) => r.sale === 'UPCOMING').sort((a, b) => a.event.openAt.getTime() - b.event.openAt.getTime() || (a.event.id < b.event.id ? -1 : 1))[0]?.event;
  const kst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const starts = rows.map((r) => r.event.startsAt.getTime());
  const ends = o.events.filter((e) => e.status !== 'CANCELLED').map((e) => e.endsAt.getTime());
  return {
    productionId: o.productionId,
    ...(rep ? { eventId: rep.id } : {}),
    title: o.title,
    aliases: [...(o.aliases ?? [])],
    genre: o.genre,
    ...(o.placeId ? { placeId: o.placeId } : {}),
    ...(o.placeName ? { placeName: o.placeName } : {}),
    artists: [...(o.artists ?? [])],
    ...(o.posterUrl ? { posterUrl: o.posterUrl } : {}),
    ...(o.posterAlt ? { posterAlt: o.posterAlt } : {}),
    periodStart: kst(new Date(Math.min(...starts))),
    periodEnd: kst(new Date(Math.max(...ends))),
    ...(next ? { nextOpenAt: next.openAt.toISOString(), nextOpenEventId: next.id } : {}),
    saleStatus: cardSaleStatus(rows),
    saleEndsAt: new Date(Math.max(...rows.map((r) => saleEndsAt(r.event).getTime()))).toISOString(),
    ...(o.minPrice !== undefined ? { minPrice: o.minPrice } : {}),
    popularity: o.popularity ?? 0,
  };
}

// ---- 검색 읽기 모델·자동완성 사전·검색 로그(ADR-0271, docs/features/search.md §2.3·§4.4·§11, BAT-165 웨이브 7) ----

/** 검색 전용 연결 묶음이 넘쳤거나 질의 시간 상한을 넘었다(503, ADR-0271 결정 5) */
export class SearchUnavailable extends Error {
  constructor(readonly reason: 'pool-timeout' | 'statement-timeout') {
    super(`검색을 쓸 수 없다: ${reason}`);
  }
}

/** search_term 한 줄(docs/data.md search_term) */
export interface SearchTermRow {
  id: string;
  kind: 'PRODUCTION' | 'ARTIST' | 'PLACE';
  targetId: string;
  displayName: string;
  aliasOf: string | null;
  norm: string;
  normNospace: string;
  jamo: string;
  chosung: string;
  updatedVersion: number;
}

/** 자동완성 사전이 한 번에 읽는 것(한 읽기 전용 트랜잭션, docs/features/search.md §2.3) */
export interface DictionarySnapshot {
  version: number;
  /** 통째로 읽었는가 */
  full: boolean;
  /** updated_version > since(통째면 전부) */
  documents: SearchDocument[];
  /** 같은 조건 */
  terms: SearchTermRow[];
  removals: { version: number; kind: 'DOCUMENT' | 'TERM'; targetId: string }[];
}

export interface SearchDictionarySource {
  /** 한 읽기 전용 REPEATABLE READ 트랜잭션에서 판을 먼저 읽는다. since가 null이면 통째로 */
  read(since: number | null): Promise<DictionarySnapshot>;
  version(): Promise<number>;
}

export const SEARCH_DICTIONARY_SOURCE = Symbol('SEARCH_DICTIONARY_SOURCE');
/** 파드의 자동완성 사전(SuggestionDictionary) 하나 */
export const SEARCH_DICTIONARY = Symbol('SEARCH_DICTIONARY');

/** 공연 하나의 이름 원천(동기화와 메모리 원천이 이름 줄을 만든다) */
export interface TermSource {
  productionId: string;
  title: string;
  /** 다른 이름과 그 ID(search_alias.id) */
  aliases: readonly { id: string; alias: string }[];
  artists: readonly SearchArtist[];
  placeId?: string | null;
  placeName?: string | null;
}

/**
 * 공연 하나가 내는 이름 줄. 줄 ID는 공연명이면 공연 ID, 다른 이름이면 그 search_alias ID, 아티스트·공연장이면 그 ID다(늘 같은 ID라 다시 승인되면 같은 줄로 돌아온다).
 * 정규화·띄어쓰기 없앤 값·낱자·초성은 브라우저와 같은 @peaket/search-normalize nameKeys 값이다(ADR-0271 결정 1)
 */
export function termRowsOf(src: TermSource, version: number): SearchTermRow[] {
  const row = (id: string, kind: SearchTermRow['kind'], targetId: string, displayName: string, aliasOf: string | null): SearchTermRow => {
    const k = nameKeys(displayName);
    return { id, kind, targetId, displayName, aliasOf, norm: k.norm, normNospace: k.nospace, jamo: k.jamo, chosung: k.chosung, updatedVersion: version };
  };
  return [
    row(src.productionId, 'PRODUCTION', src.productionId, src.title, null),
    ...src.aliases.map((a) => row(a.id, 'PRODUCTION', src.productionId, a.alias, src.title)),
    ...src.artists.filter((a) => a.name !== '').map((a) => row(a.artistId, 'ARTIST', a.artistId, a.name, null)),
    ...(src.placeId && src.placeName ? [row(src.placeId, 'PLACE', src.placeId, src.placeName, null)] : []),
  ];
}

/** 사전이 판을 확인하는 간격(docs/features/search.md:56, 10초 [가정]) */
export const DICTIONARY_CHECK_MS = 10_000;
/** 판이 이만큼보다 많이 뛰면 통째로 읽는다(search.md:56, 1,000 [가정]) */
export const DICTIONARY_FULL_JUMP = 1_000;
/** 마지막 갱신이 이보다 오래되면 통째로 읽는다(search.md:56, 1시간 [가정]) */
export const DICTIONARY_FULL_AGE_MS = 3_600_000;

/** 사전이 쓰는 시계(플랫폼 Clock과 같은 모양, 도메인은 플랫폼을 가져오지 않는다) */
export interface DictionaryClock {
  now(): number;
}

interface DictEntry {
  row: SearchTermRow;
  keys: NameKeys;
}

interface KeyRef {
  key: string;
  id: string;
}

/** 이름 줄에서 만든 색인(이름 줄이 바뀔 때만 다시 만든다) */
interface NameIndex {
  /** 낱자 키(이름 전체·낱말부터 끝까지) 정렬 배열. 앞부분 일치는 이분 탐색으로 찾는다(§4.4) */
  jamo: KeyRef[];
  chosung: KeyRef[];
  /** 띄어쓰기 없앤 값의 두 글자 조각 → 줄 ID(중간 일치 후보, §4.4) */
  bigram: Map<string, string[]>;
  /** 이름 글 → 비교 값(검색 어댑터가 후보 공연의 이름 비교 값을 다시 만들지 않게, ADR-0271 결정 23). 크기는 이름 줄 수 이하다 */
  byName: Map<string, NameKeys>;
}

/** 공연 줄에서 만든 색인 */
interface DocumentSets {
  live: Set<string>;
  liveArtists: Set<string>;
  livePlaces: Set<string>;
  /** 오타 제안용 공연명 비교 값(모든 문서, correct가 쓴다) */
  titles: TitleKey[];
}

type DictIndex = NameIndex & DocumentSets;

interface DictState {
  docs: ReadonlyMap<string, SearchDocument>;
  terms: ReadonlyMap<string, DictEntry>;
  index: DictIndex;
  version: number;
}

const emptyIndex = (): DictIndex => ({ jamo: [], chosung: [], bigram: new Map(), byName: new Map(), live: new Set(), liveArtists: new Set(), livePlaces: new Set(), titles: [] });

/** 색인을 이만큼씩 만들고 쉰다 [가정]. 이름 비교 값 500개 만들기가 붐비는 PC에서 약 50ms 이하다(HOT-490-search20k) */
const DICTIONARY_STEP = 500;
/** 쌓인 I/O(요청·DB 답)를 먼저 돌린 뒤 잇는다 */
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

type Kind = SearchTermRow['kind'];
type KindMatches = Record<Kind, NameMatch<NameItem>[]>;

const byMatch = (a: NameMatch<NameItem>, b: NameMatch<NameItem>): number => compareMatch({ grade: a.grade, name: a.item.name, id: a.item.id }, { grade: b.grade, name: b.item.name, id: b.item.id });

/** 차례(등급 → 가나다 → ID, 늘 하나의 차례)대로 앞의 SUGGESTION_MAX개만 남기며 넣는다. 다 찼고 마지막보다 뒤면 넣지 않는다 */
function keepTop(list: NameMatch<NameItem>[], m: NameMatch<NameItem>): void {
  const full = list.length >= SUGGESTION_MAX;
  if (full && byMatch(m, list[SUGGESTION_MAX - 1]!) >= 0) return;
  let i = full ? SUGGESTION_MAX - 1 : list.length;
  while (i > 0 && byMatch(m, list[i - 1]!) < 0) {
    list[i] = list[i - 1]!;
    i--;
  }
  list[i] = m;
}

const byKey = (a: KeyRef, b: KeyRef) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** key로 시작하는 줄 ID(정렬 배열의 이분 탐색) */
function prefixIds(keys: readonly KeyRef[], prefix: string, out: Set<string>): void {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid]!.key < prefix) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < keys.length && keys[i]!.key.startsWith(prefix); i++) out.add(keys[i]!.id);
}

/**
 * 자동완성 메모리 사전(docs/features/search.md §2.3·§4.4, ADR-0271 결정 6). suggest·correct는 DB를 부르지 않고, 한 요청이 사전 전체를 훑지 않는다.
 * refresh: 마지막 확인에서 10초가 안 지났으면 원천을 부르지 않는다. 판이 바뀌었으면 지난 판 뒤의 줄과 지운 표시만 읽는다.
 * 처음 뜰 때·판이 1,000 넘게 뛰었을 때·마지막 갱신이 1시간보다 오래됐을 때만 통째로 읽는다.
 * 한 스냅숏의 줄은 지금 남은 줄이므로 지운 표시를 먼저 반영하고 줄을 넣는다(같은 판 안에서 지우고 다시 넣은 이름이 남는다).
 */
export class SuggestionDictionary {
  /** 지금 답하는 데 쓰는 자료와 색인. 새 판은 다 만든 뒤 통째로 바꿔 끼운다(만드는 동안에는 지난 판이 답한다) */
  #state: DictState = { docs: new Map(), terms: new Map(), index: emptyIndex(), version: 0 };
  #loaded = false;
  #checkedAt = Number.NEGATIVE_INFINITY;
  #readAt = Number.NEGATIVE_INFINITY;
  #running: Promise<{ version: number; full: boolean; applied: number; removed: number }> | undefined;
  #onLoad: (() => void)[] = [];

  /** pause: 색인을 만들다가 쌓인 요청·DB 답을 먼저 돌리는 함수 */
  constructor(
    readonly source: SearchDictionarySource,
    readonly clock: DictionaryClock,
    private readonly pause: () => Promise<void> = nextTurn,
  ) {}

  get version(): number {
    return this.#state.version;
  }

  /** 처음 통째로 읽기를 마쳤는가(그 전에는 자동완성이 빈 후보·no-store로 답한다. 준비 확인에는 넣지 않는다, ADR-0271 결정 14) */
  get ready(): boolean {
    return this.#loaded;
  }

  /** 처음 통째로 읽기를 마치면 한 번 부른다(이미 마쳤으면 바로 부른다) */
  onLoad(fn: () => void): void {
    if (this.#loaded) fn();
    else this.#onLoad.push(fn);
  }

  /** 이름 항목 수(search_term 줄 수와 같다) */
  get entries(): number {
    return this.#state.terms.size;
  }

  /** 마지막으로 원천을 읽은 시각(ms). 읽은 적이 없으면 undefined */
  get readAt(): number | undefined {
    return Number.isFinite(this.#readAt) ? this.#readAt : undefined;
  }

  refresh(): Promise<{ version: number; full: boolean; applied: number; removed: number }> {
    // 같은 때 들어온 요청은 한 번의 갱신을 함께 기다린다
    if (this.#running) return this.#running;
    const run = this.#refresh().finally(() => {
      this.#running = undefined;
    });
    this.#running = run;
    return run;
  }

  async #refresh(): Promise<{ version: number; full: boolean; applied: number; removed: number }> {
    const now = this.clock.now();
    const version = this.#state.version;
    const idle = { version, full: false, applied: 0, removed: 0 };
    if (now - this.#checkedAt < DICTIONARY_CHECK_MS) return idle;
    // 원천이 실패해도 10초 동안은 다시 부르지 않는다(DB가 아플 때 요청마다 두드리지 않게)
    this.#checkedAt = now;
    let full = !this.#loaded;
    if (!full) {
      const v = await this.source.version();
      if (v === version) return idle;
      full = v < version || v - version > DICTIONARY_FULL_JUMP || now - this.#readAt > DICTIONARY_FULL_AGE_MS;
    }
    const snap = await this.source.read(full ? null : version);
    this.#state = await this.#next(snap);
    this.#readAt = now;
    const first = !this.#loaded;
    this.#loaded = true;
    if (first) {
      for (const fn of this.#onLoad.splice(0)) {
        try {
          fn();
        } catch {
          // 알림 실패는 갱신을 바꾸지 않는다
        }
      }
    }
    return { version: snap.version, full: snap.full, applied: snap.documents.length + snap.terms.length, removed: snap.full ? 0 : snap.removals.length };
  }

  /**
   * 스냅숏을 반영한 새 자료와 색인. 지금 자료는 고치지 않는다.
   * 색인은 첫 요청이 아니라 여기서 만들고 DICTIONARY_STEP줄마다 쉰다. 요청이 한꺼번에 만들면 공연 2만에서 주 스레드가 수백 ms 멈춰
   * 그때 연결을 기다리던 검색이 100ms를 넘겨 503이 된다(HOT-490-search20k)
   */
  async #next(snap: DictionarySnapshot): Promise<DictState> {
    const old = this.#state;
    const docs = snap.full ? new Map<string, SearchDocument>() : new Map(old.docs);
    const terms = snap.full ? new Map<string, DictEntry>() : new Map(old.terms);
    if (!snap.full) {
      for (const r of snap.removals) {
        if (r.kind === 'DOCUMENT') docs.delete(r.targetId);
        else terms.delete(r.targetId);
      }
    }
    for (const d of snap.documents) docs.set(d.productionId, d);
    await this.#inSteps(snap.terms, (t) => {
      const same = old.terms.get(t.id);
      terms.set(t.id, { row: t, keys: same && same.row.displayName === t.displayName ? same.keys : nameKeys(t.displayName) });
    });
    // 이름 줄이 그대로면(판매 상태만 바뀐 1분 정리 등) 이름 색인을 다시 만들지 않는다
    const namesChanged = snap.full || snap.terms.length > 0 || snap.removals.some((r) => r.kind === 'TERM');
    const names = namesChanged ? await this.#nameIndex(terms) : old.index;
    return { docs, terms, index: { ...names, ...(await this.#documentIndex(docs, names.byName)) }, version: snap.version };
  }

  async #inSteps<T>(items: Iterable<T>, fn: (x: T) => void): Promise<void> {
    let n = 0;
    for (const x of items) {
      if (n > 0 && n % DICTIONARY_STEP === 0) await this.pause();
      fn(x);
      n++;
    }
  }

  /** 조각마다 정렬하고 쉰 뒤 합친다. 합치는 정렬은 이미 차례가 맞는 조각들이라 비교가 적다 */
  async #sorted(refs: KeyRef[]): Promise<KeyRef[]> {
    const parts: KeyRef[][] = [];
    for (let i = 0; i < refs.length; i += DICTIONARY_STEP) {
      parts.push(refs.slice(i, i + DICTIONARY_STEP).sort(byKey));
      await this.pause();
    }
    return parts.flat().sort(byKey);
  }

  async #nameIndex(terms: ReadonlyMap<string, DictEntry>): Promise<NameIndex> {
    const jamo: KeyRef[] = [];
    const chosung: KeyRef[] = [];
    const bigram = new Map<string, string[]>();
    const byName = new Map<string, NameKeys>();
    await this.#inSteps(terms, ([id, e]) => {
      byName.set(e.row.displayName, e.keys);
      jamo.push({ key: e.keys.jamo, id });
      chosung.push({ key: e.keys.chosung, id });
      for (const w of e.keys.words.slice(1)) {
        jamo.push({ key: w.jamo, id });
        chosung.push({ key: w.chosung, id });
      }
      const cs = [...e.keys.nospace];
      const seen = new Set<string>();
      for (let i = 0; i + 1 < cs.length; i++) {
        const g = cs[i]! + cs[i + 1]!;
        if (seen.has(g)) continue;
        seen.add(g);
        const list = bigram.get(g);
        if (list) list.push(id);
        else bigram.set(g, [id]);
      }
    });
    return { jamo: await this.#sorted(jamo), chosung: await this.#sorted(chosung), bigram, byName };
  }

  async #documentIndex(docs: ReadonlyMap<string, SearchDocument>, byName: ReadonlyMap<string, NameKeys>): Promise<DocumentSets> {
    const live = new Set<string>();
    const liveArtists = new Set<string>();
    const livePlaces = new Set<string>();
    const titles: TitleKey[] = [];
    await this.#inSteps(docs.values(), (d) => {
      titles.push(titleKeyOf(d, byName.get(d.title)));
      if (d.saleStatus === 'ENDED') return;
      live.add(d.productionId);
      for (const a of d.artists) liveArtists.add(a.artistId);
      if (d.placeId && d.placeName) livePlaces.add(d.placeId);
    });
    return { live, liveArtists, livePlaces, titles };
  }

  /** 입력 하나의 비교 값으로 후보 줄을 찾아 대상마다 가장 좋은 등급을 매긴다(등급 → 가나다 → ID 차례) */
  #run(qk: QueryKeys): KindMatches {
    const out: KindMatches = { PRODUCTION: [], ARTIST: [], PLACE: [] };
    if (qk.nospace === '') return out;
    const { docs, terms, index: ix } = this.#state;
    const ids = new Set<string>();
    prefixIds(ix.jamo, qk.jamo, ids);
    if (qk.chosung !== null) prefixIds(ix.chosung, qk.chosung, ids);
    const cs = [...qk.nospace];
    if (cs.length >= 2 && qk.chosung === null) for (const id of ix.bigram.get(cs[0]! + cs[1]!) ?? []) ids.add(id);
    const best = new Map<string, { kind: Kind; id: string; name: string; grade: Grade }>();
    for (const id of ids) {
      const e = terms.get(id);
      if (!e) continue;
      const { kind, targetId } = e.row;
      let name: string;
      if (kind === 'PRODUCTION') {
        if (!ix.live.has(targetId)) continue;
        name = docs.get(targetId)!.title;
      } else if (kind === 'ARTIST') {
        if (!ix.liveArtists.has(targetId)) continue;
        name = e.row.displayName;
      } else {
        if (!ix.livePlaces.has(targetId)) continue;
        name = e.row.displayName;
      }
      const grade = matchGrade(qk, e.keys);
      if (grade === GRADE.NONE) continue;
      const key = `${kind}:${targetId}`;
      const prev = best.get(key);
      if (!prev || grade < prev.grade) best.set(key, { kind, id: targetId, name, grade });
    }
    // 종류마다 앞의 SUGGESTION_MAX개만 차례대로 둔다(자동완성은 종류마다 그보다 많이 쓰지 않는다). 일치 전체를 정렬하지 않는다(ADR-0271 결정 23)
    for (const b of best.values()) keepTop(out[b.kind], { item: { id: b.id, name: b.name, aliases: [] }, grade: b.grade });
    return out;
  }

  /** 자동완성(§4). DB를 부르지 않는다. 종류마다 searchIndexed와 같은 한/영 변환 대체를 한다 */
  suggest(input: string): SearchSuggestions {
    const { q, normalized, skip } = suggestInput(input);
    if (skip) return { query: normalized, items: [] };
    const qk = queryKeys(q);
    const first = this.#run(qk);
    const raw = q.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
    const roman = /^[a-zA-Z ]+$/.test(raw);
    let exact: KindMatches | undefined;
    let lower: KindMatches | undefined;
    const pick = (k: Kind): NameMatch<NameItem>[] => {
      if (first[k].length > 0 || !roman) return first[k];
      // 변환 값을 만들 수 없으면 그 단계를 건너뛴다(ADR-0271 결정 24)
      if (exact === undefined) {
        const to = qwertyToHangul(raw);
        exact = to === null ? first : this.#run(queryKeys(to));
      }
      if (exact[k].length > 0 || raw === qk.norm) return exact[k];
      if (lower === undefined) {
        const to = qwertyToHangul(qk.norm);
        lower = to === null ? exact : this.#run(queryKeys(to));
      }
      return lower[k];
    };
    return assembleSuggestions(q, normalized, pick('PRODUCTION'), pick('ARTIST'), pick('PLACE'), this.#state.docs);
  }

  /** 오타 제안(didYouMean). 검색 결과가 0건일 때만 부른다. 공연명 비교 값은 사전 색인을 만들 때 한 번 만든다 */
  correct(input: string): string | null {
    return didYouMeanIndexed(this.#state.index.titles, input);
  }

  /** 이름 글 하나의 비교 값(사전에 그 글의 이름 줄이 있으면). 첫 통째로 읽기 전이나 없는 글이면 undefined */
  keysOf(name: string): NameKeys | undefined {
    if (!this.#loaded) return undefined;
    return this.#state.index.byName.get(name);
  }
}

/** 쓰기 쪽 동기화(같은 트랜잭션, ADR-0271 결정 2·3). tx는 어댑터의 DB 트랜잭션(@peaket/platform DbTransaction)이다. 도메인은 그 모양을 모른다 */
export interface SearchReadModelSync {
  sync(tx: unknown, productionIds: readonly string[], at: Date): Promise<{ version: number; removed: string[] }>;
  /** 1분 정리: since 뒤 at까지 오픈·판매 종료 시각이 지난 회차의 공연을 다시 동기화한다. 고칠 것이 없었으면 version은 null */
  // skipped: 같은 열쇠의 잠금을 못 잡아 이 차례를 건너뛰었으면 true(그때 부르는 쪽은 시각 창을 옮기지 않는다, 리뷰 R165-23·ADR-0271 결정 12). BAT-165 시험 담당이 모양만 더했다
  syncTimed(at: Date, since: Date): Promise<{ version: number | null; productions: number; skipped?: boolean }>;
  /** 1시간: 관심도(찜 수)를 다시 센다. 바뀐 공연 수 */
  recountInterest(at: Date): Promise<number>;
  /** 하루 지난 지운 표시를 지운다. 지운 줄 수 */
  purgeRemovals(at: Date): Promise<number>;
  /**
   * 서버가 뜰 때 한 번: 1분 정리와 같은 권고 잠금 안에서 원천과 표의 모든 공연을 500개 [가정]씩 끊어 동기화하고, 원천에 없는 표 줄은 지운다.
   * 잠금을 못 잡으면 건너뛴다(ran: false). ADR-0271 결정 12, 리뷰 R165-1. BAT-165 시험 담당이 둔 빈 뼈대
   */
  // owner·leaseMs·resumedFrom: 리뷰 R165-19(ADR-0271 결정 12 '잠금과 임대', 계획 BAT-165 '### 15'). BAT-165 시험 담당이 모양만 더했다
  reconcileAll(at: Date, o?: { chunkSize?: number; owner?: string; leaseMs?: number }): Promise<{ ran: boolean; productions: number; version: number | null; chunks: number; resumedFrom: string | null }>;
  /**
   * 마지막으로 끝까지 마친 따라잡기의 시작 시각(search_version.reconciled_at, docs/data.md). 없으면 null.
   * 리뷰 R165-14(ADR-0271 결정 12 보탬, 계획 BAT-165 '### 14'). BAT-165 시험 담당이 둔 빈 뼈대
   */
  lastReconciledAt(): Promise<Date | null>;
  /**
   * 파트너 포스터 게시·지우기 트랜잭션에서 그 공연 검색 줄의 포스터 칸만 고친다(정의자 권한 함수 search_sync_poster, 바뀌었을 때만 판 1).
   * 리뷰 W7L2-S3(ADR-0271 결정 17, 계획 BAT-165 '### 17'). BAT-165 시험 담당이 둔 빈 뼈대
   */
  syncPoster(tx: unknown, productionId: string): Promise<{ version: number | null }>;
}
export const SEARCH_READ_MODEL_SYNC: unique symbol = Symbol('SEARCH_READ_MODEL_SYNC');

/**
 * 파트너 경로가 공연 등록 칸(제목·장르·출연진·다른 이름·공연장)을 고친 뒤 그 공연의 검색 읽기 모델을 다시 계산하는 포트
 * (docs/features/search.md §2.3 '공연 정보 변경', ADR-0271 결정 17).
 * 파트너 연결(core_partner)은 검색 표를 쓰지 못하므로 커밋 뒤 쓰기 권한이 있는 연결(운영은 core_ops)의 자기 트랜잭션에서 부른다.
 * best-effort다: 실패는 부르는 쪽이 로그만 남기고, 1분 정리·시작 따라잡기와 판매 승인이 다시 맞춘다.
 */
export interface ProductionSearchSync {
  syncProduction(productionId: string, at: Date): Promise<void>;
}
export const PRODUCTION_SEARCH_SYNC: unique symbol = Symbol('PRODUCTION_SEARCH_SYNC');

// 검색어 가리기(docs/features/search.md §11, ADR-0271 결정 19). 이메일 꼴(`@` 앞뒤 공백 허용) → [이메일].
// 숫자 사슬(숫자 묶음 사이에 구분자가 1~3글자씩 낀 것, 앞의 '(' 또는 '+' 포함)을 숫자만 세어:
// 0으로 시작하는 9~11자리 또는 '+82' 뒤 8~10자리 → [전화], 그 밖에 5자리 이상 → [숫자]. 다른 글자로 떨어진 4자리 이하는 남는다.
// 정규식은 이메일 하나뿐이고 겹치는 반복이 없다(ASVS 1.3.12). 숫자 사슬은 한 번 훑어 찾는다
const MASK_EMAIL = /[^\s@]+\s*@\s*[^\s@.]+(?:\.[^\s@.]+)+/g;
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
// 구분자: 하이픈·점·공백·괄호, 그리고 빗금(/)·역빗금(\)·밑줄(_)·쉼표(,)·가운뎃점(·, U+00B7)(추천 적용 2026-11-17, W9-fix3 F6).
// 그래서 날짜 2026/11/17·자리 나눔 1,000,000도 [숫자]가 된다
const MASK_SEPS: ReadonlySet<string> = new Set(['-', '.', ' ', '(', ')', '/', '\\', '_', ',', '·']);
const isSep = (c: string | undefined) => c !== undefined && MASK_SEPS.has(c);
/** 숫자 사슬 사이에 낄 수 있는 구분자 수 */
const MASK_SEP_MAX = 3;

/** start(숫자 자리)부터 숫자 사슬을 읽는다. end는 마지막 숫자의 다음 자리다 */
function digitChain(text: string, start: number): { digits: string; end: number } {
  let digits = '';
  let i = start;
  for (;;) {
    while (isDigit(text[i])) digits += text[i++];
    // 구분자 1~3글자 뒤에 숫자가 오면 같은 사슬이다
    let next = i;
    while (next - i < MASK_SEP_MAX && isSep(text[next])) next += 1;
    if (next === i || !isDigit(text[next])) return { digits, end: i };
    i = next;
  }
}

/** 숫자 사슬을 가린 글. 가리지 않는 사슬(4자리 이하)이면 undefined */
function maskOfChain(digits: string, plus: boolean): string | undefined {
  const isPhone = plus ? digits.startsWith('82') && digits.length - 2 >= 8 && digits.length - 2 <= 10 : digits.startsWith('0') && digits.length >= 9 && digits.length <= 11;
  if (isPhone) return '[전화]';
  if (digits.length >= 5) return plus ? '+[숫자]' : '[숫자]';
  return undefined;
}

function maskDigits(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    // 사슬의 시작: 숫자, 또는 숫자 바로 앞의 '(' / '+'
    const lead = (text[i] === '(' || text[i] === '+') && isDigit(text[i + 1]) && !isDigit(text[i - 1]);
    if (!isDigit(text[i]) && !lead) {
      out += text[i];
      i += 1;
      continue;
    }
    const { digits, end } = digitChain(text, lead ? i + 1 : i);
    out += maskOfChain(digits, text[i] === '+') ?? text.slice(i, end);
    i = end;
  }
  return out;
}

/** search_query 줄에 남기기 전 검색어 가리기(docs/features/search.md §11). 검색은 가리기 전 값으로 한다 */
export function maskSearchQuery(normalized: string): string {
  return maskDigits(normalized.replace(MASK_EMAIL, '[이메일]'));
}

/** 0건 목록에 넣는 최소 횟수(search.md:286, 5번 [가정])와 보이는 수(50개) */
export const ZERO_RESULT_MIN = 5;
export const ZERO_RESULT_TOP = 50;
const WEEK_MS = 7 * 86_400_000;

/** 한 주(weekStart부터 7일, KST 월요일 0시)의 0건 검색어 목록: 서로 다른 줄로 5번 이상 나온 것, 많은 차례로 50개(docs/features/search.md §11) */
export function zeroResultQueries(lines: readonly { query: string; results: number; at: string }[], o: { weekStart: string }): { query: string; count: number }[] {
  const start = Date.parse(o.weekStart);
  if (!Number.isFinite(start)) throw new RangeError(`weekStart가 시각이 아니다: ${o.weekStart}`);
  const counts = new Map<string, number>();
  for (const l of lines) {
    if (l.results !== 0) continue;
    const t = Date.parse(l.at);
    if (!(t >= start && t < start + WEEK_MS)) continue;
    counts.set(l.query, (counts.get(l.query) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, n]) => n >= ZERO_RESULT_MIN)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, ZERO_RESULT_TOP)
    .map(([query, count]) => ({ query, count }));
}

/** 오타 제안에 쓰는 이름 키(시험이 직접 부른다) */
export const nameKeysOf = nameKeys;
