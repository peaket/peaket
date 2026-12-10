// F-01-12-kind: 웹 검색 화면이 보낸 사건이 게이트웨이·수집기를 지나 Prometheus 지표로 보이는지 보는 시험 V-T56 ⑤ K5
// (F-01-12, OPS-070, ADR-0439, ADR-0271 결정 20, docs/verification.md V-T56 ⑤, docs/frontend.md §5.16).
// 로컬 전용이다. CI kind 잡에는 넣지 않는다(D-3) — 웹 운영 빌드와 Playwright가 무거워 잡 한도(90분)에 가깝다.
// 화면은 실제 운영 빌드(serverCommand(web,'prod'))를 띄우고, 검색 API만 고정 응답으로 바꾼다(계획 D-5).
// 시험 안 edge 대역(CloudFront 몫)이 페이지 출처가 되어 실제 pagehide가 보낸 `POST /_t/rum`의 원문 바이트를 받고,
// CloudFront 머리(원본 확인·x-peaket-app: web)를 붙여 실제 gw-fan에 그대로 넘긴다. 나머지 요청은 웹 운영 서버로 넘긴다.
// 실행(저장소 뿌리):
//   pnpm --filter @peaket/web... build
//   pnpm --dir tools/web-checks install --frozen-lockfile && pnpm --dir tools/web-checks exec playwright install chromium
//   node tools/local/cluster.mjs gateways && node tools/local/cluster.mjs observability && node tools/local/cluster.mjs telemetry-ingest
//   node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import https from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { kubectl } from '../cluster.mjs';
import { loadContract } from './gateway-client.mjs';
import { APPS, portOf, serverCommand } from '../../web-checks/seed-css/apps.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = APPS.find((a) => a.name === 'web');
const BUILD_ID = join(REPO, 'apps', 'web', '.next', 'BUILD_ID');
const SEARCH_TERM = `e2e-검색-${Date.now().toString(36)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, cond, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await cond().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`기다림 한도: ${what}`);
    await sleep(500);
  }
}

/** Prometheus API 서버 프록시 */
async function prom(query) {
  const raw = await kubectl(
    ['get', '--raw', `/api/v1/namespaces/observability/services/prometheus:9090/proxy/api/v1/query?query=${encodeURIComponent(query)}`],
    { quiet: true },
  );
  return JSON.parse(raw);
}
async function sumValue(query) {
  const r = await prom(query);
  return Number(r.data?.result?.[0]?.value?.[1] ?? 0);
}

/** 검색 API 고정 응답(브라우저 쪽은 Playwright가, 서버 쪽은 아래 고정 API 서버가 답한다) */
const searchPage = {
  items: [
    {
      productionId: 'e2e-production',
      eventId: '11111111-1111-4111-8111-111111111111',
      title: `E2E ${SEARCH_TERM}`,
      genre: '콘서트',
      posterAlt: 'E2E 포스터',
      placeName: 'E2E 공연장',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-02',
      saleStatus: 'ON_SALE',
    },
  ],
  page: 1,
  limit: 20,
  total: 1,
  totalCapped: false,
  totalPages: 1,
};
const homeFeed = { banners: [], upcoming: [], onSale: [], themes: [], places: [], generatedAt: new Date().toISOString() };

/** 그대로 넘기지 않는 연결 단위 머리(RFC 9110 hop-by-hop) */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/** CloudFront 대역: 브라우저가 보낸 본문을 바이트 그대로 gw-fan에 넘긴다 */
function forwardRum(c, body, contentType) {
  return new Promise((resolveUpstream, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port: c.ports['gw-fan'],
        servername: c.hosts.api,
        method: 'POST',
        path: '/_t/rum',
        headers: {
          host: c.hosts.api,
          'content-type': contentType,
          'content-length': body.length,
          'x-peaket-origin-verify': c.originVerify,
          'x-peaket-app': 'web',
          'x-forwarded-for': '203.0.113.31',
        },
        ...(c.caPem ? { ca: c.caPem } : { rejectUnauthorized: false }),
        agent: false,
        timeout: 20_000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => resolveUpstream({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('gw-fan 전달 시간 넘김')));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * 시험 안 edge 대역(계획 §4): 페이지 출처가 되어 같은 출처 `POST /_t/rum`을 원문 바이트로 받아 기록하고
 * 실제 gw-fan에 넘긴다. 그 밖의 요청은 웹 운영 서버로 메서드·경로·머리·본문·응답을 그대로 넘긴다.
 * Playwright route가 아니라 실제 네트워크 수신자에서 받으므로 pagehide keepalive도 빠지지 않는다.
 */
async function startEdge({ webBase, c }) {
  const rums = [];
  const failures = [];
  const sockets = new Set();
  let edgeBase = '';
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      failures.push({ method: req.method, url: req.url, message: err instanceof Error ? err.message : String(err) });
      if (!res.writableEnded) {
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('edge 대역 처리 오류');
      }
    });
  });
  // 브라우저가 끊은 요청(req.destroyed)은 화면 이동의 정상 부산물이라 넘긴다. 그 밖의 오류는 failures에 남겨 시험이 까닭을 보이게 한다
  async function handle(req, res) {
    if (req.method === 'POST' && req.url === '/_t/rum') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] ?? '');
      const declared = req.headers['content-length'];
      const record = { url: req.url, body, contentType, contentLength: declared === undefined ? undefined : Number(declared), upstream: undefined, error: undefined };
      rums.push(record);
      try {
        record.upstream = await forwardRum(c, body, contentType);
      } catch (err) {
        record.error = err instanceof Error ? err.message : String(err);
        throw err;
      }
      res.writeHead(record.upstream.status);
      res.end();
      return;
    }
    const target = new URL(req.url ?? '/', webBase);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP_BY_HOP.has(k)));
    headers.host = target.host;
    await new Promise((resolveProxy) => {
      const up = httpRequest(target, { method: req.method, headers, agent: false }, (upRes) => {
        const out = Object.fromEntries(Object.entries(upRes.headers).filter(([k]) => !HOP_BY_HOP.has(k)));
        // Next가 절대 주소로 리다이렉트하면 Location만 edge 출처로 바꾼다(이 흐름은 상대 주소라 거의 쓰이지 않는다)
        if (edgeBase && typeof out.location === 'string' && out.location.startsWith(webBase)) out.location = `${edgeBase}${out.location.slice(webBase.length)}`;
        res.writeHead(upRes.statusCode ?? 502, out);
        upRes.pipe(res);
        upRes.on('end', resolveProxy);
        upRes.on('error', (err) => {
          if (!req.destroyed) failures.push({ method: req.method, url: req.url, message: `웹 서버 응답: ${err.message}` });
          resolveProxy();
        });
      });
      up.on('error', (err) => {
        if (!req.destroyed) failures.push({ method: req.method, url: req.url, message: `웹 서버 전달: ${err.message}` });
        if (!res.writableEnded) {
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('웹 운영 서버에 닿지 못했다');
        }
        resolveProxy();
      });
      req.on('aborted', () => up.destroy());
      req.pipe(up);
    });
  }
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  edgeBase = `http://127.0.0.1:${server.address().port}`;
  return {
    base: edgeBase,
    rums,
    failures,
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    },
  };
}

