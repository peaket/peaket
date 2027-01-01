// 도메인 층: SCR-001 홈 피드 조립 규칙과 상한(docs/features/search.md §2.4, BUILD_ORDER HOT-305).
import { card, type SearchCard, type SearchDocument } from './search.js';

// 홈 피드 줄마다의 상한 [가정](SCR-001 화면이 한 번에 보이는 수). 값을 바꾸면 계약 설명과 화면도 함께 본다
export const HOME_BANNER_MAX = 10;
export const HOME_UPCOMING_MAX = 10;
export const HOME_ON_SALE_MAX = 9;
export const HOME_THEME_MAX = 5;
export const HOME_THEME_ITEMS_MAX = 20;
export const HOME_PLACES_MAX = 10;
export const HOME_RANKINGS_PATH = '/v1/home/rankings.json';

export interface HomeBannerRow {
  bannerId: string;
  productionId: string;
  imageUrl: string;
  /** 가장 넓은 파생본의 폭. 모르면 없다 */
  imageMaxWidth?: number;
  alt: string;
  title?: string | null;
  subtitle?: string | null;
  sortOrder: number;
  displayFrom: Date;
  displayUntil: Date;
}

export interface HomeThemeRow {
  themeId: string;
  name: string;
  productionIds: readonly string[];
  sortOrder: number;
  displayFrom: Date;
  displayUntil: Date;
}

export interface HomeBanner {
  bannerId: string;
  productionId: string;
  eventId?: string;
  title?: string;
  subtitle?: string;
  imageUrl: string;
  imageMaxWidth?: number;
  alt: string;
  displayUntil: string;
}

export interface HomeTheme {
  themeId: string;
  name: string;
  productions: SearchCard[];
}

export interface HomePlace {
  placeId: string;
  name: string;
  initial: string;
}

/** 공연장 줄의 원천 집계(오픈 예정·판매 중 공연 수). DB 원천은 SQL에서 세고, 메모리 원천은 문서에서 센다 */
export interface HomePlaceRow {
  placeId: string;
  name: string;
  count: number;
}

export interface HomeFeedPayload {
  banners: HomeBanner[];
  upcoming: SearchCard[];
  onSale: SearchCard[];
  themes: HomeTheme[];
  places: HomePlace[];
  rankingsPath: string;
  generatedAt: string;
}

const koCollator = new Intl.Collator('ko');
const compareId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const inWindow = (from: Date, until: Date, nowMs: number): boolean => from.getTime() <= nowMs && nowMs < until.getTime();
const timeOrMax = (iso: string | null | undefined): number => {
  if (!iso) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
};

/**
 * 공개 검색 문서·배너·테마 행에서 SCR-001 홈 피드 본문을 만든다.
 * - 배너·테마: displayFrom <= now < displayUntil이고 공개 문서에 있는 공연만 싣는다.
 * - 오픈 예정: saleStatus === 'UPCOMING' && nextOpenAt > now, nextOpenAt·productionId 오름차순 10개.
 * - 판매 중: saleStatus === 'ON_SALE'(saleEndsAt은 정렬·표시에만 쓴다), saleEndsAt·productionId 오름차순 9개.
 * - 공연장: 진행 중(UPCOMING·ON_SALE) 공연 수 내림차순 → 한국어 이름 오름차순 → placeId 순 10개.
 */
