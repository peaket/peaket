// 시연 목록 모드(startMockApi({ catalog: 'demo' }))가 계약 모양으로 답하고, 공연 상세 → 대기열 → 좌석 → 결제 → 내 티켓이 이어지는지 본다.
// 시각은 시험마다 넣어 준다(띄운 날에 따라 답이 달라지지 않게). 주소는 127.0.0.1의 빈 포트다(mock-api.test.mjs와 같은 방식).
import { createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GetEventResponse, GetFanSaleEligibilityResponse, GetHomeRankingsResponse, GetHomeResponse, GetSearchSuggestionsResponse, ListSearchResultsResponse } from '@peaket/contracts/openapi/catalog';
import { GetIdentityProfileResponse, GetIdentityProvidersResponse, GetIdentitySessionsResponse, GetNotificationUnreadCountResponse, ListNotificationsResponse, ListSubscriptionsResponse, ListWishesResponse } from '@peaket/contracts/openapi/identity';
import { GetOrderResponse, ListOrdersResponse } from '@peaket/contracts/openapi/orders';
import { CreateEventReviewResponse, CreateReviewImageResponse, GetEventReviewEligibilityResponse, GetEventReviewSummaryResponse, GetReviewResponse, ListEventReviewsResponse } from '@peaket/contracts/openapi/reviews';
import { CreateEventHoldResponse } from '@peaket/contracts/openapi/seats';
import { CreateShopOrderPaymentResponse, CreateShopOrderResponse, GetShopOrderPaymentStatusResponse, GetShopOrderResponse, GetShopProductResponse, ListShopOrdersResponse, ListShopProductsResponse } from '@peaket/contracts/openapi/shop';
import { CreateInquiryResponse, GetInquiryResponse, ListInquiriesResponse } from '@peaket/contracts/openapi/support';
import { CreateTicketCancellationsResponse, GetTicketCancellationQuoteResponse, GetTicketResponse, ListTicketsResponse } from '@peaket/contracts/openapi/tickets';
import { startMockApi } from '../mock-api.mjs';
import { BANNER_KEYS, GOODS_LIST, PRODUCTION_LIST } from './demo-catalog.mjs';

const DAY = 24 * 60 * 60_000;
const KST = 9 * 60 * 60_000;
/** 한국 시각 2026-12-14 12:00 */
const NOON = Date.parse('2026-12-14T03:00:00Z');

/** 시연 모드 서버 하나와 부르는 도구. clock.now를 바꾸면 서버의 시각이 바뀐다 */
async function openDemo(startedAt = NOON) {
  const clock = { now: startedAt };
  const server = await startMockApi({ port: 0, catalog: 'demo', webOrigin: 'http://localhost:3000', now: () => clock.now });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await r.text();
    return { status: r.status, headers: r.headers, body: text === '' ? undefined : JSON.parse(text) };
  };
  const get = async (path) => {
    const r = await call('GET', path);
    assert.equal(r.status, 200, path);
    return r.body;
  };
  const eventOf = async (title) => {
    const found = await get(`/v1/search?includePast=true&q=${encodeURIComponent(title)}`);
    return found.items.find((c) => c.title === title).eventId;
  };
  return { clock, base, call, get, eventOf, close: () => new Promise((done) => server.close(done)) };
}

/** 시험마다 서버를 새로 띄운다 */
const demoTest = (name, run) =>
  test(name, async () => {
    const demo = await openDemo();
    try {
      await run(demo);
    } finally {
      await demo.close();
    }
  });

