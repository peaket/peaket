// 로컬 게이트웨이 대역(docs/features/identity.md §5 '로컬 게이트웨이 대역', BUILD_ORDER BOT-010). local·ci 전용 시험 도구다.
// 로컬에는 gw-fan(Envoy)이 없어, 브라우저가 팬 API 출처로 보낸 요청을 이 대역이 identity-svc로 넘긴다(gw-fan과 같은 규칙만 흉내 낸다).
// - 127.0.0.1에만 묶고 Host가 루프백 이름이 아니면 421(DNS 리바인딩)
// - 팬 액세스 쿠키(__Secure-peaket_at)를 identity 공개키 묶음으로 검증한다: ES256, typ at+jwt, iss, aud fan, exp. 맞으면 신원 머리를 싣는다
//   바깥 요청의 신원 머리(x-user-*·x-session-id, 밑줄 이름 포함)는 늘 지운다. 틀린 토큰은 신원 없이 넘긴다(서비스가 401로 답한다)
// - 소비자 웹 출처 하나에만 자격 증명 포함 CORS를 열고, 쓰기 요청은 Origin이 그 출처가 아니면 403
// - 쿠키는 토큰 갱신 경로(/v1/identity/access-tokens)에만 넘기고, identity가 준 Set-Cookie는 그대로 돌려준다
// - 기본은 /v1/identity/ 경로와 현장 스태프 경로 여섯(초대 조회·수락·거절, 내 현장 배정, 기기 승인 조회·승인)을 identity로 넘긴다
//   (gw-fan-identity 라우트의 같은 경로, BUILD_ORDER F-05-7, ADR-0362). gw-fan 라우트보다 넓히지 않는다(local-fan-gateway-parity.test.mjs). purchaseUrl을 주면 구매 경로(홀드·주문·결제·스냅샷·구매 세션)와 표 취소, 환급·배상 계좌 경로를 purchase-svc로 넘긴다(BUILD_ORDER HOT-358 리뷰 V2)
//   fallbackUrl을 주면 나머지는 가짜 API로 넘기고, localAdmissionUrl을 주면 POST /v1/local-dev/admission을 그리로 넘긴다(local·ci 전용, 대기실을 거치지 않고 입장 토큰을 받는다)
//   devIdentity를 주면 쿠키가 없는 요청에 그 신원 머리를 싣는다(local·ci 전용, identity-svc 없이 구매 경로를 볼 때)
// - queueUrl을 주면 대기열 API 출처의 /v1/queues/ 경로(진입·입장 확정·추가 검증 등, 로컬에서는 앱 포트가 내는 대기 상태 파일도)를 같은 신원 머리·
//   같은 출처·Origin 규칙으로 queue-svc로 넘긴다(ADR-0259 결정 8). 화면은 대기열 출처 NEXT_PUBLIC_QUEUE_ORIGIN(대기실은 VITE_PEAKET_QUEUE_ORIGIN)에 이 대역 주소를 넣는다
// - ticketUrl을 주면 입장용 휴대폰 등록 POST /v1/tickets/{ticketId}/device-keys를 ticket-svc로, coreUrl을 주면 웹 푸시 구독 /v1/push-subscriptions·
//   /v1/push-subscriptions/{subscriptionKey}와 찜 /v1/wishes·/v1/productions/{productionId}/wish를 core-svc로 넘긴다(ADR-0363, F-05-1·F-05-8 연결 시험). gw-fan 라우트보다 넓히지 않는다(local-fan-gateway-parity.test.mjs)
// - realtimeUrl을 주면 좌석 실시간 연결(WebSocket) /v1/events/{eventId}/seats/stream을 realtime-gw로 넘긴다. gw-fan-seats-stream과 같은 차례로
//   출처(403)·팬 토큰(401)·ticket:buy(403)를 보고, 하위 프로토콜의 입장 토큰은 realtime-gw가 확인한다(ADR-0429)
// - edgeUrl을 주면 대기열 진입(POST …/entries)을 넘기기 전에 엣지 대역(tools/local/local-edge.mjs)에 묻는다. 엣지가 바로 답하면(순번 나눠 주기의 503·매진 410)
//   그대로 돌려주고, 아니면 도착 시각 쿠키를 실어 queue-svc로 넘긴다. 엣지 대역이 없거나 답하지 않으면 그냥 넘긴다(ADR-0659)
// 실행: PEAKET_ENV=local PEAKET_IDENTITY_HTTP=http://127.0.0.1:<identity 앱 포트> PEAKET_WEB_ORIGIN=http://localhost:3000 \
//       PEAKET_FAN_TOKEN_JWKS_URL=http://127.0.0.1:<identity 앱 포트>/internal/jwks/fan.json PEAKET_TOKEN_ISSUER=… node scripts/local-fan-gateway.mjs [포트]
//       (대기열까지: PEAKET_QUEUE_HTTP=http://127.0.0.1:<queue-svc 앱 포트>)
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest, STATUS_CODES } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose';
import { GW_FAN_API_CORS } from './gateway-cors.mjs';