export function assembleHomeFeed(input: {
  documents: readonly SearchDocument[];
  banners: readonly HomeBannerRow[];
  themes: readonly HomeThemeRow[];
  /** 원천이 SQL에서 센 공연장 집계(없으면 documents에서 센다) */
  places?: readonly HomePlaceRow[];
  now: Date;
}): HomeFeedPayload {
  const nowMs = input.now.getTime();
  // 검색 문서는 공연마다 하나지만, 원천이 오픈 예정·판매 중·배너와 테마 몫을 따로 읽어 이어 붙이므로
  // 같은 공연이 두 번 올 수 있다. 먼저 온 문서 하나만 남긴다.
  const docByProduction = new Map<string, SearchDocument>();
  for (const doc of input.documents) {
    if (!docByProduction.has(doc.productionId)) docByProduction.set(doc.productionId, doc);
  }

  const banners: HomeBanner[] = input.banners
    .filter((b) => inWindow(b.displayFrom, b.displayUntil, nowMs) && docByProduction.has(b.productionId))
    .sort((a, b) => a.sortOrder - b.sortOrder || compareId(a.bannerId, b.bannerId))
    .slice(0, HOME_BANNER_MAX)
    .map((b) => {
      const doc = docByProduction.get(b.productionId)!;
      return {
        bannerId: b.bannerId,
        productionId: b.productionId,
        ...(doc.eventId !== undefined ? { eventId: doc.eventId } : {}),
        ...(b.title !== undefined && b.title !== null ? { title: b.title } : {}),
        ...(b.subtitle !== undefined && b.subtitle !== null ? { subtitle: b.subtitle } : {}),
        imageUrl: b.imageUrl,
        ...(b.imageMaxWidth !== undefined ? { imageMaxWidth: b.imageMaxWidth } : {}),
        alt: b.alt,
        displayUntil: b.displayUntil.toISOString(),
      };
    });

  const uniqueDocs = [...docByProduction.values()];

  const upcoming = uniqueDocs
    .filter((d) => d.saleStatus === 'UPCOMING' && typeof d.nextOpenAt === 'string' && Date.parse(d.nextOpenAt) > nowMs)
    .sort((a, b) => timeOrMax(a.nextOpenAt) - timeOrMax(b.nextOpenAt) || compareId(a.productionId, b.productionId))
    .slice(0, HOME_UPCOMING_MAX)
    .map(card);

  const onSale = uniqueDocs
    .filter((d) => d.saleStatus === 'ON_SALE')
    .sort((a, b) => timeOrMax(a.saleEndsAt) - timeOrMax(b.saleEndsAt) || compareId(a.productionId, b.productionId))
    .slice(0, HOME_ON_SALE_MAX)
    .map(card);

  const themes: HomeTheme[] = [];
  const activeThemes = input.themes
    .filter((t) => inWindow(t.displayFrom, t.displayUntil, nowMs))
    .sort((a, b) => a.sortOrder - b.sortOrder || compareId(a.themeId, b.themeId));
  for (const t of activeThemes) {
    const seen = new Set<string>();
    const productions: SearchCard[] = [];
    for (const pid of t.productionIds) {
      if (seen.has(pid)) continue;
      const doc = docByProduction.get(pid);
      if (!doc) continue;
      seen.add(pid);
      productions.push(card(doc));
      if (productions.length >= HOME_THEME_ITEMS_MAX) break;
    }
    if (productions.length === 0) continue;
    themes.push({ themeId: t.themeId, name: t.name, productions });
    if (themes.length >= HOME_THEME_MAX) break;
  }

  const placeCounts = new Map<string, { placeId: string; name: string; count: number }>();
  if (input.places) {
    // 원천이 SQL에서 세어 준 집계(오픈 예정·판매 중). 차례는 같은 규칙으로 다시 매긴다
    for (const row of input.places) placeCounts.set(row.placeId, { placeId: row.placeId, name: row.name, count: row.count });
  } else {
    for (const doc of uniqueDocs) {
      if (doc.saleStatus !== 'UPCOMING' && doc.saleStatus !== 'ON_SALE') continue;
      if (!doc.placeId || !doc.placeName) continue;
      const prev = placeCounts.get(doc.placeId);
      if (prev) prev.count += 1;
      else placeCounts.set(doc.placeId, { placeId: doc.placeId, name: doc.placeName, count: 1 });
    }
  }
  const places: HomePlace[] = [...placeCounts.values()]
    .sort((a, b) => b.count - a.count || koCollator.compare(a.name, b.name) || compareId(a.placeId, b.placeId))
    .slice(0, HOME_PLACES_MAX)
    .map((p) => ({ placeId: p.placeId, name: p.name, initial: Array.from(p.name.trim())[0] ?? '' }));

  return {
    banners,
    upcoming,
    onSale,
    themes,
    places,
    rankingsPath: HOME_RANKINGS_PATH,
    generatedAt: input.now.toISOString(),
  };
}