/** 커서를 끝까지 따라가 모은다 */
async function allPages(get, path) {
  const items = [];
  let cursor = null;
  do {
    const query = cursor === null ? '' : `${path.includes('?') ? '&' : '?'}cursor=${cursor}`;
    const page = await get(`${path}${query}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return items;
}

/** 끝난 공연까지 모든 공연 카드 */
const allCards = async (get) => [...(await get('/v1/search?includePast=true')).items, ...(await get('/v1/search?includePast=true&page=2')).items];

/** 계약 Zod를 지나고 모르는 칸이 없다(parse는 모르는 칸을 버리므로 같으면 계약에 없는 칸이 없다) */
const conforms = (schema, body) => assert.deepEqual(schema.parse(body), body);

const problemName = (r) => r.body.type.split('/').pop();

demoTest('DEMO-API ① 홈 피드와 랭킹이 계약 Zod를 지나고 배너 6·오픈 예정 10·판매 중 9·테마 3·공연장 8이다', async ({ base, get }) => {
  const home = await get('/v1/home');
  conforms(GetHomeResponse, home);
  assert.deepEqual([home.banners.length, home.upcoming.length, home.onSale.length, home.themes.length, home.places.length], [6, 10, 9, 3, 8]);
  assert.deepEqual(home.banners.map((b) => b.imageUrl), BANNER_KEYS.map((k) => `${base}/img/banner-${k}`));
  assert.ok(home.upcoming.every((c) => c.saleStatus === 'UPCOMING' && Date.parse(c.nextOpenAt) > NOON && c.nextOpenEventId === c.eventId));
  assert.ok(home.onSale.every((c) => c.saleStatus === 'ON_SALE'));
  assert.ok(home.themes.every((t) => t.productions.length >= 5));
  assert.equal(home.places.find((v) => v.name === '클럽 피크').imageUrl, `${base}/img/venue-club`);
  const ranking = await get('/v1/home/rankings.json');
  conforms(GetHomeRankingsResponse, ranking);
  assert.deepEqual(ranking.overall.map((c) => c.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(ranking.genres.map((g) => g.genre), ['콘서트', '뮤지컬', '연극', '클래식', '페스티벌', '팬미팅', '기타']);
});

demoTest('DEMO-API ② 공연 34개의 모든 회차 상세가 계약 Zod를 지나고 카탈로그의 값·상태와 맞으며 회차 ID가 겹치지 않는다', async ({ base, get }) => {
  const SALE = { upcoming: 'UPCOMING', on: 'ON_SALE', sold: 'SOLD_OUT', ended: 'ENDED' };
  const cards = await allCards(get);
  assert.equal(cards.length, 34);
  const seen = new Set();
  for (const raw of PRODUCTION_LIST) {
    const card = cards.find((c) => c.title === raw.title);
    assert.equal(card.saleStatus, SALE[raw.sale], raw.key);
    const d = await get(`/v1/events/${card.eventId}`);
    conforms(GetEventResponse, d);
    assert.equal(Math.min(...d.priceTiers.map((t) => t.price)), raw.price, raw.key);
    assert.equal(d.posterUrl, `${base}/img/poster-${raw.key}`);
    assert.deepEqual(d.detailImages.map((i) => i.url), [`${base}/img/detail-${raw.key}`]);
    assert.ok(d.placeImageUrl.startsWith(`${base}/img/venue-`), raw.key);
    assert.deepEqual(Object.keys(d.placeLocation), ['latitude', 'longitude']);
    assert.deepEqual(d.description.blocks.filter((b) => b.t === 'h').map((b) => b.c[0].v), ['공연 소개', '프로그램', '관람 안내']);
    assert.deepEqual(d.description.blocks.filter((b) => b.t === 'ul')[0].items.map((line) => line[0].v), raw.setlist);
    // 끝난 공연은 이 회차만, 내일 시작하는 공연은 판매가 끝난 첫 회차를 빼고 준다(계약 rounds)
    if (raw.start >= 2) assert.equal(d.rounds.length, raw.days, raw.key);
    for (const r of d.rounds) {
      assert.equal(seen.has(r.eventId), false, `${raw.key} 회차 ID가 겹친다`);
      seen.add(r.eventId);
      assert.equal(Date.parse(r.saleEndsAt), Date.parse(r.startsAt) - DAY);
      assert.equal((await get(`/v1/events/${r.eventId}`)).startsAt, r.startsAt);
    }
  }
});

test('DEMO-API ③ 한밤중이나 해가 바뀌는 날에 띄워도 오픈 예정·판매 중·매진·끝남의 수가 같다', async () => {
  const want = Object.fromEntries(['upcoming', 'on', 'sold', 'ended'].map((s) => [s, PRODUCTION_LIST.filter((p) => p.sale === s).length]));
  for (const at of ['2026-12-31T14:59:00Z', '2027-02-28T15:01:00Z']) {
    const demo = await openDemo(Date.parse(at));
    try {
      const count = async (status) => (await demo.get(`/v1/search?status=${status}`)).total;
      assert.deepEqual({ upcoming: await count('UPCOMING'), on: await count('ON_SALE'), sold: await count('SOLD_OUT'), ended: await count('ENDED') }, want, at);
    } finally {
      await demo.close();
    }
  }
});

demoTest('DEMO-API ④ 검색: 전체는 20개씩 두 쪽이고, 끝난 공연은 지난 공연 포함에서만 나오며, 필터·정렬이 계약 Zod를 지난다', async ({ get }) => {
  const [one, two] = [await get('/v1/search'), await get('/v1/search?page=2')];
  for (const page of [one, two]) conforms(ListSearchResultsResponse, page);
  assert.deepEqual([one.total, one.totalPages, one.items.length, two.items.length], [33, 2, 20, 13]);
  assert.equal(new Set([...one.items, ...two.items].map((c) => c.productionId)).size, 33);
  assert.equal((await get('/v1/search?includePast=true')).total, 34);
  const past = encodeURIComponent('회전하는 밤');
  const hidden = await get(`/v1/search?q=${past}`);
  assert.deepEqual([hidden.total, hidden.didYouMean], [0, null], '다시 찾아도 0건인 이름은 제안하지 않는다');
  assert.equal((await get(`/v1/search?includePast=true&q=${past}`)).items[0].title, '회전하는 밤: 놀이공원 콘서트');

  const club = [...one.items, ...two.items].find((c) => c.placeName === '클럽 피크');
  const there = await get(`/v1/search?placeId=${(await get(`/v1/events/${club.eventId}`)).placeId}`);
  conforms(ListSearchResultsResponse, there);
  assert.equal(there.filterNames.placeName, '클럽 피크');
  assert.equal(there.items.length, PRODUCTION_LIST.filter((p) => p.venue === 'club').length);
  assert.ok(there.items.every((c) => c.placeName === '클럽 피크'));

  // 오픈 임박 순: 오픈 예정 공연이 오픈 시각 차례로 먼저 나온다
  const opens = one.items.map((c) => c.nextOpenAt).filter(Boolean);
  assert.equal(opens.length, PRODUCTION_LIST.filter((p) => p.sale === 'upcoming').length);
  assert.deepEqual(one.items.slice(0, opens.length).map((c) => c.nextOpenAt), [...opens].sort());
  assert.equal((await get('/v1/search?sort=POPULAR')).items[0].title, '뮤지컬 별빛 정원');

  // 필터로 0건이면 필터를 푼 수를 준다
  const narrowed = await get(`/v1/search?genre=${encodeURIComponent('연극')}&q=${encodeURIComponent('발레')}`);
  assert.deepEqual([narrowed.total, narrowed.relaxedTotal], [0, 2]);
});

demoTest('DEMO-API ⑤ 검색어: 영타 변환·초성·다른 이름·띄어쓰기·오타 제안·0건을 일반 규칙으로 찾는다', async ({ get }) => {
  const search = (q, extra = '') => get(`/v1/search?q=${encodeURIComponent(q)}${extra}`);
  // [입력, 맨 위 공연, 한글로 바꾼 값]
  for (const [q, title, converted] of [
    ['LUMEN', 'LUMEN 콘서트 2026 서울: ORBIT', null],
    ['qufqlc', '뮤지컬 별빛 정원', '별빛'],
    ['wowm', '재즈 나이트 인 서울', '재즈'],
    ['ckdans', '연극 창문 너머', '창문'],
    ['ㅂㅂㅈㅇ', '뮤지컬 별빛 정원', null],
    ['ㅂㅈㅇㅎㅅ', '서울 시티 발레단 백조의 호수', null],
    ['swan', '서울 시티 발레단 백조의 호수', null],
    ['red zone', '레드존 전국 투어 - 서울', null],
    ['한강의밤', '한강의 밤: 어쿠스틱 라이브', null],
    ['피켓 갤러리홀', '어린이 뮤지컬 풍선 나라', null],
  ]) {
    const r = await search(q);
    conforms(ListSearchResultsResponse, r);
    assert.equal(r.items[0]?.title, title, q);
    assert.equal(r.query.converted?.to ?? null, converted, q);
  }
  // 바꿔 찾기를 끄면 친 그대로만 찾는다
  assert.equal((await search('qufqlc', '&noConvert=true')).total, 0);
  for (const [typo, name] of [
    ['루맨', '루멘'],
    ['레드준', '레드존'],
    ['별빛 정언', '별빛 정원'],
    ['발래', '발레'],
  ]) {
    const r = await search(typo);
    assert.deepEqual([r.total, r.didYouMean], [0, name], typo);
    assert.ok((await search(name)).total > 0, `${name}(으)로 다시 찾으면 결과가 있다`);
  }
  const none = await search('존재하지않는공연');
  conforms(ListSearchResultsResponse, none);
  assert.deepEqual([none.total, none.didYouMean, none.related.basis.kind, none.related.items.length], [0, null, 'UPCOMING_POPULAR', 6]);
});

demoTest('DEMO-API ⑥ 자동완성: 공연·아티스트·공연장이 나오고 맞은 글자의 자리를 준다', async ({ get }) => {
  const suggest = (q) => get(`/v1/search/suggestions?q=${encodeURIComponent(q)}`);
  const bold = (item) => item.matches.map((m) => item.label.slice(m.start, m.start + m.length)).join();
  for (const [q, kind, label, part] of [
    ['별', 'PRODUCTION', '뮤지컬 별빛 정원', '별'],
    ['별비', 'PRODUCTION', '뮤지컬 별빛 정원', '별빛'],
    ['ㄹㄷㅈ', 'ARTIST', '레드존', '레드존'],
    ['vlzptdk', 'PLACE', '피켓 아레나', '피켓 아'],
    ['루멘', 'PRODUCTION', 'LUMEN 콘서트 2026 서울: ORBIT', 'LUMEN'],
  ]) {
    const r = await suggest(q);
    conforms(GetSearchSuggestionsResponse, r);
    const item = r.items.find((x) => x.kind === kind && x.label === label);
    assert.ok(item, `${q}: ${label}`);
    assert.equal(bold(item), part, q);
  }
  assert.equal((await suggest('피켓')).items.length, 8);
  assert.deepEqual((await suggest('없는이름')).items, []);
});

demoTest('DEMO-API ⑦ 후기: 공연마다 6~14개이고 본문·작성자가 겹치지 않으며 요약·정렬·쪽 넘기기가 맞는다', async ({ get }) => {
  const stars = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const card of await allCards(get)) {
    const path = `/v1/events/${card.eventId}`;
    const first = await get(`${path}/reviews`);
    conforms(ListEventReviewsResponse, first);
    const all = await allPages(get, `${path}/reviews?limit=5`);
    assert.deepEqual(all.slice(0, 10), first.items, card.title);
    assert.ok(all.length >= 6 && all.length <= 14, `${card.title} 후기 ${all.length}개`);
    assert.equal(new Set(all.map((r) => r.body)).size, all.length, `${card.title} 본문이 겹친다`);
    assert.equal(new Set(all.map((r) => r.authorDisplay)).size, all.length, `${card.title} 작성자가 겹친다`);
    assert.deepEqual(all.map((r) => r.createdAt), all.map((r) => r.createdAt).sort().reverse(), card.title);
    for (const r of all) {
      assert.ok(Date.parse(r.attendedStartsAt) < Date.parse(r.createdAt), `${card.title} 관람 전에 쓴 후기`);
      assert.ok(Date.parse(r.createdAt) < NOON, `${card.title} 앞날에 쓴 후기`);
      stars[r.rating] += 1;
    }
    const summary = await get(`${path}/review-summary`);
    conforms(GetEventReviewSummaryResponse, summary);
    const average = Math.round((all.reduce((n, r) => n + r.rating, 0) / all.length) * 10) / 10;
    assert.deepEqual([summary.count, summary.averageRating], [all.length, average], card.title);
    assert.deepEqual(summary.recent.map((r) => r.body), all.slice(0, 2).map((r) => r.body), card.title);
    const low = (await allPages(get, `${path}/reviews?sort=RATING_ASC`)).map((r) => r.rating);
    assert.deepEqual(low, [...low].sort((a, b) => a - b), card.title);
  }
  // 별점은 5점이 가장 많고 낮은 점수도 섞인다
  assert.ok(stars[5] > stars[4] && stars[4] > stars[3] && stars[3] > stars[2] && stars[2] > 0 && stars[1] > 0, JSON.stringify(stars));
});

demoTest('DEMO-API ⑧ 후기의 말이 장르와 어긋나지 않는다(떼창은 콘서트만, 앙상블은 뮤지컬만, 토슈즈는 발레만)', async ({ get }) => {
  const found = { 떼창: new Set(), 앙상블: new Set(), 커튼콜: new Set(), '배우의 손끝': new Set(), 토슈즈: new Set() };
  for (const card of await allCards(get)) {
    const bodies = (await allPages(get, `/v1/events/${card.eventId}/reviews`)).map((r) => r.body).join('\n');
    for (const [word, genres] of Object.entries(found)) if (bodies.includes(word)) genres.add(card.genre);
  }
  const genresOf = Object.fromEntries(Object.entries(found).map(([word, genres]) => [word, [...genres].join()]));
  // 발레 공연의 장르는 정본 목록에 없어 '기타'다
  assert.deepEqual(genresOf, { 떼창: '콘서트', 앙상블: '뮤지컬', 커튼콜: '뮤지컬', '배우의 손끝': '연극', 토슈즈: '기타' });
});

demoTest('DEMO-API ⑨ 후기 쓰기: 끝난 공연과 별빛 정원에 쓸 수 있고, 사진·고치기·지우기·신고가 남는다', async ({ base, call, get, eventOf }) => {
  const ended = await eventOf('회전하는 밤: 놀이공원 콘서트');
  const garden = await eventOf('뮤지컬 별빛 정원');
  const other = await eventOf('재즈 나이트 인 서울');
  for (const id of [ended, garden, other]) conforms(GetEventReviewEligibilityResponse, await get(`/v1/events/${id}/review-eligibility`));
  assert.deepEqual(await get(`/v1/events/${garden}/review-eligibility`), { eligible: true });
  assert.deepEqual(await get(`/v1/events/${other}/review-eligibility`), { eligible: false, reason: 'NOT_ENDED' });
  const countBefore = (await get(`/v1/events/${ended}/review-summary`)).count;

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'a.png');
  const photo = await (await fetch(`${base}/v1/review-images`, { method: 'POST', headers: { 'x-requested-with': 'XMLHttpRequest' }, body: form })).json();
  conforms(CreateReviewImageResponse, photo);
  const shown = await fetch(photo.thumbnailUrl);
  assert.equal(shown.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), png);

  const write = (body) => call('POST', `/v1/events/${ended}/reviews`, body, { 'idempotency-key': randomUUID() });
  assert.equal((await write({ rating: 5, body: '짧다' })).status, 422);
  const made = await write({ rating: 4, body: '관람차 불빛이 아직도 생각납니다.', images: [{ imageId: photo.imageId, alt: '관람차' }] });
  assert.equal(made.status, 201);
  conforms(CreateEventReviewResponse, made.body);
  assert.deepEqual([made.body.mine, made.body.authorDisplay, made.body.images[0].imageId], [true, '지**', photo.imageId]);
  assert.equal((await write({ rating: 4, body: '같은 공연에 두 번째로 씁니다.' })).status, 409);
  assert.deepEqual(await get(`/v1/events/${ended}/review-eligibility`), { eligible: false, reason: 'ALREADY_WRITTEN', myReviewId: made.body.reviewId });
  assert.equal((await get(`/v1/events/${ended}/reviews`)).items[0].reviewId, made.body.reviewId);

  const mine = `/v1/reviews/${made.body.reviewId}`;
  const edited = await call('PATCH', mine, { rating: 5, body: '다시 생각해 보니 별 다섯 개입니다.' });
  assert.deepEqual([edited.status, edited.body.rating, edited.body.edited, edited.body.images.length], [200, 5, true, 1]);
  conforms(GetReviewResponse, await get(mine));
  assert.equal((await call('POST', `${mine}/reports`, { category: 'SPAM' })).status, 403);
  assert.equal((await call('DELETE', mine)).status, 204);
  assert.equal((await call('GET', mine)).status, 404);
  assert.equal((await get(`/v1/events/${ended}/review-summary`)).count, countBefore);

  const [target] = (await get(`/v1/events/${other}/reviews`)).items;
  assert.equal((await call('DELETE', `/v1/reviews/${target.reviewId}`)).status, 403);
  assert.equal((await call('POST', `/v1/reviews/${target.reviewId}/reports`, { category: 'SPAM' })).status, 201);
  assert.equal((await call('POST', `/v1/reviews/${target.reviewId}/reports`, { category: 'SPAM' })).status, 409);
  assert.equal((await get(`/v1/reviews/${target.reviewId}`)).reportedByMe, true);
});

demoTest('DEMO-API ⑩ 굿즈 22개: 목록·상세가 계약 Zod를 지나고 품절·보유자 전용·배송비·수령 시간대·사이즈가 카탈로그와 맞는다', async ({ base, get }) => {
  const first = await get('/v1/shop/products?limit=12');
  conforms(ListShopProductsResponse, first);
  assert.equal(first.items.length, 12);
  const all = await allPages(get, '/v1/shop/products?limit=12');
  assert.deepEqual(all.map((g) => g.name), GOODS_LIST.map((g) => g.name));
  for (const [i, raw] of GOODS_LIST.entries()) {
    const g = await get(`/v1/shop/products/${all[i].productId}`);
    conforms(GetShopProductResponse, g);
    assert.equal(g.imageUrl, `${base}/img/goods-${raw.key}`);
    assert.deepEqual([g.price, g.perAccountLimit, g.ticketHoldersOnly, g.fulfillments], [raw.price, raw.limit, raw.holders, raw.ways], raw.key);
    assert.equal(g.saleStatus, raw.stock === 0 ? 'SOLD_OUT' : 'ON_SALE', raw.key);
    assert.equal(g.shippingFee, raw.ways.includes('DELIVERY') ? 3000 : null, raw.key);
    assert.deepEqual(g.pickupSlots.map((s) => s.ticketHoldersOnly), raw.ways.includes('PICKUP') ? [false, false, true] : [], raw.key);
    assert.deepEqual(g.options.map((o) => o.name), ['hoodie', 'tshirt'].includes(raw.shape) ? ['사이즈'] : [], raw.key);
  }
  assert.deepEqual((await get('/v1/shop/products?type=PARKING')).items, []);
  const linked = await get(`/v1/shop/products?linkedEventId=${all.find((g) => g.name === '백조의 호수 에코백').linkedEventId}`);
  assert.deepEqual(linked.items.map((g) => g.name), ['백조의 호수 에코백', '백조의 호수 오르골(티켓 보유자 전용)']);
});

demoTest('DEMO-API ⑪ 굿즈 주문: 만들기 → 결제 시도 → 접수 → 결제 완료가 이어지고 재고가 줄며 주문 내역에 남는다', async ({ call, get }) => {
  const goods = await allPages(get, '/v1/shop/products');
  const productOf = (name) => goods.find((g) => g.name === name);
  const tote = productOf('백조의 호수 에코백');
  const consents = { provisionToSeller: true, consentVersion: '2026-10-30' };
  const delivery = { recipientName: '지민', recipientPhone: '01000001234', postalCode: '04000', address: '서울 어딘가 1' };
  const order = (body) => call('POST', '/v1/shop/orders', { fulfillment: 'DELIVERY', delivery, consents, ...body }, { 'idempotency-key': randomUUID() });
  const line = (product, quantity) => [{ productId: product.productId, quantity }];
  const refused = async (body) => {
    const r = await order(body);
    return [r.status, problemName(r)];
  };
  assert.deepEqual(await refused({ items: line(tote, 2), consents: undefined }), [422, 'consent-required']);
  assert.deepEqual(await refused({ items: line(tote, 4) }), [422, 'merch-quantity-limit-exceeded']);
  assert.deepEqual(await refused({ items: line(productOf('LUMEN ORBIT 후드 집업'), 1) }), [422, 'merch-options-invalid']);
  const cushion = await get(`/v1/shop/products/${productOf('LUMEN 팬미팅 방석(티켓 보유자 전용)').productId}`);
  assert.deepEqual(await refused({ fulfillment: 'PICKUP', items: line(cushion, 1), pickupSlotId: cushion.pickupSlots[0].pickupSlotId }), [409, 'merch-sold-out']);

  const made = await order({ items: line(tote, 2) });
  assert.equal(made.status, 201);
  conforms(CreateShopOrderResponse, made.body);
  const path = `/v1/shop/orders/${made.body.orderId}`;
  assert.equal((await call('GET', `${path}/payment-status`)).status, 409);
  const attempt = (await call('POST', `${path}/payments`, {})).body;
  conforms(CreateShopOrderPaymentResponse, attempt);
  // 21,000원 × 2 + 배송비 3,000원
  assert.deepEqual([attempt.checkout.amount, attempt.checkout.successUrl], [45000, `http://localhost:3000/shop/checkout/return?order=${made.body.orderId}&pg=SIMULATOR`]);
  const { paymentKey } = (await call('POST', '/sim/authenticate', { orderId: made.body.orderId, amount: 45000 })).body;
  assert.equal((await call('POST', `${path}/payment-acceptance`, { pg: 'SIMULATOR', paymentKey, amount: 45000, attemptId: attempt.attemptId })).status, 202);
  const statuses = [await get(`${path}/payment-status`), await get(`${path}/payment-status`)];
  for (const s of statuses) conforms(GetShopOrderPaymentStatusResponse, s);
  assert.deepEqual(statuses.map((s) => s.status), ['ACCEPTED', 'PAID']);

  const detail = await get(path);
  conforms(GetShopOrderResponse, detail);
  assert.deepEqual([detail.status, detail.delivery.recipientPhoneMasked], ['PAID', '010-****-1234']);
  const history = await get('/v1/shop/orders');
  conforms(ListShopOrdersResponse, history);
  assert.deepEqual(history.items.map((o) => o.items[0].name), ['백조의 호수 에코백', '레드존 투어 티셔츠', '별빛 정원 프로그램북']);
  assert.equal((await get(`/v1/shop/products/${tote.productId}`)).remainingQuantity, 83);
});

demoTest('DEMO-API ⑫ 알림 24개: 읽지 않음 9·읽음 15이고 분류·읽지 않음·커서로 거르며, 하나·모두 읽음이 남는다', async ({ call, get }) => {
  const first = await get('/v1/notifications?limit=20');
  conforms(ListNotificationsResponse, first);
  assert.deepEqual([first.items.length, first.unreadCount], [20, 9]);
  const all = await allPages(get, '/v1/notifications?limit=20');
  assert.equal(all.length, 24);
  assert.equal(all.filter((n) => n.readAt !== null).length, 15);
  assert.deepEqual([...new Set(all.map((n) => n.category))].sort(), ['AD', 'BOOKING', 'CANCEL_REFUND', 'ENTRY', 'EVENT_ALERT', 'PAYMENT', 'SECURITY', 'SUPPORT', 'TRANSFER']);
  assert.deepEqual(all.map((n) => n.createdAt), all.map((n) => n.createdAt).sort().reverse());
  assert.ok(all.every((n) => Date.parse(n.createdAt) < NOON && (n.readAt === null || Date.parse(n.readAt) <= NOON)));
  const booking = (await get('/v1/notifications?category=BOOKING,PAYMENT')).items;
  assert.deepEqual([...new Set(booking.map((n) => n.category))].sort(), ['BOOKING', 'PAYMENT']);
  assert.equal((await call('GET', '/v1/notifications?category=NOPE')).status, 400);

  const unread = (await get('/v1/notifications?unreadOnly=true')).items;
  assert.equal(unread.length, 9);
  assert.equal((await call('POST', `/v1/notifications/${unread[0].notificationId}/read`)).status, 204);
  assert.equal((await call('POST', `/v1/notifications/${randomUUID()}/read`)).status, 404);
  const count = await get('/v1/notification-unread-count');
  conforms(GetNotificationUnreadCountResponse, count);
  assert.deepEqual(count, { count: 8 });
  assert.equal((await call('POST', '/v1/notification-read-all')).status, 204);
  assert.deepEqual(await get('/v1/notification-unread-count'), { count: 0 });
  assert.deepEqual((await get('/v1/notifications?unreadOnly=true')).items, []);
});

demoTest('DEMO-API ⑬ 알림의 주소는 화면이 여는 앞부분이고, 실제로 있는 공연·주문·티켓·문의를 가리킨다', async ({ get }) => {
  const orderIds = [...(await get('/v1/orders')).items, ...(await get('/v1/shop/orders')).items].map((o) => o.orderId);
  const API = [
    [/^\/events\/([^?]+)/, '/v1/events/'],
    [/^\/my\/tickets\/(.+)/, '/v1/tickets/'],
    [/^\/help\/inquiries\/(.+)/, '/v1/inquiries/'],
  ];
  const kinds = { order: 0, opened: 0, list: 0 };
  for (const { url } of await allPages(get, '/v1/notifications')) {
    assert.match(url, /^\/(my|events|help)\//);
    const order = /^\/my\/orders\/(.+)/.exec(url);
    const target = API.find(([pattern]) => pattern.test(url));
    if (order) {
      assert.ok(orderIds.includes(order[1]), url);
      kinds.order += 1;
    } else if (target) {
      await get(target[1] + target[0].exec(url)[1]);
      kinds.opened += 1;
    } else {
      assert.ok(['/my/tickets', '/my/settings'].includes(url), url);
      kinds.list += 1;
    }
  }
  assert.deepEqual(kinds, { order: 7, opened: 12, list: 5 });
});

demoTest('DEMO-API ⑭ 로그인 뒤 화면: 찜·알림 신청·티켓·주문·문의·계정이 계약 Zod를 지나고 비로그인은 401이다', async ({ base, call, get }) => {
  const wishes = await get('/v1/wishes?limit=100');
  conforms(ListWishesResponse, wishes);
  assert.deepEqual(wishes.items.slice(0, 2).map((c) => c.title), ['뮤지컬 별빛 정원', 'LUMEN 콘서트 2026 서울: ORBIT']);
  const other = (await get(`/v1/search?q=${encodeURIComponent('창문 너머')}`)).items[0];
  assert.equal((await call('PUT', `/v1/productions/${other.productionId}/wish`)).status, 204);
  assert.equal((await get('/v1/wishes')).items[0].title, '연극 창문 너머');
  assert.equal((await get(`/v1/wishes?productionIds=${other.productionId}`)).items.length, 1);
  const alerts = await get('/v1/subscriptions?limit=100');
  conforms(ListSubscriptionsResponse, alerts);
  assert.deepEqual([alerts.items.filter((s) => s.open).length, alerts.items.filter((s) => s.cancellation).length], [3, 2]);

  const tickets = await get('/v1/tickets?limit=100');
  conforms(ListTicketsResponse, tickets);
  assert.deepEqual(tickets.items.map((t) => t.eventTitle).sort(), ['레드존 전국 투어 - 서울', '레드존 전국 투어 - 서울', '서울 시티 발레단 백조의 호수', '회전하는 밤: 놀이공원 콘서트']);
  const own = tickets.items.find((t) => t.eventTitle.startsWith('레드존'));
  conforms(GetTicketResponse, await get(`/v1/tickets/${own.ticketId}`));
  const quote = await get(`/v1/tickets/${own.ticketId}/cancellation-quote`);
  conforms(GetTicketCancellationQuoteResponse, quote);
  assert.deepEqual([quote.daysBefore, quote.deductionRate, quote.refundAmount], [18, 0, quote.ticketPrice]);

  const orders = await get('/v1/orders?limit=100');
  conforms(ListOrdersResponse, orders);
  assert.deepEqual(orders.items.map((o) => o.status), ['CONFIRMED', 'REFUNDED', 'CONFIRMED']);
  for (const o of orders.items) conforms(GetOrderResponse, await get(`/v1/orders/${o.orderId}`));

  const inquiries = await get('/v1/inquiries?page=1&limit=20');
  conforms(ListInquiriesResponse, inquiries);
  assert.deepEqual(inquiries.items.map((q) => q.status).sort(), ['ANSWERED', 'CLOSED', 'IN_PROGRESS', 'RECEIVED']);
  assert.equal((await get('/v1/inquiries?status=RECEIVED,IN_PROGRESS')).total, 2);
  conforms(GetInquiryResponse, await get(`/v1/inquiries/${inquiries.items[0].inquiryId}`));
  const asked = await call('POST', '/v1/inquiries', { category: 'OTHER', title: '시연 문의입니다', body: '열 글자가 넘는 문의 내용입니다.' });
  conforms(CreateInquiryResponse, asked.body);
  assert.equal((await get('/v1/inquiries')).total, 5);

  conforms(GetIdentityProfileResponse, await get('/v1/identity/profile'));
  conforms(GetIdentityProvidersResponse, await get('/v1/identity/providers'));
  conforms(GetIdentitySessionsResponse, await get('/v1/identity/sessions'));
  for (const name of ['transfers', 'compensations', 'appeals', 'fraud-appeal-requests', 'reclaim-appeal-requests', 'staff-assignments']) assert.deepEqual((await get(`/v1/${name}`)).items, [], name);

  await fetch(`${base}/__mock/state?fan=guest`);
  const personal = ['/v1/wishes', '/v1/subscriptions', '/v1/tickets', '/v1/orders', '/v1/shop/orders', '/v1/notifications', '/v1/inquiries', '/v1/identity/profile', `/v1/events/${other.eventId}/review-eligibility`];
  for (const path of personal) assert.equal((await call('GET', path)).status, 401, path);
  for (const path of [`/v1/events/${other.eventId}`, `/v1/events/${other.eventId}/reviews`, '/v1/shop/products']) assert.equal((await call('GET', path)).status, 200, path);
});

demoTest('DEMO-API ⑮ 판매 상태: 매진 공연은 대기열도 매진이고, 선예매 공연은 판매 단계와 자격이 맞으며, 오픈 시각이 지나면 판매 중이 된다', async ({ clock, call, get, eventOf }) => {
  const sold = await eventOf('연극 막차');
  const stateOf = async (id) => (await get(`/v1/queues/${id}/segment-states/0.json`)).saleStatus;
  assert.deepEqual([await stateOf(sold), await stateOf(await eventOf('연극 창문 너머'))], ['SOLD_OUT', 'ON_SALE']);
  const entry = await call('POST', `/v1/queues/${sold}/entries`, { preverifyToken: 'pv' });
  assert.deepEqual([entry.status, problemName(entry)], [410, 'sold-out']);

  const lumen = await eventOf('LUMEN 콘서트 2026 서울: ORBIT');
  const eligibility = await get(`/v1/events/${lumen}/sale-eligibility`);
  conforms(GetFanSaleEligibilityResponse, eligibility);
  const detail = await get(`/v1/events/${lumen}`);
  assert.deepEqual(detail.salePhases.map((x) => x.kind), ['PRESALE', 'GENERAL']);
  assert.deepEqual(eligibility.phases.map((x) => [x.kind, x.startsAt]), detail.salePhases.map((x) => [x.kind, x.startsAt]));
  clock.now = Date.parse(detail.openAt);
  assert.equal((await get('/v1/search?q=ORBIT')).items[0].saleStatus, 'ON_SALE');
});

/** 구매 세션 서명기(서버 식대로 시험이 따로 만든다, mock-api.test.mjs 'SCR-010 홀드'와 같다) */
function purchaseSigner(token) {
  const client = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = client.publicKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  const serverKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' }, format: 'jwk' });
  const { jti } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const key = Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: client.privateKey, publicKey: serverKey }), Buffer.from(jti), Buffer.from('PEAKET-purchase-v1'), 32));
  let seq = 0;
  const headers = (method, path, body) => {
    seq += 1;
    const hash = createHash('sha256').update(JSON.stringify(body)).digest('base64url');
    const mac = createHmac('sha256', key).update(`${method}\n${path}\n${seq}\n${hash}`).digest('base64url');
    return { 'x-admission-token': token, 'x-purchase-seq': String(seq), 'x-purchase-mac': mac, 'idempotency-key': randomUUID() };
  };
  return { publicKey, headers };
}

