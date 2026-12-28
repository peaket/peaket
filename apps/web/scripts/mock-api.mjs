// 계약 모양 가짜 API(ADR-0199 결정 2, BUILD_ORDER HOT-300). 로컬 개발·브라우저 확인 전용이다. 운영·CI 배포에는 쓰지 않는다.
// 서버가 아직 없는 화면 경로를 고정 자료(scripts/mock-api/cards.json)로 답한다. 응답이 계약 Zod를 지나는지는 mock-api.test.mjs가 본다.
// - 127.0.0.1에만 묶는다. 소비자 웹 출처 하나에만 자격 증명 포함 CORS를 연다(PEAKET_WEB_ORIGIN, 기본 http://localhost:3000)
// - 상태 바꾸기: GET /__mock/state?home=normal|empty&ranking=normal|stale|old|missing&fan=member|unverified|pending|closing|guest&detail=normal|suspended&verify=popup|redirect|down (화면 상태를 보려고)
//   대기열(ADR-0207): queue=on-sale|paused|all-held|sold-out|ended, queueEntry=normal|batching|busy|down|other-device|already-admitted|not-open|preverify-invalid|sale-eligibility|sold-out|ended|verify,
//   queueAdmit=normal|soon|verifying|restricted|unauthorized|duplicate|expired|expired-final|removed|sold-out|ended|down, queueAhead(처음 앞 인원)·queueRate(1초에 지나는 번호)·queueRemoved(빠진 번호 수)·queueBanner·queueSeats, queueReset=1
//   로비(ADR-0208): queueOpenIn(오픈까지 남은 초, 정한 순간에 고정한다. 빈 값이면 고정 자료 일정), queueLobby=normal|verify|other-device|identity|sale-eligibility|human-fail|busy|down|unauthorized,
//   queueShuffle=normal|late|never|missing, 셔플 검증 정보의 공시(ADR-0239) queueProof=normal|matched|emergency|disguised|redisclosed|invalid-emergency|invalid-redisclosures, 사전 검증(ADR-0211) queuePreverify=normal|identity|not-found|down|unauthorized, 매진 등급(ADR-0212) queueSoldOutTiers=tier-r,…
//   검사 기록(ADR-0217): GET /__mock/requests(메서드·경로·출처·시각·끊긴 시각), logReset=1, 진입 멈춤 queueEntry=hang, 200 상태 파일 Retry-After queueStateRetryAfter=<초>
//   추가 검증(SCR-009, ADR-0259) GET·POST /v1/queues/{회차}/verification: queueVerify=verifying|accepted|accepted-after|rejected|not-verifying|none|identity,
//   queueVerifySubmit=normal|after|challenge-failed|reverify|mismatch|limited|down|not-verifying|blocked|ended(normal·after의 첫 제출은 REVERIFY_REQUIRED), queueVerifyAppeal=normal|down
//   좌석맵 파일(ADR-0216·0223) GET /v1/events/{회차}/seatmap-layouts/{1|2|3}.json(1은 8석 자리 파일, 2·3은 실제 배치). 입장 확정·대기 상태 파일은 판 2를 준다
//   홀드·구매 세션 나가기(ADR-0225): 서명을 실제로 확인한다. hold=normal|race|recent|limit|paused|ended|down|no-match|session-ended|signature-invalid|admission-invalid|seq-reused. 주문(ADR-0228): GET /v1/holds/{id}, POST /v1/orders, order=normal|no-id|restricted|hold-gone|other-tab|paused|sale-ended|consent-outdated|down. 접수(ADR-0229): POST /v1/orders/{id}/payment-acceptance, accept=normal|mismatch|already|attempt|expired|down. 결과(ADR-0230): GET /v1/orders/{id}/payment-status, GET /v1/tickets, pay=normal|checking|issuing|unknown|compensated|declined|taken|deposit|expired|gone|unauthorized
//   좌석 스냅샷(ADR-0224) GET /v1/events/{회차}/seatmap-snapshot: 입장 토큰 필수, 첫 사용에 임시 공개키 필수. seatSnapshot=expired(이름 있는 401)|cookie(이름 없는 401)|down(503)|newer(판 3)
//   좌석 스트림 대역(BAT-182, HOT-357, docs/frontend.md §4.4.1): WS /v1/events/{회차}/seats/stream. 상태 바꾸기 GET /__mock/seat-state?op=delta&section=0&seat=3&state=1 | op=close&code=4401 | op=interval&ms=1000 | op=reset, 기록 GET /__mock/seat-stream
//   예매 제한(ADR-0213) restriction=none|active|overdue|fraud(GET /v1/booking-restrictions/me), 알림 신청 subscribe=normal|limit|busy|ended(422·429·410)
//   판매 단계(ADR-0272 결정 3, HOT-346) detailSale=none|presale-before|presale-now: 공연 상세 salePhases가 없음 · 오픈부터 1시간 PRESALE 뒤 GENERAL ·
//   지금이 든 PRESALE(정한 순간부터 1시간 뒤까지) 뒤 GENERAL. 팬별 판매 자격 GET /v1/events/{회차}/sale-eligibility eligibility=eligible|ineligible|down
//   (eligible은 PRESALE도 대상, ineligible은 PRESALE만 대상 아님, down은 503. 비로그인 fan=guest면 401). 명단 밖 403은 queueLobby·queueEntry=sale-eligibility
//   verification=valid|soon|expired|unknown: 본인확인의 유효기간(ADR-0631)
//   fan: member 본인확인 완료 · unverified 본인확인 전 · pending 가입 완료 화면(SCR-005) 전 · closing 만 14세 미만 결과로 정리 중 · guest 비로그인(팬 경로 401). 팬 계정 요약 GET /v1/identity/me(ADR-0202)
//   입장용 휴대폰 등록(ADR-0336, BAT-350, ADR-0363) POST /v1/tickets/{티켓}/device-keys: deviceKey=normal|mismatch|down|reauth|reissue|booth|not-found|invalid, deviceKeyReset=1(scripts/mock-api/tickets/handlers.ts)
// - 파생본 이미지 주소(/img/{이름}/{폭}.{avif|webp})에는 자리 그림(SVG)을 낸다
// - 공연 상세(GET /v1/events/{eventId}, ADR-0200)는 고정 자료 카드의 모든 회차를 답하고 그 밖은 404다.
//   detail=suspended면 모두 410 event-suspended(한 번 공개된 뒤 판매 중지, ADR-0200 결정 3)
// - 휴대폰 본인확인(/v1/identity/verifications*)의 기관 창은 정본의 모의 기관(services/identity-svc/scripts/mock-idv.mjs)이다.
//   창 주소는 PEAKET_TEST_VERIFICATION_URL(기본 http://127.0.0.1:4020/verify), 모의 기관은 PEAKET_ENV=local
//   PEAKET_TEST_VERIFICATION_RETURN_URL=http://localhost:3000/verify/return node services/identity-svc/scripts/mock-idv.mjs 4020으로 띄운다
// - 시연 목록(소유자가 직접 눌러 보는 공연 34개): startMockApi({ catalog: 'demo' }) 또는 PEAKET_MOCK_CATALOG=demo(scripts/mock-api/demo.mjs). 기본은 고정 자료다
// 실행: node scripts/mock-api.mjs [포트, 기본 4010]
//   소비자 웹은 PEAKET_API_ORIGIN·NEXT_PUBLIC_API_ORIGIN=http://127.0.0.1:4010, PEAKET_DEV_STATIC_ORIGIN=http://127.0.0.1:4010,
//   PEAKET_CSP_ORIGINS='{"api":"http://127.0.0.1:4010","img":"http://127.0.0.1:4010"}'로 띄운다(apps/README.md)
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createQueueMock, QUEUE_DEFAULTS } from './mock-api/queue.mjs';
import { createPartnerMock } from './mock-api/partner.mjs';
import { createPurchaseMock } from './mock-api/purchase.mjs';
import { answerWithMsw } from './mock-api/shared/msw-node.ts';
import { createTicketsMock } from './mock-api/tickets/handlers.ts';
import { SEATMAP_VERSIONS, seatmapLayoutV, seatSnapshot } from './mock-api/seatmap.mjs';
import { createSeatStreamMock } from './mock-api/stream.mjs';
import { GW_FAN_API_CORS, GW_PARTNER_API_ALLOW_HEADERS } from './gateway-cors.mjs';

/** 사전 요청에서 허용하는 머리: gw-fan·gw-partner API 정책의 합(소비자 웹·대기실·파트너 콘솔 출처에 함께 답한다) */
const MOCK_ALLOW_HEADERS = [...new Set([...GW_FAN_API_CORS.allowHeaders, ...GW_PARTNER_API_ALLOW_HEADERS].map((h) => h.toLowerCase()))].join(', ');