const ACCESS_COOKIE = '__Secure-peaket_at';
const REFRESH_PATH = '/v1/identity/access-tokens';
const ROUTE = '/v1/identity/';
/** identity-svc로 가는 현장 스태프 경로(deploy/gateways/routes/gw-fan.yaml gw-fan-identity의 PathPrefix 여섯: 그 경로이거나 그 아래) */
const STAFF_ROUTE = /^\/v1\/(?:staff-invitation-lookups|staff-invitation-acceptances|staff-invitation-rejections|staff-assignments|device-approval-lookups|device-approvals)(?:\/|$)/;
/** 대기열 API(openapi 호스트 queue). 로컬은 queue-svc 앱 포트가 대기 상태 파일(queue-files)도 낸다 */
const QUEUE_ROUTE = /^\/v1\/queues\/[^/]+\//;
const QUEUE_ENTRY_ROUTE = /^\/v1\/queues\/[^/]+\/entries$/;
/** 엣지가 준 도착 시각 쿠키(services/queue-svc/edge/entry-viewer-request.js) */
const ARRIVAL_COOKIE = '__Host-peaket_arr';
const EDGE_TIMEOUT_MS = 1_000;
const PURCHASE_ROUTE = /^\/v1\/(holds(\/|$)|orders(\/|$)|events\/[^/]+\/(holds|purchase-session|seatmap-snapshot)(\/|$))/;
/** 표 취소 견적·취소(purchase-svc). 운영에서는 gw-fan-api 라우트라 ticket:buy를 게이트웨이가 아니라 서비스가 본다 */
const TICKET_CANCELLATION_ROUTE = /^\/v1\/(?:tickets\/[^/]+\/cancellation(?:-quote)?|ticket-cancellations)$/;
/** 취소 상세·환급 계좌와 배상 목록·상세·계좌(purchase-svc, gw-fan-api의 PathPrefix 둘). 권한은 표 취소처럼 서비스가 본다 */
const REFUND_ROUTE = /^\/v1\/(?:cancellations|compensations)(?:\/|$)/;
/** 좌석 실시간 연결(realtime-gw, gw-fan-seats-stream의 경로 하나) */
const STREAM_ROUTE = /^\/v1\/events\/[^/]+\/seats\/stream$/;
const LOCAL_ADMISSION = '/v1/local-dev/admission';
/**
 * ticket-svc 팬 경로(F-05-2): 월렛 목록·티켓 상세·기기 키·양도 요청·돌려주기, 받은 요청 목록, 받는 사람 조회.
 * 취소(`/v1/tickets/{id}/cancellation`)는 purchase-svc 경로라 여기 넣지 않는다(TICKET_CANCELLATION_ROUTE).
 */
