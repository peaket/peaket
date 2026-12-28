// 계약 모양 가짜 API의 응답이 계약 Zod(@peaket/contracts 생성물)를 지나는지(ADR-0199 결정 2, BUILD_ORDER HOT-300).
// 계약이 바뀌면 이 시험이 고정 자료(mock-api/fixtures/cards.json)도 함께 고치게 한다.
import { createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from 'node:crypto';
import { request } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GetEventResponse, GetHomeRankingsResponse, GetHomeResponse } from '@peaket/contracts/openapi/catalog';
import {
  CreateIdentityNicknameCheckBody,
  CreateIdentityNicknameCheckResponse,
  CreateIdentitySignupCancellationBody,
  CreateIdentitySignupCompletionBody,
  CreateIdentitySignupCompletionResponse,
  CreateIdentityVerificationBody,
  CreateIdentityVerificationResponse,
  CreateIdentityVerificationResultBody,
  CreateIdentityVerificationResultResponse,
  GetIdentityVerificationResultResponse,
  GetIdentityMeResponse,
  CreateEventSubscriptionResponse,
  ListSubscriptionsResponse,
  ListWishesResponse,
} from '@peaket/contracts/openapi/identity';
import { GetEventReviewSummaryResponse } from '@peaket/contracts/openapi/reviews';
import { GetMyBookingRestrictionResponse } from '@peaket/contracts/openapi/support';
import { CreateEventHoldResponse, GetEventSeatmapLayoutResponse } from '@peaket/contracts/openapi/seats';
import { GetFanSaleEligibilityResponse, GetSearchSuggestionsResponse, ListSearchResultsResponse } from '@peaket/contracts/openapi/catalog';
import { CreatePartnerProductionImageResponse, UpdatePartnerProductionImageResponse } from '@peaket/contracts/openapi/partner';
import { CreateTicketDeviceKeyBody, CreateTicketDeviceKeyResponse } from '@peaket/contracts/openapi/tickets';
import { startMockApi } from './mock-api.mjs';
import { ARTISTS, fixtureWeeks, movedCards } from './mock-api/fixtures/cards.ts';
import { eventDetail, reviewSummary } from './mock-api/catalog/event-detail.ts';
import { homeFeed, rankingFile } from './mock-api/catalog/home.ts';
import { placeholderSvg } from './mock-api/catalog/placeholder.ts';
import { searchResults, suggestions, suggestQueryOk } from './mock-api/catalog/search.ts';
import { INITIAL_WISHES, subscriptionPage, wishPage } from './mock-api/interests/rules.ts';
import { productionImage } from './mock-api/partner/images.ts';
import { decodeFrame, encodeSubscribe, encodeTimeSync } from '../../../packages/seatmap/src/wire.ts';

const ORIGIN = 'http://127.0.0.1:4010';
const NOW = new Date('2026-11-05T03:00:00Z');

test('가짜 API의 홈 피드·랭킹 파일·찜·알림 상태가 계약 Zod를 지난다', () => {
  for (const s of ['normal', 'empty']) GetHomeResponse.parse(homeFeed(ORIGIN, s, NOW));
  for (const s of ['normal', 'stale', 'old']) GetHomeRankingsResponse.parse(rankingFile(ORIGIN, s, NOW));
  ListWishesResponse.parse(wishPage(ORIGIN));
  ListSubscriptionsResponse.parse(subscriptionPage(['e1'], new Set(['e1'])));
  assert.equal(eventDetail(ORIGIN, 'no-such-event'), undefined);
});

const KST_MS = 9 * 60 * 60_000;
const kstDate = (iso) => new Date(Date.parse(iso) + KST_MS).toISOString().slice(0, 10);

test('가짜 API의 공연 상세는 카드 7장의 모든 회차가 계약 Zod를 지나고(모르는 칸 없음) 카드 값과 맞는다(ADR-0200)', () => {
  const all = Object.values(JSON.parse(readFileSync(new URL('./mock-api/fixtures/cards.json', import.meta.url), 'utf8')));
  assert.equal(all.length, 7);
  const early = new Date('2026-10-01T00:00:00Z'); // 모든 회차가 판매 종료 전인 때
  for (const raw of all) {
    const card = JSON.parse(JSON.stringify(raw).replaceAll('{MOCK}', ORIGIN));
    const rep = eventDetail(ORIGIN, card.eventId, early);
    assert.ok(rep, card.title);
    // parse는 모르는 칸을 버린다. 같으면 계약에 없는 칸이 없다
    assert.deepEqual(GetEventResponse.parse(rep), rep, card.title);
    const rounds = rep.rounds;
    assert.ok(rounds.length >= 1 && rounds.length <= 60);
    assert.deepEqual([...rounds].sort((a, b) => a.startsAt.localeCompare(b.startsAt)), rounds, `${card.title} 회차는 시작 순`);
    assert.equal(rounds[0].eventId, card.eventId, `${card.title} 첫 회차가 대표 회차`);
    assert.equal(kstDate(rounds[0].startsAt), card.periodStart, `${card.title} 첫 회차 = 기간 시작`);
    assert.equal(kstDate(rounds.at(-1).startsAt), card.periodEnd, `${card.title} 마지막 회차 = 기간 끝`);
    assert.equal(rounds.at(-1).saleEndsAt, new Date(card.saleEndsAt).toISOString(), `${card.title} 마지막 회차 판매 종료 = 카드 saleEndsAt`);
    if (card.saleStatus === 'UPCOMING') assert.equal(rep.openAt, new Date(card.nextOpenAt).toISOString(), card.title);
    else assert.ok(Date.parse(rep.openAt) < NOW.getTime(), `${card.title} 판매 중·매진이면 오픈이 지났다`);
    assert.equal(rep.seatAssignment, card.badges.includes('AUTO_SEAT') ? 'AUTO' : 'PICK');
    for (const r of rounds) {
      const d = eventDetail(ORIGIN, r.eventId, early);
      assert.deepEqual(GetEventResponse.parse(d), d);
      assert.equal(d.eventId, r.eventId);
      assert.ok(d.rounds.some((x) => x.eventId === d.eventId), '회차 목록에 이 회차가 있다');
      assert.equal(Date.parse(d.saleEndsAt), Date.parse(d.startsAt) - 24 * 60 * 60_000, '판매 종료 = 시작 − 24시간');
      assert.ok(Date.parse(d.openAt) < Date.parse(d.saleEndsAt), '오픈 < 판매 종료');
      if (d.queueOrder === 'FIFO') assert.equal(d.lobbyOpensAt, null);
      else assert.equal(Date.parse(d.lobbyOpensAt), Date.parse(d.openAt) - 10 * 60_000, '로비 = 오픈 − 10분');
    }
  }
  // 정렬 방식 셋과 배정 방식 둘이 모두 나온다(화면 상태 확인용)
  const details = all.map((c) => eventDetail(ORIGIN, c.eventId, early));
  assert.deepEqual(new Set(details.map((d) => d.queueOrder)), new Set(['HYBRID', 'PREQUEUE_SHUFFLE', 'FIFO']));
  assert.deepEqual(new Set(details.map((d) => d.seatAssignment)), new Set(['PICK', 'AUTO']));
});

test('가짜 API의 회차 목록은 판매 종료가 지난 회차를 빼되 이 회차는 넣는다', () => {
  const play = Object.values(JSON.parse(readFileSync(new URL('./mock-api/fixtures/cards.json', import.meta.url), 'utf8'))).find((c) => c.title === '연극 창문 너머');
  const first = eventDetail(ORIGIN, play.eventId, new Date('2026-11-20T00:00:00Z'));
  assert.equal(first.rounds[0].eventId, play.eventId, '이 회차는 판매 종료가 지나도 있다');
  assert.ok(first.rounds.slice(1).every((r) => Date.parse(r.saleEndsAt) > Date.parse('2026-11-20T00:00:00Z')));
  assert.ok(first.rounds.length < eventDetail(ORIGIN, play.eventId, new Date('2026-10-01T00:00:00Z')).rounds.length);
});

test('가짜 API의 이미지 주소는 파생본 이름 규칙의 기준 주소다(ADR-0199 결정 4)', () => {
  const feed = homeFeed(ORIGIN, 'normal', NOW);
  assert.match(feed.upcoming[0].posterUrl, /^http:\/\/127\.0\.0\.1:4010\/img\/poster-[a-z]+$/);
  assert.ok(placeholderSvg(640).startsWith('<svg'));
});

test('가짜 API는 127.0.0.1 이름에만 답하고, 비로그인 상태면 찜 목록이 401이다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/v1/home`)).status, 200);
    assert.equal((await fetch(`${base}/v1/wishes`)).status, 200);
    await fetch(`${base}/__mock/state?fan=guest`);
    assert.equal((await fetch(`${base}/v1/wishes`)).status, 401);
    // fetch는 Host 머리를 바꾸지 못해 node:http로 보낸다(DNS 리바인딩 흉내)
    const status = await new Promise((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port, path: '/v1/home', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      r.on('error', reject);
      r.end();
    });
    assert.equal(status, 421);
  } finally {
    server.close();
  }
});

