// 홈 피드 → 화면 값(SCR-001, d5 §5.1, openapi HomeFeed·ProductionCard, ADR-0199, BUILD_ORDER HOT-300)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysLeftText, EMPTY_HOME, openText, periodText, toCard, toHomeData } from './feed.ts';

const NOW = new Date('2026-11-05T03:00:00Z'); // 12:00 KST
const card = (o = {}) => ({
  productionId: 'p1',
  eventId: 'e1',
  title: '겨울 콘서트',
  genre: '콘서트',
  posterUrl: 'https://img.peaket.example/posters/p1',
  placeName: '피켓홀',
  periodStart: '2026-12-24',
  periodEnd: '2026-12-26',
  nextOpenAt: '2026-11-20T11:00:00Z',
  nextOpenEventId: 'e1',
  saleStatus: 'UPCOMING',
  saleEndsAt: '2026-12-25T10:00:00Z',
  minPrice: 110000,
  badges: ['HYBRID', 'PRESALE'],
  ...o,
});

test('SCR-001 카드는 대표 회차 상세로 가고 오픈 일시·기간을 한국 시각으로 쓴다', () => {
  const c = toCard(card(), NOW);
  assert.equal(c.href, '/events/e1');
  assert.equal(c.openText, '11/20(금) 20:00');
  assert.equal(c.periodText, '12/24~12/26');
  assert.equal(c.status, 'upcoming');
  assert.deepEqual(c.badge, { text: '선예매', tone: 'primary' });
  assert.equal(c.posterAlt, '겨울 콘서트 포스터');
  assert.equal(c.daysLeftText, undefined);
});

test('SCR-001 대표 회차·공연명이 없는 카드는 빼고, 하루짜리 기간은 날짜 하나다', () => {
  assert.equal(toCard(card({ eventId: undefined }), NOW), undefined);
  assert.equal(toCard(card({ title: '' }), NOW), undefined);
  assert.equal(periodText('2026-12-24', '2026-12-24'), '12/24');
  assert.equal(openText('not-a-date'), '');
});

test('SCR-001 지금 판매 중의 남은 기간은 한국 날짜 차이로 센다(판매 종료가 오늘이면 오늘 마감)', () => {
  assert.equal(toCard(card({ saleStatus: 'ON_SALE', saleEndsAt: '2026-11-17T03:00:00Z' }), NOW).daysLeftText, '12일 남음');
  assert.equal(daysLeftText('2026-11-05T10:00:00Z', NOW), '오늘 마감');
  assert.equal(daysLeftText('2026-11-05T02:00:00Z', NOW), undefined);
  // 11/13 23:00 KST에 판매 종료 11/14 10:00 KST: 시간으로는 하루 안이지만 날짜로는 내일
  assert.equal(daysLeftText('2026-11-14T01:00:00Z', new Date('2026-11-13T14:00:00Z')), '1일 남음');
  // 11/12 09:00 KST에 판매 종료 11/14 10:00 KST: 49시간이지만 날짜로는 2일
  assert.equal(daysLeftText('2026-11-14T01:00:00Z', new Date('2026-11-12T00:00:00Z')), '2일 남음');
});

test('SCR-001 홈 공연장은 서버 응답이 10개를 넘어도 최대 10개만 보인다', () => {
  const places = Array.from({ length: 14 }, (_, i) => ({ placeId: `pl${i}`, name: `공연장 ${i}` }));
  const d = toHomeData({ places }, NOW);
  assert.equal(d.places.length, 10);
  assert.equal(d.places[0].id, 'pl0');
  assert.equal(d.places[9].id, 'pl9');
});

test('SCR-001 피드의 빈 섹션은 빈 배열로 두고(화면이 숨긴다)', () => {
  const d = toHomeData({ banners: [{ eventId: 'e1', alt: '배너', imageUrl: 'https://img.peaket.example/banners/b1', title: '겨울 콘서트' }, { alt: '대표 회차 없음' }], upcoming: [card()], themes: [{ name: '빈 테마', productions: [] }], places: [{ placeId: 'pl1', name: '피켓홀' }] }, NOW);
  assert.equal(d.banners.length, 1);
  assert.equal(d.banners[0].href, '/events/e1');
  assert.equal(d.themes.length, 0);
  assert.deepEqual(d.places, [{ id: 'pl1', name: '피켓홀', initial: '피', href: '/search?placeId=pl1' }]);
  assert.deepEqual(EMPTY_HOME.upcoming, []);
});

