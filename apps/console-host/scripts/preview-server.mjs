// 관제 콘솔 미리보기 서버(local·ci 전용, ADR-0360 결정 6·12). 운영 빌드(dist/, 원격 dist/remotes/ 포함)를 그대로 내고,
// 운영 배포 응답 헤더 정책과 같은 헤더(staticAppHeaders('console'): 묶음 C CSP를 막는 모드, Trusted Types는 보고 모드)를 붙인다.
// 화면 경로는 index.html로 돌린다(앱 안 라우터). PEAKET_OPS_PROXY_TARGET을 주면 /v1/ops/를 실제 ops-svc로, PEAKET_IDENTITY_PROXY_TARGET도 주면 /v1/ops/auth/*를 identity-svc로 넘긴다(scripts/ops-proxy.mjs).
// 캐시: 화면 HTML과 원격 목록(remotes.json)은 매번 확인(no-cache), 원격 진입 파일은 경로에 sha가 있어 해시 붙은 자산처럼 오래 캐시한다(ADR-0361 결정 3).
// 포렌식: PEAKET_PREVIEW_FORENSICS_DIST=<apps/forensics 운영 빌드 폴더>를 주면 /forensics를 그 빌드(operating.html)와 COEP를 더한 헤더로 낸다(forensic-replay §6.8). 없으면 다른 경로와 같다.
// 실행: pnpm --filter @peaket/console-host build && PEAKET_OPS_API_ORIGIN=http://localhost:4173 PEAKET_OPS_PROXY_TARGET=http://127.0.0.1:3000 \
//       pnpm --filter @peaket/console-host preview [포트, 기본 4173]
// HTTPS: PEAKET_PREVIEW_TLS_PFX=<localhost PFX 경로>와 PEAKET_PREVIEW_TLS_PFX_PASSPHRASE를 주면 node:https로 낸다(무대 도구 전용).
//        없으면 지금처럼 HTTP다. PFX 만드는 법은 tools/web-checks/console-commands/README.md.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consoleForensicsHeaders, consoleLoginHeaders, staticAppHeaders } from '@peaket/config/headers/security-headers.mjs';
import { opsProxyMiddleware } from './ops-proxy.mjs';
import { consoleAccessGate, isProtectedConsolePath } from './access-gate.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** 매번 확인하는 파일(산출물 폴더 기준 경로). 나머지는 이름이나 경로에 해시·sha가 있다 */
const NO_CACHE = new Set(['index.html', 'operating.html', 'remotes.json']);

/**
 * 미리보기 서버를 만든다(시험이 포트 0으로 띄울 수 있다)
 * @param {{ env?: Record<string, string | undefined>, dist?: string }} [o]
 */
export function createPreviewServer(o = {}) {
  const env = o.env ?? process.env;
  const dist = o.dist ?? root;
  const opsApi = env.PEAKET_OPS_API_ORIGIN;
  const headers = staticAppHeaders('console', opsApi ? { origins: { opsApi } } : {});
  const loginHeaders = consoleLoginHeaders(opsApi ? { origins: { opsApi } } : {});
  const forensicsDist = env.PEAKET_PREVIEW_FORENSICS_DIST?.trim() ? path.resolve(env.PEAKET_PREVIEW_FORENSICS_DIST.trim()) : undefined;
  const forensicsHeaders = consoleForensicsHeaders(opsApi ? { origins: { opsApi } } : {});
  const proxy = opsProxyMiddleware(env);
  const gate = consoleAccessGate(env);
  const handler = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://preview.local');
    // CSP·Trusted Types 보고를 받는 자리(preview는 저장하지 않고 204로 받는다). 이 자리가 없으면 브라우저가
    // report-to csp POST를 405로 받아 콘솔에 'Failed to load resource' 오류를 남긴다(WebKit에서 확인).
    if (url.pathname === '/_t/csp') {
      if (req.method === 'POST') {
        req.resume();
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      res.writeHead(405, { allow: 'POST' });
      res.end();
      return;
    }
    if (proxy && url.pathname.startsWith('/v1/ops/')) {
      proxy(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    // 비로그인 화면 요청은 SPA 셸을 내보내기 전에 /login으로 보낸다(보호 화면이 잠깐 보이지 않게)
    if (req.method === 'GET' && isProtectedConsolePath(url.pathname) && !(await gate.authorized(req).catch(() => false))) {
      res.writeHead(302, { ...headers, location: '/login', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    // 포렌식 페이지는 콘솔 셸과 다른 문서라 뿌리 폴더·셸 파일·헤더를 통째로 바꾼다
    const forensics = forensicsDist && /^\/forensics(?:\/|$)/.test(url.pathname);
    const site = forensics
      ? { root: forensicsDist, shell: 'operating.html', headers: forensicsHeaders, path: url.pathname.slice('/forensics'.length) }
      : { root: dist, shell: 'index.html', headers: url.pathname === '/login' ? loginHeaders : headers, path: url.pathname };
    const rel = decodeURIComponent(site.path).replace(/^\/+/, '');
    let file = path.resolve(site.root, rel);
    const inside = path.relative(path.resolve(site.root), file);
    if (inside.startsWith('..') || path.isAbsolute(inside)) {
      res.writeHead(400);
      res.end();
      return;
    }
    const isAsset = path.extname(file) !== '';
    if (!isAsset || !existsSync(file) || !statSync(file).isFile()) {
      // 파일이 아닌 화면 경로는 앱 셸로, 없는 자산은 404
      if (isAsset) {
        res.writeHead(404, site.headers);
        res.end();
        return;
      }
      file = path.join(site.root, site.shell);
    }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const cache = NO_CACHE.has(path.relative(site.root, file).split(path.sep).join('/')) ? 'no-cache' : 'public, max-age=31536000, immutable';
    res.writeHead(200, { ...site.headers, 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff' });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  };
  const safe = (req, res) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, headers);
      res.end();
    });
  };
  const pfx = env.PEAKET_PREVIEW_TLS_PFX?.trim();
  if (pfx) return createHttpsServer({ pfx: readFileSync(pfx), passphrase: env.PEAKET_PREVIEW_TLS_PFX_PASSPHRASE || undefined }, safe);
  return createServer(safe);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
  const scheme = process.env.PEAKET_PREVIEW_TLS_PFX ? 'https' : 'http';
  createPreviewServer().listen(port, '127.0.0.1', () => console.log(`관제 콘솔 미리보기: ${scheme}://localhost:${port}`));
}
