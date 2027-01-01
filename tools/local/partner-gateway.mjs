#!/usr/bin/env node
// 파트너 콘솔 로컬 게이트웨이 대역(local 전용). 로컬에는 gw-partner(Envoy)가 없어,
// 파트너 앱이 partner-api로 보낸 요청을 받아 경로에 맞는 서비스(identity·core·ops·payment·purchase·ticket)로 넘긴다.
// - 액세스 쿠키(__Secure-peaket_partner_at)를 identity 공개키 묶음으로 검증해 gw-partner처럼 신원 머리를 싣는다.
// - 공개 경로(로그인·토큰 갱신·초대 수락·잠금 해제)는 토큰 없이 identity-svc로 넘긴다.
// - 파트너 앱 출처에만 자격 증명 CORS를 열고, 쓰기 요청은 Origin이 다르면 403으로 거절한다.
// 쓰는 법: node tools/local/partner-gateway.mjs [포트]
import { createServer, request as httpRequest } from 'node:http';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ACCESS_COOKIE = '__Secure-peaket_partner_at';
const IDENTITY_HEADER = /^x[-_]user[-_]|^x[-_]session[-_]id$/i;
const GATEWAY_OWNED = /^(x[-_]peaket[-_]|x[-_]forwarded[-_]|forwarded$|x[-_]real[-_]ip$)/i;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const JWKS_CACHE_MS = 300_000;
const IDENTITY_ISSUER = process.env.PEAKET_IDENTITY_ISSUER?.trim() || 'https://identity.peaket.example';

const PUBLIC_EXACT = new Set(['/v1/partner/auth/sessions']);
const PUBLIC_PREFIXES = [
  '/v1/partner/auth/access-tokens',
  '/v1/partner/auth/unlock-links',
  '/v1/partner/auth/unlocks',
  '/v1/partner/auth/invitation-acceptances',
  '/v1/partner/auth/invitation-completions',
  '/v1/partner/auth/invitation-passkey-registrations',
  '/v1/partner/auth/invitation-passkeys',
  '/v1/partner/auth/invitation-passwords',
  '/v1/partner/auth/invitation-totp-confirmations',
  '/v1/partner/auth/invitation-totp-enrollments',
];
const IDENTITY_EVENT = /^\/v1\/partner\/events\/[^/]+\/(?:staff|staff-invitations)(?:\/|$)/;
const TICKET_EVENT = /^\/v1\/partner\/events\/[^/]+\/(?:device-placements|flags|gate-status)(?:\/|$)/;
const OPS_EVENT = /^\/v1\/partner\/events\/[^/]+\/(?:cancellation|live-snapshot|fraud-report|report|report-pace|recommendations)(?:\/|$)/;
/** 매표소 판매 켜기와 판매 기록(ADR-0648·0692), 유보석, 날짜별 판매표(ADR-0720) */
const PURCHASE_EVENT = /^\/v1\/partner\/events\/[^/]+\/(?:box-office(?:-sales)?|daily-sales|reserved-seats|reservable-seats|reserved-seat-releases|reserved-seat-schedule|invitations|invitation-cancellations)$/;
const PAYMENT_EVENT = /^\/v1\/partner\/events\/[^/]+\/(?:settlements|settlement-exports|settlement-compensation)(?:\/|$)/;
const PAYMENT_PREFIXES = ['/v1/partner/payout-account', '/v1/partner/product-settlements', '/v1/partner/settlements'];

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

/** 경로를 맡는 서비스. 정본은 deploy/gateways/routes/gw-partner.yaml이다 */
export function partnerServiceOf(pathname) {
  if (under(pathname, '/v1/partner/auth') || under(pathname, '/v1/partner/team-accounts') || under(pathname, '/v1/partner/staff') || IDENTITY_EVENT.test(pathname)) return 'identity';
  if (TICKET_EVENT.test(pathname)) return 'ticket';
  if (OPS_EVENT.test(pathname)) return 'ops';
  if (PURCHASE_EVENT.test(pathname)) return 'purchase';
  if (PAYMENT_EVENT.test(pathname) || PAYMENT_PREFIXES.some((p) => under(pathname, p))) return 'payment';
  return pathname.startsWith('/v1/partner/') ? 'core' : undefined;
}

