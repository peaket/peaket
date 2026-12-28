// 검색 결과와 자동완성(고정 자료)
import { type Card, ARTISTS, CARDS, cardArtists, PLACES, type SaleStatus, withOrigin } from '../fixtures/cards.ts';

/** 한/영 키를 잘못 둔 입력 → 바꾼 값, 오타 → 비슷한 이름(고정 자료의 규칙. 실제 규칙은 docs/features/search.md §3.2·§5.5) */
const CONVERT: Record<string, string> = { fnaps: '루멘' };
const SIMILAR: Record<string, string> = { 루맨: '루멘' };
/** 인기순(최근 7일 판매 매수 순위 흉내) */
const POPULAR_ORDER = ['musical', 'fest', 'orchestra', 'play', 'lumen', 'jazz', 'fanmeet'];
const STATUS_RANK: Record<SaleStatus, number> = { ON_SALE: 0, UPCOMING: 1, SOLD_OUT: 2, ENDED: 3 };
const SEARCH_PAGE = 20;

/** 정규화(docs/features/search.md §3.1의 줄인 꼴): NFKC·소문자·제로폭 지움·공백 정리 */
const norm = (s: string | undefined) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\u200b-\u200d\u2060\ufeff\u3164]/g, '').replace(/\s+/g, ' ').trim();

/** 일치 등급(작을수록 앞): 공연명 0, 아티스트 1, 공연장 2. 맞지 않으면 -1 */
function matchRank(key: string, c: Card, q: string) {
  if (!q) return 0;
  if (norm(c.title).includes(q)) return 0;
  if (cardArtists(key).some((a) => [a.name, ...a.aliases].some((n) => norm(n).includes(q)))) return 1;
  if (norm(c.placeName).includes(q)) return 2;
  return -1;
}

export type SearchFilters = {
  q?: string;
  /** 정본 이름 */
  genre?: string;
  status?: SaleStatus;
  /** 쉼표로 여럿 */
  placeId?: string;
  artistId?: string;
  dateFrom?: string;
  dateTo?: string;
  includePast?: boolean;
  noConvert?: boolean;
  sort?: 'RELEVANCE' | 'OPEN_SOON' | 'POPULAR';
  page?: number | string;
};
type Entry = [key: string, card: Card];

/**
 * 검색 결과(openapi listSearchResults 200 SearchResultPage). 고정 자료 카드 7장에서 찾는다.
 */