test('가짜 API의 공연 상세 경로는 회차·공연 소문자 태그를 싣고, detail=suspended면 410 event-suspended다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const { eventId, productionId } = homeFeed(ORIGIN, 'normal', NOW).upcoming[0];
    const upper = await fetch(`${base}/v1/events/${eventId.toUpperCase()}`);
    assert.equal(upper.status, 404, '대문자 ID는 고정 자료에 없다');
    const r = await fetch(`${base}/v1/events/${eventId}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-peaket-cache-tag'), `event:${eventId},production:${productionId}`);
    await fetch(`${base}/__mock/state?detail=suspended`);
    const gone = await fetch(`${base}/v1/events/${eventId}`);
    assert.equal(gone.status, 410);
    assert.equal((await gone.json()).type, 'https://peaket.example/problems/event-suspended');
    assert.equal((await fetch(`${base}/v1/events/no-such-event`)).status, 404, '없는 회차는 판매 중지 상태에서도 404');
  } finally {
    server.close();
  }
});

test('가짜 API의 찜 목록은 productionIds로 고르고(HOT-311), 찜 저장·해제가 목록에 남으며, 후기 요약이 계약 Zod를 지난다', async () => {
  const [a, b] = INITIAL_WISHES;
  assert.deepEqual(wishPage(ORIGIN, new Set(INITIAL_WISHES), [a, 'x']).items.map((c) => c.productionId), [a]);
  ListWishesResponse.parse(wishPage(ORIGIN, new Set(INITIAL_WISHES), [a]));
  const { eventId } = homeFeed(ORIGIN, 'normal', NOW).upcoming[0];
  const sum = reviewSummary(eventId);
  assert.deepEqual(GetEventReviewSummaryResponse.parse(sum), sum);
  assert.equal(sum.recent.length, 2);
  assert.equal(reviewSummary('no-such-event'), undefined);
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const list = async (ids) => (await (await fetch(`${base}/v1/wishes?productionIds=${ids.join(',')}`)).json()).items.map((c) => c.productionId);
    assert.deepEqual(new Set(await list([a, b, 'x'])), new Set([a, b]));
    assert.equal((await fetch(`${base}/v1/productions/${a}/wish`, { method: 'DELETE' })).status, 204);
    assert.deepEqual(await list([a]), []);
    assert.equal((await fetch(`${base}/v1/productions/${a}/wish`, { method: 'PUT' })).status, 204);
    assert.deepEqual(await list([a]), [a]);
    const r = await fetch(`${base}/v1/events/${eventId}/review-summary`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=60');
  } finally {
    server.close();
  }
});

test('가짜 API의 검색 결과가 계약 Zod를 모르는 칸 없이 지나고, 0건 제안·바꿔 찾기·필터·관련 공연·쪽 규칙을 따른다(HOT-312)', () => {
  const parse = (x) => assert.deepEqual(ListSearchResultsResponse.parse(x), x);
  const titles = (r) => r.items.map((c) => c.title);
  // 아티스트 다른 이름으로 맞는다(관련 공연 없음: 필터가 없어 빠진 공연이 없다)
  const lumen = searchResults(ORIGIN, { q: '루멘' });
  parse(lumen);
  assert.deepEqual(new Set(titles(lumen)), new Set(['LUMEN 콘서트 2026 서울', '봄날 팬미팅']));
  assert.equal(lumen.related, null);
  // 필터로 빠진 그 아티스트의 공연이 있으면 관련 공연(ARTIST)
  const lumenConcert = searchResults(ORIGIN, { q: '루멘', genre: '콘서트' });
  parse(lumenConcert);
  assert.deepEqual(titles(lumenConcert), ['LUMEN 콘서트 2026 서울']);
  assert.equal(lumenConcert.related.basis.kind, 'ARTIST');
  assert.deepEqual(lumenConcert.related.items.map((c) => c.title), ['봄날 팬미팅']);
  // 로마자만인 입력이 0건이면 한/영 변환 값으로 찾고, noConvert면 바꾸지 않는다
  const conv = searchResults(ORIGIN, { q: 'fnaps' });
  parse(conv);
  assert.deepEqual(conv.query.converted, { from: 'fnaps', to: '루멘' });
  assert.equal(conv.total, 2);
  assert.equal(searchResults(ORIGIN, { q: 'fnaps', noConvert: true }).total, 0);
  // 0건: 비슷한 이름과 오픈 예정 인기 공연, 필터가 있으면 필터를 뺀 수
  const typo = searchResults(ORIGIN, { q: '루맨' });
  parse(typo);
  assert.equal(typo.didYouMean, '루멘');
  assert.equal(typo.related.basis.kind, 'UPCOMING_POPULAR');
  assert.equal(typo.relaxedTotal, null);
  const filtered = searchResults(ORIGIN, { q: '뮤지컬', status: 'UPCOMING' });
  parse(filtered);
  assert.equal(filtered.total, 0);
  assert.equal(filtered.relaxedTotal, 1);
  // 검색어 없이 필터만: 오픈 임박 순(오픈 예정이 앞), 공연장·아티스트 필터 이름
  const all = searchResults(ORIGIN, {});
  parse(all);
  assert.equal(all.total, 7);
  assert.equal(all.items[0].title, 'LUMEN 콘서트 2026 서울');
  const placeId = 'a1d2c3b4-0000-4000-8000-000000000001';
  const arena = searchResults(ORIGIN, { placeId, artistId: ARTISTS[1].artistId });
  parse(arena);
  assert.deepEqual(arena.filterNames, { placeName: '피켓 아레나', artistName: '피켓밴드' });
  assert.deepEqual(titles(arena), ['가을 야외 페스티벌']);
  // 공연장 여러 곳은 쉼표로 잇는다(계약 placeId)
  const totalAt = (ids) => searchResults(ORIGIN, { placeId: ids.join(',') }).total;
  const hall = 'a1d2c3b4-0000-4000-8000-000000000002';
  assert.ok(totalAt([placeId]) > 0 && totalAt([hall]) > 0);
  assert.equal(totalAt([placeId, hall]), totalAt([placeId]) + totalAt([hall]));
  // 쪽: 20개 고정, 없는 쪽은 빈 목록과 전체 쪽 수
  const p2 = searchResults(ORIGIN, { page: 2 });
  assert.deepEqual([p2.items.length, p2.totalPages, p2.limit], [0, 1, 20]);
  // 인기순은 정해진 순위
  assert.equal(searchResults(ORIGIN, { sort: 'POPULAR' }).items[0].title, '뮤지컬 별빛 정원');
});

test('가짜 API의 자동완성이 계약 Zod를 모르는 칸 없이 지나고, 다른 이름·초성·한/영 변환·종류별 몫·굵게 위치를 따른다(HOT-313)', () => {
  const parse = (x) => assert.deepEqual(GetSearchSuggestionsResponse.parse(x), x);
  const lumen = suggestions(ORIGIN, '루멘');
  parse(lumen);
  const prod = lumen.items.find((i) => i.label === 'LUMEN 콘서트 2026 서울');
  assert.deepEqual(prod.matches, [{ start: 0, length: 5 }], '다른 이름으로 맞으면 원래 이름의 대응 부분');
  assert.deepEqual(lumen.items.find((i) => i.kind === 'ARTIST'), { kind: 'ARTIST', label: 'LUMEN', matches: [{ start: 0, length: 5 }], artistId: ARTISTS[0].artistId });
  // 초성(호환 자모, NFKC 뒤 되돌림)
  const cho = suggestions(ORIGIN, 'ㄹㅁ');
  parse(cho);
  assert.equal(cho.query, 'ㄹㅁ');
  assert.ok(cho.items.some((i) => i.kind === 'ARTIST' && i.label === 'LUMEN'));
  // 한/영 변환
  assert.deepEqual(suggestions(ORIGIN, 'fnaps').items.map((i) => i.label), lumen.items.map((i) => i.label));
  // 공연장·아티스트가 함께 맞고 위치는 UTF-16
  const picket = suggestions(ORIGIN, '피켓');
  parse(picket);
  assert.ok(picket.items.length <= 8);
  assert.deepEqual(picket.items.find((i) => i.kind === 'PLACE')?.matches, [{ start: 0, length: 2 }]);
  // 공연(아티스트로 맞음) 2·아티스트 1뿐이라 빈 몫을 공연장으로 채운다. 몫 안의 공연장 하나가 넘친 공연장보다 앞이다
  assert.deepEqual(picket.items.map((i) => i.kind), ['PRODUCTION', 'PRODUCTION', 'ARTIST', 'PLACE', 'PLACE']);
  // 최소 길이: 한글 음절은 1자, 로마자는 2자
  assert.equal(suggestQueryOk('루'), true);
  assert.equal(suggestQueryOk('l'), false);
  assert.deepEqual(suggestions(ORIGIN, '없는말').items, []);
});

test('I-T79_⑦ 만 14세 미만으로 정리 중인 계정의 가입 마무리는 403 under-14다(ADR-0235)', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/__mock/state?fan=closing`);
    const r = await fetch(`${base}/v1/identity/signup-completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
    assert.ok((await r.json()).type.endsWith('/under-14'));
  } finally {
    server.close();
  }
});

test('I-T78_⑤ 토큰 갱신 401은 fanEnded가 있으면 ended를 싣고 없으면 싣지 않는다(ADR-0235)', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const close = () => new Promise((resolve) => server.close(resolve));
  try {
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/__mock/state?fan=guest&fanEnded=LOGIN_METHOD_CHANGED`);
    const r = await fetch(`${base}/v1/identity/access-tokens`, { method: 'POST' });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).ended, 'LOGIN_METHOD_CHANGED');
    await fetch(`${base}/__mock/state?fanEnded=`);
    const r2 = await fetch(`${base}/v1/identity/access-tokens`, { method: 'POST' });
    assert.equal(r2.status, 401);
    assert.equal((await r2.json()).ended, undefined);
    await fetch(`${base}/__mock/state?fan=member`);
    assert.equal((await fetch(`${base}/v1/identity/access-tokens`, { method: 'POST' })).status, 204);
  } finally {
    await close();
  }
});