export function isPublicPartnerPath(method, pathname) {
  if (PUBLIC_EXACT.has(pathname) && (method === 'POST' || method === 'HEAD' || method === 'OPTIONS')) return true;
  return PUBLIC_PREFIXES.some((p) => under(pathname, p));
}

function loopbackBase(target, name) {
  const base = new URL(target);
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error(`${name}은(는) 루프백 http 주소여야 한다: ${target}`);
  return base;
}

function accessTokenOf(req) {
  const cookie = req.headers.cookie;
  if (typeof cookie === 'string') {
    for (const part of cookie.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === ACCESS_COOKIE) return part.slice(i + 1).trim();
    }
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return undefined;
}

const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

export async function identityHeadersOf(token, keyOf, o) {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  let header;
  let claims;
  try {
    header = b64json(parts[0]);
    claims = b64json(parts[1]);
  } catch {
    return undefined;
  }
  if (header?.alg !== 'ES256' || header.typ !== 'at+jwt' || typeof header.kid !== 'string') return undefined;
  const jwk = await keyOf(header.kid);
  if (!jwk) return undefined;
  let ok = false;
  try {
    ok = verifySignature('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'));
  } catch {
    return undefined;
  }
  if (!ok || !claims || typeof claims !== 'object') return undefined;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== o.issuer || !aud.includes('partner')) return undefined;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= o.nowMs) return undefined;
  if (typeof claims.nbf === 'number' && claims.nbf * 1000 > o.nowMs) return undefined;
  if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string' || !UUID.test(claims.sub) || !UUID.test(claims.sid)) return undefined;
  return {
    'x-user-id': claims.sub,
    'x-session-id': claims.sid,
    'x-user-aud': 'partner',
    'x-user-scope': typeof claims.scope === 'string' ? claims.scope : '',
    'x-user-token-exp': String(claims.exp),
  };
}

function jwksReader(base) {
  let cache = { at: 0, keys: [] };
  const load = async () => {
    const r = await fetch(new URL('/internal/jwks/admin.json', base), { redirect: 'error' });
    if (!r.ok) throw new Error(`관리 공개키 묶음을 읽지 못했다(${r.status})`);
    const body = await r.json();
    cache = { at: Date.now(), keys: Array.isArray(body?.keys) ? body.keys : [] };
  };
  return async (kid) => {
    try {
      if (Date.now() - cache.at > JWKS_CACHE_MS) await load();
      let k = cache.keys.find((x) => x.kid === kid);
      if (!k) {
        await load();
        k = cache.keys.find((x) => x.kid === kid);
      }
      return k;
    } catch {
      return undefined;
    }
  };
}

const UNAUTHORIZED = '{"type":"https://peaket.example/problems/unauthorized","title":"로그인이 필요합니다","status":401}';

/**
 * @param {Record<string, string | undefined>} env
 */