// - admission-devices = 계정 입장 기기 관리(GET/POST/PUT/DELETE, 승인 설계 2026-12-19)
const TICKET_ROUTE = /^\/v1\/(?:admission-devices(?:\/|$)|tickets(?:\/[^/]+\/(?:transfers|returns|device-keys)|\/?$|\/[^/]+$)|transfers(?:\/|$)|transfer-recipient-lookups(?:\/|$))/;
/** 웹 푸시 구독 등록·해제(core-svc, gw-fan /v1/push-subscriptions) */
const PUSH_SUBSCRIPTION_ROUTE = /^\/v1\/push-subscriptions(\/[^/]+)?$/;
/** 찜 목록·찜 저장·해제(core-svc, gw-fan /v1/wishes·/v1/productions/{id}/wish, F-05-8) */
const CORE_WISH_ROUTE = /^\/v1\/(?:wishes|productions\/[^/]+\/wish)$/;
/** 로컬 스택은 좌석맵 파일도 그 판의 좌석 ID로 낸다 */
const LOCAL_LAYOUT = /^\/v1\/events\/[^/]+\/seatmap-layouts\//;
/** 신원 머리: 바깥 요청에서 늘 지운다(앞단이 밑줄을 붙임표로 바꿀 수 있어 밑줄 이름도) */
const IDENTITY_HEADER = /^x[-_]user[-_]|^x[-_]session[-_]id$/i;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host', 'content-length']);
/** 게이트웨이가 정하는 머리: 바깥 값은 지운다(남은 시간·앱 이름·앞단 주소·추적, docs/infra.md 'v0 배포' 입구 2와 같은 갈래) */
const GATEWAY_OWNED = /^(x[-_]peaket[-_]|cloudfront[-_]viewer[-_]|x[-_]forwarded[-_]|forwarded$|x[-_]real[-_]ip$|traceparent$|tracestate$|baggage$)/i;
/** fetch가 압축을 푼 본문이라 응답에서 뺀다 */
const DECODED = new Set(['content-encoding', 'content-length']);
/** 대기열 진입·사전 검증·로비 참여의 판정이 접속한 네트워크를 본다. 운영은 엣지가 이 머리를 싣는다 */
const VIEWER_ASN_HEADER = 'cloudfront-viewer-asn';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ID_VALUE = /^[\x21-\x7e]{1,1024}$/;
const SCOPE_VALUE = /^[\x20-\x7e]{0,1024}$/;
const MAX_BODY = 1024 * 1024;

/** @param {string | undefined} header @param {string} name */
function cookieOf(header, name) {
  for (const part of (header ?? '').split(';')) {
    const s = part.trim();
    if (s.startsWith(`${name}=`)) return s.slice(name.length + 1);
  }
  return undefined;
}

/**
 * 그 계정이 접속한 것으로 볼 네트워크 번호(ASN). tools/local/dev-network.mjs가 계정마다 정해 적은 파일을 읽는다.
 * 파일이 없거나 그 계정이 없으면 undefined다(집에서 접속한 보통 사람) @param {string | undefined} file @param {string | undefined} accountId
 */
function viewerAsnOf(file, accountId) {
  if (!file || !accountId) return undefined;
  try {
    const asn = JSON.parse(readFileSync(file, 'utf8'))[accountId];
    return Number.isSafeInteger(asn) && asn > 0 ? asn : undefined;
  } catch {
    return undefined;
  }
}

/** @param {string | undefined} host */
function isLoopbackHost(host) {
  const hostname = (host ?? '').toLowerCase().split(':')[0];
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

/** @param {Record<string, string>} identity */
const canBuy = (identity) => String(identity['x-user-scope'] ?? '').split(' ').includes('ticket:buy');

/**
 * @param {number} status
 * @param {string} title
 * @param {Record<string, string>} [headers]
 */
const problem = (status, title, headers = {}) => ({
  status,
  headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  body: Buffer.from(JSON.stringify({ type: 'about:blank', title, status })),
});

/** 원본이 그래도 압축해 보냈으면 풀어서 준다(응답 머리에서 압축 머리는 뺀다) */
function decodeBody(body, encoding) {
  switch (String(encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return gunzipSync(body);
    case 'br':
      return brotliDecompressSync(body);
    case 'deflate':
      return inflateSync(body);
    default:
      return body;
  }
}

/**
 * 설정한 원본(upstream)으로 요청을 넘긴다. hostname·port·protocol은 upstream에서만 오고, path만 요청 URL에서 온다.
 * @param {URL} upstream @param {string} path @param {string} method @param {Record<string, string>} headers @param {Buffer | undefined} body
 */
function forward(upstream, path, method, headers, body) {
  return new Promise((resolve, reject) => {
    const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
    // 대역은 받은 본문을 그대로 브라우저에 넘기므로 압축을 풀어 둔다. 압축 머리는 응답에서 뺀다(DECODED).
    const req = send({ hostname: upstream.hostname, port: upstream.port, path, method, headers: { ...headers, host: upstream.host, 'accept-encoding': 'identity' } }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        try {
          resolve({ status: r.statusCode ?? 502, headers: r.headers, body: decodeBody(Buffer.concat(chunks), r.headers['content-encoding']) });
        } catch {
          // 풀지 못한 본문은 넘기지 않는다(압축 머리를 뺀 채 깨진 바이트를 보내면 브라우저가 잘못 읽는다)
          resolve({ status: 502, headers: { 'content-type': 'application/problem+json' }, body: Buffer.from(JSON.stringify({ type: 'about:blank', title: 'Bad Gateway', status: 502 })) });
        }
      });
    });
    req.on('error', reject);
    if (body === undefined) {
      req.end();
      return;
    }
    // 길이 머리는 받은 것을 떼고 새로 단다. DELETE는 Node가 스스로 달지 않아 본문이 다음 요청으로 읽힌다
    req.setHeader('content-length', body.length);
    req.end(body);
  });
}