export function searchResults(origin: string, p: SearchFilters) {
  const q = norm(p.q);
  const entries = Object.entries(CARDS);
  const placeIdOf = (c: Card) => PLACES[c.placeName]?.placeId ?? '';
  const placeIds = p.placeId ? p.placeId.split(',') : [];
  const filtersOn = Boolean(p.genre || p.status || p.placeId || p.artistId || p.dateFrom || p.dateTo || p.includePast);
  const inScope = ([k, c]: Entry, withFilters: boolean) => {
    if (withFilters && p.genre && c.genre !== p.genre) return false;
    if (withFilters && p.status) {
      if (c.saleStatus !== p.status) return false;
    } else if (!(withFilters && p.includePast) && c.saleStatus === 'ENDED') return false;
    if (withFilters && placeIds.length > 0 && !placeIds.includes(placeIdOf(c))) return false;
    if (withFilters && p.dateFrom && c.periodEnd < p.dateFrom) return false;
    if (withFilters && p.dateTo && c.periodStart > p.dateTo) return false;
    if (withFilters && p.artistId && !cardArtists(k).some((a) => a.artistId === p.artistId)) return false;
    return true;
  };
  const run = (query: string, withFilters = true) => entries.filter((e) => matchRank(e[0], e[1], query) >= 0 && inScope(e, withFilters));
  let used = q;
  let found = run(q);
  let converted: { from: string; to: string } | null = null;
  if (q && found.length === 0 && !p.noConvert && /^[a-z]+$/.test(q) && CONVERT[q]) {
    const again = run(norm(CONVERT[q]));
    if (again.length > 0) {
      found = again;
      used = norm(CONVERT[q]);
      converted = { from: q, to: CONVERT[q] };
    }
  }
  const sort = p.sort ?? (q ? 'RELEVANCE' : 'OPEN_SOON');
  const byId = (a: Entry, b: Entry) => a[1].productionId.localeCompare(b[1].productionId);
  const time = (iso: string | null) => (iso ? Date.parse(iso) : Number.POSITIVE_INFINITY);
  const sorted = [...found].sort((a, b) => {
    if (sort === 'RELEVANCE') return matchRank(a[0], a[1], used) - matchRank(b[0], b[1], used) || STATUS_RANK[a[1].saleStatus] - STATUS_RANK[b[1].saleStatus] || byId(a, b);
    if (sort === 'POPULAR') return POPULAR_ORDER.indexOf(a[0]) - POPULAR_ORDER.indexOf(b[0]) || byId(a, b);
    return time(a[1].nextOpenAt) - time(b[1].nextOpenAt) || Date.parse(a[1].saleEndsAt) - Date.parse(b[1].saleEndsAt) || byId(a, b);
  });
  const total = sorted.length;
  const totalPages = Math.ceil(total / SEARCH_PAGE);
  const page = Math.max(1, Number(p.page) || 1);
  const items = sorted.slice((page - 1) * SEARCH_PAGE, page * SEARCH_PAGE).map(([, c]) => c);
  let related: { basis: { kind: string; id: string | null; name: string | null }; items: Card[] } | null = null;
  if (total === 0) {
    related = { basis: { kind: 'UPCOMING_POPULAR', id: null, name: null }, items: entries.filter(([, c]) => c.saleStatus === 'UPCOMING').slice(0, 6).map(([, c]) => c) };
  } else if (used) {
    // 맨 위 결과가 아티스트로 맞았고, 필터로 빠진 그 아티스트의 공연이 있으면(docs/features/search.md §6)
    const [topKey, top] = sorted[0]!;
    if (matchRank(topKey, top, used) === 1) {
      const artist = cardArtists(topKey).find((a) => [a.name, ...a.aliases].some((n) => norm(n).includes(used)));
      const others = artist ? artist.cards.filter((k) => !found.some(([fk]) => fk === k) && CARDS[k].saleStatus !== 'ENDED').map((k) => CARDS[k]) : [];
      if (artist && others.length > 0) related = { basis: { kind: 'ARTIST', id: artist.artistId, name: artist.name }, items: others.slice(0, 6) };
    }
  }
  const place = p.placeId ? Object.entries(PLACES).find(([, v]) => v.placeId === p.placeId)?.[0] ?? null : null;
  const artist = p.artistId ? ARTISTS.find((a) => a.artistId === p.artistId)?.name ?? null : null;
  return withOrigin(
    {
      items,
      page,
      limit: SEARCH_PAGE,
      total,
      totalCapped: false,
      totalPages,
      query: { normalized: q, converted },
      didYouMean: total === 0 ? SIMILAR[q] ?? null : null,
      relaxedTotal: total === 0 && filtersOn ? run(used, false).length : null,
      related,
      filterNames: { placeName: place, artistName: artist },
    },
    origin,
  );
}

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
/** 호환 자모 94자의 NFKC 역표(search.md §3.1) */
const COMPAT = (() => {
  const m = new Map<string, string>();
  for (let c = 0x3131; c <= 0x318e; c += 1) {
    const ch = String.fromCharCode(c);
    const n = ch.normalize('NFKC');
    if (n !== ch && n.length === 1 && !m.has(n)) m.set(n, ch);
  }
  return m;
})();
/** NFKC가 바꾼 조합용 자모를 호환 자모로 되돌린다(search.md §3.1) */
const compatJamo = (s: string) => [...s].map((ch) => COMPAT.get(ch) ?? ch).join('');
export const normSuggest = (s: string) => compatJamo(String(s ?? '').normalize('NFKC').replace(/[\u115f\u1160]/g, '')).toLowerCase().replace(/[\u200b-\u200d\u2060\ufeff\u3164]/g, '').replace(/\s+/g, ' ').trim();
const choOf = (s: string) => [...s].map((ch) => (ch >= '가' && ch <= '힣' ? CHO[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)] : ch)).join('');
const isChosung = (q: string) => /^[\u3131-\u314e\s]+$/.test(q);
/** 자동완성 요청 최소 길이: 한글 음절이 있으면 1자, 아니면 2자 [가정](계약 q 설명) */
export const suggestQueryOk = (q: string) => Boolean(q) && (/[가-힣]/.test(q) || [...q].length >= 2);

