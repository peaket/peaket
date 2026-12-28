// 가짜 API의 '시연 목록' 모드(로컬 전용). startMockApi({ catalog: 'demo' }) 또는 PEAKET_MOCK_CATALOG=demo로 켠다.
// 소유자가 브라우저로 직접 눌러 보도록 공연 34개·굿즈 22개·후기·알림·내 티켓·주문을 계약 모양으로 답한다. 기본 모드(cards.json)에는 닿지 않는다.
// - 자료: demo-catalog.mjs(공연·공연장·굿즈), demo-reviews.mjs(후기 문장), demo-notifications.mjs(알림), assets/(그림)
// - 조립: demo-model.mjs(날짜·카드·상세·홈), demo-search.mjs, demo-review-store.mjs, demo-shop.mjs, demo-account.mjs
// - 로그인 여부·장애 같은 화면 상태는 기본 모드와 같이 /__mock/state로 바꾼다
// - 경로는 MSW 처리기다(ADR-0634). 답하기·거절·쪽 나누기 도우미는 demo-http.mjs에 있다
import { readFileSync } from 'node:fs';
import { http } from 'msw';
import { pageOf, respond } from './demo-http.mjs';
import { createDemoAccount, SEED_IDS } from './demo-account.mjs';
import { createDemoModel, saleStatusAt } from './demo-model.mjs';
import { notificationHandlers } from './demo-notifications.mjs';
import { createReviewStore } from './demo-review-store.mjs';
import { createDemoSearch } from './demo-search.mjs';
import { createDemoShop } from './demo-shop.mjs';
import { rankingFile } from './catalog/home.ts';
import { subscriptionState } from './interests/rules.ts';
import { fanOnly, readJson } from './shared/request.ts';

const ASSETS = new URL('./assets/', import.meta.url);
/** 처음 찜한 공연(앞의 것이 최근에 찜한 것) */
const WISHED = ['star-garden', 'lumen-orbit', 'swan', 'rain-serenade', 'jazz-night', 'countdown', 'ferris'];
/** 처음부터 켜 둔 오픈 알림·취소표 알림 */
const OPEN_ALERTS = ['bampop-solo', 'lumen-orbit', 'fireworks'];
const CANCEL_ALERTS = ['lumen-fanmeet', 'candle-christmas'];

/** 입장권 자동 배정: 희망 등급의 구역에서 나란한 빈자리를 고른다(좌석맵은 fixtures/seatmap.mjs, 11자리마다 하나는 팔린 자리다) */
function createAutoSeats() {
  const SECTIONS = { 'tier-r': ['B'], 'tier-s': ['A', 'C', 'E'], 'tier-a': ['D'] };
  const ROWS = 12;
  const PER_ROW = 20;
  const taken = new Set();
  const free = (section, row, n) => ('ABCDEF'.indexOf(section) * ROWS * PER_ROW + (row - 1) * PER_ROW + n - 1) % 11 !== 5 && !taken.has(`${section}-${row}-${n}`);
  function runOf(section, count) {
    for (let row = 2; row < ROWS; row += 1) {
      for (let n = 1; n + count - 1 <= PER_ROW; n += 1) {
        const seats = Array.from({ length: count }, (_, i) => n + i);
        if (seats.every((s) => free(section, row, s))) return seats.map((s) => `${section}-${row}-${s}`);
      }
    }
    return undefined;
  }
  return (wish) => {
    const count = Math.min(4, Math.max(1, Number(wish?.count) || 1));
    const tiers = [wish?.firstTierId, wish?.secondTierId].filter((t) => SECTIONS[t]);
    const seats = (tiers.length > 0 ? tiers : ['tier-s']).flatMap((t) => SECTIONS[t]).map((s) => runOf(s, count)).find(Boolean) ?? [];
    for (const s of seats) taken.add(s);
    return seats;
  };
}

/** 옵션 몇 개만 바꿔 보이는 겹(나머지 칸은 늘 지금 값을 읽는다) */
const overlay = (options, values) => Object.assign(Object.create(options), values);

/**
 * @param {{ now: () => number, options: Record<string, string>, seller: object, webOrigin: string, accountOf: (request: Request) => import('./identity/accounts.ts').Account, interests: import('./interests/handlers.ts').Interests, purchased: () => object[] }} o
 *   interests는 기본 모드와 함께 쓰는 집합이다. 여기서 시연 값으로 바꿔 채운다
 */
