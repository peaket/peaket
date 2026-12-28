// 홈 피드와 랭킹 파일
import { type Card, CARDS, cards, withOrigin } from '../fixtures/cards.ts';
import { DAY, KST } from '../shared/time.ts';

/** 배너에 쓰는 기간 글: 12/24 · 12/24(목) · 12월 24일 */
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
const mdw = (day: string) => `${md(day)}(${'일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()]})`;
const mdKo = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;
/** '12월 24일부터 26일까지'. 달이 다르면 끝도 달을 적는다 */
const spanKo = (c: Card) => `${mdKo(c.periodStart)}부터 ${c.periodStart.slice(0, 7) === c.periodEnd.slice(0, 7) ? `${Number(c.periodEnd.slice(8))}일` : mdKo(c.periodEnd)}까지`;
const until = (c: Card) => `${c.periodEnd}T15:00:00Z`;

/** 홈 피드(openapi HomeFeed) */
export function homeFeed(origin: string, state = 'normal', now = new Date()) {
  if (state === 'empty') return { banners: [], upcoming: [], onSale: [], themes: [], places: [], rankingsPath: '/v1/home/rankings.json', generatedAt: now.toISOString() };
  return withOrigin(
    {
      banners: [
        { bannerId: 'bn-lumen', productionId: CARDS.lumen.productionId, eventId: CARDS.lumen.eventId, title: 'LUMEN 콘서트 2026 서울', subtitle: `${mdw(CARDS.lumen.periodStart)}~${mdw(CARDS.lumen.periodEnd)} · 피켓 아레나`, imageUrl: '{MOCK}/img/banner-lumen', alt: `LUMEN 콘서트 2026 서울, ${spanKo(CARDS.lumen)} 피켓 아레나`, displayUntil: until(CARDS.lumen) },
        { bannerId: 'bn-musical', productionId: CARDS.musical.productionId, eventId: CARDS.musical.eventId, title: '뮤지컬 별빛 정원', subtitle: `${md(CARDS.musical.periodStart)}~${md(CARDS.musical.periodEnd)} · 피켓 아트홀`, imageUrl: '{MOCK}/img/banner-musical', alt: `뮤지컬 별빛 정원, ${spanKo(CARDS.musical)} 피켓 아트홀`, displayUntil: until(CARDS.musical) },
        { bannerId: 'bn-fest', productionId: CARDS.fest.productionId, eventId: CARDS.fest.eventId, imageUrl: '{MOCK}/img/banner-fest', alt: `가을 야외 페스티벌, ${spanKo(CARDS.fest)} 피켓 아레나`, displayUntil: until(CARDS.fest) },
      ],
      upcoming: cards(['lumen', 'jazz', 'fanmeet']),
      onSale: cards(['fest', 'play', 'musical']),
      themes: [{ themeId: 'th-weekend', name: '이번 주말, 같이 갈 공연', productions: cards(['fest', 'musical', 'play', 'lumen', 'orchestra']) }],
      places: [
        { placeId: 'a1d2c3b4-0000-4000-8000-000000000001', name: '피켓 아레나', initial: '피' },
        { placeId: 'a1d2c3b4-0000-4000-8000-000000000002', name: '서울 소극장', initial: '서' },
        { placeId: 'a1d2c3b4-0000-4000-8000-000000000003', name: '피켓 아트홀', initial: '아' },
      ],
      rankingsPath: '/v1/home/rankings.json',
      generatedAt: now.toISOString(),
    },
    origin,
  );
}

/** 한국 날짜 'YYYY-MM-DD'에서 days일 앞 */
function kstDaysAgo(now: Date, days: number) {
  return new Date(now.getTime() + KST - days * DAY).toISOString().slice(0, 10);
}

/** 장르별 랭킹 파일(openapi RankingFile). 받아야 할 판매일(10시 전에는 그제, 뒤에는 어제)에서 stale은 하루, old는 2일 밀린 파일(화면이 숨긴다) */
export function rankingFile(origin: string, state = 'normal', now = new Date()) {
  const expected = new Date(now.getTime() + KST).getUTCHours() < 10 ? 2 : 1;
  const lag = expected + (state === 'stale' ? 1 : state === 'old' ? 2 : 0);
  const ranked = (keys: string[]) => cards(keys).map((c, i) => ({ ...c, rank: i + 1 }));
  return withOrigin(
    {
      basisDate: kstDaysAgo(now, lag),
      generatedAt: now.toISOString(),
      overall: ranked(['musical', 'fest', 'orchestra', 'play', 'lumen', 'jazz']),
      genres: [
        { genre: '콘서트', items: ranked(['lumen', 'jazz']) },
        { genre: '뮤지컬', items: ranked(['musical']) },
        { genre: '연극', items: ranked(['play']) },
        { genre: '클래식', items: ranked(['orchestra']) },
        { genre: '페스티벌', items: ranked(['fest']) },
      ],
    },
    origin,
  );
}
