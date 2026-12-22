// 관제 콘솔 화면 진입 게이트(local·ci 개발·미리보기 서버, ADR-0360). SPA라 화면 HTML을 내보내기 전에 쿠키를 보고
// 비로그인이면 /login으로 보낸다. 그러면 보호 화면(셸·대시보드)이 잠깐 보였다가 바뀌는 일이 없다.
// 접근 토큰 검증은 ops-proxy와 같은 규칙(ES256·typ at+jwt·iss·aud ops·exp)을 쓴다. identity 주소가 없으면 쿠키 유무만 본다(대역).
import { accessTokenOf, identityHeadersOf, jwksReader } from './ops-proxy.mjs';

const ISSUER_DEFAULT = 'https://identity.peaket.example';
const ASSET = /\.(?:js|mjs|css|map|json|png|jpe?g|gif|svg|ico|webp|avif|woff2?|txt|webmanifest|xml)$/i;
const ASSET_PREFIXES = ['/assets/', '/remotes/', '/static/', '/node_modules/'];

/** 셸 화면 경로인가(정적 자산·로그인·미리보기·API가 아니면 화면이다) */
export function isProtectedConsolePath(pathname) {
  if (!pathname || pathname === '/') return true;
  if (pathname === '/login' || pathname.startsWith('/login/')) return false;
  // 메일 링크로 여는 초대 수락·잠금 해제는 로그인 전에 쓴다(d5 §7.1)
  if (pathname === '/invite' || pathname === '/unlock') return false;
  if (pathname === '/preview' || pathname.startsWith('/preview/')) return false;
  if (pathname === '/v1/ops' || pathname.startsWith('/v1/ops/') || pathname.startsWith('/_t/')) return false;
  if (ASSET_PREFIXES.some((p) => pathname.startsWith(p))) return false;
  if (ASSET.test(pathname)) return false;
  return true;
}

/**
 * 화면 진입 게이트를 만든다.
 * @param {Record<string, string | undefined>} [env]
 */
export function consoleAccessGate(env = process.env) {
  const target = env.PEAKET_IDENTITY_PROXY_TARGET?.trim();
  let keyOf;
  if (target) {
    const base = new URL(target);
    if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
      throw new Error(`PEAKET_IDENTITY_PROXY_TARGET은 루프백 http 주소여야 한다: ${target}`);
    }
    keyOf = jwksReader(base);
  }
  const issuer = env.PEAKET_IDENTITY_ISSUER?.trim() || ISSUER_DEFAULT;

  const authorized = async (req) => {
    const token = accessTokenOf(req);
    if (!token) return false;
    if (!keyOf) return true;
    const headers = await identityHeadersOf(token, keyOf, { issuer, nowMs: Date.now() });
    return headers !== undefined;
  };

  const middleware = (req, res, next) => {
    if (req.method !== 'GET') return next();
    let pathname;
    try {
      pathname = new URL(req.originalUrl ?? req.url ?? '/', 'http://localhost').pathname;
    } catch {
      return next();
    }
    if (!isProtectedConsolePath(pathname)) return next();
    void authorized(req).then(
      (ok) => {
        if (ok) {
          next();
          return;
        }
        res.writeHead(302, { location: '/login', 'cache-control': 'no-store' });
        res.end();
      },
      () => {
        res.writeHead(302, { location: '/login', 'cache-control': 'no-store' });
        res.end();
      },
    );
  };

  return { authorized, middleware };
}