/** 업그레이드 거절. 본문 없이 닫는다 @param {import('node:stream').Duplex} socket @param {number} status */
function refuseUpgrade(socket, status) {
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * 업그레이드 요청을 upstream으로 넘기고, 받아들이면 두 소켓을 잇는다. upstream의 거절은 상태만 그대로 전한다
 * @param {URL} upstream @param {string} path @param {Record<string, string>} headers @param {import('node:stream').Duplex} socket @param {Buffer} head
 */
function tunnelUpgrade(upstream, path, headers, socket, head) {
  const req = httpRequest({ hostname: upstream.hostname, port: upstream.port, path, method: 'GET', headers: { ...headers, host: upstream.host, connection: 'Upgrade', upgrade: 'websocket' } });
  const abort = () => req.destroy();
  socket.once('close', abort);
  req.once('error', () => {
    if (!socket.destroyed) refuseUpgrade(socket, 502);
  });
  req.once('response', (r) => {
    r.resume();
    refuseUpgrade(socket, r.statusCode ?? 502);
  });
  req.once('upgrade', (r, upstreamSocket, upstreamHead) => {
    socket.off('close', abort);
    const lines = [];
    for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstreamSocket.write(head);
    // 한쪽이 끊기면 다른 쪽도 끊는다(남은 연결이 realtime-gw의 연결 수에 잡히지 않게)
    socket.once('close', () => upstreamSocket.destroy());
    upstreamSocket.once('close', () => socket.destroy());
    upstreamSocket.on('error', () => socket.destroy());
    socket.pipe(upstreamSocket).pipe(socket);
  });
  req.end();
}

/**
 * 게이트웨이 대역을 띄운다
 * @param {{ port?: number, identityUrl: string, webOrigin: string, jwks?: import('jose').JSONWebKeySet, jwksUrl?: string, issuer: string, env?: Record<string, string | undefined>, purchaseUrl?: string, edgeUrl?: string, queueUrl?: string, ticketUrl?: string, coreUrl?: string, realtimeUrl?: string, viewerNetworksFile?: string, fallbackUrl?: string, localAdmissionUrl?: string, devIdentity?: Record<string, string> }} o
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function startLocalFanGateway(o) {
  const peaketEnv = o.env?.PEAKET_ENV;
  if (peaketEnv !== 'local' && peaketEnv !== 'ci') throw new Error(`게이트웨이 대역은 PEAKET_ENV가 local·ci일 때만 돈다(지금 ${peaketEnv ?? '없음'})`);
  const webOrigin = new URL(o.webOrigin).origin;
  const identity = new URL(o.identityUrl);
  if (!o.jwks && !o.jwksUrl) throw new Error('팬 토큰 공개키 묶음(jwks 또는 jwksUrl)이 없다');
  /** @param {string} pathname */
  const targetOf = (pathname) =>
    (pathname === LOCAL_ADMISSION || LOCAL_LAYOUT.test(pathname)) && o.localAdmissionUrl
      ? new URL(o.localAdmissionUrl)
      : pathname.startsWith(ROUTE) || STAFF_ROUTE.test(pathname)
        ? identity
        : o.purchaseUrl && (PURCHASE_ROUTE.test(pathname) || TICKET_CANCELLATION_ROUTE.test(pathname) || REFUND_ROUTE.test(pathname))
          ? new URL(o.purchaseUrl)
          : o.queueUrl && QUEUE_ROUTE.test(pathname)
            ? new URL(o.queueUrl)
            : o.ticketUrl && TICKET_ROUTE.test(pathname)
              ? new URL(o.ticketUrl)
              : o.coreUrl && (PUSH_SUBSCRIPTION_ROUTE.test(pathname) || CORE_WISH_ROUTE.test(pathname))
                ? new URL(o.coreUrl)
                : o.fallbackUrl
                  ? new URL(o.fallbackUrl)
                  : undefined;
  const keys = o.jwks ? createLocalJWKSet(o.jwks) : createRemoteJWKSet(new URL(/** @type {string} */ (o.jwksUrl)), { cacheMaxAge: 5 * 60_000, cooldownDuration: 30_000 });

  /** @param {string | undefined} token */
  async function identityOf(token) {
    if (!token) return undefined;
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: o.issuer, audience: 'fan', typ: 'at+jwt', algorithms: ['ES256'] });
      const { sub, sid, scope, pid, pid_prev: pidPrev } = /** @type {Record<string, unknown>} */ (payload);
      if (typeof sub !== 'string' || !ID_VALUE.test(sub) || typeof sid !== 'string' || !ID_VALUE.test(sid)) return undefined;
      if (scope !== undefined && (typeof scope !== 'string' || !SCOPE_VALUE.test(scope))) return undefined;
      if (pid !== undefined && (typeof pid !== 'string' || !ID_VALUE.test(pid))) return undefined;
      if (pidPrev !== undefined && (typeof pidPrev !== 'string' || !ID_VALUE.test(pidPrev))) return undefined;
      /** @type {Record<string, string>} */
      const h = { 'x-user-id': sub, 'x-session-id': sid, 'x-user-aud': 'fan', 'x-user-scope': typeof scope === 'string' ? scope : '' };
      if (typeof pid === 'string') h['x-user-pid'] = pid;
      if (typeof pidPrev === 'string') h['x-user-pid-prev'] = pidPrev;
      return h;
    } catch {
      return undefined;
    }
  }

  /** 넘길 머리: 연결 머리·쿠키와 바깥에서 온 신원·게이트웨이 머리를 뺀다 @param {import('node:http').IncomingMessage} req */
  function forwardedHeaders(req) {
    /** @type {Record<string, string>} */
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP.has(k) || IDENTITY_HEADER.test(k) || GATEWAY_OWNED.test(k) || k === 'cookie') continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }
    return headers;
  }

  /**
   * 진입 요청을 엣지 대역에 묻는다. 답이 없으면 undefined(그냥 넘긴다)
   * @param {import('node:http').IncomingMessage} req @param {string} uri
   */
  async function askEdge(req, uri) {
    /** @type {Record<string, string>} */
    const cookies = {};
    for (const name of [ACCESS_COOKIE, ARRIVAL_COOKIE]) {
      const value = cookieOf(req.headers.cookie, name);
      if (value) cookies[name] = value;
    }
    try {
      const r = await fetch(new URL('/viewer-request', o.edgeUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: req.method, uri, cookies, authorization: req.headers.authorization }),
        signal: AbortSignal.timeout(EDGE_TIMEOUT_MS),
      });
      return r.ok ? await r.json() : undefined;
    } catch {
      return undefined;
    }
  }

  /** @param {import('node:http').IncomingMessage} req @param {import('node:stream').Duplex} socket @param {Buffer} head */
  async function handleUpgrade(req, socket, head) {
    if (!isLoopbackHost(req.headers.host)) return refuseUpgrade(socket, 421);
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!o.realtimeUrl || !STREAM_ROUTE.test(url.pathname)) return refuseUpgrade(socket, 404);
    if (req.headers.origin !== webOrigin) return refuseUpgrade(socket, 403);
    const verified = await identityOf(cookieOf(req.headers.cookie, ACCESS_COOKIE));
    if (!verified && !o.devIdentity) return refuseUpgrade(socket, 401);
    if (verified && !canBuy(verified)) return refuseUpgrade(socket, 403);
    if (socket.destroyed) return;
    tunnelUpgrade(new URL(o.realtimeUrl), `${url.pathname}${url.search}`, { ...forwardedHeaders(req), ...(verified ?? o.devIdentity) }, socket, head);
  }

  /** @param {import('node:http').IncomingMessage} req @param {number} port */
  async function handle(req, port) {
    // 루프백 주소만 받는다(DNS 리바인딩 방지). 시험의 끊는 중계처럼 앞에 리버스 프록시를 두면 Host의 포트가 대역 포트와
    // 다를 수 있어, 포트까지 맞추지 않고 호스트 이름이 127.0.0.1·localhost인지만 본다(2026-11-23 F-05-2 연결 시험).
    if (!isLoopbackHost(req.headers.host)) return problem(421, 'Misdirected Request');
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    const origin = req.headers.origin;
    const allowed = origin === webOrigin;
    /** @type {Record<string, string>} */
    // Date는 gw-fan처럼 노출한다(화면의 보정 시계가 캐시하지 않는 응답의 Date를 표본으로 쓴다, docs/frontend.md §3.3)
    const cors = allowed
      ? { 'access-control-allow-origin': webOrigin, 'access-control-allow-credentials': 'true', 'access-control-expose-headers': GW_FAN_API_CORS.exposeHeaders.join(', '), vary: 'Origin' }
      : { vary: 'Origin' };
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      if (!allowed) return problem(403, 'Forbidden', cors);
      return {
        status: 204,
        // 허용·노출 머리와 Max-Age는 gw-fan api 정책과 같다(gateway-cors.mjs, 웨이브 끝 리뷰 W7-WIR-06)
        headers: { ...cors, 'access-control-allow-methods': GW_FAN_API_CORS.allowMethods.join(', '), 'access-control-allow-headers': GW_FAN_API_CORS.allowHeaders.map((h) => h.toLowerCase()).join(', '), 'access-control-max-age': String(GW_FAN_API_CORS.maxAgeSeconds), 'cache-control': 'no-store' },
        body: Buffer.alloc(0),
      };
    }
    if (UNSAFE.has(method) && !allowed) return problem(403, 'Forbidden', cors);
    const upstream = targetOf(url.pathname);
    if (!upstream) return problem(404, 'Not Found', cors);
    // 넘길 곳은 설정한 원본 하나뿐이다. 경로만 바꿔 그 원본 안에 머물게 하고, 다른 출처·사용자 정보가 붙은 주소는 받지 않는다(CodeQL js/request-forgery)
    if ((upstream.protocol !== 'http:' && upstream.protocol !== 'https:') || upstream.username || upstream.password) return problem(400, 'Bad Request', cors);
    const target = new URL(`${url.pathname}${url.search}`, upstream.origin);
    if (target.origin !== upstream.origin) return problem(400, 'Bad Request', cors);
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) return problem(413, 'Content Too Large', cors);
      chunks.push(c);
    }
    const headers = forwardedHeaders(req);
    if (url.pathname === REFRESH_PATH && req.headers.cookie) headers.cookie = req.headers.cookie;
    // 신원 머리는 위에서 지웠다. 쿠키가 없고 대역 신원을 켰으면 그 값을 싣는다(local·ci 전용)
    const verified = await identityOf(cookieOf(req.headers.cookie, ACCESS_COOKIE));
    // 구매 경로는 gw-fan-buy처럼 스코프 ticket:buy를 요구한다(검증한 토큰에 없으면 403, 넘기지 않는다. 대역 신원은 개발 편의라 보지 않는다, W7-WIR-06)
    if (verified && o.purchaseUrl && PURCHASE_ROUTE.test(url.pathname) && !canBuy(verified)) return problem(403, 'Forbidden', cors);
    Object.assign(headers, verified ?? o.devIdentity ?? {});
    const viewerAsn = QUEUE_ROUTE.test(url.pathname) ? viewerAsnOf(o.viewerNetworksFile, headers['x-user-id']) : undefined;
    if (viewerAsn) headers[VIEWER_ASN_HEADER] = String(viewerAsn);
    if (o.edgeUrl && method === 'POST' && QUEUE_ENTRY_ROUTE.test(url.pathname)) {
      const edge = await askEdge(req, url.pathname);
      if (edge?.forward === false) {
        return { status: edge.status, headers: { ...edge.headers, ...cors, ...(edge.setCookies.length > 0 ? { 'set-cookie': edge.setCookies } : {}) }, body: Buffer.from(edge.body) };
      }
      if (edge?.unsigned) headers['x-peaket-arrival'] = 'unsigned';
      const arrival = cookieOf(req.headers.cookie, ARRIVAL_COOKIE);
      if (arrival) headers.cookie = `${ARRIVAL_COOKIE}=${arrival}`;
    }
    let res;
    try {
      // 넘길 곳의 hostname·port는 설정(upstream)에서만 온다. 요청 URL은 path에만 쓴다(CodeQL js/request-forgery)
      res = await forward(upstream, `${target.pathname}${target.search}`, method, headers, ['GET', 'HEAD'].includes(method) ? undefined : Buffer.concat(chunks));
    } catch {
      return problem(502, 'Bad Gateway', cors);
    }
    /** @type {Record<string, string | string[]>} */
    const out = { ...cors, 'x-content-type-options': 'nosniff' };
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined || HOP.has(k) || DECODED.has(k) || k.startsWith('access-control-')) continue;
      out[k] = v;
    }
    if (!res.headers['cache-control']) out['cache-control'] = 'no-store';
    return { status: res.status, headers: out, body: res.body };
  }

  /** @type {number} */
  let boundPort = 0;
  const server = createServer((req, res) => {
    handle(req, boundPort).then(
      (r) => {
        res.writeHead(r.status, r.headers);
        res.end(r.body);
      },
      () => {
        const p = problem(500, 'Internal Server Error');
        res.writeHead(p.status, p.headers);
        res.end(p.body);
      },
    );
  });
  /** 이어 둔 실시간 연결. 닫을 때 함께 끊는다(HTTP 서버의 close는 업그레이드한 소켓을 끊지 않고 기다린다) @type {Set<import('node:stream').Duplex>} */
  const upgraded = new Set();
  server.on('upgrade', (req, socket, head) => {
    upgraded.add(socket);
    socket.once('close', () => upgraded.delete(socket));
    socket.on('error', () => socket.destroy());
    handleUpgrade(req, socket, head).catch(() => socket.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 0, '127.0.0.1', () => resolve(undefined));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('주소를 얻지 못했다');
  boundPort = addr.port;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of upgraded) socket.destroy();
      }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (/** @type {string} */ k) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k}이(가) 없다`);
    return v;
  };
  const started = await startLocalFanGateway({
    port: Number(process.argv[2] ?? 18930),
    identityUrl: need('PEAKET_IDENTITY_HTTP'),
    webOrigin: need('PEAKET_WEB_ORIGIN'),
    ...(process.env.PEAKET_LOCAL_DEV_IDENTITY ? { jwks: { keys: [] } } : { jwksUrl: need('PEAKET_FAN_TOKEN_JWKS_URL') }),
    issuer: need('PEAKET_TOKEN_ISSUER'),
    env: process.env,
    ...(process.env.PEAKET_PURCHASE_HTTP ? { purchaseUrl: process.env.PEAKET_PURCHASE_HTTP } : {}),
    ...(process.env.PEAKET_QUEUE_HTTP ? { queueUrl: process.env.PEAKET_QUEUE_HTTP } : {}),
    ...(process.env.PEAKET_LOCAL_EDGE_HTTP ? { edgeUrl: process.env.PEAKET_LOCAL_EDGE_HTTP } : {}),
    ...(process.env.PEAKET_TICKET_HTTP ? { ticketUrl: process.env.PEAKET_TICKET_HTTP } : {}),
    ...(process.env.PEAKET_CORE_HTTP ? { coreUrl: process.env.PEAKET_CORE_HTTP } : {}),
    ...(process.env.PEAKET_REALTIME_HTTP ? { realtimeUrl: process.env.PEAKET_REALTIME_HTTP } : {}),
    ...(process.env.PEAKET_LOCAL_VIEWER_NETWORKS_FILE ? { viewerNetworksFile: process.env.PEAKET_LOCAL_VIEWER_NETWORKS_FILE } : {}),
    ...(process.env.PEAKET_MOCK_HTTP ? { fallbackUrl: process.env.PEAKET_MOCK_HTTP } : {}),
    ...(process.env.PEAKET_LOCAL_ADMISSION_HTTP ? { localAdmissionUrl: process.env.PEAKET_LOCAL_ADMISSION_HTTP } : {}),
    ...(process.env.PEAKET_LOCAL_DEV_IDENTITY ? { devIdentity: JSON.parse(process.env.PEAKET_LOCAL_DEV_IDENTITY) } : {}),
  });
  // 소비자 웹의 NEXT_PUBLIC_API_ORIGIN(대기열을 넘기면 NEXT_PUBLIC_QUEUE_ORIGIN·NEXT_PUBLIC_QUEUE_FILES_ORIGIN도)에 이 값을 넣는다(빌드 때 들어간다)
  console.log(`게이트웨이 대역: ${started.url} → ${process.env.PEAKET_IDENTITY_HTTP}`);
}
