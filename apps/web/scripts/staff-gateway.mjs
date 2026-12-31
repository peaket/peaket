// 로컬 스태프 게이트웨이 대역(ADR-0490). 로컬에는 gw-staff를 올리지 않아(ADR-0573 결정 5) 스태프 호스트의 /v1/staff*·/v1/device-approval*·/v1/staff/identity/access-tokens와
// 스태프 화면이 읽는 공개 회차 요약(/v1/events/*)을 identity-svc·core-svc로 넘긴다. 스태프 쿠키(__Secure-peaket_staff_at)만 검증하고 aud=staff만 받는다.
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose';
import { GW_FAN_API_CORS } from './gateway-cors.mjs';

const ACCESS_COOKIE = '__Secure-peaket_staff_at';
const REFRESH_PATH = '/v1/staff/identity/access-tokens';
const IDENTITY_ROUTE = /^\/v1\/(?:staff-assignments|staff-invitation-lookups|staff-invitation-acceptances|staff-invitation-rejections|device-approval-lookups|device-approvals|identity\/verifications|identity\/scanner-sessions)(?:\/|$)/;
const EVENTS_ROUTE = /^\/v1\/events\/[^/]+(?:\/|$)/;
const IDENTITY_HEADER = /^x[-_]user[-_]|^x[-_]session[-_]id$/i;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host', 'content-length']);
const GATEWAY_OWNED = /^(x[-_]peaket[-_]|x[-_]forwarded[-_]|forwarded$|x[-_]real[-_]ip$|traceparent$|tracestate$|baggage$)/i;
const DECODED = new Set(['content-encoding', 'content-length']);
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ID_VALUE = /^[\x21-\x7e]{1,1024}$/;
const MAX_BODY = 1024 * 1024;

function cookieOf(header, name) {
  for (const part of (header ?? '').split(';')) {
    const s = part.trim();
    if (s.startsWith(`${name}=`)) return s.slice(name.length + 1);
  }
  return undefined;
}
const problem = (status, title, headers = {}) => ({
  status,
  headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  body: Buffer.from(JSON.stringify({ type: 'about:blank', title, status })),
});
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
function forward(upstream, path, method, headers, body) {
  return new Promise((resolve, reject) => {
    const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send({ hostname: upstream.hostname, port: upstream.port, path, method, headers: { ...headers, host: upstream.host, 'accept-encoding': 'identity' } }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        try {
          resolve({ status: r.statusCode ?? 502, headers: r.headers, body: decodeBody(Buffer.concat(chunks), r.headers['content-encoding']) });
        } catch {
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

export async function startLocalStaffGateway(o) {
  if (o.env?.PEAKET_ENV !== 'local' && o.env?.PEAKET_ENV !== 'ci') throw new Error('스태프 게이트웨이 대역은 PEAKET_ENV가 local·ci일 때만 돈다');
  const staffOrigin = new URL(o.staffOrigin).origin;
  const identity = new URL(o.identityUrl);
  const core = o.coreUrl ? new URL(o.coreUrl) : null;
  if (!o.jwks && !o.jwksUrl) throw new Error('스태프 토큰 공개키 묶음이 없다');
  const keys = o.jwks ? createLocalJWKSet(o.jwks) : createRemoteJWKSet(new URL(o.jwksUrl), { cacheMaxAge: 5 * 60_000, cooldownDuration: 30_000 });
  const targetOf = (pathname) => {
    if (IDENTITY_ROUTE.test(pathname) || pathname === REFRESH_PATH) return identity;
    if (core && EVENTS_ROUTE.test(pathname)) return core;
    return null;
  };
  async function identityOf(token) {
    if (!token) return undefined;
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: o.issuer, audience: 'staff', typ: 'at+jwt', algorithms: ['ES256'] });
      const { sub, sid } = payload;
      if (typeof sub !== 'string' || !ID_VALUE.test(sub) || typeof sid !== 'string' || !ID_VALUE.test(sid)) return undefined;
      return { 'x-user-id': sub, 'x-session-id': sid, 'x-user-aud': 'staff', 'x-user-scope': '' };
    } catch {
      return undefined;
    }
  }
  async function handle(req, port) {
    const host = (req.headers.host ?? '').toLowerCase();
    const hostname = host.split(':')[0];
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') return problem(421, 'Misdirected Request');
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    const origin = req.headers.origin;
    const allowed = origin === staffOrigin;
    const cors = allowed
      ? { 'access-control-allow-origin': staffOrigin, 'access-control-allow-credentials': 'true', 'access-control-expose-headers': GW_FAN_API_CORS.exposeHeaders.join(', '), vary: 'Origin' }
      : { vary: 'Origin' };
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      if (!allowed) return problem(403, 'Forbidden', cors);
      return {
        status: 204,
        headers: { ...cors, 'access-control-allow-methods': GW_FAN_API_CORS.allowMethods.join(', '), 'access-control-allow-headers': GW_FAN_API_CORS.allowHeaders.map((h) => h.toLowerCase()).join(', '), 'access-control-max-age': String(GW_FAN_API_CORS.maxAgeSeconds), 'cache-control': 'no-store' },
        body: Buffer.alloc(0),
      };
    }
    if (UNSAFE.has(method) && !allowed) return problem(403, 'Forbidden', cors);
    const upstream = targetOf(url.pathname);
    if (!upstream) return problem(404, 'Not Found', cors);
    const target = new URL(`${url.pathname}${url.search}`, upstream.origin);
    if (target.origin !== upstream.origin) return problem(400, 'Bad Request', cors);
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) return problem(413, 'Content Too Large', cors);
      chunks.push(c);
    }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP.has(k) || IDENTITY_HEADER.test(k) || GATEWAY_OWNED.test(k) || k === 'cookie') continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }
    if (url.pathname === REFRESH_PATH && req.headers.cookie) headers.cookie = req.headers.cookie;
    const verified = await identityOf(cookieOf(req.headers.cookie, ACCESS_COOKIE));
    Object.assign(headers, verified ?? {});
    let res;
    try {
      res = await forward(upstream, `${target.pathname}${target.search}`, method, headers, ['GET', 'HEAD'].includes(method) ? undefined : Buffer.concat(chunks));
    } catch {
      return problem(502, 'Bad Gateway', cors);
    }
    const out = { ...cors, 'x-content-type-options': 'nosniff' };
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined || HOP.has(k) || DECODED.has(k) || k.startsWith('access-control-')) continue;
      out[k] = v;
    }
    if (!res.headers['cache-control']) out['cache-control'] = 'no-store';
    return { status: res.status, headers: out, body: res.body };
  }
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
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 0, '127.0.0.1', () => resolve(undefined));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('주소를 얻지 못했다');
  boundPort = addr.port;
  return { url: `http://127.0.0.1:${addr.port}`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (k) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k}이(가) 없다`);
    return v;
  };
  const started = await startLocalStaffGateway({
    port: Number(process.argv[2] ?? 18931),
    identityUrl: need('PEAKET_IDENTITY_HTTP'),
    staffOrigin: need('PEAKET_STAFF_WEB_ORIGIN'),
    jwksUrl: need('PEAKET_STAFF_TOKEN_JWKS_URL'),
    issuer: need('PEAKET_TOKEN_ISSUER'),
    ...(process.env.PEAKET_CORE_HTTP ? { coreUrl: process.env.PEAKET_CORE_HTTP } : {}),
    env: process.env,
  });
  console.log(`스태프 게이트웨이 대역: ${started.url} → ${process.env.PEAKET_IDENTITY_HTTP}`);
}