test('팬 계정 요약(GET /v1/identity/me, ADR-0202): 상태 fan=member·unverified·pending은 계약 모양 그대로, guest는 401', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const me = async () => {
    const r = await fetch(`${base}/v1/identity/me`);
    return { status: r.status, cache: r.headers.get('cache-control'), body: r.status === 200 ? await r.json() : undefined };
  };
  try {
    const member = await me();
    assert.equal(member.status, 200);
    assert.equal(member.cache, 'no-store');
    assert.deepEqual(GetIdentityMeResponse.parse(member.body), member.body, '모르는 칸이 없다');
    assert.ok(Date.parse(member.body.verificationExpiresAt) > Date.now(), '유효한 본인확인');
    assert.deepEqual({ ...member.body, verificationExpiresAt: null }, { nickname: '지민', signupCompleted: true, verified: true, verificationExpiresAt: null });
    await fetch(`${base}/__mock/state?fan=unverified`);
    assert.deepEqual((await me()).body, { nickname: '지민', signupCompleted: true, verified: false, verificationExpiresAt: null });
    await fetch(`${base}/__mock/state?fan=pending`);
    const pending = (await me()).body;
    assert.deepEqual(GetIdentityMeResponse.parse(pending), pending);
    assert.deepEqual(pending, { nickname: null, signupCompleted: false, verified: false, verificationExpiresAt: null });
    // ADR-0631 유효기간 바꾸기
    await fetch(`${base}/__mock/state?fan=member&verification=expired`);
    assert.ok(Date.parse((await me()).body.verificationExpiresAt) < Date.now());
    await fetch(`${base}/__mock/state?verification=unknown`);
    assert.equal((await me()).body.verificationExpiresAt, null);
    await fetch(`${base}/__mock/state?fan=guest`);
    assert.equal((await me()).status, 401);
    // 토큰 갱신도 비로그인이면 401(거절), 로그인이면 204
    assert.equal((await fetch(`${base}/v1/identity/access-tokens`, { method: 'POST' })).status, 401);
    // 찜·알림은 로그인한 팬이면 상태와 상관없이 답한다
    await fetch(`${base}/__mock/state?fan=unverified`);
    assert.equal((await fetch(`${base}/v1/wishes`)).status, 200);
  } finally {
    server.close();
  }
});

test('가입 마무리·닉네임 확인·가입 취소(ADR-0203): 계약 Zod 그대로, 가입 전 계정만 받고 마치면 계정 요약이 바뀐다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : undefined, cookies: r.headers.getSetCookie() };
  };
  const input = { ageOver14: true, consents: { terms: true, privacy: true, marketing: false }, nickname: '피켓팬' };
  try {
    await fetch(`${base}/__mock/state?fan=pending`);
    // 닉네임 확인
    const check = async (nickname) => (await post('/v1/identity/nickname-checks', CreateIdentityNicknameCheckBody.parse({ nickname }))).body;
    assert.deepEqual(CreateIdentityNicknameCheckResponse.parse(await check('피켓팬')), { available: true });
    assert.deepEqual(await check('지민'), { available: false, reason: 'taken' });
    assert.deepEqual(await check('PEAKET'), { available: false, reason: 'taken' }, '대소문자 접기');
    assert.deepEqual(await check('루멘🎤'), { available: false, reason: 'invalid' });
    // 가입 마무리
    assert.equal((await post('/v1/identity/signup-completions', { ...input, nickname: '지민' })).status, 409);
    assert.equal((await post('/v1/identity/signup-completions', { ...input, consents: { ...input.consents, terms: false } })).status, 400);
    // ADR-0631: 유효한 본인확인이 없으면 마치지 못한다
    const early = await post('/v1/identity/signup-completions', input);
    assert.equal(early.status, 403);
    assert.match(early.body.type, /identity-verification-required$/);
    await fetch(`${base}/__mock/state?verification=valid`);
    const done = await post('/v1/identity/signup-completions', CreateIdentitySignupCompletionBody.parse(input));
    assert.equal(done.status, 200);
    assert.deepEqual(CreateIdentitySignupCompletionResponse.parse(done.body), done.body);
    assert.deepEqual([done.body.nickname, done.body.signupCompleted, done.body.verified], ['피켓팬', true, true]);
    assert.equal((await (await fetch(`${base}/v1/identity/me`)).json()).nickname, '피켓팬');
    const again = await post('/v1/identity/signup-completions', input);
    assert.equal(again.status, 409);
    assert.match(again.body.type, /signup-already-completed$/);
    // 가입 취소: 마친 뒤에는 409, 가입 전이면 204와 쿠키 지우기, 그 뒤 401
    assert.equal((await post('/v1/identity/signup-cancellations', { reason: 'UNDER_14' })).status, 409);
    await fetch(`${base}/__mock/state?fan=pending`);
    const cancel = await post('/v1/identity/signup-cancellations', CreateIdentitySignupCancellationBody.parse({ reason: 'UNDER_14' }));
    assert.equal(cancel.status, 204);
    assert.ok(cancel.cookies.some((c) => /^__Secure-peaket_at=;.*Max-Age=0/.test(c)));
    assert.equal((await fetch(`${base}/v1/identity/me`)).status, 401);
  } finally {
    server.close();
  }
});