/** 대기열을 지나 입장한 답(입장 토큰·좌석맵 경로) */
async function admit({ base, call, clock }, eventId) {
  await fetch(`${base}/__mock/state?queueAhead=0&queueRate=1000`);
  const { body: pre } = await call('POST', `/v1/queues/${eventId}/pre-verifications`, {});
  const { body: ticket } = await call('POST', `/v1/queues/${eventId}/entries`, { preverifyToken: pre.preverifyToken });
  clock.now += 2000;
  const { body: pass } = await call('POST', `/v1/queues/${eventId}/admission`, { queueTicket: ticket.queueTicket });
  assert.equal(pass.status, 'ADMITTED');
  return pass;
}

demoTest('DEMO-API ⑯ 예매: 공연 상세 → 대기열 → 좌석 → 주문 → 결제 → 내 티켓·주문 내역이 그 공연의 이름·등급 값으로 이어진다', async (demo) => {
  const { base, call, get, eventOf } = demo;
  const eventId = await eventOf('연극 창문 너머');
  const detail = await get(`/v1/events/${eventId}`);
  const pass = await admit(demo, eventId);
  const signer = purchaseSigner(pass.admissionToken);
  assert.equal((await call('GET', pass.seatmapLayoutPath)).status, 200);
  const snapshot = await fetch(`${base}/v1/events/${eventId}/seatmap-snapshot`, { headers: { 'x-admission-token': pass.admissionToken, 'x-client-ephemeral-key': signer.publicKey } });
  assert.equal(snapshot.status, 200);

  const send = (path, body) => call('POST', path, body, signer.headers('POST', path, body));
  const hold = (await send(`/v1/events/${eventId}/holds`, { seatIds: ['B-3-1', 'D-3-1'] })).body;
  conforms(CreateEventHoldResponse, hold);
  const priceOf = (id) => detail.priceTiers.find((t) => t.tierId === id).price;
  assert.deepEqual(hold.seats.map((s) => s.price), [priceOf('tier-r'), priceOf('tier-a')]);
  const order = (await send('/v1/orders', { holdId: hold.holdId, consents: { provisionToSeller: true, salesTerms: true, consentVersion: '2026-10-30' } })).body;
  const attempt = (await send(`/v1/orders/${order.orderId}/payments`, {})).body;
  assert.equal(attempt.checkout.orderName, '연극 창문 너머');
  assert.equal((await send(`/v1/orders/${order.orderId}/payment-acceptance`, { pg: 'SIMULATOR', paymentKey: 'k', amount: order.amount, attemptId: attempt.attemptId })).status, 202);
  assert.equal((await get(`/v1/orders/${order.orderId}/payment-status`)).status, 'ACCEPTED');
  assert.equal((await get(`/v1/orders/${order.orderId}/payment-status`)).status, 'CONFIRMED');

  const mine = (await get('/v1/tickets')).items.filter((t) => t.eventId === eventId);
  assert.deepEqual(mine.map((t) => [t.eventTitle, t.seatLabel]), [['연극 창문 너머', 'B구역 3열 1번'], ['연극 창문 너머', 'D구역 3열 1번']]);
  const [latest] = (await get('/v1/orders')).items;
  assert.deepEqual([latest.orderId, latest.amount, latest.tiers], [order.orderId, order.amount, [{ tierName: 'R석', quantity: 1 }, { tierName: 'A석', quantity: 1 }]]);
  conforms(GetOrderResponse, await get(`/v1/orders/${order.orderId}`));

  // 한 장을 취소하면 그 표만 빠지고 주문은 일부 환불로, 모두 취소하면 환불 완료로 남는다. 이미 취소한 표는 그 표만 거절된다(ADR-0672)
  assert.equal((await call('POST', `/v1/tickets/${mine[0].ticketId}/cancellation`, {})).status, 202);
  assert.deepEqual((await get('/v1/tickets')).items.filter((t) => t.eventId === eventId).map((t) => t.seatLabel), ['D구역 3열 1번']);
  assert.equal((await get(`/v1/orders/${order.orderId}`)).status, 'PARTIALLY_REFUNDED');
  const both = await call('POST', '/v1/ticket-cancellations', { tickets: mine.map(({ ticketId }) => ({ ticketId })) });
  conforms(CreateTicketCancellationsResponse, both.body);
  assert.deepEqual(both.body.results.map((r) => r.cancellation?.status ?? r.problem), ['not-found', 'REFUNDED']);
  assert.deepEqual((await get('/v1/tickets')).items.filter((t) => t.eventId === eventId), []);
  assert.equal((await get(`/v1/orders/${order.orderId}`)).status, 'REFUNDED');
});

