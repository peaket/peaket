// 가짜 API의 '시연 목록' 모드(로컬 전용). startMockApi({ catalog: 'demo' }) 또는 PEAKET_MOCK_CATALOG=demo로 켠다.
// 소유자가 브라우저로 직접 눌러 보도록 공연 34개·굿즈 22개·후기·알림·내 티켓·주문을 계약 모양으로 답한다. 기본 모드(cards.json)에는 닿지 않는다.
// - 자료: demo-catalog.mjs(공연·공연장·굿즈), demo-reviews.mjs(후기 문장), demo-notifications.mjs(알림), assets/(그림)
// - 조립: demo-model.mjs(날짜·카드·상세·홈), demo-search.mjs, demo-review-store.mjs, demo-shop.mjs, demo-account.mjs
// - 로그인 여부·장애 같은 화면 상태는 기본 모드와 같이 /__mock/state로 바꾼다
// - 경로 표의 한 줄은 [메서드, 경로 정규식, 처리 함수, 'fan'이면 로그인 필요]다. 처리 함수는 ctx { req, url, params, send, problem, paged, … }를 받는다
import { readFileSync } from 'node:fs';
import { createDemoAccount, SEED_IDS } from './demo-account.mjs';
import { createDemoModel, saleStatusAt } from './demo-model.mjs';
import { createNotificationStore } from './demo-notifications.mjs';
import { createReviewStore } from './demo-review-store.mjs';
import { createDemoSearch } from './demo-search.mjs';
import { createDemoShop } from './demo-shop.mjs';

const ASSETS = new URL('./assets/', import.meta.url);
/** 처음 찜한 공연(앞의 것이 최근에 찜한 것) */
const WISHED = ['star-garden', 'lumen-orbit', 'swan', 'rain-serenade', 'jazz-night', 'countdown', 'ferris'];
/** 처음부터 켜 둔 오픈 알림·취소표 알림 */
const OPEN_ALERTS = ['bampop-solo', 'lumen-orbit', 'fireworks'];
const CANCEL_ALERTS = ['lumen-fanmeet', 'candle-christmas'];

/** 목록 한 쪽(계약의 커서 목록). 커서는 다음 시작 자리를 감싼 불투명한 글이다 */
export function pageOf(url, items, defaultLimit, view = (x) => x) {
  const asked = Number(url.searchParams.get('limit') ?? defaultLimit);
  const limit = Number.isInteger(asked) && asked >= 1 && asked <= 100 ? asked : defaultLimit;
  const from = Number(/^at:(\d+)$/.exec(Buffer.from(url.searchParams.get('cursor') ?? '', 'base64url').toString('utf8'))?.[1] ?? 0);
  const next = from + limit;
  return { items: items.slice(from, next).map(view), nextCursor: next < items.length ? Buffer.from(`at:${next}`, 'utf8').toString('base64url') : null };
}

/** 입장권 자동 배정: 희망 등급의 구역에서 나란한 빈자리를 고른다(좌석맵은 seatmap.mjs, 11자리마다 하나는 팔린 자리다) */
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

/** state의 값 몇 개만 바꿔 보이는 겹(나머지 칸은 늘 지금 값을 읽는다) */
const overlay = (state, values) => Object.assign(Object.create(state), values);

/**
 * @param {{ now: () => number, state: Record<string, any>, seller: object, webOrigin: string, readJson: Function, wished: Set<string>, alerts: Set<string>, cancels: Set<string>, subscriptionState: Function, purchased: () => object[] }} o
 *   wished·alerts·cancels는 기본 모드와 함께 쓰는 집합이다. 여기서 시연 값으로 바꿔 채운다
 */
