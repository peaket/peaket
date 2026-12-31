#!/usr/bin/env node
// 스캐너 API 로컬 게이트웨이 대역(local 전용). 로컬에는 gw-scanner(Envoy)가 없어,
// 스캐너 앱이 scanner-api로 보낸 요청을 받아 경로에 맞는 identity-svc·ticket-svc·purchase-svc(매표소)로 넘긴다.
// - 공개 경로(기기 승인·토큰·기기 등록·기기에서 로그아웃)는 토큰 없이 넘긴다.
// - 기기 증명만으로 받는 선택 경로(scans·queue-reports)는 토큰이 있으면 검증한다.
// - 나머지 스태프 경로는 Authorization: DPoP 토큰을 staff 공개키 묶음으로 검증해 gw-scanner처럼 신원 머리를 싣는다.
//   (X-User-Id·X-Session-Id·X-User-Aud·X-User-Scope·X-User-Jkt(cnf.jkt)). DPoP 증명 자체는 ticket-svc ScannerGuard가 확인한다.
// 쓰는 법: node tools/local/scanner-gateway.mjs [포트]
import { createServer, request as httpRequest } from 'node:http';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const IDENTITY_HEADER = /^x[-_]user[-_]|^x[-_]session[-_]id$/i;
const GATEWAY_OWNED = /^(x[-_]peaket[-_]|x[-_]forwarded[-_]|forwarded$|x[-_]real[-_]ip$)/i;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWKS_CACHE_MS = 300_000;
const PUBLIC_PATHS = new Set(['/v1/scanner/device-authorizations', '/v1/scanner/token', '/v1/scanner/device-enrollments']);
const OPTIONAL_PREFIXES = ['/v1/scanner/scans', '/v1/scanner/queue-reports'];
const IDENTITY_PATHS = new Set(['/v1/scanner/device-authorizations', '/v1/scanner/token']);
/** 기기에서 로그아웃(DELETE /v1/scanner/sessions/{sessionId}). 기기 증명만 받고 identity-svc가 처리한다 */
const SIGN_OUT_PREFIX = '/v1/scanner/sessions';
/** 매표소(ADR-0648, deploy/gateways/routes/gw-scanner.yaml과 같은 나눔) */
const PURCHASE_PREFIXES = ['/v1/scanner/box-offices', '/v1/scanner/walkup-sales', '/v1/scanner/invitations', '/v1/scanner/paper-exchange'];
const UNAUTHORIZED = '{"type":"about:blank","title":"Unauthorized","status":401}';

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

export function isScannerPublicPath(pathname) {
  return PUBLIC_PATHS.has(pathname) || under(pathname, SIGN_OUT_PREFIX);
}

export function isScannerOptionalPath(pathname) {
  return OPTIONAL_PREFIXES.some((p) => under(pathname, p));
}

/** 이 경로를 맡는 서비스 */
export function scannerServiceOf(pathname) {
  if (IDENTITY_PATHS.has(pathname) || under(pathname, SIGN_OUT_PREFIX)) return 'identity';
  if (PURCHASE_PREFIXES.some((p) => under(pathname, p))) return 'purchase';
  return 'ticket';
}

function loopbackBase(target, name) {
  const base = new URL(target);
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error(`${name}은(는) 루프백 http 주소여야 한다: ${target}`);
  return base;
}

/** Authorization: DPoP <token> (gw-scanner extractFrom) */
function staffTokenOf(req) {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return undefined;
  return /^DPoP[ \t]+(\S+)$/i.exec(auth)?.[1];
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
  if (claims.iss !== o.issuer || !aud.includes('scanner')) return undefined;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= o.nowMs) return undefined;
  if (typeof claims.nbf === 'number' && claims.nbf * 1000 > o.nowMs) return undefined;
  const jkt = claims.cnf?.jkt;
  if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string' || !UUID.test(claims.sub) || !UUID.test(claims.sid) || typeof jkt !== 'string' || jkt === '') return undefined;
  return {
    'x-user-id': claims.sub,
    'x-session-id': claims.sid,
    'x-user-aud': 'scanner',
    'x-user-scope': typeof claims.scope === 'string' ? claims.scope : '',
    'x-user-jkt': jkt,
  };
}