test('휴대폰 본인확인(identity §5 모의 기관과 기관 창 흐름): 계약 Zod 그대로, 정본 모의 기관이 봉한 결과를 identity-svc와 같은 규칙으로 읽는다', async () => {
  const { sealResult } = await import('../../../services/identity-svc/scripts/mock-idv.mjs');
  // 환경 변수의 비밀과 상관없이 같은 비밀을 준다(개발 PC에 PEAKET_TEST_VERIFICATION_SECRET가 있어도 시험이 흔들리지 않게)
  const secret = Buffer.from('mock-api-test-secret-0123456789');
  let clock = Date.parse('2026-11-05T03:00:00Z');
  const server = await startMockApi({ port: 0, idvUrl: 'http://127.0.0.1:4020/verify', idvSecret: secret, now: () => clock });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, path, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : undefined, retryAfter: r.headers.get('retry-after') };
  };
  const state = (q) => fetch(`${base}/__mock/state?${q}`);
  const me = async () => (await call('GET', '/v1/identity/me')).body;
  const start = (next = '/events/x?round=2', purpose) => call('POST', '/v1/identity/verifications', CreateIdentityVerificationBody.parse({ next, ...(purpose ? { purpose } : {}) }));
  const seal = (id, outcome, extra = {}) => sealResult(secret, { v: 1, tx: id, outcome, iat: clock, ...extra });
  const confirm = (id, providerResult) => call('POST', `/v1/identity/verifications/${id}/result`, CreateIdentityVerificationResultBody.parse({ providerResult }));
  const result = (id) => call('GET', `/v1/identity/verifications/${id}/result`);
  const adult = { person: 'tester-1', birth: '2000-01-01' };
  const fresh = async (purpose) => (await start('/events/x?round=2', purpose)).body.verificationId;
  try {
    await state('fan=guest');
    assert.equal((await start()).status, 401);
    await state('fan=member');
    assert.match((await start()).body.type, /already-verified$/, '이미 본인확인한 계정의 FIRST');
    await state('fan=unverified');
    assert.match((await call('POST', '/v1/identity/verifications', { next: '//evil.example' })).body.type, /next-invalid$/);
    assert.match((await start('/x', 'MINOR_CONTRACT')).body.type, /purpose-not-supported$/);

    // 완료: 창 값은 모의 기관 주소, 확정하면 계정 요약이 본인확인 완료로 바뀐다. 다시 보내면 같은 결과
    const s1 = await start();
    assert.equal(s1.status, 201);
    assert.deepEqual(CreateIdentityVerificationResponse.parse(s1.body), s1.body);
    const id = s1.body.verificationId;
    assert.deepEqual(s1.body.window, { url: 'http://127.0.0.1:4020/verify', method: 'POST', fields: { verificationId: id }, mode: 'POPUP' });
    assert.equal(GetIdentityVerificationResultResponse.parse((await result(id)).body).status, 'PENDING');
    const done = await confirm(id, seal(id, 'VERIFIED', adult));
    assert.equal(done.status, 200);
    assert.deepEqual(CreateIdentityVerificationResultResponse.parse(done.body), { verificationId: id, purpose: 'FIRST', status: 'VERIFIED', next: '/events/x?round=2', restrictedUntil: null });
    assert.equal((await me()).verified, true);
    assert.equal((await confirm(id, seal(id, 'CANCELLED'))).body.status, 'VERIFIED', '확정된 건은 같은 결과');
    // 조회 기간: 확정한 건은 1일 동안 같은 결과(만든 지 10분이 지나도), 처리 중인 건은 10분
    await state('fan=unverified');
    const pending = await fresh();
    clock += 11 * 60_000;
    assert.equal((await result(id)).body.status, 'VERIFIED');
    assert.equal((await result(pending)).status, 404);
    clock += 24 * 3_600_000;
    assert.equal((await result(id)).status, 404);

    // 기관 값 규칙(시험 어댑터와 같다): 서명·다른 건·10분·이름표 없음·이름표 64자 넘음은 FAILED
    const failedWith = async (make) => {
      const v = await fresh();
      return (await confirm(v, make(v))).body.status;
    };
    assert.equal(await failedWith((v) => ({ ...seal(v, 'VERIFIED', adult), mac: 'x'.repeat(43) })), 'FAILED');
    const other = await fresh();
    assert.equal(await failedWith(() => seal(other, 'VERIFIED', adult)), 'FAILED');
    assert.equal(await failedWith((v) => sealResult(secret, { v: 1, tx: v, outcome: 'VERIFIED', ...adult, iat: clock - 11 * 60_000 })), 'FAILED', '10분 지난 값');
    assert.equal(await failedWith((v) => seal(v, 'VERIFIED', { birth: '2000-01-01' })), 'FAILED', '이름표 없음');
    assert.equal(await failedWith((v) => seal(v, 'VERIFIED', { person: 'p'.repeat(65), birth: '2000-01-01' })), 'FAILED', '이름표 64자 넘음');
    // 만 나이를 확인할 수 없는 날(ageOnKst): 생년월일 없음·오늘 뒤·달력에 없는 날·1900년 전
    for (const birth of [undefined, '2099-01-01', '2000-02-30', '1899-12-31']) {
      assert.equal(await failedWith((v) => seal(v, 'VERIFIED', { person: 'p', ...(birth ? { birth } : {}) })), 'FAILED', String(birth));
    }
    assert.equal((await me()).verified, false, '실패한 결과는 계정을 바꾸지 않는다');
    assert.equal(await failedWith((v) => seal(v, 'CANCELLED')), 'CANCELLED');
    // 기관 장애: 503, 결과 조회는 PROVIDER_DOWN, 다시 보내도 503
    const down = await fresh();
    const d1 = await confirm(down, seal(down, 'DOWN'));
    assert.deepEqual([d1.status, d1.retryAfter], [503, '30']);
    assert.equal((await result(down)).body.status, 'PROVIDER_DOWN');
    assert.equal((await confirm(down, seal(down, 'VERIFIED', adult))).status, 503);
    // 다른 계정의 본인(가짜 API는 이름표 duplicate로 흉내 낸다)
    const dup = await fresh();
    assert.match((await confirm(dup, seal(dup, 'VERIFIED', { person: 'duplicate', birth: '2000-01-01' }))).body.type, /duplicate-account$/);

    // 다시 본인확인(REVERIFY): 기록이 없는 계정은 FAILED, 본인확인한 계정은 같은 사람만 VERIFIED이고 미성년이 나오면 정리하지 않고 FAILED
    const noRecord = await fresh('REVERIFY');
    assert.equal((await confirm(noRecord, seal(noRecord, 'VERIFIED', adult))).body.status, 'FAILED');
    assert.equal((await me()).verified, false);
    await state('fan=member');
    const same = await fresh('REVERIFY');
    assert.equal((await confirm(same, seal(same, 'VERIFIED', adult))).body.status, 'VERIFIED');
    const otherPerson = await fresh('REVERIFY');
    assert.equal((await confirm(otherPerson, seal(otherPerson, 'VERIFIED', { person: 'other', birth: '2000-01-01' }))).body.status, 'FAILED');
    const young = new Date(clock - 13 * 365 * 86_400_000).toISOString().slice(0, 10);
    const minorReverify = await fresh('REVERIFY');
    assert.equal((await confirm(minorReverify, seal(minorReverify, 'VERIFIED', { person: 'tester-1', birth: young }))).body.status, 'FAILED');
    assert.equal((await me()).verified, true, '본인확인한 계정은 정리하지 않는다');

    // 만 14세 미만(FIRST): 403, 계정은 정리 중(세션은 살아 있어 결과 조회·계정 요약은 된다), 다시 시작·확정은 403 under-14
    await state('fan=unverified');
    const minor = await fresh();
    assert.match((await confirm(minor, seal(minor, 'VERIFIED', { person: 'kid', birth: young }))).body.type, /under-14$/);
    assert.equal((await result(minor)).body.status, 'UNDER_14');
    assert.deepEqual(await me(), { nickname: '지민', signupCompleted: true, verified: false, verificationExpiresAt: null });
    assert.match((await start()).body.type, /under-14$/);
    // 기관 창 방식·기관 장애 바꾸기, 없는 건·꼴이 틀린 건 ID(잘못된 퍼센트 인코딩 포함)는 404이고 서버는 계속 답한다
    await state('fan=unverified&verify=redirect');
    assert.equal((await start()).body.window.mode, 'REDIRECT');
    await state('verify=down');
    assert.equal((await start()).status, 503);
    assert.equal((await result('00000000-0000-4000-8000-000000000000')).status, 404);
    assert.equal((await result('%E0%A4%A')).status, 404);
    assert.equal((await call('GET', '/v1/identity/me')).status, 200);
  } finally {
    server.close();
  }
});

test('예매 제한(ADR-0213): restriction=none|active|overdue|fraud는 계약 모양 그대로(모르는 칸 없음), 비로그인은 401', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const read = async () => {
      const r = await fetch(`${base}/v1/booking-restrictions/me`);
      return { status: r.status, body: r.status === 200 ? await r.json() : null, cache: r.headers.get('cache-control') };
    };
    let r = await read();
    assert.deepEqual(r.body, { status: 'NONE' });
    assert.equal(r.cache, 'private, no-store');
    for (const s of ['active', 'overdue', 'fraud']) {
      await fetch(`${base}/__mock/state?restriction=${s}`);
      r = await read();
      assert.equal(r.body.status, 'ACTIVE', s);
      assert.deepEqual(GetMyBookingRestrictionResponse.parse(r.body), r.body, s);
      const due = Date.parse(r.body.appealDueAt);
      assert.ok(s === 'overdue' ? due < Date.now() : due > Date.now(), `${s} 소명 기한`);
    }
    assert.equal(r.body.reasonCode, 'FRAUD');
    await fetch(`${base}/__mock/state?fan=guest`);
    assert.equal((await read()).status, 401);
  } finally {
    server.close();
  }
});

test('취소표 알림 신청(ADR-0213 결정 5): 처음 201·다시 200, 목록에 ACTIVE로 남고, subscribe=limit|busy|ended는 422·429·410', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const ev = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04';
  try {
    const base = `http://127.0.0.1:${port}`;
    const post = (kind) => fetch(`${base}/v1/events/${ev}/subscriptions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, nightPush: false }) });
    const list = async () => (await (await fetch(`${base}/v1/subscriptions?eventIds=${ev}`)).json()).items[0];
    assert.equal((await list()).cancellation, false);
    let r = await post('CANCELLATION');
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.deepEqual(CreateEventSubscriptionResponse.parse(body), body);
    assert.equal(body.cancellationStatus, 'ACTIVE');
    assert.equal((await post('CANCELLATION')).status, 200);
    const item = await list();
    assert.equal(item.cancellation, true);
    assert.equal(item.cancellationStatus, 'ACTIVE');
    assert.equal(item.open, false, '취소표 신청은 오픈 알림을 켜지 않는다');
    ListSubscriptionsResponse.parse({ items: [item], nextCursor: null });
    assert.equal((await fetch(`${base}/v1/events/${ev}/subscriptions?kind=CANCELLATION`, { method: 'DELETE' })).status, 204);
    assert.equal((await list()).cancellation, false);
    assert.equal((await post('BOGUS')).status, 400);
    for (const [s, code, name] of [['limit', 422, 'subscription-limit'], ['busy', 429, null], ['ended', 410, 'sale-ended']]) {
      await fetch(`${base}/__mock/state?subscribe=${s}`);
      r = await post('CANCELLATION');
      assert.equal(r.status, code, s);
      if (name) assert.equal((await r.json()).type, `https://peaket.example/problems/${name}`);
      if (code === 429) assert.ok(r.headers.get('retry-after'));
    }
  } finally {
    server.close();
  }
});

test('SCR-010 실제 배치 판(ADR-0224): 판 2·3은 계약 Zod를 지나고, 스냅샷은 입장 토큰이 있어야 하며 첫 사용에 임시 공개키가 있어야 한다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const event = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04';
  try {
    const base = `http://127.0.0.1:${port}`;
    for (const v of [2, 3]) {
      const body = await (await fetch(`${base}/v1/events/${event}/seatmap-layouts/${v}.json`)).json();
      assert.deepEqual(GetEventSeatmapLayoutResponse.parse(body), body);
      assert.equal(body.layoutVersion, v);
      assert.equal(body.seatCount, 1440);
    }
    assert.equal((await fetch(`${base}/v1/events/${event}/seatmap-layouts/4.json`)).status, 404);
    const url = `${base}/v1/events/${event}/seatmap-snapshot`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } })).status, 400);
    const r = await fetch(url, { headers: { 'x-admission-token': 'a.b.c', 'x-client-ephemeral-key': 'pub' } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/octet-stream');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const bin = Buffer.from(await r.arrayBuffer());
    assert.equal(bin.readUInt32LE(2), 2);
    assert.equal(bin.readUInt16LE(10), 6);
    assert.equal(bin.length, 12 + 6 * 6 + 180);
    // 같은 토큰의 다음 요청에는 임시 공개키가 없어도 된다
    assert.equal((await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } })).status, 200);
    await fetch(`${base}/__mock/state?seatSnapshot=expired`);
    assert.equal((await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } })).status, 401);
    await fetch(`${base}/__mock/state?seatSnapshot=cookie`);
    const cookie = await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } });
    assert.equal(cookie.status, 401);
    assert.equal((await cookie.json()).type, 'about:blank');
    await fetch(`${base}/__mock/state?seatSnapshot=down`);
    const down = await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } });
    assert.equal(down.status, 503);
    assert.ok(down.headers.get('retry-after'));
    await fetch(`${base}/__mock/state?seatSnapshot=newer`);
    const newer = Buffer.from(await (await fetch(url, { headers: { 'x-admission-token': 'a.b.c' } })).arrayBuffer());
    assert.equal(newer.readUInt32LE(2), 3);
  } finally {
    server.close();
  }
});