export function createDemo({ now, state, seller, webOrigin, readJson, wished, alerts, cancels, subscriptionState, purchased }) {
  const startedAt = now();
  const model = createDemoModel({ startedAt, seller });
  const search = createDemoSearch(model);
  const reviews = createReviewStore({ model, now, startedAt });
  const account = createDemoAccount({ model, now, state, seller, purchased });
  const shop = createDemoShop({ model, now, seller, webOrigin, ownsEvent: account.ownsEvent, accountPhone: () => state.accountPhone ?? null });
  shop.seedOrders(SEED_IDS.orderIds);
  const notifications = createNotificationStore({ model, now, startedAt, ids: SEED_IDS });

  const fill = (set, values) => {
    set.clear();
    for (const v of values) set.add(v);
  };
  const firstEvent = (key) => model.byKey.get(key).rounds[0].eventId;
  // 집합은 넣은 차례를 지킨다. 나중에 넣은 것이 최근이므로 거꾸로 넣는다
  fill(wished, [...WISHED].reverse().map((k) => model.byKey.get(k).productionId));
  fill(alerts, OPEN_ALERTS.map(firstEvent));
  fill(cancels, CANCEL_ALERTS.map(firstEvent));

  function listWishes({ url, send, paged }) {
    const asked = url.searchParams.get('productionIds')?.split(',');
    const byId = new Map(model.productions.map((p) => [p.productionId, p]));
    const all = [...wished].reverse().flatMap((id) => byId.get(id) ?? []);
    const card = (p) => model.card(p, now());
    if (asked) return send(200, { items: all.filter((p) => asked.includes(p.productionId)).map(card), nextCursor: null });
    return send(200, paged(all, 20, card));
  }

  /** eventIds를 주면 그 회차들의 상태, 없으면 켜 둔 신청 목록 */
  function listSubscriptions({ url, send, paged }) {
    const asked = url.searchParams.get('eventIds')?.split(',').filter(Boolean).slice(0, 50);
    const ids = asked ?? [...new Set([...alerts, ...cancels])];
    return send(200, paged(ids, 100, (id) => subscriptionState(id, alerts, cancels)));
  }

  /** 시연 결제창의 인증(apps/web의 /demo/pg-simulator/authenticate가 부른다). 결제 키만 만들어 준다 */
  const simulatorKey = ({ req, send }) => void readJson(req).then((b) => send(200, { paymentKey: `sim_demo_${String(b?.orderId ?? '').slice(0, 8)}` }));

  const routes = [
    ...reviews.routes,
    ...shop.routes,
    ...notifications.routes,
    ...account.routes,
    ['GET', /^\/v1\/wishes$/, listWishes, 'fan'],
    ['GET', /^\/v1\/subscriptions$/, listSubscriptions, 'fan'],
    ['POST', /^\/sim\/authenticate$/, simulatorKey],
  ];

  /** 본문의 {MOCK}을 요청이 온 주소로 바꾼다(localhost로 불렀으면 그림 주소도 localhost다. 화면의 CSP img-src와 맞는다) */
  function withMockOrigin(body, req) {
    const host = (req.headers.host ?? '').startsWith('localhost') ? 'localhost' : '127.0.0.1';
    return body === undefined ? undefined : JSON.parse(JSON.stringify(body).replaceAll('{MOCK}', `http://${host}:${req.socket.localPort}`));
  }

  return {
    model,
    withMockOrigin,
    homeFeed: () => model.homeFeed(now()),
    rankings: () => model.rankings(now()),
    eventDetail: (eventId, openAtOverride) => model.eventDetail(eventId, now(), openAtOverride),
    searchResults: (filters) => search.results(filters, now()),
    suggestions: (raw) => search.suggestions(raw, now()),
    /** 구매 흐름(purchase.mjs)에 넘기는 시연 값 */
    purchaseOptions: {
      priceOf: (eventId, tierId) => model.find(eventId)?.p.tiers.find((t) => t.tierId === tierId)?.price ?? 0,
      orderNameOf: (eventId) => model.find(eventId)?.p.title ?? '공연',
      autoSeats: createAutoSeats(),
    },
    /** 매진 공연의 대기열은 매진으로 답한다. 그 밖은 기본 대기열을 쓴다 */
    queueFor(createQueueMock, schedule) {
      const soldOut = createQueueMock({ now, schedule, state: overlay(state, { queue: 'sold-out', queueEntry: 'sold-out' }) });
      return (path) => {
        const hit = model.find(/^\/v1\/queues\/([^/]+)\//.exec(path)?.[1]);
        return hit && saleStatusAt(hit.p, now()) === 'SOLD_OUT' ? soldOut : undefined;
      };
    },
    /** 그림 파일(assets/<이름>.webp)이나 올린 후기 사진. 없으면 undefined(자리 그림을 낸다). 이름은 부르는 쪽이 [a-z0-9-]로 막는다 */
    imageOf(name) {
      const upload = reviews.upload(name);
      if (upload) return upload;
      try {
        return { kind: 'webp', bytes: readFileSync(new URL(`${name}.webp`, ASSETS)) };
      } catch {
        return undefined;
      }
    },
    /** 처리했으면 true. send·unauthorized는 mock-api.mjs의 답하기 함수다 */
    handle(req, path, url, { send: sendRaw, unauthorized }) {
      for (const [method, pattern, handler, needs] of routes) {
        const m = req.method === method ? pattern.exec(path) : null;
        if (!m) continue;
        if (needs === 'fan' && state.fan === 'guest') return (unauthorized(), true);
        const send = (status, body, type, extra) => sendRaw(status, withMockOrigin(body, req), type, extra);
        const problem = (status, name, title, extra = {}, ext = {}) => send(status, { type: `https://peaket.example/problems/${name}`, title, status, ...ext }, 'application/problem+json', extra);
        const badRequest = () => send(400, { type: 'about:blank', title: 'Bad Request', status: 400 }, 'application/problem+json');
        const paged = (items, limit, view) => pageOf(url, items, limit, view);
        handler({ req, url, params: m.slice(1), send, problem, badRequest, paged, readJson, nickname: state.nickname ?? '지민' });
        return true;
      }
      return false;
    },
  };
}
