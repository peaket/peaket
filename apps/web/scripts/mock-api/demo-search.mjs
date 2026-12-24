// 시연 목록의 검색·자동완성(로컬 전용, docs/features/search.md §3~§6).
// 정규화·낱자·초성·두벌식 한/영 변환은 서버와 같은 코드(@peaket/search-normalize)를 쓴다. 특정 검색어만 맞추는 표는 두지 않는다.
// 차례: ① 친 그대로 ② 로마자만이고 0건이면 한/영 키를 잘못 둔 것으로 보고 한글로 바꿔 다시 ③ 그래도 0건이면 낱자 편집 거리로 비슷한 이름 하나(didYouMean).
import { chosungOf, GRADE, matchGrade, nameKeys, normalize, queryKeys, qwertyToHangul } from '@peaket/search-normalize';
import { saleStatusAt } from './demo-model.mjs';

const PAGE_SIZE = 20;
const RELATED_MAX = 6;
const SUGGEST_MAX = 8;
/** 자동완성의 종류별 몫(search.md §4.1 [가정]). 빈 몫은 다른 종류로 채운다 */
const QUOTA = { PRODUCTION: 5, ARTIST: 2, PLACE: 1 };
const STATUS_RANK = { ON_SALE: 0, UPCOMING: 1, SOLD_OUT: 2, ENDED: 3 };
/** 맞은 이름의 종류. 작을수록 앞이다(공연명 → 아티스트 → 공연장) */
const KIND = { TITLE: 0, ARTIST: 1, PLACE: 2 };
const collator = new Intl.Collator('ko');

/** 이름 하나에 다른 이름을 더해 비교 값을 만든다 */
const keysOf = (...names) => names.map(nameKeys);

/** 비교 값들 가운데 가장 좋은 등급 */
const gradeOf = (query, keys) => Math.min(...keys.map((k) => matchGrade(query, k)));

/** 찾아볼 차례: 친 그대로 → 한글로 바꾼 값 → 소문자로 바꿔 한글로 바꾼 값 */
function stagesOf(raw, noConvert) {
  const typed = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const stages = [{ query: queryKeys(typed), converted: null }];
  if (noConvert || !/^[a-zA-Z ]+$/.test(typed)) return stages;
  for (const input of [typed, typed.toLowerCase()]) {
    const to = qwertyToHangul(input);
    if (to !== null && !stages.some((s) => s.converted === to)) stages.push({ query: queryKeys(to), converted: to });
  }
  return stages;
}

/** 결과가 나오는 첫 단계. 모두 0건이면 첫 단계(친 그대로)의 빈 결과다 */
function firstHit(stages, find) {
  for (const stage of stages) {
    const found = find(stage.query);
    if (found.length > 0) return { ...stage, found };
  }
  return { ...stages[0], found: [] };
}

/** 낱자 편집 거리(넣기·빼기·바꾸기의 최소 횟수) */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  a.forEach((x, i) => {
    const next = [i + 1];
    b.forEach((y, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (x === y ? 0 : 1))));
    row = next;
  });
  return row.at(-1);
}