test('SCR-010 홀드(ADR-0225): 서명을 실제로 확인한다: 서명기로 만든 요청은 201이고 계약 Zod를 지나며, 틀린 MAC·재사용 번호는 401, 모드별 Problem을 낸다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const event = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04';
  const base = `http://127.0.0.1:${port}`;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b64({ alg: 'ES256' })}.${b64({ jti: 'mock-jti-1', exp: Math.floor(Date.now() / 1000) + 900 })}.c2ln`;
  // 서명은 이 시험이 서버 식대로 따로 만든다(브라우저 서명기와 가짜 API의 잇기는 브라우저 확인이 본다)
  const client = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const cj = client.publicKey.export({ format: 'jwk' });
  const clientPublicKey = Buffer.concat([Buffer.from([4]), Buffer.from(cj.x, 'base64url'), Buffer.from(cj.y, 'base64url')]).toString('base64url');
  const serverPub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' }, format: 'jwk' });
  const key = Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: client.privateKey, publicKey: serverPub }), Buffer.from('mock-jti-1'), Buffer.from('PEAKET-purchase-v1'), 32));
  let seq = 0;
  const signed = (method, path, body) => {
    seq += 1;
    const input = `${method}
${path}
${seq}
${createHash('sha256').update(body).digest('base64url')}`;
    return { 'x-admission-token': token, 'x-purchase-seq': String(seq), 'x-purchase-mac': createHmac('sha256', key).update(input).digest('base64url') };
  };
  try {
    assert.equal((await fetch(`${base}/v1/events/${event}/seatmap-snapshot`, { headers: { 'x-admission-token': token, 'x-client-ephemeral-key': clientPublicKey } })).status, 200);
    const url = `/v1/events/${event}/holds`;
    const post = async (bodyObj, tamper) => {
      const body = JSON.stringify(bodyObj);
      const h = signed('POST', url, body);
      return fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...h, ...tamper } , body });
    };
    const ok = await post({ seatIds: ['A-1-3', 'A-1-4'] });
    assert.equal(ok.status, 201);
    assert.ok(CreateEventHoldResponse.safeParse(await ok.json()).success);
    assert.equal((await post({ seatIds: ['A-1-5'] }, { 'x-purchase-mac': 'AAAA' })).status, 401);
    const tampered = await post({ seatIds: ['A-1-5'] }, { 'x-purchase-seq': '1' });
    assert.equal((await tampered.json()).type.split('/').pop(), 'purchase-signature-invalid');
    // 올바른 MAC이지만 이미 쓴 번호
    seq = 0;
    const replay = await post({ seatIds: ['A-1-5'] });
    assert.equal((await replay.json()).type.split('/').pop(), 'purchase-seq-reused');
    seq = 100;
    for (const [mode, status, type] of [['race', 409, 'seat-already-held'], ['recent', 409, 'seat-recently-released'], ['limit', 422, 'purchase-limit-exceeded'], ['paused', 423, 'sale-paused'], ['ended', 410, 'sale-ended']]) {
      await fetch(`${base}/__mock/state?hold=${mode}`);
      const r = await post({ seatIds: ['A-1-6'] });
      assert.equal(r.status, status, mode);
      assert.equal((await r.json()).type.split('/').pop(), type);
    }
    await fetch(`${base}/__mock/state?hold=normal`);
    // 실제 서버와 맞춘 동작(BUILD_ORDER HOT-358 리뷰 V2)
    const callSigned = async (method, path, bodyObj, extra = {}) => {
      const body = bodyObj === undefined ? '' : JSON.stringify(bodyObj);
      return fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...signed(method, path, body), ...extra }, ...(body ? { body } : {}) });
    };
    const made = await (await post({ seatIds: ['A-2-1'] })).json();
    assert.equal((await callSigned('DELETE', `/v1/holds/${made.holdId}`)).status, 204);
    const again = await post({ seatIds: ['A-2-1'] });
    assert.equal(again.status, 409);
    const recentBody = await again.json();
    assert.equal(recentBody.type.split('/').pop(), 'seat-recently-released');
    assert.ok(recentBody.reholdAvailableAt);
    const h2 = await (await post({ seatIds: ['A-2-2'] })).json();
    await fetch(`${base}/__mock/state?holdAction=session-ended`);
    const named = await callSigned('POST', `/v1/holds/${h2.holdId}/extension`, {});
    assert.equal((await named.json()).type.split('/').pop(), 'purchase-session-ended');
    await fetch(`${base}/__mock/state?holdAction=normal`);
    const order = await (await callSigned('POST', '/v1/orders', { holdId: h2.holdId, buyer: { name: '김', phone: '010' }, consents: { provisionToSeller: true, salesTerms: true, consentVersion: '2026-10-30' } }, { 'idempotency-key': 'o-1' })).json();
    const start = (k) => callSigned('POST', `/v1/orders/${order.orderId}/payments`, {}, { 'idempotency-key': k });
    const a1 = await (await start('k1')).json();
    assert.equal((await (await start('k1')).json()).attemptId, a1.attemptId, '같은 키는 재생');
    const a2 = await (await start('k2')).json();
    const late = await callSigned('POST', `/v1/orders/${order.orderId}/payment-acceptance`, { pg: 'SIMULATOR', paymentKey: 'p', amount: order.amount, attemptId: a1.attemptId }, { 'idempotency-key': 'a-1' });
    assert.equal((await late.json()).type.split('/').pop(), 'payment-attempt-mismatch', '대체된 시도');
    const noId = await callSigned('POST', `/v1/orders/${order.orderId}/payment-acceptance`, { pg: 'SIMULATOR', paymentKey: 'p', amount: order.amount }, { 'idempotency-key': 'a-2' });
    assert.equal(noId.status, 409, '시도가 둘이면 attemptId가 필요');
    await start('k3');
    const over = await start('k4');
    assert.equal((await over.json()).type.split('/').pop(), 'payment-attempts-exceeded');
    assert.ok(a2.attemptId);
    await fetch(`${base}/__mock/state?payments=expired`);
    assert.equal((await (await start('k5')).json()).type.split('/').pop(), 'order-expired');
    await fetch(`${base}/__mock/state?payments=paused`);
    const paused = await (await start('k6')).json();
    assert.equal(paused.holdRemainingSeconds, 240);
    const frozen = await (await fetch(`${base}/v1/holds/${h2.holdId}`, { headers: { 'x-admission-token': token } })).json();
    assert.equal(frozen.frozen, true);
    await fetch(`${base}/__mock/state?payments=normal`);
    const leave = await fetch(`${base}/v1/events/${event}/purchase-session`, { method: 'DELETE', headers: signed('DELETE', `/v1/events/${event}/purchase-session`, '') });
    assert.equal(leave.status, 204);
  } finally {
    server.close();
  }
});

test('좌석맵 파일(ADR-0216 결정 7): 대기 상태 파일이 주는 경로에 계약 모양 자리 파일을 immutable로 낸다(모르는 칸 없음), 틀린 경로는 404', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const r = await fetch(`${base}/v1/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04/seatmap-layouts/1.json`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control') ?? '', /immutable/);
    const body = await r.json();
    assert.deepEqual(GetEventSeatmapLayoutResponse.parse(body), body);
    assert.equal(body.layoutVersion, 1);
    assert.equal((await fetch(`${base}/v1/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04/seatmap-layouts/0.json`)).status, 404);
    assert.equal((await fetch(`${base}/v1/events/no-such/seatmap-layouts/1.json`)).status, 404);
  } finally {
    server.close();
  }
});

test('가짜 API의 공연 이미지 고정 자료가 계약 Zod(ProductionImage)를 지난다(모르는 칸 없음, 파생본 여덟 개, ADR-0257)', () => {
  for (const row of [
    { imageId: '0190f3a1-7c2e-7a00-8000-000000000301', kind: 'POSTER', alt: '포스터', order: 0, width: 1200, height: 1600, version: 1 },
    { imageId: '0190f3a1-7c2e-7a00-8000-000000000302', kind: 'DETAIL', alt: '상세', order: 3, width: 800, height: 600, version: 4 },
  ]) {
    const v = productionImage(ORIGIN, row);
    assert.deepEqual(CreatePartnerProductionImageResponse.parse(v), v);
    assert.deepEqual(UpdatePartnerProductionImageResponse.parse(v), v);
    assert.deepEqual(Object.keys(v.derivatives), ['320.avif', '320.webp', '640.avif', '640.webp', '960.avif', '960.webp', '1280.avif', '1280.webp']);
    assert.equal(v.derivatives['640.webp'], `${v.url}/640.webp`);
  }
});

test('가짜 API의 공연 이미지 경로: 올리기 201·ETag, X-Requested-With 없으면 400, 고치기 If-Match 428·412·200, 포스터 지우기 409·상세 지우기 204와 순서 다시 매기기', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const prod = await createdProduction(base);
    const png = (w, h) => {
      const b = Buffer.alloc(40);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    const up = async (fields, headers = { 'x-requested-with': 'peaket-partner' }) => {
      const fd = new FormData();
      fd.append('file', new Blob([png(900, 1300)], { type: 'image/png' }), 'a.png');
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      return fetch(`${base}/v1/partner/productions/${prod}/images`, { method: 'POST', body: fd, headers });
    };
    assert.equal((await up({ kind: 'POSTER', alt: '포스터' }, {})).status, 400);
    const poster = await up({ kind: 'POSTER', alt: '포스터' });
    assert.equal(poster.status, 201);
    assert.equal(poster.headers.get('etag'), '"1"');
    const pv = CreatePartnerProductionImageResponse.parse(await poster.json());
    assert.deepEqual([pv.kind, pv.order, pv.width, pv.height], ['POSTER', 0, 900, 1300]);
    const d = [];
    for (const alt of ['하나', '둘', '셋']) d.push(await (await up({ kind: 'DETAIL', alt })).json());
    const mid = await (await up({ kind: 'DETAIL', alt: '가운데', order: '1' })).json();
    assert.equal(mid.order, 1);
    const patch = (id, body, ifMatch) => fetch(`${base}/v1/partner/productions/${prod}/images/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...(ifMatch ? { 'if-match': ifMatch } : {}) }, body: JSON.stringify(body) });
    assert.equal((await patch(d[0].imageId, { alt: '새' })).status, 428);
    assert.equal((await patch(d[0].imageId, { alt: '새' }, '"9"')).status, 412);
    const ok = await patch(d[0].imageId, { alt: '새 글' }, '"1"');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('etag'), '"2"');
    assert.equal(UpdatePartnerProductionImageResponse.parse(await ok.json()).alt, '새 글');
    const del = (id) => fetch(`${base}/v1/partner/productions/${prod}/images/${id}`, { method: 'DELETE' });
    assert.equal((await del(pv.imageId)).status, 409);
    assert.equal((await del(mid.imageId)).status, 204);
    assert.equal((await del(mid.imageId)).status, 404);
    // 서버 쪽 기록: 올리기 차례와 칸
    const last = await (await fetch(`${base}/__mock/state?partnerImage=spec`)).json();
    assert.equal(last.partnerImage, 'spec');
    const rejected = await up({ kind: 'DETAIL', alt: 'x' });
    assert.equal(rejected.status, 422);
    assert.equal((await rejected.json()).reason, 'DETAIL_SPEC');
  } finally {
    server.close();
  }
});