const CARDS = JSON.parse(readFileSync(new URL('./mock-api/cards.json', import.meta.url), 'utf8'));
const KST = 9 * 60 * 60_000;
/** 검사 기록에 남기는 요청 수 */
const REQUEST_LOG_MAX = 5000;
const JSON_TYPE = 'application/json; charset=utf-8';
const PROBLEM_TYPE = 'application/problem+json';
/** JSON 직렬화 뒤 < > &를 \u003c·\u003e·\u0026으로 바꾼 바이트. JSON 문법상 이 글자는 문자열 안에만 나와 해석한 값은 같다 */
const jsonBytes = (body) => Buffer.from(JSON.stringify(body).replace(/[<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`), 'utf8');
const DAY = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

/**
 * 고정 자료(cards.json)의 날짜가 검사가 바라는 상태인 마지막 때. 이보다 늦으면 대표 공연의 판매가 끝나 예매 버튼·로비 화면이 사라진다
 * (2026-12-23에 실제로 그랬다, FE-T18 하단 예매 띠). 그래서 서버로 띄울 때 지난 만큼 주 단위로 모든 날짜를 옮긴다: 요일과 서로의 간격은 그대로다
 */
const FIXTURE_LAST = Date.parse('2026-12-16T00:00:00Z');
const WEEK = 7 * DAY;
let pastOpenLimit = Date.parse('2026-11-01T11:00:00Z');

/** 카드 묶음의 날짜 칸을 weeks주 뒤로 옮긴 새 카드 */
export function movedCards(cardsByKey, weeks) {
  const day = (v) => new Date(Date.parse(`${v}T00:00:00Z`) + weeks * WEEK).toISOString().slice(0, 10);
  const at = (v) => new Date(Date.parse(v) + weeks * WEEK).toISOString().replace('.000Z', 'Z');
  return Object.fromEntries(
    Object.entries(cardsByKey).map(([k, c]) => [
      k,
      { ...c, periodStart: day(c.periodStart), periodEnd: day(c.periodEnd), saleEndsAt: at(c.saleEndsAt), ...(c.nextOpenAt ? { nextOpenAt: at(c.nextOpenAt) } : {}) },
    ]),
  );
}

/** 지금 옮겨야 할 주 수(0이면 그대로) */
export const fixtureWeeks = (nowMs) => Math.max(0, Math.ceil((nowMs - FIXTURE_LAST) / WEEK));

/** 이 프로세스의 고정 자료를 지금에 맞춘다. 서버로 띄울 때 한 번만 부른다(시험은 부르지 않고 때를 직접 넘긴다) */
export function moveFixtures(nowMs = Date.now()) {
  const weeks = fixtureWeeks(nowMs);
  if (weeks === 0) return;
  Object.assign(CARDS, movedCards(CARDS, weeks));
  pastOpenLimit += weeks * WEEK;
}

/** 배너에 쓰는 기간 글: 12/24 · 12/24(목) · 12월 24일 */
const md = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
const mdw = (day) => `${md(day)}(${'일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()]})`;
const mdKo = (day) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;
/** '12월 24일부터 26일까지'. 달이 다르면 끝도 달을 적는다 */
const spanKo = (c) => `${mdKo(c.periodStart)}부터 ${c.periodStart.slice(0, 7) === c.periodEnd.slice(0, 7) ? `${Number(c.periodEnd.slice(8))}일` : mdKo(c.periodEnd)}까지`;
const until = (c) => `${c.periodEnd}T15:00:00Z`;

/** 고정 자료의 {MOCK} 자리를 가짜 API 주소로 */
function withOrigin(value, origin) {
  return JSON.parse(JSON.stringify(value).replaceAll('{MOCK}', origin));
}

/** @param {string[]} keys */
const cards = (keys) => keys.map((k) => {
  const c = CARDS[k];
  if (!c) throw new Error(`고정 자료에 없는 카드: ${k}`);
  return c;
});

/** 홈 피드(openapi HomeFeed) */
export function homeFeed(origin, state = 'normal', now = new Date()) {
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
function kstDaysAgo(now, days) {
  return new Date(now.getTime() + KST - days * DAY).toISOString().slice(0, 10);
}

/** 장르별 랭킹 파일(openapi RankingFile). 받아야 할 판매일(10시 전에는 그제, 뒤에는 어제)에서 stale은 하루, old는 2일 밀린 파일(화면이 숨긴다) */
export function rankingFile(origin, state = 'normal', now = new Date()) {
  const expected = new Date(now.getTime() + KST).getUTCHours() < 10 ? 2 : 1;
  const lag = expected + (state === 'stale' ? 1 : state === 'old' ? 2 : 0);
  const ranked = (keys) => cards(keys).map((c, i) => ({ ...c, rank: i + 1 }));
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

const SELLER = { legalName: '(주)피켓공연', representative: '김피켓', address: '서울 어딘가 1', phone: '02-0000-0000', email: 'seller@peaket.example', businessRegNo: '000-00-00000', mailOrderReportNo: '2026-서울-0000' };
const PLACES = { '피켓 아레나': { placeId: 'a1d2c3b4-0000-4000-8000-000000000001', placeAddress: '서울 어딘가 1' }, '서울 소극장': { placeId: 'a1d2c3b4-0000-4000-8000-000000000002', placeAddress: '서울 어딘가 2' }, '피켓 아트홀': { placeId: 'a1d2c3b4-0000-4000-8000-000000000003', placeAddress: '서울 어딘가 3' } };
const QUEUE_ORDERS = ['HYBRID', 'PREQUEUE_SHUFFLE', 'FIFO'];
const LOBBY_MINUTES = 10;

/**
 * 카드 하나의 회차들(시작 순). 기간 첫날~끝날 하루 한 회차이고, 시작 시각은 마지막 회차(카드 saleEndsAt + 24시간)의 시각이다.
 * 첫 회차가 카드의 대표 회차(eventId)다. 다른 회차 ID는 대표 회차 ID의 끝 12자리 가운데 둘을 차례로 바꾼다.
 * 오픈 예정 카드는 모든 회차가 nextOpenAt에 연다(같은 공연의 회차끼리는 오픈 간격을 보지 않는다, ADR-0198 결정 2).
 */
function cardRounds(c) {
  const last = Date.parse(c.saleEndsAt) + DAY;
  const timeOfDay = (last + KST) % DAY;
  const first = Date.parse(`${c.periodStart}T00:00:00Z`) - KST + timeOfDay;
  const count = Math.min(Math.round((last - first) / DAY) + 1, 60);
  const open = c.nextOpenAt ? Date.parse(c.nextOpenAt) : Math.min(first - 30 * DAY, pastOpenLimit); // 판매 중·매진 카드: 첫 회차 30일 전, 늦어도 2026-11-01 20:00 KST(옮기기 전)
  return Array.from({ length: count }, (_, i) => {
    const startsAt = first + i * DAY;
    const eventId = i === 0 ? c.eventId : `${c.eventId.slice(0, -4)}${(0x60 + i).toString(16)}${c.eventId.slice(-2)}`;
    return { eventId, startsAt, openAt: open, saleEndsAt: startsAt - DAY };
  });
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * 공연 상세(openapi getEvent 200, EventPublicSummary + ADR-0200 칸). 고정 자료 카드의 모든 회차가 있고 그 밖은 없음(404).
 * 회차 목록은 판매 종료가 지난 회차를 빼되 이 회차는 늘 넣는다(ADR-0200 결정 1).
 */
export function eventDetail(origin, eventId, now = new Date(), openAtOverride = undefined) {
  for (const c of Object.values(CARDS)) {
    const rounds = cardRounds(c);
    const r = rounds.find((x) => x.eventId === eventId);
    if (!r) continue;
    // 상태 바꾸기 queueOpenIn: 이 회차의 오픈을 정한 시각으로 옮긴다(로비·오픈 전 화면을 보려고, ADR-0208)
    if (openAtOverride !== undefined) r.openAt = openAtOverride;
    const order = (c.badges ?? []).find((b) => QUEUE_ORDERS.includes(b)) ?? 'HYBRID';
    const place = PLACES[c.placeName] ?? { placeId: 'a1d2c3b4-0000-4000-8000-000000000009', placeAddress: '서울 어딘가' };
    const tierBase = c.minPrice ?? 0;
    return withOrigin(
      {
        eventId: r.eventId,
        productionId: c.productionId,
        title: c.title,
        startsAt: iso(r.startsAt),
        sellerName: SELLER.legalName,
        genre: c.genre,
        ageRating: '만 7세 이상',
        runningMinutes: 120,
        posterUrl: c.posterUrl,
        posterAlt: c.posterAlt,
        descriptionText: `${c.title} 공연 안내입니다.\n출연진과 관람 유의사항은 이 글에 함께 적습니다.`,
        detailImages: [{ url: c.posterUrl, alt: `${c.title} 상세 안내 이미지` }],
        artists: cardArtists(Object.keys(CARDS).find((k) => CARDS[k] === c)).map((a) => ({ artistId: a.artistId, name: a.name })),
        placeId: place.placeId,
        placeName: c.placeName,
        placeAddress: place.placeAddress,
        openAt: iso(r.openAt),
        lobbyOpensAt: order === 'FIFO' ? null : iso(r.openAt - LOBBY_MINUTES * 60_000),
        entryOpensAt: iso(r.startsAt - 60 * 60_000),
        endsAt: iso(r.startsAt + 2 * 60 * 60_000),
        saleEndsAt: iso(r.saleEndsAt),
        status: 'SCHEDULED',
        queueOrder: order,
        seatAssignment: (c.badges ?? []).includes('AUTO_SEAT') ? 'AUTO' : 'PICK',
        perPersonLimit: 4,
        reentryAllowed: false,
        badges: c.badges ?? [],
        rounds: rounds
          .filter((x) => x === r || x.saleEndsAt > now.getTime())
          .map((x) => ({ eventId: x.eventId, startsAt: iso(x.startsAt), openAt: iso(x.openAt), saleEndsAt: iso(x.saleEndsAt), status: 'SCHEDULED' })),
        priceTiers: [
          { tierId: 'tier-r', name: 'R석', price: tierBase + 44000 },
          { tierId: 'tier-s', name: 'S석', price: tierBase + 22000 },
          { tierId: 'tier-a', name: 'A석', price: tierBase },
        ],
        seller: SELLER,
      },
      origin,
    );
  }
  return undefined;
}

/** 고정 자료의 아티스트(검색·상세가 함께 쓴다). 다른 이름은 검색에만 쓴다(POL-045) */
export const ARTISTS = [
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000001', name: 'LUMEN', aliases: ['루멘'], cards: ['lumen', 'fanmeet'] },
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000002', name: '피켓밴드', aliases: [], cards: ['jazz', 'fest'] },
  { artistId: 'b1d2c3b4-0000-4000-8000-000000000003', name: '별빛 앙상블', aliases: [], cards: ['musical', 'orchestra'] },
];
const cardArtists = (key) => ARTISTS.filter((a) => a.cards.includes(key));

/** 한/영 키를 잘못 둔 입력 → 바꾼 값, 오타 → 비슷한 이름(고정 자료의 규칙. 실제 규칙은 docs/features/search.md §3.2·§5.5) */
const CONVERT = { fnaps: '루멘' };
const SIMILAR = { 루맨: '루멘' };
/** 인기순(최근 7일 판매 매수 순위 흉내) */
const POPULAR_ORDER = ['musical', 'fest', 'orchestra', 'play', 'lumen', 'jazz', 'fanmeet'];
const STATUS_RANK = { ON_SALE: 0, UPCOMING: 1, SOLD_OUT: 2, ENDED: 3 };
const SEARCH_PAGE = 20;

/** 정규화(docs/features/search.md §3.1의 줄인 꼴): NFKC·소문자·제로폭 지움·공백 정리 */
const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\u200b-\u200d\u2060\ufeff\u3164]/g, '').replace(/\s+/g, ' ').trim();

/** 일치 등급(작을수록 앞): 공연명 0, 아티스트 1, 공연장 2. 맞지 않으면 -1 */
function matchRank(key, c, q) {
  if (!q) return 0;
  if (norm(c.title).includes(q)) return 0;
  if (cardArtists(key).some((a) => [a.name, ...a.aliases].some((n) => norm(n).includes(q)))) return 1;
  if (norm(c.placeName).includes(q)) return 2;
  return -1;
}

/**
 * 검색 결과(openapi listSearchResults 200 SearchResultPage). 고정 자료 카드 7장에서 찾는다.
 * p: { q, genre(정본 이름), status, placeId, artistId, dateFrom, dateTo, includePast, noConvert, sort, page }
 */
export function searchResults(origin, p) {
  const q = norm(p.q);
  const entries = Object.entries(CARDS);
  const placeIdOf = (c) => PLACES[c.placeName]?.placeId;
  const placeIds = p.placeId ? p.placeId.split(',') : [];
  const filtersOn = Boolean(p.genre || p.status || p.placeId || p.artistId || p.dateFrom || p.dateTo || p.includePast);
  const inScope = ([k, c], withFilters) => {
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
  const run = (query, withFilters = true) => entries.filter((e) => matchRank(e[0], e[1], query) >= 0 && inScope(e, withFilters));
  let used = q;
  let found = run(q);
  let converted = null;
  if (q && found.length === 0 && !p.noConvert && /^[a-z]+$/.test(q) && CONVERT[q]) {
    const again = run(norm(CONVERT[q]));
    if (again.length > 0) {
      found = again;
      used = norm(CONVERT[q]);
      converted = { from: q, to: CONVERT[q] };
    }
  }
  const sort = p.sort ?? (q ? 'RELEVANCE' : 'OPEN_SOON');
  const byId = (a, b) => a[1].productionId.localeCompare(b[1].productionId);
  const time = (iso) => (iso ? Date.parse(iso) : Number.POSITIVE_INFINITY);
  const sorted = [...found].sort((a, b) => {
    if (sort === 'RELEVANCE') return matchRank(a[0], a[1], used) - matchRank(b[0], b[1], used) || STATUS_RANK[a[1].saleStatus] - STATUS_RANK[b[1].saleStatus] || byId(a, b);
    if (sort === 'POPULAR') return POPULAR_ORDER.indexOf(a[0]) - POPULAR_ORDER.indexOf(b[0]) || byId(a, b);
    return time(a[1].nextOpenAt) - time(b[1].nextOpenAt) || Date.parse(a[1].saleEndsAt) - Date.parse(b[1].saleEndsAt) || byId(a, b);
  });
  const total = sorted.length;
  const totalPages = Math.ceil(total / SEARCH_PAGE);
  const page = Math.max(1, Number(p.page) || 1);
  const items = sorted.slice((page - 1) * SEARCH_PAGE, page * SEARCH_PAGE).map(([, c]) => c);
  let related = null;
  if (total === 0) {
    related = { basis: { kind: 'UPCOMING_POPULAR', id: null, name: null }, items: entries.filter(([, c]) => c.saleStatus === 'UPCOMING').slice(0, 6).map(([, c]) => c) };
  } else if (used) {
    // 맨 위 결과가 아티스트로 맞았고, 필터로 빠진 그 아티스트의 공연이 있으면(docs/features/search.md §6)
    const [topKey, top] = sorted[0];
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
  const m = new Map();
  for (let c = 0x3131; c <= 0x318e; c += 1) {
    const ch = String.fromCharCode(c);
    const n = ch.normalize('NFKC');
    if (n !== ch && n.length === 1 && !m.has(n)) m.set(n, ch);
  }
  return m;
})();
/** NFKC가 바꾼 조합용 자모를 호환 자모로 되돌린다(search.md §3.1) */
const compatJamo = (s) => [...s].map((ch) => COMPAT.get(ch) ?? ch).join('');
const normSuggest = (s) => compatJamo(String(s ?? '').normalize('NFKC').replace(/[\u115f\u1160]/g, '')).toLowerCase().replace(/[\u200b-\u200d\u2060\ufeff\u3164]/g, '').replace(/\s+/g, ' ').trim();
const choOf = (s) => [...s].map((ch) => (ch >= '가' && ch <= '힣' ? CHO[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)] : ch)).join('');
const isChosung = (q) => /^[\u3131-\u314e\s]+$/.test(q);
/** 자동완성 요청 최소 길이: 한글 음절이 있으면 1자, 아니면 2자 [가정](계약 q 설명) */
export const suggestQueryOk = (q) => Boolean(q) && (/[가-힣]/.test(q) || [...q].length >= 2);

/** 이름에서 q가 맞는 위치(UTF-16). 초성 입력이면 이름의 초성에서 찾는다 */
function findIn(label, q) {
  const hay = isChosung(q) ? choOf(label.toLowerCase()) : label.toLowerCase();
  const at = hay.indexOf(q);
  return at >= 0 ? { start: at, length: q.length } : null;
}

/**
 * 자동완성(openapi getSearchSuggestions 200 SuggestResult). 고정 자료의 공연·아티스트·공연장에서 고른다.
 * 종류별 몫 공연 5·아티스트 2·공연장 1 [가정], 빈 몫은 다른 종류로 채워 8개까지. 다른 이름으로 맞으면 원래 이름의 대응 부분(아티스트 이름)을 굵게 한다.
 * 로마자만인 입력이 0건이면 한/영 변환 값으로 다시 찾는다(search.md §3.2 ④, 고정 자료의 규칙).
 */
export function suggestions(origin, rawQ) {
  const q = normSuggest(rawQ);
  const find = (query) => {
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
  const total = (f) => f.productions.length + f.artists.length + f.places.length;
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

/** 처음 찜한 공연(가짜 API를 띄울 때) */
export const INITIAL_WISHES = ['musical', 'lumen', 'orchestra'].map((k) => CARDS[k].productionId);

/** 찜 목록(openapi listWishes 200). productionIds를 주면 그 가운데 찜한 것만(최대 50개, HOT-311) */
export function wishPage(origin, wished = new Set(INITIAL_WISHES), productionIds = undefined) {
  const all = Object.values(CARDS).filter((c) => wished.has(c.productionId));
  const items = productionIds ? all.filter((c) => productionIds.includes(c.productionId)) : all;
  return withOrigin({ items, nextCursor: null }, origin);
}

/** 후기 요약(openapi getEventReviewSummary 200, 공연의 모든 회차 후기를 모은 값). 고정 자료 카드의 회차만, 오케스트라는 후기 없음 */
export function reviewSummary(eventId) {
  const card = Object.values(CARDS).find((c) => eventDetail('', eventId, new Date(0))?.productionId === c.productionId);
  if (!card) return undefined;
  if (card.title === '겨울 오케스트라') return { averageRating: null, count: 0, recent: [] };
  const recent = [
    { reviewId: 'c1d2c3b4-0000-4000-8000-000000000001', eventId, authorDisplay: '김**', attendedStartsAt: '2026-10-25T09:00:00Z', rating: 4, body: '무대 연출과 음향이 좋았습니다. 입장 줄이 길었지만 안내가 잘 되어 있었습니다.', createdAt: '2026-10-25T13:00:00Z', edited: false, mine: false, reportedByMe: false, images: [], status: 'VISIBLE' },
    { reviewId: 'c1d2c3b4-0000-4000-8000-000000000002', eventId, authorDisplay: '이**', attendedStartsAt: '2026-10-25T09:00:00Z', rating: 5, body: '좌석에서 무대가 잘 보였습니다.', createdAt: '2026-10-25T14:00:00Z', edited: false, mine: false, reportedByMe: false, images: [], status: 'VISIBLE' },
  ];
  return { averageRating: 4.6, count: 128, recent };
}

/** 알림 신청 상태(openapi listSubscriptions 200) */
export function subscriptionPage(eventIds, alerts, cancels = new Set()) {
  return { items: eventIds.map((eventId) => subscriptionState(eventId, alerts, cancels)), nextCursor: null };
}

function subscriptionState(eventId, alerts, cancels) {
  const c = cancels.has(eventId);
  return { eventId, open: alerts.has(eventId), cancellation: c, nightPush: false, cancellationStatus: c ? 'ACTIVE' : null, endReason: null, sentCount: 0 };
}

/** 내 예매 제한(openapi getMyBookingRestriction 200, ADR-0213). 시각은 지금 기준 */
export function bookingRestriction(kind, nowMs) {
  if (kind === 'none' || !kind) return { status: 'NONE' };
  const at = (days) => new Date(nowMs + days * 86_400_000).toISOString();
  return {
    status: 'ACTIVE',
    restrictionId: kind === 'fraud' ? 'rst-mock-fraud' : 'rst-mock-0001',
    reasonCode: kind === 'fraud' ? 'FRAUD' : 'LIMIT_EVASION',
    startsAt: at(-1),
    endsAt: kind === 'overdue' ? at(30) : null,
    appealDueAt: kind === 'overdue' ? at(-0.5) : at(2),
  };
}

/**
 * 좌석맵 자리 파일(openapi getEventSeatmapLayout 200, ADR-0216 결정 7). 대기실의 좌석 자원 미리 받기를 보려는 작은 판(구역 하나, 8석)이다.
 * 실제 좌석맵(파트너가 게시한 배치)은 좌석 화면을 잇는 HOT-350이 낸다
 */
export function seatmapLayout() {
  const xs = [350, 450, 550, 650];
  return {
    format: 'peaket.seatmap.columns.v1',
    layoutVersion: 1,
    canvas: { minX: 0, minY: 0, width: 1000, height: 800 },
    stage: [{ kind: 'RECT', points: [[300, 50], [700, 50], [700, 150], [300, 150]], name: '무대' }],
    tiers: ['tier-r', 'tier-s'],
    seatCount: 8,
    sections: [
      {
        sectionId: 'A',
        name: 'A구역',
        shape: { kind: 'RECT', points: [[300, 300], [700, 300], [700, 600], [300, 600]] },
        label: { x: 500, y: 280 },
        seatIndexRange: { from: 0, to: 7 },
        seats: {
          seatId: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `A-${n <= 4 ? 1 : 2}-${((n - 1) % 4) + 1}`),
          row: ['1', '1', '1', '1', '2', '2', '2', '2'],
          number: ['1', '2', '3', '4', '1', '2', '3', '4'],
          x: [...xs, ...xs],
          y: [400, 400, 400, 400, 500, 500, 500, 500],
          tier: [0, 0, 0, 0, 1, 1, 1, 1],
          flags: [0, 0, 0, 1, 0, 0, 0, 0],
        },
      },
    ],
  };
}

/** 자리 그림: 너비에 따라 비율과 색을 정한다. 주소의 이름은 받지 않는다(CodeQL js/reflected-xss) */
export function placeholderSvg(width) {
  const w = Math.max(1, Math.min(1280, Math.round(Number(width) || 0)));
  const banner = w >= 1000;
  const h = banner ? Math.round((w * 400) / 1240) : Math.round((w * 4) / 3);
  const hue = (w * 7) % 360;
  const label = 'PEAKET';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 60% 38%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 65% 22%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="${banner ? '50%' : '42%'}" fill="#fff" font-family="sans-serif" font-size="${Math.round(w / (banner ? 14 : 7))}" font-weight="700" text-anchor="middle">${label}</text></svg>`;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;

/** 팬 계정 요약(FanAccountSummary). 이름은 d5 §10.3 표본 '지민' */
export function fanSummary(fan, nickname = '지민', verificationExpiresAt = null) {
  // 가입 마무리 전에 본인확인을 먼저 한다(ADR-0631)
  if (fan === 'pending') return { nickname: null, signupCompleted: false, verified: verificationExpiresAt !== null, verificationExpiresAt };
  return { nickname, signupCompleted: true, verified: fan === 'member', verificationExpiresAt: fan === 'member' ? verificationExpiresAt : null };
}

// 가입 마무리(ADR-0203): 닉네임 규칙 결정 2와 같다(화면 apps/web signup.ts nicknameProblem). 쓰는 닉네임은 고정 셋
const nickKey = (v) => v.normalize('NFC').trim().normalize('NFKC').toLowerCase();
const TAKEN_NICKNAMES = new Set(['지민', '피켓', 'peaket'].map(nickKey));
function nicknameInvalid(raw) {
  const v = typeof raw === 'string' ? raw.normalize('NFC').trim() : '';
  if (v.length === 0 || v.length > 64) return true;
  if (!/^[\p{L}\p{M}\p{N}_.\-]+(?: [\p{L}\p{M}\p{N}_.\-]+)*$/u.test(v)) return true;
  if (/\u20E3|\p{Default_Ignorable_Code_Point}|\p{Extended_Pictographic}/u.test(v)) return true;
  const gs = [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(v)].map((x) => x.segment);
  if (gs.some((g) => (g.match(/\p{M}/gu)?.length ?? 0) > 3)) return true;
  return gs.length < 2 || gs.length > 12;
}
const PHONE = /^(010[0-9]{8}|01[16789][0-9]{7,8})$/;
/** 데모 계정에 등록한 휴대폰 번호(주문 연락처, ADR-0503). /__mock/state?phone=none이면 없음 */
export const DEMO_ACCOUNT_PHONE = '01012341234';
/** 기관 번호 → 계정 연락처 꼴(숫자만, 국내 휴대폰). identity-svc contactPhoneOf와 같다 */
export function contactPhoneOf(raw) {
  if (typeof raw !== 'string') return undefined;
  let d = raw.replace(/[^0-9+]/g, '');
  if (d.startsWith('+82')) d = `0${d.slice(3).replace(/^0/, '')}`;
  else if (d.startsWith('0082')) d = `0${d.slice(4).replace(/^0/, '')}`;
  d = d.replace(/[^0-9]/g, '');
  return PHONE.test(d) ? d : undefined;
}

// 휴대폰 본인확인(openapi /v1/identity/verifications*, docs/features/identity.md §5 '모의 기관과 기관 창 흐름').
// 기관 창은 정본의 모의 기관(services/identity-svc/scripts/mock-idv.mjs)이 그린다. 가짜 API는 그 결과 값을 identity-svc와 같은 규칙으로 읽는다:
// 시험 어댑터(openTestAgencyResult·TestVerificationProvider: 꼴·서명·건 ID·만든 지 10분·이름표), 유스케이스(confirm-verification.ts: 정리 중
// 계정, 기록 없는 REVERIFY, 만 나이 ageOnKst, 본인확인한 계정은 같은 사람만), 조회 기간(처리 중 10분, 확정 뒤 1일).
// 가짜 API만의 흉내: 다른 계정의 본인(409)은 이름표 'duplicate'다. 이 계정의 기록 이름표는 fan=member면 'tester-1'이다
const IDV_LABEL = 'peaket-test-idv-result:v1:';
const IDV_DEV_SECRET = 'peaket-test-verification-secret-v1';
const IDV_TTL_MS = 10 * 60_000;
/** 확정한 건의 결과를 다시 주는 기간(identity-svc RESULT_TTL_MS) */
const IDV_RESULT_TTL_MS = 24 * 3_600_000;
const IDV_FUTURE_SKEW_MS = 60_000;
const IDV_B64U = /^[A-Za-z0-9_-]+$/;
const IDV_MAC = /^[A-Za-z0-9_-]{43}$/;
const IDV_BIRTH = /^(\d{4})-(\d{2})-(\d{2})$/;
const IDV_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDV_OUTCOMES = ['VERIFIED', 'CANCELLED', 'FAILED', 'DOWN'];
/** fan=member 계정의 본인확인 기록 이름표(같은 이름표 = 같은 사람) */
const MEMBER_PERSON = 'tester-1';
/** openapi createIdentityVerification의 next 규칙(docs/frontend.md §5.14.3 safeNext와 같다) */
const NEXT_RULE = /^(?!.*%(?:2[fF]%2[fF]|5[cC]))\/(?!\/)[^\\\u0000-\u001f\u007f]*$/;
const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

/** 모의 기관과 같은 비밀(PEAKET_TEST_VERIFICATION_SECRET, base64). 없으면 개발용 값 */
export function idvSecretFromEnv(raw = process.env.PEAKET_TEST_VERIFICATION_SECRET) {
  return raw ? Buffer.from(raw, 'base64') : Buffer.from(IDV_DEV_SECRET);
}

/**
 * 기관이 돌려준 값(verificationId·result·mac)을 시험 어댑터와 같은 규칙으로 읽는다. 어긋나면 FAILED
 * @param {Record<string, string>} f @param {string} id @param {number} now @param {Uint8Array} secret
 * @returns {{ outcome: 'VERIFIED' | 'CANCELLED' | 'FAILED' | 'DOWN', person?: string, birth?: string }}
 */
export function readAgencyResult(f, id, now, secret) {
  const failed = { outcome: 'FAILED' };
  const result = f?.result;
  const mac = f?.mac;
  if (f?.verificationId !== id || typeof result !== 'string' || result.length > 2048 || !IDV_B64U.test(result) || typeof mac !== 'string' || !IDV_MAC.test(mac)) return failed;
  const want = createHmac('sha256', secret).update(IDV_LABEL + result).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return failed;
  let b;
  try {
    b = JSON.parse(Buffer.from(result, 'base64url').toString('utf8'));
  } catch {
    return failed;
  }
  if (typeof b !== 'object' || b === null || b.v !== 1 || !isText(b.tx, 64) || !IDV_OUTCOMES.includes(b.outcome)) return failed;
  if (typeof b.iat !== 'number' || !Number.isFinite(b.iat)) return failed;
  if ((b.person !== undefined && typeof b.person !== 'string') || (b.birth !== undefined && !(typeof b.birth === 'string' && IDV_BIRTH.test(b.birth))) || (b.phone !== undefined && !isText(b.phone, 32))) return failed;
  if (b.tx !== id) return failed;
  const age = now - b.iat;
  if (age > IDV_TTL_MS || age < -IDV_FUTURE_SKEW_MS) return failed;
  if (b.outcome !== 'VERIFIED') return { outcome: b.outcome };
  if (!isText(b.person, 64)) return failed;
  return { outcome: 'VERIFIED', person: b.person, ...(b.birth === undefined ? {} : { birth: b.birth }), ...(b.phone === undefined ? {} : { phone: b.phone }) };
}

/** 생년월일로 now의 한국 날짜 기준 만 나이. 있을 수 없는 날(달력에 없는 날, 1900년 전, 오늘 뒤)이면 null(identity-svc ageOnKst와 같다) */
export function ageOnKst(birth, now) {
  const m = birth === undefined ? null : IDV_BIRTH.exec(birth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1900) return null;
  const today = new Date(now + KST);
  const [ty, tm, td] = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()];
  if (y > ty || (y === ty && (mo > tm || (mo === tm && d > td)))) return null;
  return ty - y - (tm < mo || (tm === mo && td < d) ? 1 : 0);
}

/** 서식 있는 공연 설명(/__mock/state?detail=rich, HOT-185 화면 확인) */
const RICH_DESCRIPTION = {
  v: 1,
  blocks: [
    { t: 'h', level: 2, c: [{ t: 'text', v: '공연 소개' }] },
    { t: 'p', c: [{ t: 'text', v: '서식이 있는 ' }, { t: 'text', v: '공연 설명', b: true }, { t: 'text', v: '입니다.' }, { t: 'br' }, { t: 'text', v: '<b>태그</b>는 글자로 보입니다.' }] },
    { t: 'h', level: 3, c: [{ t: 'text', v: '관람 안내' }] },
    { t: 'ul', items: [[{ t: 'text', v: '공연 시간 약 120분' }], [{ t: 'text', v: '인터미션 없음' }]] },
    { t: 'ol', items: [[{ t: 'text', v: '입장' }], [{ t: 'text', v: '착석' }]] },
  ],
};

/** JSON 본문(64KB까지). 깨졌으면 undefined */
function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 65_536) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(undefined);
      }
    });
    req.on('error', () => resolve(undefined));
  });
}

/**
 * 계정 상태(가입 단계·본인확인·번호)를 로그인한 계정마다 따로 둔다. 새 계정은 본인확인도 하지 않은 가입 완료 화면 전(pending)에서 시작한다(ADR-0631).
 * 화면이 보낸 요청(Origin 머리가 있다)만 계정을 바꾼다: 앱 서버와 그림 요청에는 쿠키가 없어 비로그인으로 읽히면 안 된다.
 */
function followLoginCookie(state) {
  const NEW_ACCOUNT = { fan: 'pending', verifiedUntil: null, accountPhone: null, person: null };
  const GUEST = { ...NEW_ACCOUNT, fan: 'guest' };
  const accounts = new Map();
  let account;
  const current = () => (account ? (accounts.get(account) ?? NEW_ACCOUNT) : GUEST);
  for (const key of Object.keys(NEW_ACCOUNT)) {
    Object.defineProperty(state, key, { enumerable: true, get: () => current()[key], set: (v) => void (account && accounts.set(account, { ...current(), [key]: v })) });
  }
  return (req) => {
    if (!req.headers.origin) return;
    const token = /(?:^|; )__Secure-peaket_at=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    try {
      account = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub : undefined;
    } catch {
      account = undefined;
    }
  };
}

export async function startMockApi({
  port = 4010,
  webOrigin = process.env.PEAKET_WEB_ORIGIN || 'http://localhost:3000',
  queueRoomOrigin = process.env.PEAKET_QUEUE_ROOM_ORIGIN || 'http://localhost:3004',
  partnerOrigin = process.env.PEAKET_PARTNER_ORIGIN || 'http://localhost:3001',
  idvUrl = process.env.PEAKET_TEST_VERIFICATION_URL || 'http://127.0.0.1:4020/verify',
  idvSecret = idvSecretFromEnv(),
  now = Date.now,
  catalog = process.env.PEAKET_MOCK_CATALOG,
  /** 'cookie'면 웹이 준 로그인 쿠키로 계정을 가른다(로그인부터 해 보는 시연, scripts/demo.mjs). 기본은 state.fan 하나다 */
  login = 'state',
} = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const state = { pay: 'normal', ticketEvent: '', accept: 'normal', order: 'normal', hold: 'normal', holdAction: 'normal', payments: 'normal', seatSnapshot: 'normal', home: 'normal', ranking: 'normal', fan: 'member', detail: 'normal', detailSale: 'none', eligibility: 'eligible', verify: 'popup', phone: 'set', accountPhone: DEMO_ACCOUNT_PHONE, restriction: 'none', subscribe: 'normal', deviceKey: 'normal', person: MEMBER_PERSON, verifiedUntil: null, ...QUEUE_DEFAULTS };
  const follow = login === 'cookie' ? followLoginCookie(state) : () => undefined;
  /** detailSale=presale-now를 정한 순간 + 1시간(지금이 든 PRESALE 조각의 끝). 고정해 공연 상세와 판매 자격이 같은 조각을 준다 */
  let presaleNowEndsAt = 0;
  /** 공연 상세의 판매 단계(openapi SalePhase[]). 없음이면 undefined */
  const salePhasesOf = (d) => {
    if (state.detailSale !== 'presale-before' && state.detailSale !== 'presale-now') return undefined;
    const openAt = Date.parse(d.openAt);
    const end = state.detailSale === 'presale-now' ? presaleNowEndsAt : openAt + HOUR_MS;
    const start = state.detailSale === 'presale-now' ? Math.min(openAt, end - HOUR_MS) : openAt;
    return [
      { kind: 'PRESALE', startsAt: iso(start), endsAt: iso(end), limitPerPerson: 2 },
      { kind: 'GENERAL', startsAt: iso(end), endsAt: d.saleEndsAt, limitPerPerson: 4 },
    ];
  };
  /** 팬별 판매 자격(openapi FanSaleEligibility). 판매 단계가 없으면 판매 기간 전체 GENERAL 하나 */
  const fanEligibility = (d) => {
    const eligible = state.eligibility === 'eligible';
    const phases = salePhasesOf(d) ?? d.salePhases ?? [{ kind: 'GENERAL', startsAt: d.openAt, endsAt: d.saleEndsAt, limitPerPerson: 4 }];
    return {
      eventId: d.eventId,
      phases: phases.map((x) => ({ ...x, eligible: x.kind === 'GENERAL' || eligible })),
      lists: eligible ? [{ name: '팬클럽 선예매', destroyAt: iso(Date.parse(d.saleEndsAt) + DAY) }] : [],
    };
  };
  /** queueOpenIn을 정한 순간에 고정한 오픈 시각(밀리초). 없으면 고정 자료 일정 */
  let openAtOverride;
  /** 회차의 공연 상세. 시연 목록이면 그 공연에서 찾는다 */
  const detailOf = (eventId) => {
    if (!ID.test(eventId)) return undefined;
    return demo ? demo.eventDetail(eventId, openAtOverride) : eventDetail(origin, eventId, new Date(now()), openAtOverride);
  };
  const scheduleOf = (eventId) => {
    const d = detailOf(eventId);
    return d ? { openAtMs: Date.parse(d.openAt), lobbyOpensAtMs: d.lobbyOpensAt ? Date.parse(d.lobbyOpensAt) : null } : null;
  };
  const alerts = new Set();
  /** 취소표 알림 신청(회차 ID) */
  const cancels = new Set();
  const wished = new Set(INITIAL_WISHES);
  // 시연 목록은 켤 때만 불러온다(기본 모드가 시연 자료와 그 의존에 기대지 않게)
  const demo = catalog === 'demo' ? (await import('./mock-api/demo.mjs')).createDemo({ now, state, seller: SELLER, webOrigin, readJson, wished, alerts, cancels, subscriptionState, purchased: () => purchase.acceptedOrders() }) : null;
  const queue = createQueueMock({ now, state, schedule: scheduleOf });
  const demoQueueOf = demo?.queueFor(createQueueMock, scheduleOf);
  const purchase = createPurchaseMock({ now, state, ...demo?.purchaseOptions });
  const tickets = createTicketsMock({ isSignedIn: () => state.fan !== 'guest', deviceKeyMode: () => state.deviceKey });
  /** MSW로 옮긴 기능(ADR-0632). 기능을 옮길 때마다 여기에 더하고 아래의 옛 갈래를 지운다 */
  const mswHandlers = [...tickets.handlers];
  /** 본인확인 건(건 ID → 목적·돌아갈 주소·상태) */
  const attempts = new Map();
  /** 본인확인의 유효기간(ADR-0631): verification=valid|soon|expired|unknown(기록은 있는데 번호를 확인한 적이 없음)으로 바꾼다 */
  const setVerification = (kind) => {
    state.verifiedUntil = kind === 'unknown' ? null : now() + { valid: 200, soon: 10, expired: -1 }[kind] * 24 * HOUR_MS;
  };
  const summary = () => fanSummary(state.fan, state.nickname, state.verifiedUntil === null ? null : new Date(state.verifiedUntil).toISOString());
  setVerification('valid');
  /** 결과 확정(identity-svc confirm-verification.ts의 차례): 정리 중 → 기관 값 → 기록 없는 REVERIFY → 만 나이 → 다른 계정 → 같은 사람 */
  const settle = (a, f, id, t) => {
    if (state.fan === 'closing') return 'UNDER_14';
    const r = readAgencyResult(f, id, t, idvSecret);
    if (r.outcome === 'DOWN') return 'PROVIDER_DOWN';
    if (r.outcome !== 'VERIFIED') return r.outcome;
    const verified = state.fan === 'member' || (state.fan === 'pending' && state.verifiedUntil !== null);
    if (a.purpose === 'REVERIFY' && !verified) return 'FAILED';
    const age = ageOnKst(r.birth, t);
    if (age === null) return 'FAILED';
    if (age < 14) {
      // 이미 본인확인한 계정의 기록은 만 14세 이상이었던 사람이라, 지금 미만이면 다른 사람이다(정리하지 않는다)
      if (verified) return 'FAILED';
      state.fan = 'closing';
      return 'UNDER_14';
    }
    // 가입·재확인·번호 바꾸기(CONTACT): 기관 번호를 계정 연락처로 남기고 유효기간을 그때부터 1년으로 한다. 번호가 없거나 꼴이 다르면 FAILED(ADR-0503·0631)
    const contact = a.purpose === 'CONTACT' ? contactPhoneOf(r.phone) : undefined;
    if (a.purpose === 'CONTACT' && contact === undefined) return 'FAILED';
    if (r.person === 'duplicate') return 'DUPLICATE_ACCOUNT';
    if (verified) {
      if (r.person !== state.person) return 'FAILED';
      if (contact) Object.assign(state, { accountPhone: contact, verifiedUntil: t + 365 * 24 * HOUR_MS });
      return 'VERIFIED';
    }
    if (state.fan === 'unverified') state.fan = 'member';
    state.person = r.person;
    if (contact) Object.assign(state, { accountPhone: contact, verifiedUntil: t + 365 * 24 * HOUR_MS });
    return 'VERIFIED';
  };
  const partner = createPartnerMock();
  /** 좌석 델타 WebSocket 대역(BAT-182). 같은 바이트·하위 프로토콜·닫힘 코드를 지킨다 */
  const seatStream = createSeatStreamMock({ now });
  /** 검사 기록(가장 최근 REQUEST_LOG_MAX건) */
  const requestLog = [];
  const server = createServer(async (req, res) => {
    const host = (req.headers.host ?? '').split(':')[0];
    if (host !== '127.0.0.1' && host !== 'localhost') {
      res.writeHead(421).end();
      return;
    }
    const url = new URL(req.url ?? '/', origin);
    follow(req);
    // 검사 기록(ADR-0217): 브라우저 검사가 CORS 사전 요청(OPTIONS)·요청 간격·끊긴 시각을 서버에서 센다(Playwright는 가로챈 경로의 사전 요청에 스스로 답한다).
    // 시각은 벽시계(브라우저와 같은 시계)다. 검사 경로(/__mock/)는 남기지 않는다
    if (!url.pathname.startsWith('/__mock/')) {
      const entry = { m: req.method ?? 'GET', path: url.pathname, origin: req.headers.origin ?? null, at: Date.now() };
      requestLog.push(entry);
      if (requestLog.length > REQUEST_LOG_MAX) requestLog.splice(0, requestLog.length - REQUEST_LOG_MAX);
      res.on('close', () => {
        if (!res.writableEnded) entry.abortedAt = Date.now();
      });
    }
    if (url.pathname === '/__mock/requests' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ items: requestLog }));
      return;
    }
    // Date는 캐시하지 않는 api 응답처럼 공개한다(화면 시계 보정 표본, docs/frontend.md §3.3)
    // 소비자 웹과 대기실(개발에서는 다른 포트) 두 출처에만 자격 증명 포함 CORS를 연다. 응답에는 요청 헤더가 아니라 허용 목록의 상수를 쓴다(CodeQL js/reflected-xss)
    const allowedOrigin = [webOrigin, queueRoomOrigin, partnerOrigin].find((o) => o === req.headers.origin);
    const cors = allowedOrigin ? { 'access-control-allow-origin': allowedOrigin, 'access-control-allow-credentials': 'true', 'access-control-expose-headers': 'Date, Retry-After, ETag', vary: 'Origin' } : {};
    // 응답 형식은 코드에서 못 박는다(반사 XSS, CodeQL js/reflected-xss, 계획 CIFIX-ql-2026-12-08 3절 B).
    // 함수마다 상수 content-type과 nosniff를 res.end 바로 앞 한 줄기(분기 없음)에 두어 그 정의가 싱크를 지배하게 한다.
    // content-type은 매개변수·조건부 펼침으로 넣지 않는다. extra는 그 밖의 머리만 받는다
    const headOf = (extra) => {
      if (Object.keys(extra).some((k) => /^(content-type|x-content-type-options)$/i.test(k))) throw new Error('가짜 API 응답 함수의 extra에는 content-type을 넣지 않는다');
      return { ...cors, 'cache-control': 'no-store', ...extra };
    };
    /** JSON 본문(application/json). 요청 값이 실릴 수 있어 본문의 < > &를 \u003c 꼴로 바꾼다 */
    const sendJson = (status, body, extra = {}) => {
      const head = headOf(extra);
      const payload = jsonBytes(body);
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('x-content-type-options', 'nosniff');
      res.writeHead(status, head);
      res.end(payload);
    };
    /** 문제 본문(application/problem+json, RFC 9457) */
    const sendProblem = (status, body, extra = {}) => {
      const head = headOf(extra);
      const payload = jsonBytes(body);
      res.setHeader('content-type', 'application/problem+json');
      res.setHeader('x-content-type-options', 'nosniff');
      res.writeHead(status, head);
      res.end(payload);
    };
    /** 본문 없는 응답(204 등) */
    const sendEmpty = (status, extra = {}) => {
      const head = headOf(extra);
      res.setHeader('x-content-type-options', 'nosniff');
      res.writeHead(status, head);
      res.end();
    };
    /** 자리표시 그림(SVG). 본문은 서버가 숫자 폭으로만 만든다 */
    const sendSvg = (status, svg, extra = {}) => {
      const head = headOf(extra);
      const payload = Buffer.from(String(svg), 'utf8');
      res.setHeader('content-type', 'image/svg+xml');
      res.setHeader('x-content-type-options', 'nosniff');
      res.writeHead(status, head);
      res.end(payload);
    };
    /** 시연 목록의 그림(파일·올린 후기 사진). 형식은 파일 앞부분으로 정한 셋뿐이다 */
    const sendImage = ({ kind, bytes }) => {
      const head = headOf({ 'cache-control': 'public, max-age=60' });
      res.setHeader('content-type', kind === 'png' ? 'image/png' : kind === 'jpeg' ? 'image/jpeg' : 'image/webp');
      res.setHeader('x-content-type-options', 'nosniff');
      res.writeHead(200, head);
      res.end(bytes);
    };
    /** 하위 모듈(partner·queue·purchase·tickets)도 받는 답하기 함수. type은 JSON 두 상수만 받고 그 밖이면 코드 실수로 던진다 */
    const send = (status, body, type = JSON_TYPE, extra = {}) => {
      if (body === undefined) return sendEmpty(status, extra);
      if (type === PROBLEM_TYPE) return sendProblem(status, body, extra);
      if (type === JSON_TYPE || type === undefined) return sendJson(status, body, extra);
      throw new Error(`가짜 API send는 JSON 본문만 보낸다(받은 형식 ${String(type)})`);
    };
    if (req.method === 'OPTIONS') {
      sendEmpty(204, {
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
        // 요청 머리를 그대로 허용하지 않고 게이트웨이 정책의 목록만 낸다(웨이브 끝 리뷰 W7-WIR-06)
        'access-control-allow-headers': MOCK_ALLOW_HEADERS,
        'access-control-max-age': '60',
      });
      return;
    }
    const p = url.pathname;
    const unauthorized = () => send(401, { type: 'about:blank', title: 'Unauthorized', status: 401 }, 'application/problem+json');
    if (p === '/__mock/state' && req.method === 'GET') {
      for (const k of /** @type {const} */ (['home', 'ranking', 'fan', 'fanEnded', 'detail', 'detailSale', 'eligibility', 'verify', 'phone', 'restriction', 'subscribe', 'seatSnapshot', 'hold', 'holdAction', 'payments', 'order', 'accept', 'pay', 'ticketEvent', 'partner', 'partnerImage', 'deviceKey', ...Object.keys(QUEUE_DEFAULTS)])) {
        const v = url.searchParams.get(k);
        if (v !== null && (v !== '' || k === 'fanEnded' || k === 'queueBanner' || k === 'queueSeats' || k === 'queueOpenIn' || k === 'queueSoldOutTiers' || k === 'queueStateRetryAfter')) state[k] = v;
      }
      if (url.searchParams.has('queueOpenIn')) {
        const sec = Number(state.queueOpenIn);
        openAtOverride = state.queueOpenIn !== '' && Number.isFinite(sec) ? now() + sec * 1000 : undefined;
      }
      if (url.searchParams.get('detailSale') === 'presale-now') presaleNowEndsAt = now() + HOUR_MS;
      if (url.searchParams.get('phone')) state.accountPhone = state.phone === 'none' ? null : DEMO_ACCOUNT_PHONE;
      if (url.searchParams.get('queueReset')) queue.reset();
      if (url.searchParams.get('logReset')) requestLog.length = 0;
      if (url.searchParams.get('deviceKeyReset')) tickets.forgetDeviceKeys();
      if (url.searchParams.get('fan')) {
        state.nickname = undefined;
        state.person = state.fan === 'member' ? MEMBER_PERSON : undefined;
        setVerification(state.fan === 'member' ? 'valid' : 'unknown');
      }
      if (['valid', 'soon', 'expired', 'unknown'].includes(url.searchParams.get('verification'))) setVerification(url.searchParams.get('verification'));
      send(200, state);
      return;
    }
    if (p === '/__mock/partner-last' && req.method === 'GET') return send(200, partner.last());
    // 좌석 스트림 대역의 상태 바꾸기·기록(BAT-182). 검사 경로라 요청 기록에는 남기지 않는다
    if (p === '/__mock/seat-state' && req.method === 'GET') return send(200, seatStream.control(url.searchParams));
    if (p === '/__mock/seat-stream' && req.method === 'GET') return send(200, seatStream.log());
    if (partner.handle({ p, req, url, state, send, unauthorized, readJson })) return;
    if (demo?.handle(req, p, url, { send, unauthorized })) return;
    if (p === '/v1/home' && req.method === 'GET') return send(200, demo && state.home !== 'empty' ? demo.withMockOrigin(demo.homeFeed(), req) : homeFeed(origin, state.home));
    if (p === '/v1/home/rankings.json' && req.method === 'GET') {
      if (state.ranking === 'missing') return send(404, { type: 'about:blank', title: 'Not Found', status: 404 }, 'application/problem+json');
      const file = rankingFile(origin, state.ranking);
      return send(200, demo ? demo.withMockOrigin({ ...file, ...demo.rankings() }, req) : file);
    }
    // 좌석맵 파일(www 출처의 S3 정적 파일, docs/frontend.md §2.5): 고정 자료 회차의 판 1만, 바뀌지 않는다
    const layout = /^\/v1\/events\/([^/]+)\/seatmap-layouts\/(\d+)\.json$/.exec(p);
    if (layout && req.method === 'GET') {
      const known = detailOf(layout[1]) !== undefined;
      const v = Number(layout[2]);
      if (!known || (v !== 1 && !SEATMAP_VERSIONS.includes(v))) return send(404, { type: 'about:blank', title: 'Not Found', status: 404 }, 'application/problem+json');
      return send(200, v === 1 ? seatmapLayout() : seatmapLayoutV(v), 'application/json; charset=utf-8', { 'cache-control': 'public, max-age=31536000, immutable' });
    }
    // 좌석 스냅샷(docs/frontend.md §4.4.2, ADR-0224): 입장 토큰을 처음 쓰는 요청에 임시 공개키가 있어야 한다
    const seatSnap = /^\/v1\/events\/([^/]+)\/seatmap-snapshot$/.exec(p);
    if (seatSnap && req.method === 'GET') {
      const token = req.headers['x-admission-token'];
      const expired = () => send(401, { type: 'https://peaket.example/problems/admission-token-invalid', title: '입장 토큰이 유효하지 않습니다', status: 401 }, 'application/problem+json');
      if (!token) return expired();
      if (state.seatSnapshot === 'expired') return expired();
      if (state.seatSnapshot === 'cookie') return unauthorized();
      if (state.seatSnapshot === 'down') return send(503, { type: 'https://peaket.example/problems/seat-store-unavailable', title: '잠시 후 다시 시도해 주세요', status: 503 }, 'application/problem+json', { 'retry-after': '1' });
      if (!purchase.open(token, req.headers['x-client-ephemeral-key'])) return send(400, { type: 'about:blank', title: 'Bad Request', status: 400 }, 'application/problem+json');
      res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(seatSnapshot(state.seatSnapshot === 'newer' ? 3 : 2));
      return;
    }
    const ev = /^\/v1\/events\/([^/]+)$/.exec(p);
    if (ev && req.method === 'GET') {
      const found = detailOf(ev[1]);
      const d = demo ? demo.withMockOrigin(found, req) : found;
      if (d && state.detail === 'suspended') return send(410, { type: 'https://peaket.example/problems/event-suspended', title: '판매가 중지된 공연입니다', status: 410 }, 'application/problem+json');
      if (d && state.detail === 'rich') d.description = RICH_DESCRIPTION;
      const phases = d ? salePhasesOf(d) : undefined;
      if (d && phases) d.salePhases = phases;
      // 캐시 태그는 회차·공연 둘이고 소문자다(core-svc event-summary.controller.ts와 같다, ADR-0200 결정 5)
      const tags = d ? `event:${d.eventId.toLowerCase()},production:${d.productionId.toLowerCase()}` : '';
      return d ? send(200, d, undefined, { 'cache-control': 'public, max-age=300, stale-if-error=86400', 'x-peaket-cache-tag': tags }) : send(404, { type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다', status: 404 }, 'application/problem+json');
    }
    // 팬별 판매 자격(ADR-0261 결정 5·ADR-0272 결정 3): 없는 회차 404, 비로그인 401, down 503. 개인 값이라 저장하지 않는다
    const elig = /^\/v1\/events\/([^/]+)\/sale-eligibility$/.exec(p);
    if (elig && req.method === 'GET') {
      const d = detailOf(elig[1]);
      if (!d) return send(404, { type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다', status: 404 }, 'application/problem+json');
      if (state.fan === 'guest') return unauthorized();
      if (state.eligibility === 'down') return send(503, { type: 'https://peaket.example/problems/dependency-unavailable', title: '잠시 후 다시 시도해 주세요', status: 503 }, 'application/problem+json', { 'retry-after': '1' });
      return send(200, fanEligibility(d), 'application/json; charset=utf-8', { 'cache-control': 'private, no-store' });
    }
    if (p === '/v1/identity/me' && req.method === 'GET') {
      if (state.fan === 'guest') return unauthorized();
      return send(200, summary());
    }
    // 토큰 갱신(POST /v1/identity/access-tokens): 비로그인이면 401(갱신 거절 → 화면은 비로그인), 아니면 204. 없으면 404가 일시 장애로 읽혀
    // 화면이 비로그인 대신 '모름'으로 남는다(docs/frontend.md §4.1 '401', HOT-323)
    // fan=guest에 fanEnded=<팬 사유>를 더하면 401 본문에 끝난 까닭 ended를 싣는다(ADR-0235, 로그인 화면의 ?ended= 안내)
    if (p === '/v1/identity/access-tokens' && req.method === 'POST') {
      if (state.fan !== 'guest') return send(204, undefined);
      return state.fanEnded ? send(401, { type: 'https://peaket.example/problems/refresh-token-invalid', title: '다시 로그인해 주세요', status: 401, ended: state.fanEnded }, 'application/problem+json') : unauthorized();
    }
    const problem = (status, name, title, extra = {}, ext = {}) => send(status, { type: `https://peaket.example/problems/${name}`, title, status, ...ext }, 'application/problem+json', extra);
    const badRequest = () => send(400, { type: 'about:blank', title: 'Bad Request', status: 400 }, 'application/problem+json');
    if (p === '/v1/identity/nickname-checks' && req.method === 'POST') {
      void readJson(req).then((b) => {
        if (state.fan === 'guest') return unauthorized();
        if (!b || typeof b.nickname !== 'string') return badRequest();
        if (nicknameInvalid(b.nickname)) return send(200, { available: false, reason: 'invalid' });
        return send(200, TAKEN_NICKNAMES.has(nickKey(b.nickname)) ? { available: false, reason: 'taken' } : { available: true });
      });
      return;
    }
    if (p === '/v1/identity/signup-completions' && req.method === 'POST') {
      void readJson(req).then((b) => {
        if (state.fan === 'guest') return unauthorized();
        if (state.fan === 'closing') return problem(403, 'under-14', '만 14세 미만은 피켓을 이용할 수 없습니다');
        if (state.fan !== 'pending') return problem(409, 'signup-already-completed', '이미 가입을 마친 계정입니다');
        const c = b?.consents;
        const shapeOk =
          b?.ageOver14 === true &&
          c?.terms === true &&
          c?.privacy === true &&
          typeof c?.marketing === 'boolean' &&
          typeof b?.nickname === 'string';
        if (!shapeOk) return badRequest();
        if (nicknameInvalid(b.nickname)) return problem(400, 'nickname-invalid', '닉네임 꼴이 맞지 않습니다');
        if (TAKEN_NICKNAMES.has(nickKey(b.nickname))) return problem(409, 'nickname-taken', '이미 사용 중인 닉네임입니다');
        // 본인확인과 그때 확인한 번호가 있어야 마친다. 본문의 번호는 쓰지 않는다(ADR-0631)
        if (state.verifiedUntil === null || state.verifiedUntil <= now() || state.accountPhone === null) return problem(403, 'identity-verification-required', '휴대폰 본인확인을 먼저 해 주세요');
        state.fan = 'member';
        state.nickname = b.nickname.normalize('NFC').trim();
        return send(200, summary());
      });
      return;
    }
    if (p === '/v1/identity/signup-cancellations' && req.method === 'POST') {
      void readJson(req).then((b) => {
        if (state.fan === 'guest') return unauthorized();
        if (state.fan !== 'pending') return problem(409, 'signup-already-completed', '이미 가입을 마친 계정입니다');
        if (b?.reason !== 'UNDER_14') return badRequest();
        state.fan = 'guest';
        // 팬 쿠키 둘을 지운다(가짜 API는 쿠키를 주지 않지만 계약 모양대로 머리를 싣는다)
        res.setHeader('set-cookie', ['__Secure-peaket_at=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict', '__Secure-peaket_rt=; Path=/v1/identity/access-tokens; Max-Age=0; Secure; HttpOnly; SameSite=Strict']);
        return send(204, undefined);
      });
      return;
    }
    // 휴대폰 본인확인 시작·결과 확정·결과 조회(위 readAgencyResult). verify=popup|redirect는 기관 창 방식, down은 기관 장애(503).
    // fan=closing은 만 14세 미만 결과로 정리 중인 계정이다: 결과 대화상자를 보이도록 세션은 살아 있고, 시작·확정은 403 under-14다(identity §5)
    const underFourteen = () => problem(403, 'under-14', '만 14세 미만은 피켓을 이용할 수 없습니다');
    const providerDown = () => send(503, { type: 'https://peaket.example/problems/provider-down', title: '지금은 본인확인을 할 수 없습니다', status: 503 }, 'application/problem+json', { 'retry-after': '30' });
    if (p === '/v1/identity/verifications' && req.method === 'POST') {
      void readJson(req).then((b) => {
        if (state.fan === 'guest') return unauthorized();
        const purpose = b?.purpose ?? 'FIRST';
        const keys = b && typeof b === 'object' ? Object.keys(b) : [];
        if (!b || keys.some((k) => k !== 'purpose' && k !== 'next') || typeof b.next !== 'string' || b.next.length > 512 || !['FIRST', 'REVERIFY', 'MINOR_CONTRACT', 'CONTACT'].includes(purpose)) return badRequest();
        if (!NEXT_RULE.test(b.next)) return problem(400, 'next-invalid', '돌아갈 주소가 같은 출처 경로가 아닙니다');
        if (purpose === 'MINOR_CONTRACT') return problem(400, 'purpose-not-supported', '아직 받지 않는 본인확인 목적입니다');
        if (state.fan === 'closing') return underFourteen();
        if (purpose === 'FIRST' && state.fan === 'member') return problem(409, 'already-verified', '이미 본인확인을 마친 계정입니다');
        if (state.verify === 'down') return providerDown();
        const id = randomUUID();
        const createdAt = now();
        attempts.set(id, { purpose, next: b.next, status: 'PENDING', createdAt, completedAt: null });
        return send(201, { verificationId: id, window: { url: idvUrl, method: 'POST', fields: { verificationId: id }, mode: state.verify === 'redirect' ? 'REDIRECT' : 'POPUP' }, expiresAt: new Date(createdAt + IDV_TTL_MS).toISOString() });
      });
      return;
    }
    const vr = /^\/v1\/identity\/verifications\/([^/]+)\/result$/.exec(p);
    if (vr && (req.method === 'POST' || req.method === 'GET')) {
      if (state.fan === 'guest') return unauthorized();
      // 건 ID는 UUID다. 꼴이 다르면 풀지 않고 없는 건으로 답한다(잘못된 퍼센트 인코딩으로 프로세스가 죽지 않게)
      const id = IDV_UUID.test(vr[1]) ? vr[1].toLowerCase() : '';
      const a = attempts.get(id);
      const t = now();
      if (!a || (a.completedAt === null ? t > a.createdAt + IDV_TTL_MS : t > a.completedAt + IDV_RESULT_TTL_MS)) return problem(404, 'verification-not-found', '본인확인 건을 찾을 수 없습니다');
      const view = () => send(200, { verificationId: id, purpose: a.purpose, status: a.status, next: a.next, restrictedUntil: null });
      if (req.method === 'GET') return view();
      void readJson(req).then((b) => {
        const f = b?.providerResult;
        if (!b || Object.keys(b).length !== 1 || !f || typeof f !== 'object' || Array.isArray(f) || Object.values(f).some((v) => typeof v !== 'string')) return badRequest();
        if (a.status === 'PENDING') {
          a.status = settle(a, f, id, t);
          a.completedAt = t;
        }
        if (a.status === 'DUPLICATE_ACCOUNT') return problem(409, 'duplicate-account', '이미 다른 계정에서 본인확인한 분입니다. 그 계정으로 로그인해 주세요');
        if (a.status === 'PROVIDER_DOWN') return providerDown();
        if (a.status === 'UNDER_14') return underFourteen();
        return view();
      });
      return;
    }
    // 대기열(진입·묶음 결과·대기 상태 파일·입장 확정·대기 취소, scripts/mock-api/queue.mjs)
    if ((demoQueueOf?.(p) ?? queue).handle(req, p, { send, problem, readJson, badRequest })) return;
    if (purchase.handle(req, p, url, { send, problem })) return;
    if (await answerWithMsw({ req, res, handlers: mswHandlers, headers: headOf({}) })) return;
    if (p === '/v1/wishes' && req.method === 'GET') {
      if (state.fan === 'guest') return unauthorized();
      const raw = url.searchParams.get('productionIds');
      const ids = raw === null ? undefined : raw.split(',').filter((x) => ID.test(x)).slice(0, 50);
      return send(200, wishPage(origin, wished, ids));
    }
    if (p === '/v1/search/suggestions' && req.method === 'GET') {
      const raw = url.searchParams.get('q') ?? '';
      const q = normSuggest(raw);
      if (q.length > 50) return send(400, { type: 'https://peaket.example/problems/validation-failed', title: '요청 값이 맞지 않습니다', status: 400 }, 'application/problem+json');
      if (!suggestQueryOk(q)) return send(400, { type: 'https://peaket.example/problems/query-too-short', title: '검색어가 짧습니다', status: 400 }, 'application/problem+json');
      return send(200, demo ? demo.withMockOrigin(demo.suggestions(raw), req) : suggestions(origin, raw), undefined, { 'cache-control': 'public, max-age=60' });
    }
    if (p === '/v1/search' && req.method === 'GET') {
      const sp = url.searchParams;
      // 계약: limit는 20만, page × 20은 1,000까지(넘으면 400)
      const askedPage = Number(sp.get('page') ?? '1');
      if ((sp.get('limit') ?? '20') !== '20' || !Number.isInteger(askedPage) || askedPage < 1 || askedPage * 20 > 1000) {
        return send(400, { type: 'https://peaket.example/problems/validation-failed', title: '요청 값이 맞지 않습니다', status: 400 }, 'application/problem+json');
      }
      const status = sp.get('status');
      const sort = sp.get('sort');
      const filters = {
        q: (sp.get('q') ?? '').slice(0, 50),
        genre: sp.get('genre') ?? undefined,
        status: ['UPCOMING', 'ON_SALE', 'SOLD_OUT', 'ENDED'].includes(status ?? '') ? status : undefined,
        placeId: sp.get('placeId') ?? undefined,
        artistId: sp.get('artistId') ?? undefined,
        dateFrom: sp.get('dateFrom') ?? undefined,
        dateTo: sp.get('dateTo') ?? undefined,
        includePast: sp.get('includePast') === 'true',
        noConvert: sp.get('noConvert') === 'true',
        sort: ['RELEVANCE', 'OPEN_SOON', 'POPULAR'].includes(sort ?? '') ? sort : undefined,
        page: sp.get('page') ?? 1,
      };
      return send(200, demo ? demo.withMockOrigin(demo.searchResults(filters), req) : searchResults(origin, filters), undefined, { 'cache-control': 'public, max-age=30, stale-while-revalidate=30, stale-if-error=600' });
    }
    const rs = /^\/v1\/events\/([^/]+)\/review-summary$/.exec(p);
    if (rs && req.method === 'GET') {
      const body = ID.test(rs[1]) ? reviewSummary(rs[1]) : undefined;
      return body ? send(200, body, undefined, { 'cache-control': 'public, max-age=60' }) : send(404, { type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다', status: 404 }, 'application/problem+json');
    }
    if (p === '/v1/subscriptions' && req.method === 'GET') {
      if (state.fan === 'guest') return unauthorized();
      const ids = (url.searchParams.get('eventIds') ?? '').split(',').filter((x) => ID.test(x)).slice(0, 50);
      return send(200, subscriptionPage(ids, alerts, cancels));
    }
    if (p === '/v1/booking-restrictions/me' && req.method === 'GET') {
      if (state.fan === 'guest') return unauthorized();
      return send(200, bookingRestriction(state.restriction, now()), 'application/json; charset=utf-8', { 'cache-control': 'private, no-store' });
    }
    const sub = /^\/v1\/events\/([^/]+)\/subscriptions$/.exec(p);
    if (sub && ID.test(sub[1])) {
      if (state.fan === 'guest') return unauthorized();
      if (req.method === 'POST') {
        void readJson(req).then((b) => {
          const kind = b?.kind;
          if (kind !== 'OPEN' && kind !== 'CANCELLATION') return badRequest();
          if (state.subscribe === 'busy') return problem(429, 'too-many-requests', '요청이 너무 많습니다', { 'retry-after': '5' });
          if (state.subscribe === 'limit') return problem(422, 'subscription-limit', '알림 신청 한도를 넘었습니다');
          if (state.subscribe === 'ended' && kind === 'CANCELLATION') return problem(410, 'sale-ended', '판매가 끝난 회차입니다');
          const set = kind === 'OPEN' ? alerts : cancels;
          const existed = set.has(sub[1]);
          set.add(sub[1]);
          send(existed ? 200 : 201, subscriptionState(sub[1], alerts, cancels));
        });
        return;
      }
      if (req.method === 'DELETE') {
        const kind = url.searchParams.get('kind');
        if (kind === 'CANCELLATION') cancels.delete(sub[1]);
        else alerts.delete(sub[1]);
        return send(204);
      }
    }
    const wish = /^\/v1\/productions\/([^/]+)\/wish$/.exec(p);
    if (wish && ID.test(wish[1]) && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (state.fan === 'guest') return unauthorized();
      if (req.method === 'PUT') wished.add(wish[1]);
      else wished.delete(wish[1]);
      return send(204);
    }
    const img = /^\/img\/([a-z0-9-]{1,40})\/(\d{3,4})\.(avif|webp)$/.exec(p);
    const picture = img && req.method === 'GET' ? demo?.imageOf(img[1]) : undefined;
    if (picture) return sendImage(picture);
    if (img && req.method === 'GET') return sendSvg(200, placeholderSvg(Math.min(Number(img[2]), 1280)), { 'cache-control': 'public, max-age=60' });
    send(404, { type: 'about:blank', title: 'Not Found', status: 404 }, 'application/problem+json');
  });
  // 좌석 스트림(WebSocket 업그레이드)은 요청 처리기가 아니라 여기서 받는다(BAT-182). 다른 경로의 업그레이드는 404로 거절한다
  server.on('upgrade', (req, socket) => {
    const host = (req.headers.host ?? '').split(':')[0];
    if (host !== '127.0.0.1' && host !== 'localhost') {
      socket.destroy();
      return;
    }
    seatStream.handleUpgrade(req, socket);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? 4010);
  moveFixtures();
  await startMockApi({ port });
  console.log(`가짜 API${process.env.PEAKET_MOCK_CATALOG === 'demo' ? '(시연 목록)' : ''}: http://127.0.0.1:${port} (상태 바꾸기 /__mock/state?home=empty&ranking=stale&fan=guest)`);
}