/** 오타 제안의 후보가 되는 글: 이름 전체와, 이름 안의 이어진 낱말 묶음('뮤지컬 별빛 정원' → '별빛 정원') */
function phrasesOf(name) {
  const words = name.split(' ');
  const out = [];
  for (let from = 0; from < words.length; from += 1) for (let to = words.length; to > from; to -= 1) out.push(words.slice(from, to).join(' ').replace(/[:(].*$|[:!,]$/g, '').trim());
  return [...new Set(out)].filter((v) => [...v.replaceAll(' ', '')].length >= 2);
}

const suggestionKeys = (name, whole) => ({ name, whole, jamo: [...nameKeys(name).jamo], head: chosungOf(normalize(name))[0] });

/**
 * 비슷한 이름들, 가까운 차례(search.md §5.5 2). 첫소리가 같고 낱자 수가 둘 안쪽으로 다른 이름만 견준다. 허용 거리는 낱자 수 ÷ 4(적어도 1) [가정].
 * 같은 거리면 이름 전체 → 가나다
 */
function closeNames(candidates, raw) {
  const me = suggestionKeys(normalize(raw), false);
  if (me.jamo.length < 3) return [];
  const limit = Math.max(1, Math.floor(me.jamo.length / 4));
  return candidates
    .filter((c) => c.head === me.head && Math.abs(c.jamo.length - me.jamo.length) <= 2)
    .map((c) => ({ ...c, d: distance(me.jamo, c.jamo) }))
    .filter((c) => c.d <= limit)
    .sort((a, b) => a.d - b.d || Number(b.whole) - Number(a.whole) || collator.compare(a.name, b.name))
    .map((c) => c.name);
}

/** 글자 위치 목록(빈칸을 뺀 n번째 글자 → 원래 글의 위치) */
const compactIndex = (label) => [...label].flatMap((ch, i) => (ch === ' ' ? [] : [i]));

/** label에서 굵게 보일 부분(계약 matches, UTF-16 위치·길이). 글자 그대로 → 초성 → 조합 중인 낱자의 차례로 본다. 없으면 null */
function highlight(label, query) {
  const at = compactIndex(label);
  const range = (from, count) => ({ start: at[from], length: at[from + count - 1] - at[from] + 1 });
  const compact = [...label.toLowerCase()].filter((c) => c !== ' ').join('');
  const direct = compact.indexOf(query.nospace);
  if (direct >= 0) return range(direct, query.nospace.length);
  if (query.chosung !== null) {
    const cho = chosungOf(compact).indexOf(query.chosung);
    return cho >= 0 ? range(cho, query.chosung.length) : null;
  }
  for (let from = 0; from < compact.length; from += 1) {
    for (let count = 1; from + count <= compact.length; count += 1) {
      const jamo = nameKeys(compact.slice(from, from + count)).jamo;
      if (jamo.startsWith(query.jamo)) return range(from, count);
      if (!query.jamo.startsWith(jamo)) break;
    }
  }
  return null;
}

export function createDemoSearch(model) {
  const { productions } = model;
  const docs = productions.map((p) => ({
    p,
    names: [
      { kind: KIND.TITLE, keys: keysOf(p.title, p.en) },
      ...p.cast.map((a) => ({ kind: KIND.ARTIST, artist: a, keys: keysOf(a.name, ...a.aliases) })),
      { kind: KIND.PLACE, keys: keysOf(p.place.name) },
    ],
  }));
  const fullNames = [...productions.flatMap((p) => [p.title, p.en]), ...[...model.artists.values()].flatMap((a) => [a.name, ...a.aliases]), ...[...model.places.values()].map((v) => v.name)];
  const phrases = [...productions.map((p) => p.title), ...[...model.places.values()].map((v) => v.name)].flatMap(phrasesOf);
  const candidates = [...fullNames.map((n) => suggestionKeys(n, true)), ...phrases.filter((n) => !fullNames.includes(n)).map((n) => suggestionKeys(n, false))];

  /** 가장 좋은 일치(이름 종류 → 등급). 맞지 않으면 null */
  function bestName(doc, query) {
    let best = null;
    for (const name of doc.names) {
      const grade = gradeOf(query, name.keys);
      if (grade !== GRADE.NONE && (best === null || name.kind < best.kind || (name.kind === best.kind && grade < best.grade))) best = { ...name, grade };
    }
    return best;
  }

  const matchAll = (query) => docs.flatMap((doc) => {
    const best = bestName(doc, query);
    return best ? [{ p: doc.p, best }] : [];
  });
  const everything = docs.map((doc) => ({ p: doc.p, best: { kind: KIND.TITLE, grade: GRADE.EXACT } }));

  /** 필터(장르·상태·공연장·아티스트·기간)에 드는가. 끝난 공연은 '지난 공연 포함'이나 상태 '끝남'에서만 나온다 */
  function inScope(p, f, now) {
    const status = saleStatusAt(p, now);
    if (f.status ? status !== f.status : !f.includePast && status === 'ENDED') return false;
    if (f.genre && p.genre !== f.genre) return false;
    if (f.placeId && !f.placeId.split(',').includes(p.place.placeId)) return false;
    if (f.artistId && !p.cast.some((a) => a.artistId === f.artistId)) return false;
    const { periodStart, periodEnd } = model.card(p, now);
    return !(f.dateFrom && periodEnd < f.dateFrom) && !(f.dateTo && periodStart > f.dateTo);
  }

  const byId = (a, b) => a.p.productionId.localeCompare(b.p.productionId);
  const statusRank = (x, now) => STATUS_RANK[saleStatusAt(x.p, now)];
  const ORDER = {
    RELEVANCE: (now) => (a, b) => a.best.kind - b.best.kind || a.best.grade - b.best.grade || statusRank(a, now) - statusRank(b, now) || a.p.rank - b.p.rank || byId(a, b),
    POPULAR: () => (a, b) => a.p.rank - b.p.rank || byId(a, b),
    OPEN_SOON: (now) => (a, b) => {
      const opens = (x) => (x.p.openAt > now ? x.p.openAt : Number.MAX_SAFE_INTEGER);
      return opens(a) - opens(b) || a.p.rounds.at(-1).saleEndsAt - b.p.rounds.at(-1).saleEndsAt || byId(a, b);
    },
  };

  const cards = (list, now) => list.slice(0, RELATED_MAX).map((p) => model.card(p, now));
  const popular = [...productions].sort((a, b) => a.rank - b.rank);

  /** 관련 공연: 0건이면 오픈 예정 인기 공연, 아니면 맨 위 공연과 아티스트(없으면 공연장)가 같은데 결과에 없는 공연 */
  function relatedOf(found, query, now) {
    if (found.length === 0) return { basis: { kind: 'UPCOMING_POPULAR', id: null, name: null }, items: cards(popular.filter((p) => saleStatusAt(p, now) === 'UPCOMING'), now) };
    if (query === '') return null;
    const top = [...found].sort(ORDER.RELEVANCE(now))[0];
    const shown = new Set(found.map((x) => x.p));
    const others = popular.filter((p) => !shown.has(p) && saleStatusAt(p, now) !== 'ENDED');
    // 공연장으로 맞았으면 근거는 공연장이다
    const artist = top.best.kind === KIND.PLACE ? undefined : (top.best.artist ?? top.p.cast[0]);
    const sameArtist = others.filter((p) => artist && p.cast.includes(artist));
    if (sameArtist.length > 0) return { basis: { kind: 'ARTIST', id: artist.artistId, name: artist.name }, items: cards(sameArtist, now) };
    const samePlace = others.filter((p) => p.place === top.p.place && saleStatusAt(p, now) === 'UPCOMING');
    return samePlace.length > 0 ? { basis: { kind: 'PLACE', id: top.p.place.placeId, name: top.p.place.name }, items: cards(samePlace, now) } : null;
  }

  function namesOfFilters(f) {
    const place = [...model.places.values()].find((v) => v.placeId === f.placeId);
    const artist = [...model.artists.values()].find((a) => a.artistId === f.artistId);
    return { placeName: place?.name ?? null, artistName: artist?.name ?? null };
  }

  /** 0건일 때의 제안 하나. 다시 찾아도 0건인 이름(끝난 공연 등)과 친 글 그대로는 내지 않는다 */
  function didYouMean(f, normalized, now) {
    const opens = (name) => matchAll(queryKeys(name)).some((x) => inScope(x.p, { includePast: f.includePast }, now));
    return closeNames(candidates, f.q).find((name) => normalize(name) !== normalized && opens(name)) ?? null;
  }

  /** 검색 결과(계약 SearchResultPage). f는 mock-api.mjs searchResults의 둘째 인자와 같다 */
  function results(f, now) {
    const normalized = normalize(f.q ?? '');
    const filtered = (list) => list.filter((x) => inScope(x.p, f, now));
    const hit = normalized === '' ? { converted: null, found: filtered(everything) } : firstHit(stagesOf(f.q, f.noConvert), (query) => filtered(matchAll(query)));
    const sort = f.sort ?? (normalized === '' ? 'OPEN_SOON' : 'RELEVANCE');
    const compare = sort === 'POPULAR' ? ORDER.POPULAR(now) : sort === 'OPEN_SOON' ? ORDER.OPEN_SOON(now) : ORDER.RELEVANCE(now);
    const sorted = [...hit.found].sort(compare);
    const page = Math.max(1, Number(f.page) || 1);
    const none = sorted.length === 0;
    const filtersOn = Boolean(f.genre || f.status || f.placeId || f.artistId || f.dateFrom || f.dateTo);
    const relaxed = () => (normalized === '' ? everything : firstHit(stagesOf(f.q, f.noConvert), matchAll).found).filter((x) => inScope(x.p, {}, now)).length;
    return {
      items: sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((x) => model.card(x.p, now)),
      page,
      limit: PAGE_SIZE,
      total: sorted.length,
      totalCapped: false,
      totalPages: Math.ceil(sorted.length / PAGE_SIZE),
      query: { normalized, converted: hit.converted === null ? null : { from: normalized, to: hit.converted } },
      didYouMean: none && normalized !== '' ? didYouMean(f, normalized, now) : null,
      relaxedTotal: none && filtersOn ? relaxed() : null,
      related: relatedOf(sorted, normalized, now),
      filterNames: namesOfFilters(f),
    };
  }

  /** 자동완성의 공연 후보 하나. 아티스트 이름으로 맞았으면 공연명 안의 그 이름을 굵게 한다 */
  function productionItem(p, query, artist, now) {
    const c = model.card(p, now);
    const own = highlight(p.title, query) ?? (artist && p.title.includes(artist.name) ? { start: p.title.indexOf(artist.name), length: artist.name.length } : null);
    return { kind: 'PRODUCTION', label: p.title, matches: own ? [own] : [], productionId: c.productionId, eventId: c.eventId, posterUrl: c.posterUrl, nextOpenAt: c.nextOpenAt, saleStatus: c.saleStatus };
  }

  const nameMatches = (list, query) => list
    .map((x) => ({ x, grade: gradeOf(query, keysOf(x.name, ...(x.aliases ?? []))) }))
    .filter((m) => m.grade !== GRADE.NONE)
    .sort((a, b) => a.grade - b.grade || collator.compare(a.x.name, b.x.name))
    .map((m) => m.x);
  // 다른 이름으로 맞아 원래 이름에 대응하는 글자가 없으면 이름 전체를 굵게 한다(search.md §4.2)
  const wholeOr = (label, query) => [highlight(label, query) ?? { start: 0, length: label.length }];

  function suggestionsFor(query, now) {
    const found = matchAll(query).filter((x) => x.best.kind !== KIND.PLACE && saleStatusAt(x.p, now) !== 'ENDED').sort(ORDER.RELEVANCE(now));
    const artists = nameMatches([...model.artists.values()], query);
    const places = nameMatches([...model.places.values()], query);
    return {
      PRODUCTION: found.map((x) => productionItem(x.p, query, x.best.artist, now)),
      ARTIST: artists.map((a) => ({ kind: 'ARTIST', label: a.name, matches: wholeOr(a.name, query), artistId: a.artistId })),
      PLACE: places.map((v) => ({ kind: 'PLACE', label: v.name, matches: wholeOr(v.name, query), placeId: v.placeId })),
    };
  }

  /** 자동완성(계약 SuggestResult). 계약의 종류는 공연·아티스트·공연장 셋이라 굿즈는 싣지 않는다 */
  function suggestions(raw, now) {
    const stage = firstHit(stagesOf(raw, false), (query) => {
      const groups = suggestionsFor(query, now);
      return Object.values(groups).flat().length > 0 ? [groups] : [];
    });
    const groups = stage.found[0] ?? { PRODUCTION: [], ARTIST: [], PLACE: [] };
    const first = Object.entries(QUOTA).flatMap(([kind, n]) => groups[kind].slice(0, n));
    const rest = Object.entries(QUOTA).flatMap(([kind, n]) => groups[kind].slice(n));
    return { query: normalize(raw), items: [...first, ...rest].slice(0, SUGGEST_MAX) };
  }

  return { results, suggestions };
}