/** 가짜 API로 공연 하나를 등록하고 그 ID를 돌려준다 */
async function createdProduction(base) {
  const r = await fetch(`${base}/v1/partner/productions`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ title: 't', events: [{ openAt: '2027-01-05T11:00:00Z' }] }) });
  return (await r.json()).productionId;
}

function pngBytes(w, h) {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

async function mockUpload(base, prod, { fields = { kind: 'DETAIL', alt: '상세' }, file = { bytes: pngBytes(1000, 800), type: 'image/png', name: 'a.png' }, extra = [] } = {}) {
  const fd = new FormData();
  if (file) fd.append('file', new Blob([file.bytes], { type: file.type }), file.name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const [k, v] of extra) fd.append(k, v);
  return fetch(`${base}/v1/partner/productions/${prod}/images`, { method: 'POST', body: fd, headers: { 'x-requested-with': 'peaket-partner' } });
}

test('HOT-190 가짜 API 공연 이미지 올리기는 실서버처럼 거절한다: 없는 공연 404, 형식 불일치 415, 대체 텍스트 길이 422 ALT_INVALID, 칸 구조 400', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const prod = await createdProduction(base);
    assert.equal((await mockUpload(base, '0190f3a1-7c2e-7a00-8000-000000000998')).status, 404);
    for (const file of [
      { bytes: pngBytes(1000, 800), type: 'image/png', name: 'a.jpg' },
      { bytes: pngBytes(1000, 800), type: 'image/jpeg', name: 'a.png' },
      { bytes: Buffer.from('GIF89a......'), type: 'image/gif', name: 'a.gif' },
    ]) {
      const r = await mockUpload(base, prod, { file });
      assert.equal(r.status, 415, file.name);
      assert.equal((await r.json()).type, 'https://peaket.example/problems/image-type-unsupported');
    }
    for (const alt of ['', '가'.repeat(301)]) {
      const r = await mockUpload(base, prod, { fields: { kind: 'DETAIL', alt } });
      assert.equal(r.status, 422);
      assert.equal((await r.json()).reason, 'ALT_INVALID');
    }
    assert.equal((await mockUpload(base, prod, { fields: { kind: 'DETAIL' } })).status, 400, 'alt 칸 없음');
    assert.equal((await mockUpload(base, prod, { extra: [['url', 'http://x']] })).status, 400, '모르는 칸');
    assert.equal((await mockUpload(base, prod, { extra: [['kind', 'DETAIL']] })).status, 400, '겹친 칸');
    assert.equal((await mockUpload(base, prod, { fields: { kind: 'DETAIL', alt: 'x', order: '10' } })).status, 400, 'order 범위 밖');
    assert.equal((await mockUpload(base, prod, { file: null })).status, 400, '파일 없음');
    assert.equal((await mockUpload(base, prod, { fields: { kind: 'DETAIL', alt: '가'.repeat(300) } })).status, 201);
  } finally {
    server.close();
  }
});

test('HOT-190 가짜 API는 10MB를 넘는 본문에 응답(413)을 보낸 뒤 끊고, 응답 주소는 실서버처럼 경로 없는 출처 + /production/{id}다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const prod = await createdProduction(base);
    const big = await mockUpload(base, prod, { file: { bytes: Buffer.alloc(11 * 1024 * 1024), type: 'image/png', name: 'a.png' } });
    assert.equal(big.status, 413);
    assert.equal((await big.json()).type, 'https://peaket.example/problems/image-too-large');
    const ok = await (await mockUpload(base, prod)).json();
    assert.match(ok.url, /^https?:\/\/[^/]+\/production\/[0-9a-f-]{36}$/);
    assert.equal(ok.derivatives['320.avif'], `${ok.url}/320.avif`);
  } finally {
    server.close();
  }
});