export function createDemo({ now, options, seller, webOrigin, accountOf, interests, purchased }) {
  const startedAt = now();
  const signedIn = fanOnly((request) => accountOf(request).fan !== 'guest');
  const { wished, openAlerts, cancellationAlerts } = interests;
  const model = createDemoModel({ startedAt, seller });
  const search = createDemoSearch(model);
  const reviews = createReviewStore({ model, now, startedAt, signedIn, nicknameOf: (request) => accountOf(request).nickname ?? '지민' });
  const account = createDemoAccount({ model, now, seller, purchased, accountOf, signedIn });
  const shop = createDemoShop({ model, now, seller, webOrigin, ownsEvent: account.ownsEvent, accountOf, signedIn });
  shop.seedOrders(SEED_IDS.orderIds);

  const soldOutQueue = overlay(options, { queue: 'sold-out', queueEntry: 'sold-out' });

  const fill = (set, values) => {
    set.clear();
    for (const v of values) set.add(v);
  };
  const firstEvent = (key) => model.byKey.get(key).rounds[0].eventId;
  // 집합은 넣은 차례를 지킨다. 나중에 넣은 것이 최근이므로 거꾸로 넣는다
  fill(wished, [...WISHED].reverse().map((k) => model.byKey.get(k).productionId));
  fill(openAlerts, OPEN_ALERTS.map(firstEvent));
  fill(cancellationAlerts, CANCEL_ALERTS.map(firstEvent));

  /** productionIds를 주면 그 가운데 찜한 것, 없으면 찜한 목록(최근 순) */
  function listWishes({ request }) {
    const asked = new URL(request.url).searchParams.get('productionIds')?.split(',');
    const byId = new Map(model.productions.map((p) => [p.productionId, p]));
    const all = [...wished].reverse().flatMap((id) => byId.get(id) ?? []);
    const card = (p) => model.card(p, now());
    if (asked) return { items: all.filter((p) => asked.includes(p.productionId)).map(card), nextCursor: null };
    return pageOf(request, all, 20, card);
  }

  /** eventIds를 주면 그 회차들의 상태, 없으면 켜 둔 신청 목록 */
  function listSubscriptions({ request }) {
    const asked = new URL(request.url).searchParams.get('eventIds')?.split(',').filter(Boolean).slice(0, 50);
    const ids = asked ?? [...new Set([...openAlerts, ...cancellationAlerts])];
    return pageOf(request, ids, 100, (id) => subscriptionState(id, openAlerts, cancellationAlerts));
  }

  /** 그림 파일(assets/<이름>.webp)이나 올린 후기 사진. 이름은 부르는 쪽이 [a-z0-9-]로 막는다 */
  function picture(name) {
    const uploaded = reviews.picture(name);
    if (uploaded) return uploaded;
    try {
      return { kind: 'webp', bytes: readFileSync(new URL(`${name}.webp`, ASSETS)) };
    } catch {
      return undefined;
    }
  }

  return {
    model,
    handlers: [
      ...reviews.handlers,
      ...shop.handlers,
      ...notificationHandlers({ model, now, startedAt, ids: SEED_IDS, signedIn }),
      ...account.handlers,
      http.get('/v1/wishes', signedIn(respond(listWishes))),
      http.get('/v1/subscriptions', signedIn(respond(listSubscriptions))),
      // 시연 결제창의 인증(apps/web의 /demo/pg-simulator/authenticate가 부른다). 결제 키만 만들어 준다
      http.post('/sim/authenticate', respond(async ({ request }) => ({ paymentKey: `sim_demo_${String((await readJson(request))?.orderId ?? '').slice(0, 8)}` }))),
    ],
    /** 홈·검색·공연 상세(catalog/)가 고정 자료 대신 읽는 원천 @type {import('./catalog/source.ts').CatalogSource} */
    source: {
      homeFeed: () => model.homeFeed(now()),
      rankings: (freshness) => ({ ...rankingFile('{MOCK}', freshness, new Date(now())), ...model.rankings(now()) }),
      eventDetail: (eventId, openAt) => model.eventDetail(eventId, now(), openAt),
      search: (filters) => search.results(filters, now()),
      suggestions: (q) => search.suggestions(q, now()),
      picture,
    },
    /** 구매 흐름(purchase/)에 넘기는 시연 값 */
    purchaseOptions: {
      priceOf: (eventId, tierId) => model.find(eventId)?.p.tiers.find((t) => t.tierId === tierId)?.price ?? 0,
      orderNameOf: (eventId) => model.find(eventId)?.p.title ?? '공연',
      autoSeats: createAutoSeats(),
    },
    /** 매진 공연의 대기열은 매진으로 답한다. 그 밖은 정한 옵션을 쓴다 */
    queueOptionsOf(eventId) {
      const hit = model.find(eventId);
      return hit && saleStatusAt(hit.p, now()) === 'SOLD_OUT' ? soldOutQueue : options;
    },
  };
}