demoTest('DEMO-API ⑰ 자동 배정 공연은 희망 등급의 나란한 빈자리를 잡고, 다시 요청하면 다른 자리를 준다', async (demo) => {
  const { call, eventOf } = demo;
  const eventId = await eventOf('HANDS UP! 인디 연합 공연');
  const pass = await admit(demo, eventId);
  const signer = purchaseSigner(pass.admissionToken);
  const path = `/v1/events/${eventId}/holds`;
  const body = { auto: { firstTierId: 'tier-a', count: 3 }, clientEphemeralPublicKey: signer.publicKey };
  const ask = async () => {
    const r = await call('POST', path, body, signer.headers('POST', path, body));
    assert.equal(r.status, 201);
    return r.body;
  };
  const first = await ask();
  conforms(CreateEventHoldResponse, first);
  assert.deepEqual(first.seats.map((s) => [s.tierId, s.price]), Array(3).fill(['tier-a', 49000]));
  const numbers = first.seatIds.map((id) => Number(id.split('-')[2]));
  assert.deepEqual(numbers, [numbers[0], numbers[0] + 1, numbers[0] + 2]);
  assert.deepEqual((await ask()).seatIds.filter((id) => first.seatIds.includes(id)), []);
});

demoTest('DEMO-API ⑱ 그림: 파일이 있으면 폭·확장자와 상관없이 WebP를, 없으면 자리 그림을 내고, localhost로 부르면 주소도 localhost다', async ({ base }) => {
  // 그림 파일은 tools/local/demo-assets/build.mjs가 만들어 저장소에 둔다. 없으면 시연에서 그림이 빠지므로 여기서 실패한다
  const file = new URL('./assets/poster-star-garden.webp', import.meta.url);
  assert.ok(existsSync(file), 'assets/poster-star-garden.webp가 없다');
  const poster = await fetch(`${base}/img/poster-star-garden/640.avif`);
  assert.deepEqual([poster.status, poster.headers.get('content-type')], [200, 'image/webp']);
  assert.deepEqual(Buffer.from(await poster.arrayBuffer()), readFileSync(file));
  const missing = await fetch(`${base}/img/no-such-picture/640.webp`);
  assert.deepEqual([missing.status, missing.headers.get('content-type')], [200, 'image/svg+xml']);

  const { port } = new URL(base);
  // fetch는 Host 머리를 바꾸지 못해 node:http로 보낸다
  const body = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/v1/home', headers: { host: `localhost:${port}` } }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => resolve(JSON.parse(raw)));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(body.banners[0].imageUrl, `http://localhost:${port}/img/banner-lumen-orbit`);
});