test('HOT-190 가짜 API PATCH는 바뀐 것이 없으면 판을 올리지 않고, 순서가 밀린 다른 행도 판을 올리며, 428·412를 이미지 404보다 먼저 본다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const prod = await createdProduction(base);
    const ids = [];
    for (const alt of ['a', 'b', 'c']) ids.push((await (await mockUpload(base, prod, { fields: { kind: 'DETAIL', alt } })).json()).imageId);
    const patch = (id, body, ifMatch) => fetch(`${base}/v1/partner/productions/${prod}/images/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...(ifMatch ? { 'if-match': ifMatch } : {}) }, body: JSON.stringify(body) });
    const same = await patch(ids[0], { alt: 'a' }, '"1"');
    assert.equal(same.status, 200);
    assert.equal(same.headers.get('etag'), '"1"');
    assert.equal((await same.json()).version, 1);
    const moved = await (await patch(ids[2], { order: 0 }, '"1"')).json();
    assert.deepEqual([moved.order, moved.version], [0, 2]);
    // 밀린 a(0→1)·b(1→2)도 판이 올랐다
    assert.equal((await patch(ids[0], { alt: 'a2' }, '"1"')).status, 412);
    assert.equal((await patch(ids[0], { alt: 'a2' }, '"2"')).status, 200);
    const missing = '0190f3a1-7c2e-7a00-8000-000000000777';
    assert.equal((await patch(missing, { alt: 'x' })).status, 428);
    assert.equal((await patch(missing, { alt: 'x' }, '"1"')).status, 404);
  } finally {
    server.close();
  }
});

test('가짜 API의 판매 단계(detailSale)·팬별 판매 자격(eligibility)이 계약 Zod를 지나고, 비로그인은 401, down은 503이다', async () => {
  // HOT-346 화면 확인용 상태(ADR-0272 결정 3, docs/review/plans/BAT-040.md §4·§8). 회차 시각은 고정 자료 값으로 본다
  const { eventId } = homeFeed(ORIGIN, 'normal', NOW).upcoming[0];
  const fixed = eventDetail(ORIGIN, eventId, NOW);
  const openAt = Date.parse(fixed.openAt);
  const saleEndsAt = Date.parse(fixed.saleEndsAt);
  const HOUR = 60 * 60_000;
  let clock = openAt - HOUR;
  const server = await startMockApi({ port: 0, now: () => clock });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const state = (q) => fetch(`${base}/__mock/state?${q}`);
    const detail = async () => {
      const r = await fetch(`${base}/v1/events/${eventId}`);
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.deepEqual(GetEventResponse.parse(body), body, '공연 상세에 계약 밖 칸이 없다');
      return body;
    };
    const eligibility = async (id = eventId) => {
      const r = await fetch(`${base}/v1/events/${id}/sale-eligibility`);
      return { status: r.status, cache: r.headers.get('cache-control'), body: r.status === 200 ? await r.json() : null };
    };
    const ms = (p) => [p.kind, Date.parse(p.startsAt), Date.parse(p.endsAt)];
    // 없음: PRESALE 조각이 없다
    await state('detailSale=none');
    assert.ok(!((await detail()).salePhases ?? []).some((p) => p.kind === 'PRESALE'));
    // 오픈부터 1시간 PRESALE 뒤 GENERAL(판매 종료까지)
    await state('detailSale=presale-before&eligibility=eligible');
    const before = await detail();
    assert.ok(Array.isArray(before.salePhases), '공연 상세에 salePhases가 있다');
    assert.deepEqual(before.salePhases.map(ms), [
      ['PRESALE', openAt, openAt + HOUR],
      ['GENERAL', openAt + HOUR, saleEndsAt],
    ]);
    let e = await eligibility();
    assert.equal(e.status, 200);
    assert.ok(e.cache?.includes('no-store'), 'Cache-Control: no-store');
    assert.deepEqual(GetFanSaleEligibilityResponse.parse(e.body), e.body, '판매 자격에 계약 밖 칸이 없다');
    assert.equal(e.body.eventId, eventId);
    assert.deepEqual(e.body.phases.map(ms), before.salePhases.map(ms), '공개 요약과 같은 차례·시각');
    assert.deepEqual(e.body.phases.map((p) => p.eligible), [true, true]);
    assert.ok(e.body.lists.length >= 1, '대상이면 든 명단이 있다');
    // 대상 아님: PRESALE만 eligible false
    await state('eligibility=ineligible');
    e = await eligibility();
    assert.deepEqual(GetFanSaleEligibilityResponse.parse(e.body), e.body);
    assert.deepEqual(e.body.phases.map((p) => [p.kind, p.eligible]), [['PRESALE', false], ['GENERAL', true]]);
    // 지금이 든 PRESALE 뒤 GENERAL
    clock = openAt + 10 * 60_000;
    await state('detailSale=presale-now');
    const now = await detail();
    assert.ok(Array.isArray(now.salePhases), '공연 상세에 salePhases가 있다');
    const [p0, p1] = now.salePhases.map(ms);
    assert.equal(p0[0], 'PRESALE');
    assert.ok(p0[1] <= clock && clock < p0[2], '지금이 PRESALE 조각 안');
    assert.deepEqual(p1, ['GENERAL', p0[2], saleEndsAt]);
    // 장애·비로그인·없는 회차
    assert.equal((await eligibility('0b8f1f2e-4a1d-4c1e-9b5a-000000000000')).status, 404, '없는 회차');
    await state('eligibility=down');
    assert.equal((await eligibility()).status, 503);
    await state('eligibility=eligible&fan=guest');
    assert.equal((await eligibility()).status, 401);
  } finally {
    server.close();
  }
});

// ── 좌석 스트림 대역(BAT-182, HOT-357, docs/frontend.md §4.4.1) ─────────────
const SEAT_STREAM_PROTOCOLS = ['peaket.seats.v1', 'peaket.auth.test.token'];

/** 열린 WebSocket에서 온 이진 프레임을 차례로 꺼낸다(첫 프레임을 놓치지 않게 만들자마자 붙인다) */
function seatStreamClient(url, protocols) {
  const ws = new WebSocket(url, protocols);
  ws.binaryType = 'arraybuffer';
  const queue = [];
  const waiters = [];
  let opened = false;
  let close = null;
  ws.addEventListener('open', () => void (opened = true));
  // 거절(401)은 error로만 알려 온다. 처리기가 없으면 Node가 미처리 사건으로 본다
  ws.addEventListener('error', () => undefined);
  ws.addEventListener('message', (e) => {
    const frame = new Uint8Array(e.data);
    const w = waiters.shift();
    if (w) w(frame);
    else queue.push(frame);
  });
  const closed = new Promise((resolve) => ws.addEventListener('close', (e) => resolve(void (close = { code: e.code, reason: e.reason }))));
  return {
    ws,
    opened: () => opened,
    close: () => close,
    closed,
    next(timeout = 3_000) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('스트림 프레임이 오지 않는다')), timeout);
        waiters.push((f) => {
          clearTimeout(t);
          resolve(f);
        });
      });
    },
  };
}

test('FE-T11 개발용 스트림 대역이 하위 프로토콜·TimeSync·구독 상한·닫힘 코드를 지킨다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const stream = `ws://127.0.0.1:${port}/v1/events/evt-1/seats/stream`;
  const state = (q) => fetch(`${base}/__mock/seat-state?${q}`).then((r) => r.json());
  const log = () => fetch(`${base}/__mock/seat-stream`).then((r) => r.json());
  const until = async (fn, label) => {
    const end = Date.now() + 3_000;
    for (;;) {
      if (await fn()) return;
      if (Date.now() > end) throw new Error(`${label}: 시간이 지났다`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    await state('op=reset');
    // 입장 토큰 하위 프로토콜이 없으면 핸드셰이크를 거절한다(401)
    const denied = seatStreamClient(stream, ['peaket.seats.v1']);
    await denied.closed;
    assert.equal(denied.opened(), false, '토큰 없는 연결은 열리지 않는다');
    // Node의 WebSocket이 거절 뒤 한 번 더 시도할 수 있어 '모두 401'로 본다
    const rejected = (await log()).rejected;
    assert.ok(rejected.length >= 1);
    assert.ok(rejected.every((r) => r.status === 401));

    // 서버가 peaket.seats.v1을 고르고 첫 프레임은 BatchInterval 100이다
    const c = seatStreamClient(stream, SEAT_STREAM_PROTOCOLS);
    await new Promise((resolve) => c.ws.addEventListener('open', resolve, { once: true }));
    assert.equal(c.ws.protocol, 'peaket.seats.v1');
    assert.deepEqual([...(await c.next())], [1, 3, 100, 0], 'BatchInterval(4바이트)');

    // TimeSync는 Heartbeat로 clientTime을 그대로 되돌려 준다(시계 맞추기)
    c.ws.send(encodeTimeSync(123_456));
    const hb = decodeFrame(await c.next());
    assert.equal(hb.type, 'heartbeat');
    assert.equal(hb.echoClientTimeMs, 123_456);
    assert.ok(hb.serverTimeMs > 0);

    // 구독은 전체 집합으로 기록된다
    c.ws.send(encodeSubscribe([0, 2]));
    await until(async () => (await log()).subscribed.length === 1, '구독 기록');
    const afterSubscribe = await log();
    assert.deepEqual(afterSubscribe.subscribed, [[0, 2]]);
    assert.equal(afterSubscribe.maxSubscribed, 2);

    // 델타는 보낸 판 + 1로 와서 화면이 갭 없이 반영한다
    const delta = await state('op=delta&section=0&seat=3&state=1');
    assert.equal(delta.ok, true);
    assert.equal(delta.section, 0);
    assert.equal(delta.sectionVersion, 2);
    assert.equal(delta.sent, 1);
    const batch = decodeFrame(await c.next());
    assert.equal(batch.type, 'delta');
    assert.equal(batch.sections[0].sectionVersion, 2);
    assert.deepEqual([...batch.sections[0].offsets], [3]);
    assert.deepEqual([...batch.sections[0].states], [1]);

    // Degraded는 BatchInterval 1,000으로 알린다
    const interval = await state('op=interval&ms=1000');
    assert.deepEqual(interval, { ok: true, op: 'interval', ms: 1_000, sent: 1 });
    assert.deepEqual(decodeFrame(await c.next()), { type: 'batchInterval', intervalMs: 1_000 });

    // 17개 구독은 서버 상한을 넘어 4429로 닫는다
    const tooMany = seatStreamClient(stream, SEAT_STREAM_PROTOCOLS);
    await new Promise((resolve) => tooMany.ws.addEventListener('open', resolve, { once: true }));
    await tooMany.next();
    const raw = new Uint8Array(4 + 17 * 2);
    raw[0] = 1;
    raw[1] = 16;
    new DataView(raw.buffer).setUint16(2, 17, true);
    for (let i = 0; i < 17; i++) new DataView(raw.buffer).setUint16(4 + i * 2, i, true);
    tooMany.ws.send(raw);
    await tooMany.closed;
    assert.deepEqual(tooMany.close(), { code: 4429, reason: 'too many' });

    // 알 수 없는 프레임은 4403으로 닫는다
    const bad = seatStreamClient(stream, SEAT_STREAM_PROTOCOLS);
    await new Promise((resolve) => bad.ws.addEventListener('open', resolve, { once: true }));
    await bad.next();
    bad.ws.send(Uint8Array.of(2, 0));
    await bad.closed;
    assert.deepEqual(bad.close(), { code: 4403, reason: 'bad frame' });

    // 제어 경로의 4401(토큰 만료)도 계약 그대로 닫는다
    const closed = await state('op=close&code=4401');
    assert.equal(closed.ok, true);
    assert.equal(closed.code, 4401);
    await c.closed;
    assert.deepEqual(c.close(), { code: 4401, reason: 'mock close' });

    const final = await log();
    // 열린 연결 셋(거절 1은 opened에 들지 않는다), 최대 구독 2, 간격은 접속 때 100과 제어 1,000
    assert.equal(final.opened, 3);
    assert.ok(final.maxSubscribed <= 16);
    assert.equal(final.intervals[0], 100);
    assert.ok(final.intervals.includes(1_000));
    assert.ok(final.timeSyncs.some((t) => t.clientTimeMs === 123_456));
  } finally {
    server.close();
  }
});

// 입장용 휴대폰 등록 가짜 API(BAT-350, GAT-010, offline-gate §2 '서버 등록 잇기'·'같은 키 다시 등록', ADR-0336).
// 가짜를 진짜(ticket-svc)와 같은 시험 벡터로 짝짓는다: 같은 공개키에 ticket-svc 시험(O-T45 ②)과 같은 keyId를 돌려줘야 한다.
// 이 파일의 다른 가짜 API 시험처럼 HTTP 서버를 띄워 경로·상태 바꾸기의 배선까지 바깥에서 본다.
test('GAT-010 가짜 API 기기 키 등록은 계약 모양이고 벡터 keyId를 돌려준다', async () => {
  const vector = JSON.parse(readFileSync(new URL('../../../docs/api/vectors/qr-v1-device-key.v1.json', import.meta.url), 'utf8'));
  // real-time: 가짜 API는 HTTP 서버라 경로 처리기와 /__mock/state 배선을 바깥 경계에서 본다(이 파일의 기존 시험과 같은 방식) BAT-350
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const ticketId = '0190f3a1-7c2e-7a00-8b2a-6c1d5e70f102';
  const register = async (body, t = ticketId) => {
    const r = await fetch(`${base}/v1/tickets/${t}/device-keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : undefined };
  };
  const problemName = (b) => String(b?.type ?? '').split('/').pop();
  const issue = { publicKeyJwk: vector.publicKeyJwkAsExported, reason: 'ISSUE' };
  // 다른 공개키(P-256)
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
  const otherIssue = { publicKeyJwk: { kty: other.kty, crv: other.crv, x: other.x, y: other.y }, reason: 'ISSUE' };
  assert.deepEqual(CreateTicketDeviceKeyBody.parse(issue), issue);
  assert.deepEqual(CreateTicketDeviceKeyBody.parse(otherIssue), otherIssue);
  try {
    // 처음 등록: 201, 계약 모양(모르는 칸 없음), keyId = 벡터 값
    const first = await register(issue);
    assert.equal(first.status, 201);
    assert.deepEqual(CreateTicketDeviceKeyResponse.parse(first.body), first.body);
    assert.deepEqual(first.body, { keyId: vector.keyIdB64u });
    // 같은 키 다시 등록은 바꾸지 않고 201 같은 keyId, 다른 키는 입장 시작 전 재발급(403 reissue-required, ticket-svc와 같은 이름, ADR-0363 결정 2)
    assert.deepEqual(await register(issue), { status: 201, body: { keyId: vector.keyIdB64u } });
    const otherKey = await register(otherIssue);
    assert.equal(otherKey.status, 403);
    assert.equal(problemName(otherKey.body), 'reissue-required');
    // 다른 티켓은 따로 센다
    assert.equal((await register(otherIssue, '0190f3a1-7c2e-7a00-8b2a-6c1d5e70f103')).status, 201);
    // 계약 밖 칸(개인키 d)은 400
    assert.equal((await register({ ...issue, publicKeyJwk: { ...issue.publicKeyJwk, d: 'x'.repeat(43) } })).status, 400);
    // 등록한 키를 잊으면 다른 키도 처음 등록이 된다
    await fetch(`${base}/__mock/state?deviceKeyReset=1`);
    assert.equal((await register(otherIssue)).status, 201);
    await fetch(`${base}/__mock/state?deviceKeyReset=1`);

    // 상태 바꾸기: mismatch는 다른 keyId 201, down 503, reauth 403, not-found 404, invalid 422(문제 이름은 ticket-svc와 같다)
    await fetch(`${base}/__mock/state?deviceKey=mismatch`);
    const mismatch = await register(issue);
    assert.equal(mismatch.status, 201);
    assert.deepEqual(CreateTicketDeviceKeyResponse.parse(mismatch.body), mismatch.body);
    assert.notEqual(mismatch.body.keyId, vector.keyIdB64u);
    assert.equal(Buffer.from(mismatch.body.keyId, 'base64url').length, 8);
    for (const [mode, status, name] of [
      ['down', 503, 'dependency-unavailable'],
      ['reauth', 403, 'reauth-required'],
      // 403 세 이름(ADR-0363 결정 2): 월렛이 '저장소 유실, 입장 시작 전'·'저장소 유실, 입장 시작 뒤'를 가르는 상태
      ['reissue', 403, 'reissue-required'],
      ['booth', 403, 'reissue-at-booth'],
      ['not-found', 404, 'not-found'],
      ['invalid', 422, 'invalid-device-key'],
    ]) {
      await fetch(`${base}/__mock/state?deviceKey=${mode}`);
      const r = await register(issue);
      assert.equal(r.status, status, mode);
      assert.equal(problemName(r.body), name, mode);
    }
    await fetch(`${base}/__mock/state?deviceKey=normal&deviceKeyReset=1`);
    assert.deepEqual(await register(issue), { status: 201, body: { keyId: vector.keyIdB64u } });
    // 비로그인은 401
    await fetch(`${base}/__mock/state?fan=guest`);
    assert.equal((await register(issue)).status, 401);
  } finally {
    server.close();
  }
});

// CIFIX-ql-2026-12-08 ④(계획 3절 B): CodeQL js/reflected-xss(알림 #30)가 본 네 흐름은 요청 질의 값을 JSON 응답에 싣는다.
// 기능(값을 돌려줌)은 그대로 두되, 응답 형식을 JSON으로 못 박고(nosniff) 본문 원문 바이트에 '<'·'>'가 없어야 한다(해석한 JSON만 보면 빈 통과라 원문을 본다).
// 원천은 질의 값이고, 검색 두 경로는 그 값이 계약상 받아들여지는 꼴(50자 이하, 자동완성 2자 이상)이라 200으로 실제 반사가 일어난다.
const XSS_PROBE = `<script>alert(1)</script>&'"`;
/** 응답 원문 바이트와 머리 */
async function rawOf(base, path) {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, type: res.headers.get('content-type'), nosniff: res.headers.get('x-content-type-options'), raw: Buffer.from(await res.arrayBuffer()) };
}
const JSON_TYPE = /^application\/(?:problem\+)?json(?:;\s*charset=utf-8)?$/i;

test('CIFIXQL ④ 가짜 API는 질의 값을 싣는 네 경로(상태·좌석 스트림 제어·검색·자동완성)에서 JSON 형식·nosniff로 답하고 원문에 < >가 없으며 값은 그대로 돌려준다', async () => {
  const server = await startMockApi({ port: 0 });
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const q = (o) => `?${new URLSearchParams(o)}`;
    const cases = [
      { path: `/__mock/state${q({ home: XSS_PROBE })}`, value: (b) => b.home },
      { path: `/__mock/seat-state${q({ op: XSS_PROBE })}`, value: (b) => b.op },
      { path: `/v1/search${q({ q: XSS_PROBE })}`, value: (b) => b.query.normalized },
      { path: `/v1/search/suggestions${q({ q: XSS_PROBE })}`, value: (b) => b.query },
    ];
    for (const { path, value } of cases) {
      const r = await rawOf(base, path);
      // ㉮ 200(400이면 반사가 일어나지 않아 이 시험의 뜻이 없다)
      assert.equal(r.status, 200, path);
      // ㉯ JSON 형식
      assert.match(r.type ?? '', JSON_TYPE, `${path} content-type: ${r.type}`);
      // ㉰ 브라우저가 형식을 짐작하지 않게
      assert.equal(r.nosniff, 'nosniff', `${path} x-content-type-options`);
      // ㉱ 원문 바이트에 '<'(0x3c)·'>'(0x3e)가 없다
      assert.equal(r.raw.includes(0x3c), false, `${path} 원문에 '<'가 있다`);
      assert.equal(r.raw.includes(0x3e), false, `${path} 원문에 '>'가 있다`);
      // ㉲ 해석한 값에는 보낸 값이 그대로 있다(이 값은 이미 정규화된 꼴이라 검색 정규화 뒤에도 같다)
      assert.equal(value(JSON.parse(r.raw.toString('utf8'))), XSS_PROBE, path);
    }

    // 그림 경로: image/svg+xml·nosniff이고 본문은 질의에 따라 바뀌지 않는다
    const plain = await rawOf(base, '/img/poster-a/640.webp');
    const probed = await rawOf(base, `/img/poster-a/640.webp${q({ x: XSS_PROBE })}`);
    for (const r of [plain, probed]) {
      assert.equal(r.status, 200);
      assert.match(r.type ?? '', /^image\/svg\+xml\b/);
      assert.equal(r.nosniff, 'nosniff');
    }
    assert.ok(probed.raw.equals(plain.raw), '그림 본문이 질의 값에 따라 바뀌었다');
    assert.equal(probed.raw.includes(Buffer.from('script')), false);

    // 본문 없는 사전 요청(204)도 nosniff를 단다
    const pre = await fetch(`${base}/v1/home`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    server.close();
  }
});

test('고정 자료는 때가 지나도 대표 공연이 판매 중이게 주 단위로 옮긴다(FE-T18: 2026-12-23에 판매가 끝나 하단 예매 버튼이 사라졌다)', () => {
  const original = JSON.parse(readFileSync(new URL('./mock-api/fixtures/cards.json', import.meta.url), 'utf8'));
  // 바라는 상태인 동안에는 옮기지 않는다
  assert.equal(fixtureWeeks(Date.parse('2026-12-16T00:00:00Z')), 0);
  assert.deepEqual(movedCards(original, 0), original);
  for (const day of ['2026-12-16T00:00:01Z', '2026-12-25T06:00:00Z', '2027-08-01T00:00:00Z', '2031-02-28T23:59:59Z']) {
    const now = Date.parse(day);
    const { lumen, jazz } = movedCards(original, fixtureWeeks(now));
    assert.ok(Date.parse(lumen.nextOpenAt) < now, `${day}: 이미 열렸다`);
    // 대표 회차(첫날)의 판매는 시작 하루 전에 끝난다
    assert.ok(Date.parse(lumen.saleEndsAt) - 2 * 86_400_000 > now, `${day}: 대표 회차를 아직 판다`);
    assert.equal(new Date(lumen.periodStart).getUTCDay(), new Date(original.lumen.periodStart).getUTCDay(), `${day}: 요일이 같다`);
    assert.equal(Date.parse(lumen.periodStart) - Date.parse(jazz.periodStart), Date.parse(original.lumen.periodStart) - Date.parse(original.jazz.periodStart), `${day}: 간격이 같다`);
  }
});
