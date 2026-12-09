// F-01-12-kind: 웹 검색 화면이 보낸 사건이 게이트웨이·수집기를 지나 Prometheus 지표로 보이는지 보는 시험 V-T56 ⑤ K5
// (F-01-12, OPS-070, ADR-0439, ADR-0271 결정 20, docs/verification.md V-T56 ⑤, docs/frontend.md §5.16).
// 로컬 전용이다. CI kind 잡에는 넣지 않는다(D-3) — 웹 운영 빌드와 Playwright가 무거워 잡 한도(90분)에 가깝다.
// 화면은 실제 운영 빌드(serverCommand(web,'prod'))를 띄우고, 검색 API만 고정 응답으로 바꾼다(계획 D-5).
// 브라우저가 보낸 `/_t/rum` 본문은 CloudFront 대역(원본 확인·x-peaket-app: web)이 바이트·Content-Type 그대로 gw-fan에 넘긴다.
// 실행(저장소 뿌리):
//   pnpm --filter @peaket/web... build
//   pnpm --dir tools/web-checks install --frozen-lockfile && pnpm --dir tools/web-checks exec playwright install chromium
//   node tools/local/cluster.mjs gateways && node tools/local/cluster.mjs observability && node tools/local/cluster.mjs telemetry-ingest
//   node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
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

test('V-T56 ⑤ K5 웹 검색 화면이 보낸 사건이 지표로 보인다', { timeout: 900_000 }, async () => {
  assert.ok(existsSync(BUILD_ID), `웹 운영 빌드가 없다: ${BUILD_ID}. 먼저 pnpm --filter @peaket/web... build를 돌린다`);
  const c = loadContract();
  const base = `http://127.0.0.1:${portOf(WEB, 'prod')}`;
  const pageOrigin = base;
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
  try {
    await until('웹 운영 빌드 서버', async () => {
      const r = await fetch(`${base}/search?q=${encodeURIComponent(SEARCH_TERM)}`, { redirect: 'manual' });
      return r.status === 200;
    }, 180_000);

    browser = await pw.chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    // 검색 API만 고정 응답(교차 출처라 CORS 허용 머리를 함께 준다). 이 흐름의 유일한 시험은 아니고, 검색 결과를 그리게 하는 준비다
    await page.route('**/v1/search*', async (route) => {
      const origin = route.request().headers()['origin'] ?? pageOrigin;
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

    // 브라우저가 보낸 /_t/rum을 받아 CloudFront 대역 머리를 붙여 gw-fan에 그대로 넘긴다
    const forwarded = [];
    await page.route('**/_t/rum', async (route) => {
      const body = route.request().postDataBuffer() ?? Buffer.alloc(0);
      const postData = route.request().postData() ?? '';
      const contentType = route.request().headers()['content-type'] ?? '';
      const upstream = await forwardRum(c, body, contentType);
      forwarded.push({ body, postData, contentType, upstream });
      await route.fulfill({ status: upstream.status, body: '' });
    });

    await page.goto(`${base}/search?q=${encodeURIComponent(SEARCH_TERM)}`, { waitUntil: 'load' });
    // 결과를 본다: 결과 제목 '검색 결과 1개'가 보인다(검색 API 고정 응답)
    await page.getByRole('heading', { name: /검색 결과\s*1\s*개/ }).waitFor({ state: 'visible', timeout: 30_000 });

    // 결과를 본 뒤 화면을 떠난다. pagehide가 검색 품질 묶음을 보낸다
    const before = await sumValue(searchQuery);
    await page.goto(`${base}/`);
    await until('검색 품질 /_t/rum 전달', async () => forwarded.some((f) => {
      try {
        return JSON.parse(f.body.toString('utf8')).counters?.some((x) => x.name === 'search_results_shown_total');
      } catch {
        return false;
      }
    }));
    await page.close();

    const searchFlushes = forwarded.filter((f) => {
      try {
        return JSON.parse(f.body.toString('utf8')).counters?.some((x) => x.name === 'search_results_shown_total');
      } catch {
        return false;
      }
    });
    assert.equal(searchFlushes.length, 1, `검색 품질 묶음이 ${searchFlushes.length}번 갔다`);
    const [flush] = searchFlushes;
    // 넘긴 본문은 브라우저가 보낸 원문과 바이트로 같고 Content-Type도 그대로다(문자열로 풀었다 다시 인코딩하지 않는다)
    assert.ok(Buffer.from(flush.postData, 'utf8').equals(flush.body), '넘긴 본문이 원문과 바이트로 다르다');
    assert.equal(flush.body.length, Buffer.byteLength(flush.postData, 'utf8'), '본문 바이트 수');
    assert.equal(flush.upstream.status, 204, `gw-fan 응답 ${flush.upstream.status}: ${flush.upstream.text.slice(0, 200)}`);
    assert.equal(flush.upstream.text, '');
    assert.ok(flush.body.length > 0, '빈 본문을 넘겼다');
    assert.ok(flush.contentType.startsWith('application/json'), `Content-Type ${flush.contentType}`);
    const text = flush.body.toString('utf8');
    assert.ok(!text.includes(SEARCH_TERM), '본문에 검색어가 들어갔다');
    assert.ok(!text.includes('?q='), '본문에 쿼리 문자열이 들어갔다');
    const parsed = JSON.parse(text);
    assert.equal(parsed.app, 'web');
    assert.equal(parsed.route, '/search');
    const expected = (parsed.counters ?? [])
      .filter((x) => x.name === 'search_results_shown_total')
      .reduce((sum, x) => sum + Number(x.value ?? 0), 0);
    assert.ok(expected >= 1, `counters 합 ${expected}`);

    await until('search_results_shown_total 증가', async () => (await sumValue(searchQuery)) - before === expected);
    assert.equal((await sumValue(searchQuery)) - before, expected, '본문 counters 합과 정확히 같아야 한다');
  } finally {
    await browser?.close();
    server.kill();
    if (process.platform === 'win32' && server.pid) spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
    await new Promise((r) => api.close(r));
    if (server.exitCode && server.exitCode !== 0) process.stderr.write(`웹 서버가 ${server.exitCode}로 끝났다: ${serverLog.slice(-2_000)}\n`);
  }
});
