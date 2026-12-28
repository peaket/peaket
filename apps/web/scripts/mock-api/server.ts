// 가짜 API 서버: 기능들을 잇고(ADR-0634), 모든 요청에 함께 걸리는 일(로컬 확인·CORS·검사 기록·상태 바꾸기)을 한다
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { http, HttpResponse } from 'msw';
import { GW_FAN_API_CORS, GW_PARTNER_API_ALLOW_HEADERS } from '../gateway-cors.mjs';
import { SELLER } from './fixtures/cards.ts';
import { CATALOG_DEFAULTS, createCatalogMock } from './catalog/handlers.ts';
import { fixtureSource } from './catalog/source.ts';
import { createAccounts } from './identity/accounts.ts';
import { idvSecretFromEnv } from './identity/agency.ts';
import { changeAccount, createIdentityMock, IDENTITY_DEFAULTS } from './identity/handlers.ts';
import { createInterestsMock, INTEREST_DEFAULTS, type Interests } from './interests/handlers.ts';
import { INITIAL_WISHES } from './interests/rules.ts';
import { createPartnerMock, PARTNER_DEFAULTS } from './partner/handlers.ts';
import { createPurchaseMock, PURCHASE_DEFAULTS } from './purchase/handlers.ts';
import { createPurchaseSessions } from './purchase/signature.ts';
import { createQueueMock } from './queue/handlers.ts';
import { QUEUE_DEFAULTS } from './queue/options.ts';
import type { Schedule } from './queue/rules.ts';
import { createSeatStreamMock } from './seat-stream/handlers.ts';
import { createSeatsMock, SEAT_DEFAULTS } from './seats/handlers.ts';
import type { Feature } from './shared/feature.ts';
import { answerWithMsw } from './shared/msw-node.ts';
import { createTicketsMock, TICKET_DEFAULTS } from './tickets/handlers.ts';