function jwksReader(base) {
  let cache = { at: 0, keys: [] };
  const load = async () => {
    const r = await fetch(new URL('/internal/jwks/staff.json', base), { redirect: 'error' });
    if (!r.ok) throw new Error(`스태프 공개키 묶음을 읽지 못했다(${r.status})`);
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

/**
 * @param {Record<string, string | undefined>} env
 */
export function scannerGateway(env = process.env) {
  const identity = loopbackBase(env.PEAKET_IDENTITY_HTTP || 'http://127.0.0.1:28080', 'PEAKET_IDENTITY_HTTP');
  const ticket = loopbackBase(env.PEAKET_TICKET_HTTP || 'http://127.0.0.1:28087', 'PEAKET_TICKET_HTTP');
  const purchase = loopbackBase(env.PEAKET_PURCHASE_HTTP || 'http://127.0.0.1:28083', 'PEAKET_PURCHASE_HTTP');
  const issuer = env.PEAKET_IDENTITY_ISSUER?.trim() || 'https://identity.peaket.example';
  const keyOf = jwksReader(identity);

  function problem(res, status, body, extra = {}) {
    res.writeHead(status, { 'content-type': 'application/problem+json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
    res.end(body);
  }

  return (req, res) => {
    const url = req.url ?? '/';
    if (url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end('{"ok":true}');
      return;
    }
    const pathname = url.split('?')[0];
    if (!pathname.startsWith('/v1/scanner/')) {
      problem(res, 404, '{"type":"about:blank","title":"Not Found","status":404}');
      return;
    }
    const base = { identity, purchase, ticket }[scannerServiceOf(pathname)];
    const isPublic = isScannerPublicPath(pathname);
    const token = staffTokenOf(req);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP.has(k) || IDENTITY_HEADER.test(k) || GATEWAY_OWNED.test(k)) continue;
      headers[k] = v;
    }
    Object.assign(headers, {
      'x-peaket-app': 'scanner',
      'x-forwarded-for': (req.socket.remoteAddress ?? '127.0.0.1').replace(/^::ffff:/, ''),
    });

    const forward = (extra) => {
      req.pause();
      Object.assign(headers, extra);
      const up = httpRequest(
        { host: base.hostname.replace(/^\[|\]$/g, ''), port: base.port || 80, method: req.method, path: url, headers },
        (r) => {
          const out = {};
          for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !HOP.has(k)) out[k] = v;
          res.writeHead(r.statusCode ?? 502, out);
          r.on('data', (c) => res.write(c));
          r.on('end', () => res.end());
        },
      );
      up.on('error', () => {
        if (!res.headersSent) problem(res, 502, '{"type":"about:blank","title":"Bad Gateway","status":502}');
        else res.end();
      });
      res.on('close', () => up.destroy());
      req.pipe(up);
    };

    if (isPublic || token === undefined) {
      if (!isPublic && !isScannerOptionalPath(pathname)) {
        problem(res, 401, UNAUTHORIZED, { 'www-authenticate': 'DPoP error="invalid_token"' });
        return;
      }
      forward({});
      return;
    }
    void identityHeadersOf(token, keyOf, { issuer, nowMs: Date.now() }).then(
      (identityHeaders) => {
        if (!identityHeaders) {
          problem(res, 401, UNAUTHORIZED, { 'www-authenticate': 'DPoP error="invalid_token"' });
          return;
        }
        forward(identityHeaders);
      },
      () => problem(res, 401, UNAUTHORIZED, { 'www-authenticate': 'DPoP error="invalid_token"' }),
    );
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 4013);
  const server = createServer(scannerGateway(process.env));
  server.listen(port, '127.0.0.1', () => console.log(`스캐너 API 로컬 게이트웨이: http://localhost:${port}`));
}
