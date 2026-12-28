// 고정 자료: 카드 7장(../cards.json)과 공연장·아티스트·판매자. 그림 주소의 {MOCK}은 답할 때 요청이 온 주소로 바꾼다
import { readFileSync } from 'node:fs';

export type SaleStatus = 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED';
export type Card = {
  productionId: string;
  eventId: string;
  title: string;
  genre: string;
  posterUrl: string;
  posterAlt: string;
  placeName: string;
  periodStart: string;
  periodEnd: string;
  nextOpenAt: string | null;
  nextOpenEventId: string | null;
  saleStatus: SaleStatus;
  saleEndsAt: string;
  minPrice: number;
  badges: string[];
};

export const CARDS: Record<string, Card> = JSON.parse(readFileSync(new URL('../cards.json', import.meta.url), 'utf8'));
export const DAY = 24 * 60 * 60_000;
export const KST = 9 * 60 * 60_000;
export const iso = (ms: number) => new Date(ms).toISOString();

/**
 * 고정 자료(cards.json)의 날짜가 검사가 바라는 상태인 마지막 때. 이보다 늦으면 대표 공연의 판매가 끝나 예매 버튼·로비 화면이 사라진다
 * (2026-12-23에 실제로 그랬다, FE-T18 하단 예매 띠). 그래서 서버로 띄울 때 지난 만큼 주 단위로 모든 날짜를 옮긴다: 요일과 서로의 간격은 그대로다
 */
const FIXTURE_LAST = Date.parse('2026-12-16T00:00:00Z');
const WEEK = 7 * DAY;
/** 판매 중·매진 카드의 오픈은 늦어도 이때다 */
let pastOpenLimit = Date.parse('2026-11-01T11:00:00Z');

/** 카드 묶음의 날짜 칸을 weeks주 뒤로 옮긴 새 카드 */
export function movedCards(cardsByKey: Record<string, Card>, weeks: number): Record<string, Card> {
  const day = (v: string) => new Date(Date.parse(`${v}T00:00:00Z`) + weeks * WEEK).toISOString().slice(0, 10);
  const at = (v: string) => new Date(Date.parse(v) + weeks * WEEK).toISOString().replace('.000Z', 'Z');
  return Object.fromEntries(
    Object.entries(cardsByKey).map(([k, c]) => [
      k,
      { ...c, periodStart: day(c.periodStart), periodEnd: day(c.periodEnd), saleEndsAt: at(c.saleEndsAt), ...(c.nextOpenAt ? { nextOpenAt: at(c.nextOpenAt) } : {}) },
    ]),
  );
}

/** 지금 옮겨야 할 주 수(0이면 그대로) */
export const fixtureWeeks = (nowMs: number) => Math.max(0, Math.ceil((nowMs - FIXTURE_LAST) / WEEK));

/** 이 프로세스의 고정 자료를 지금에 맞춘다. 서버로 띄울 때 한 번만 부른다(시험은 부르지 않고 때를 직접 넘긴다) */
export function moveFixtures(nowMs = Date.now()) {
  const weeks = fixtureWeeks(nowMs);
  if (weeks === 0) return;
  Object.assign(CARDS, movedCards(CARDS, weeks));
  pastOpenLimit += weeks * WEEK;
}

export const latestPastOpen = () => pastOpenLimit;

/** 고정 자료의 {MOCK} 자리를 가짜 API 주소로 */
export function withOrigin<T>(value: T, origin: string): T {
  return JSON.parse(JSON.stringify(value).replaceAll('{MOCK}', origin));
}

export const cards = (keys: string[]) => keys.map((k) => {
  const c = CARDS[k];
  if (!c) throw new Error(`고정 자료에 없는 카드: ${k}`);
  return c;
});

export const SELLER = { legalName: '(주)피켓공연', representative: '김피켓', address: '서울 어딘가 1', phone: '02-0000-0000', email: 'seller@peaket.example', businessRegNo: '000-00-00000', mailOrderReportNo: '2026-서울-0000' };
export const PLACES: Record<string, { placeId: string; placeAddress: string }> = { '피켓 아레나': { placeId: 'a1d2c3b4-0000-4000-8000-000000000001', placeAddress: '서울 어딘가 1' }, '서울 소극장': { placeId: 'a1d2c3b4-0000-4000-8000-000000000002', placeAddress: '서울 어딘가 2' }, '피켓 아트홀': { placeId: 'a1d2c3b4-0000-4000-8000-000000000003', placeAddress: '서울 어딘가 3' } };

/** 고정 자료의 아티스트(검색·상세가 함께 쓴다). 다른 이름은 검색에만 쓴다(POL-045) */
export const ARTISTS = [
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000001', name: 'LUMEN', aliases: ['루멘'], cards: ['lumen', 'fanmeet'] },
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000002', name: '피켓밴드', aliases: [], cards: ['jazz', 'fest'] },
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000003', name: '별빛 앙상블', aliases: [], cards: ['musical', 'orchestra'] },
];
export const cardArtists = (key: string) => ARTISTS.filter((a) => a.cards.includes(key));