demoTest('DEMO-API ⑲ 상태 바꾸기: 시연 모드에서도 home=empty·ranking=missing·queueOpenIn이 듣는다', async ({ base, call, get, eventOf }) => {
  await fetch(`${base}/__mock/state?home=empty&ranking=missing&queueOpenIn=600`);
  assert.deepEqual((await get('/v1/home')).banners, []);
  assert.equal((await call('GET', '/v1/home/rankings.json')).status, 404);
  const detail = await get(`/v1/events/${await eventOf('재즈 나이트 인 서울')}`);
  assert.equal(Date.parse(detail.openAt), NOON + 600_000);
  assert.equal(new Date(Date.parse(detail.startsAt) + KST).toISOString().slice(0, 10), '2026-12-20');
});

demoTest('DEMO-API ⑳ 시연이 내주는 그림 주소(배너·공연장·포스터·상세·공연장 사진·굿즈)는 모두 자리 그림이 아닌 실제 WebP다', async ({ get }) => {
  const home = await get('/v1/home');
  const urls = new Set([...home.banners.map((b) => b.imageUrl), ...home.places.map((p) => p.imageUrl)]);
  for (const card of await allCards(get)) {
    const d = await get(`/v1/events/${card.eventId}`);
    for (const u of [d.posterUrl, d.placeImageUrl, ...d.detailImages.map((i) => i.url)]) urls.add(u);
  }
  for (const g of await allPages(get, '/v1/shop/products')) urls.add(g.imageUrl);
  // 배너 6·공연장 8·포스터 34·상세 34·굿즈 22(공연장 사진은 공연장 그림과 같은 주소다)
  assert.equal(urls.size, 6 + 8 + 34 + 34 + 22);
  const placeholders = [];
  for (const u of urls) {
    // 화면은 기준 주소 뒤에 폭과 확장자를 붙여 부른다(shared/lib/image-loader derivativeUrl)
    const r = await fetch(`${u}/640.webp`);
    const bytes = Buffer.from(await r.arrayBuffer());
    const webp = r.status === 200 && r.headers.get('content-type') === 'image/webp' && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!webp) placeholders.push(`${u} ${r.status} ${r.headers.get('content-type')}`);
  }
  assert.deepEqual(placeholders, []);
});