/** 받은 원문 바이트가 검색 품질 묶음(RumSample 판 2, counters에 search_results_shown_total)인가 */
function isSearchQuality(record) {
  try {
    const parsed = JSON.parse(record.body.toString('utf8'));
    return Array.isArray(parsed.counters) && parsed.counters.some((x) => x.name === 'search_results_shown_total');
  } catch {
    return false;
  }
}

test('V-T56 ⑤ K5 웹 검색 화면이 보낸 사건이 지표로 보인다', { timeout: 900_000 }, async () => {
  assert.ok(existsSync(BUILD_ID), `웹 운영 빌드가 없다: ${BUILD_ID}. 먼저 pnpm --filter @peaket/web... build를 돌린다`);
  const c = loadContract();
  const webBase = `http://127.0.0.1:${portOf(WEB, 'prod')}`;
  const searchQuery = 'sum(search_results_shown_total{app="web",route="/search"})';

  // 서버 쪽(홈·검색의 서버 그리기)이 부르는 고정 API. 브라우저의 검색 호출은 Playwright가 가로챈다
  const api = createServer((req, res) => {
    const isSearch = String(req.url ?? '').startsWith('/v1/search');
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(isSearch ? searchPage : homeFeed));
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const apiOrigin = `http://127.0.0.1:${api.address().port}`;

  const { command, env } = serverCommand(WEB, 'prod');
  const server = spawn(command, {
    cwd: join(REPO, 'tools', 'web-checks'),
    shell: true,
    env: { ...process.env, ...env, PEAKET_API_ORIGIN: apiOrigin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += String(d)));
  server.stderr.on('data', (d) => (serverLog += String(d)));

  // Playwright는 tools/web-checks 작업 공간의 것을 쓴다(queue-cors.e2e.mjs와 같은 법)
  const req = createRequire(join(REPO, 'tools', 'web-checks', 'package.json'));
  const pwMod = await import(pathToFileURL(req.resolve('@playwright/test')).href);
  const pw = pwMod.default ?? pwMod;
  let browser;
  const edge = await startEdge({ webBase, c });
  try {
    await until('웹 운영 빌드 서버', async () => {
      const r = await fetch(`${webBase}/search?q=${encodeURIComponent(SEARCH_TERM)}`, { redirect: 'manual' });
      return r.status === 200;
    }, 180_000);

    browser = await pw.chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    // 검색 API만 고정 응답(교차 출처라 CORS 허용 머리를 함께 준다). 이 흐름의 유일한 시험은 아니고, 검색 결과를 그리게 하는 준비다
    await page.route('**/v1/search*', async (route) => {
      const origin = route.request().headers()['origin'] ?? edge.base;
      const requested = route.request().headers()['access-control-request-headers'];
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        headers: {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET, OPTIONS',
          'access-control-allow-headers': requested ?? 'content-type',
          'access-control-expose-headers': 'Content-Type',
          'access-control-max-age': '600',
        },
        body: JSON.stringify(searchPage),
      });
    });

    // K5-FIX ①: 검색 화면이 edge 대역 뒤 운영 빌드에서 결과 1개를 그린다(page.goto 응답 200·제목 보임)
    const searchResponse = await page.goto(`${edge.base}/search?q=${encodeURIComponent(SEARCH_TERM)}`, { waitUntil: 'load' });
    assert.equal(searchResponse?.status(), 200, `검색 화면 응답 ${searchResponse?.status()} (edge 오류: ${JSON.stringify(edge.failures.slice(0, 3))})`);
    await page.getByRole('heading', { name: /검색 결과\s*1\s*개/ }).waitFor({ state: 'visible', timeout: 30_000 });

    // 결과를 본 뒤 진짜 전체 이동으로 화면을 떠난다. pagehide가 검색 품질 묶음을 보낸다(인위 디스패치 아님)
    const before = await sumValue(searchQuery);
    await page.goto(`${edge.base}/`);

    // K5-FIX ②: 실제 pagehide가 보낸 POST /_t/rum을 edge 대역이 받았다(정확한 경로, 쿼리 없음, 본문 바이트 > 0)
    const flush = await until('검색 품질 /_t/rum 전달·gw-fan 응답', async () => edge.rums.find((r) => isSearchQuality(r) && (r.upstream || r.error)));
    assert.equal(flush.error, undefined, `gw-fan 전달 실패: ${flush.error}`);
    assert.equal(flush.url, '/_t/rum', `edge가 받은 URL ${flush.url}`);
    assert.ok(flush.body.length > 0, '빈 본문이 왔다');
    if (flush.contentLength !== undefined) {
      assert.equal(flush.contentLength, flush.body.length, `content-length ${flush.contentLength}와 받은 바이트 ${flush.body.length}가 다르다`);
    }

    // K5-FIX ④: edge가 CloudFront 머리를 붙여 실제 gw-fan에 넘겼고 204·빈 본문을 받았다
    assert.ok(flush.upstream, 'gw-fan으로 넘기지 않았다');
    assert.equal(flush.upstream.status, 204, `gw-fan 응답 ${flush.upstream.status}: ${flush.upstream.text.slice(0, 200)}`);
    assert.equal(flush.upstream.text, '');
    assert.ok(flush.contentType.startsWith('application/json'), `Content-Type ${flush.contentType}`);

    // 검색 품질 묶음은 한 번만 간다(기존 단언 유지)
    const searchFlushes = edge.rums.filter(isSearchQuality);
    assert.equal(searchFlushes.length, 1, `검색 품질 묶음이 ${searchFlushes.length}번 갔다`);

    // K5-FIX ⑥: edge가 받은 원문 바이트·URL에 검색어·쿼리 문자열이 없다(프라이버시, 기존 단언을 바이트로 유지)
    assert.ok(!flush.body.includes(Buffer.from(SEARCH_TERM, 'utf8')), '본문 바이트에 검색어가 들어갔다');
    assert.ok(!flush.body.includes(Buffer.from('?q=')), '본문 바이트에 쿼리 문자열이 들어갔다');
    assert.equal(flush.url, '/_t/rum');

    // K5-FIX ③: 본문이 계약 RumSample 판 2 모양이다(app web, route /search, search_results_shown_total 합 ≥ 1)
    const text = flush.body.toString('utf8');
    const parsed = JSON.parse(text);
    assert.equal(parsed.schemaVersion, 2);
    assert.equal(parsed.app, 'web');
    assert.equal(parsed.route, '/search');
    assert.ok(Array.isArray(parsed.counters), 'counters가 없다');
    assert.ok(parsed.counters.some((x) => x.name === 'search_results_shown_total'), 'search_results_shown_total이 없다');
    const expected = (parsed.counters ?? [])
      .filter((x) => x.name === 'search_results_shown_total')
      .reduce((sum, x) => sum + Number(x.value ?? 0), 0);
    assert.ok(expected >= 1, `counters 합 ${expected}`);

    // K5-FIX ⑤: Prometheus가 본문 counters 합만큼 정확히 늘었다
    await until('search_results_shown_total 증가', async () => (await sumValue(searchQuery)) - before === expected);
    const after = await sumValue(searchQuery);
    assert.equal(after - before, expected, '본문 counters 합과 정확히 같아야 한다');
    // 증거 요약(검색어·본문은 찍지 않는다): edge 수신 바이트, gw-fan 응답, counters 합, Prometheus 증가 전/후
    console.log(`K5 증거: edge 수신 ${flush.body.length}B url=${flush.url} content-type=${flush.contentType} gw-fan=${flush.upstream.status} counters 합=${expected} Prometheus ${before}→${after}(+${after - before})`);
    await page.close();
  } finally {
    await browser?.close();
    await edge.close();
    // Windows에서 셸로 띄운 웹 서버는 자식(next start)까지 taskkill로 정리한다. 먼저 server.kill()을 부르면 셸이 사라져 /t가 자식을 못 찾는다
    if (process.platform === 'win32' && server.pid) spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
    else server.kill();
    await new Promise((r) => api.close(r));
    if (server.exitCode && server.exitCode !== 0) process.stderr.write(`웹 서버가 ${server.exitCode}로 끝났다: ${serverLog.slice(-2_000)}\n`);
  }
});