/** 검사 기록에 남기는 요청 수 */
const REQUEST_LOG_MAX = 5000;
/** 사전 요청에서 허용하는 머리: gw-fan·gw-partner API 정책의 합(소비자 웹·대기실·파트너 콘솔 출처에 함께 답한다). 요청 머리를 그대로 허용하지 않는다(웨이브 끝 리뷰 W7-WIR-06) */
const ALLOW_HEADERS = [...new Set([...GW_FAN_API_CORS.allowHeaders, ...GW_PARTNER_API_ALLOW_HEADERS].map((name) => name.toLowerCase()))].join(', ');
const PREFLIGHT_HEADERS = { 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-allow-headers': ALLOW_HEADERS, 'access-control-max-age': '60' };
const OPTION_DEFAULTS = { ...CATALOG_DEFAULTS, ...INTEREST_DEFAULTS, ...IDENTITY_DEFAULTS, ...QUEUE_DEFAULTS, ...SEAT_DEFAULTS, ...PURCHASE_DEFAULTS, ...TICKET_DEFAULTS, ...PARTNER_DEFAULTS };

type RequestRecord = { m: string; path: string; origin: string | null; at: number; abortedAt?: number };
export type MockApiConfig = {
  port?: number;
  webOrigin?: string;
  queueRoomOrigin?: string;
  partnerOrigin?: string;
  /** 모의 기관 창 주소 */
  idvUrl?: string;
  idvSecret?: Uint8Array;
  now?: () => number;
  /** 'demo'면 시연 목록(demo.mjs) */
  catalog?: string;
  /** 'cookie'면 웹이 준 로그인 쿠키로 계정을 가른다(로그인부터 해 보는 시연, scripts/demo.mjs) */
  login?: 'state' | 'cookie';
};

export async function startMockApi({
  port = 4010,
  webOrigin = process.env.PEAKET_WEB_ORIGIN || 'http://localhost:3000',
  queueRoomOrigin = process.env.PEAKET_QUEUE_ROOM_ORIGIN || 'http://localhost:3004',
  partnerOrigin = process.env.PEAKET_PARTNER_ORIGIN || 'http://localhost:3001',
  idvUrl = process.env.PEAKET_TEST_VERIFICATION_URL || 'http://127.0.0.1:4020/verify',
  idvSecret = idvSecretFromEnv(),
  now = Date.now,
  catalog: catalogName = process.env.PEAKET_MOCK_CATALOG,
  login = 'state',
}: MockApiConfig = {}): Promise<Server> {
  const options = { ...OPTION_DEFAULTS };
  const accounts = createAccounts({ login, now });
  const isSignedIn = (request: Request) => accounts.of(request).fan !== 'guest';
  const interests: Interests = { wished: new Set(INITIAL_WISHES), openAlerts: new Set(), cancellationAlerts: new Set() };
  // 시연 목록은 켤 때만 불러온다(기본 모드가 시연 자료와 그 의존에 기대지 않게)
  const demo =
    catalogName === 'demo'
      ? (await import('./demo.mjs')).createDemo({ now, options, seller: SELLER, webOrigin, accountOf: accounts.of, interests, purchased: () => purchase.purchased() })
      : undefined;

  const catalog = createCatalogMock({ now, options, source: demo?.source ?? fixtureSource(now), isSignedIn });
  const schedule = (eventId: string): Schedule | null => {
    const detail = catalog.eventDetail(eventId);
    return detail ? { openAtMs: Date.parse(detail.openAt), lobbyOpensAtMs: detail.lobbyOpensAt ? Date.parse(detail.lobbyOpensAt) : null } : null;
  };
  const sessions = createPurchaseSessions();
  const purchase = createPurchaseMock({ now, options, sessions, webOrigin, accountPhoneOf: (request) => accounts.of(request).accountPhone, ...demo?.purchaseOptions });
  const seatStream = createSeatStreamMock({ now });
  const features: Feature[] = [
    // 시연 목록의 처리기가 같은 경로의 기본 처리기보다 먼저다
    ...(demo ? [{ handlers: demo.handlers }] : []),
    catalog,
    createInterestsMock({ now, options, interests, isSignedIn }),
    createIdentityMock({ now, options, accounts, idvUrl, idvSecret }),
    createQueueMock({ now, optionsOf: demo?.queueOptionsOf ?? (() => options), schedule }),
    createSeatsMock({ options, openPurchaseSession: sessions.open, isKnownEvent: (eventId) => catalog.eventDetail(eventId) !== undefined }),
    seatStream,
    purchase,
    createTicketsMock({ options, isSignedIn }),
    createPartnerMock({ options }),
  ];

  /** 브라우저 검사가 CORS 사전 요청·요청 간격·끊긴 시각을 서버에서 센다(ADR-0217). Playwright는 가로챈 경로의 사전 요청에 스스로 답하기 때문이다 */
  const requests: RequestRecord[] = [];
  const checks = [
    http.get('/__mock/requests', () => HttpResponse.json({ items: requests })),
    http.get('/__mock/state', ({ request }) => {
      const query = new URL(request.url).searchParams;
      const account = accounts.of(request);
      changeOptions(options, query);
      changeAccount(account, query, now());
      for (const feature of features) feature.onStateChange?.(query);
      if (query.get('logReset')) requests.length = 0;
      return HttpResponse.json({ ...options, ...account });
    }),
  ];
  const handlers = [...checks, ...features.flatMap((feature) => feature.handlers)];

  // 소비자 웹·대기실·파트너 콘솔 출처에만 자격 증명 포함 CORS를 연다. 응답에는 요청 헤더가 아니라 이 목록의 값을 쓴다(CodeQL js/reflected-xss)
  const allowedOrigins = [webOrigin, queueRoomOrigin, partnerOrigin];
  const server = createServer((req, res) => {
    if (!isLocal(req)) {
      res.writeHead(421).end();
      return;
    }
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (!path.startsWith('/__mock/')) {
      // 시각은 벽시계(브라우저와 같은 시계)다
      const record: RequestRecord = { m: req.method ?? 'GET', path, origin: req.headers.origin ?? null, at: Date.now() };
      requests.push(record);
      if (requests.length > REQUEST_LOG_MAX) requests.shift();
      res.on('close', () => {
        if (!res.writableEnded) record.abortedAt = Date.now();
      });
    }
    const headers = { ...corsHeaders(allowedOrigins, req), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...headers, ...PREFLIGHT_HEADERS }).end();
      return;
    }
    void answerWithMsw({ req, res, handlers, headers });
  });
  server.on('upgrade', (req, socket, head) => {
    if (isLocal(req)) seatStream.handleUpgrade(req, socket, head);
    else socket.destroy();
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

/** 127.0.0.1에만 묶지만, 다른 이름으로 이 주소를 가리켜 부르는 요청도 막는다 */
const isLocal = (req: IncomingMessage) => ['127.0.0.1', 'localhost'].includes((req.headers.host ?? '').split(':')[0]!);

/** Date는 캐시하지 않는 api 응답처럼 공개한다(화면 시계 보정 표본, docs/frontend.md §3.3) */
function corsHeaders(allowedOrigins: string[], req: IncomingMessage): Record<string, string> {
  const origin = allowedOrigins.find((allowed) => allowed === req.headers.origin);
  if (origin === undefined) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-expose-headers': 'Date, Retry-After, ETag', vary: 'Origin' };
}

/** 아는 옵션만 바꾼다. 빈 값은 기본이 빈 값인 옵션만 받는다 */
function changeOptions(options: Record<string, string>, query: URLSearchParams) {
  for (const [name, value] of query) {
    if (Object.hasOwn(OPTION_DEFAULTS, name) && (value !== '' || OPTION_DEFAULTS[name as keyof typeof OPTION_DEFAULTS] === '')) options[name] = value;
  }
}