/** 이름에서 q가 맞는 위치(UTF-16). 초성 입력이면 이름의 초성에서 찾는다 */
function findIn(label: string, q: string) {
  const hay = isChosung(q) ? choOf(label.toLowerCase()) : label.toLowerCase();
  const at = hay.indexOf(q);
  return at >= 0 ? { start: at, length: q.length } : null;
}

/**
 * 자동완성(openapi getSearchSuggestions 200 SuggestResult). 고정 자료의 공연·아티스트·공연장에서 고른다.
 * 종류별 몫 공연 5·아티스트 2·공연장 1 [가정], 빈 몫은 다른 종류로 채워 8개까지. 다른 이름으로 맞으면 원래 이름의 대응 부분(아티스트 이름)을 굵게 한다.
 * 로마자만인 입력이 0건이면 한/영 변환 값으로 다시 찾는다(search.md §3.2 ④, 고정 자료의 규칙).
 */
export function suggestions(origin: string, rawQ: string) {
  const q = normSuggest(rawQ);
  const find = (query: string) => {
    const productions = [];
    for (const [key, c] of Object.entries(CARDS)) {
      if (c.saleStatus === 'ENDED') continue;
      let m = findIn(c.title, query);
      if (!m) {
        // 아티스트 이름·다른 이름으로 맞으면 공연명 안의 아티스트 이름을 굵게(없으면 이름 전체)
        const a = cardArtists(key).find((x) => [x.name, ...x.aliases].some((n) => findIn(n, query)));
        if (!a) continue;
        const at = c.title.toLowerCase().indexOf(a.name.toLowerCase());
        m = at >= 0 ? { start: at, length: a.name.length } : null;
      }
      productions.push({ c, matches: m ? [m] : [] });
    }
    const artists = ARTISTS.flatMap((a) => {
      const own = findIn(a.name, query);
      if (own) return [{ a, matches: [own] }];
      return a.aliases.some((n) => findIn(n, query)) ? [{ a, matches: [{ start: 0, length: a.name.length }] }] : [];
    });
    const places = Object.entries(PLACES).flatMap(([name, v]) => {
      const m = findIn(name, query);
      return m ? [{ name, placeId: v.placeId, matches: [m] }] : [];
    });
    return { productions, artists, places };
  };
  let found = find(q);
  const total = (f: ReturnType<typeof find>) => f.productions.length + f.artists.length + f.places.length;
  if (total(found) === 0 && /^[a-z]+$/.test(q) && CONVERT[q]) found = find(normSuggest(CONVERT[q]));
  const prod = found.productions
    .sort((x, y) => STATUS_RANK[x.c.saleStatus] - STATUS_RANK[y.c.saleStatus] || x.c.title.localeCompare(y.c.title))
    .map(({ c, matches }) => ({ kind: 'PRODUCTION', label: c.title, matches, productionId: c.productionId, eventId: c.eventId, posterUrl: c.posterUrl, nextOpenAt: c.nextOpenAt, saleStatus: c.saleStatus }));
  const art = found.artists.map(({ a, matches }) => ({ kind: 'ARTIST', label: a.name, matches, artistId: a.artistId }));
  const plc = found.places.map(({ name, placeId, matches }) => ({ kind: 'PLACE', label: name, matches, placeId }));
  // 종류별 몫(공연 5·아티스트 2·공연장 1), 남은 자리는 다른 종류로 채운다
  const take = [prod.slice(0, 5), art.slice(0, 2), plc.slice(0, 1)];
  const rest = [...prod.slice(5), ...art.slice(2), ...plc.slice(1)];
  const items = [...take.flat(), ...rest].slice(0, 8);
  return withOrigin({ query: q, items }, origin);
}