export function partnerGateway(env = process.env) {
  const identity = loopbackBase(env.PEAKET_IDENTITY_HTTP || 'http://127.0.0.1:28080', 'PEAKET_IDENTITY_HTTP');
  const core = loopbackBase(env.PEAKET_CORE_HTTP || 'http://127.0.0.1:28081', 'PEAKET_CORE_HTTP');
  const ops = loopbackBase(env.PEAKET_OPS_HTTP || core.href, 'PEAKET_OPS_HTTP');
  const payment = loopbackBase(env.PEAKET_PAYMENT_HTTP || core.href, 'PEAKET_PAYMENT_HTTP');
  const ticket = loopbackBase(env.PEAKET_TICKET_HTTP || core.href, 'PEAKET_TICKET_HTTP');
  const purchase = loopbackBase(env.PEAKET_PURCHASE_HTTP || core.href, 'PEAKET_PURCHASE_HTTP');
  const appOrigin = (env.PEAKET_PARTNER_APP_ORIGIN || 'http://localhost:3001').replace(/\/+$/, '');
  const allowedOrigins = new Set([appOrigin, appOrigin.replace('localhost', '127.0.0.1')]);
  const issuer = env.PEAKET_IDENTITY_ISSUER?.trim() || IDENTITY_ISSUER;
  const keyOf = jwksReader(identity);

  const targets = { identity, core, ops, payment, ticket, purchase };
  const targetOf = (pathname) => targets[partnerServiceOf(pathname)];

  function corsHeaders(req) {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !allowedOrigins.has(origin)) return {};
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-expose-headers': 'Content-Disposition, ETag, Retry-After, WWW-Authenticate, X-Trace-Id',
      vary: 'Origin',
    };
  }

  function problem(res, status, body, extra = {}) {
    res.writeHead(status, { 'content-type': 'application/problem+json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
    res.end(body);
  }

  async function identityFor(req, pathname) {
    if (isPublicPartnerPath((req.method ?? 'GET').toUpperCase(), pathname)) return {};
    const token = accessTokenOf(req);
    if (!token) return null;
    const headers = await identityHeadersOf(token, keyOf, { issuer, nowMs: Date.now() });
    return headers ?? null;
  }

  return (req, res) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      if (req.method === 'OPTIONS' || UNSAFE.has((req.method ?? 'GET').toUpperCase())) {
        problem(res, 403, '{"type":"https://peaket.example/problems/origin-forbidden","title":"허용되지 않은 출처입니다","status":403}');
        return;
      }
    }
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') {
      const requested = req.headers['access-control-request-headers'];
      res.writeHead(204, {
        ...cors,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': typeof requested === 'string' && requested ? requested : 'content-type, authorization, x-reauth-token, idempotency-key, if-match, x-request-id',
        'access-control-max-age': '7200',
        'cache-control': 'no-store',
      });
      res.end();
      return;
    }
    const url = req.url ?? '/';
    if (url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end('{"ok":true}');
      return;
    }
    const pathname = url.split('?')[0];
    const base = targetOf(pathname);
    if (!base) {
      problem(res, 404, '{"type":"https://peaket.example/problems/not-found","title":"찾을 수 없습니다","status":404}');
      return;
    }
    req.pause();
    void identityFor(req, pathname).then(
      (identityHeaders) => {
        if (identityHeaders === null) {
          problem(res, 401, UNAUTHORIZED, { 'www-authenticate': 'Bearer', ...cors });
          req.resume();
          return;
        }
        const headers = {};
        for (const [k, v] of Object.entries(req.headers)) {
          if (v === undefined || HOP.has(k) || IDENTITY_HEADER.test(k) || GATEWAY_OWNED.test(k)) continue;
          headers[k] = v;
        }
        Object.assign(headers, identityHeaders, {
          'x-peaket-app': 'partner',
          'x-forwarded-for': (req.socket.remoteAddress ?? '127.0.0.1').replace(/^::ffff:/, ''),
        });
        const up = httpRequest(
          { host: base.hostname.replace(/^\[|\]$/g, ''), port: base.port || 80, method: req.method, path: url, headers },
          (r) => {
            const out = { ...cors };
            for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !HOP.has(k)) out[k] = v;
            res.writeHead(r.statusCode ?? 502, out);
            r.on('data', (c) => res.write(c));
            r.on('end', () => res.end());
          },
        );
        up.on('error', () => {
          if (!res.headersSent) problem(res, 502, '{"type":"https://peaket.example/problems/upstream-unavailable","title":"파트너 API에 닿지 못했습니다","status":502}', cors);
          else res.end();
        });
        res.on('close', () => up.destroy());
        req.pipe(up);
      },
      () => {
        problem(res, 401, UNAUTHORIZED, { 'www-authenticate': 'Bearer', ...cors });
        req.resume();
      },
    );
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 4012);
  const server = createServer(partnerGateway(process.env));
  server.listen(port, '127.0.0.1', () => console.log(`파트너 API 로컬 게이트웨이: http://localhost:${port}`));
}
