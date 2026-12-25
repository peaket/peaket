// 첫 화면 JS 예산(docs/frontend.md §5.8 '첫 JS' 열, BUILD_ORDER BAS-220): 앱 다섯의 운영 빌드에서 첫 화면 HTML이 싣는 스크립트
// (`<script src>`·modulepreload·script preload)를 받아 gzip 크기를 경로 묶음 예산과 견준다. 브라우저를 띄우지 않는다.
// Next.js 경로마다 실리는 덩어리 이름이 빌드마다 바뀌는 해시라 파일 경로로 고르는 size-limit 대신 HTML에서 모은다(CSS 열과 같은 까닭).
// 대기실 경량 페이지(FE-T1)는 파일 이름이 정해져 있어 size-limit이 본다(apps/web/queue-room/.size-limit.json).
// 예산을 넘은 경로는 이 숫자를 다시 정하는 wbs 7.5.2까지 기준선 + 1kB [가정]를 넘지 않게만 막는다(js-baseline.json).
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { APPS, HOST, portOf, scriptSrcs, sessionHeaders } from '../seed-css/apps.mjs';
import { gzipKB } from '../seed-css/check-css.mjs';
import { loadJsBudgets, repoRoot } from '../lib/canon.mjs';
import { liveDetail, signInPartner } from '../reflow/partner-api.mjs';
import { JS_OVER_BUDGET_MARGIN, jsLimit } from './limits.mjs';

const budgets = loadJsBudgets();
const baseline = JSON.parse(readFileSync(new URL('./js-baseline.json', import.meta.url), 'utf8')).pages ?? {};
const sizesDir = new URL('../reports/sizes-js/', import.meta.url);

for (const app of APPS) {
  const origin = `http://${HOST}:${portOf(app, 'prod')}`;
  for (const page of app.pages) {
    const key = `${app.name} ${page.path}`;
    test(`§5.8 첫 JS ${key}: 첫 화면 JS(gzip)가 '${page.row}' 예산(넘은 경로는 기준선 + ${JS_OVER_BUDGET_MARGIN}kB) 안이다`, async ({ request }) => {
      const res = await request.get(origin + page.path, { maxRedirects: 0, headers: sessionHeaders(app.name) });
      expect(res.status(), `${origin}${page.path} HTML`).toBe(200);
      const srcs = scriptSrcs(await res.text());
      expect(srcs.length, '스크립트가 없다').toBeGreaterThan(0);
      const files = [];
      for (const src of srcs) {
        const js = await request.get(new URL(src, origin + page.path).href);
        expect(js.status(), src).toBe(200);
        files.push(await js.text());
      }
      const kb = gzipKB(files);
      const budget = budgets.get(page.row);
      expect(budget, `§5.8에 '${page.row}' 행이 없다`).toBeDefined();
      const limit = jsLimit(budget, baseline[key]);
      mkdirSync(sizesDir, { recursive: true });
      const record = { key, row: page.row, kB: kb, budget, limit, overBudget: kb > budget, files: files.length };
      writeFileSync(new URL(`${key.replace(/[^A-Za-z0-9-]+/g, '_')}.json`, sizesDir), `${JSON.stringify(record)}\n`);
      expect(kb, `${key}: ${kb}kB > 한도 ${limit}kB(§5.8 '${page.row}' 첫 JS ${budget}kB)`).toBeLessThanOrEqual(limit);
    });
  }
}

/** 첫 화면 HTML이 가리키는 스크립트 본문을 모두 받는다(CIFIX-WB ①·②). 크기·표지 모두 이 본문에서 본다 */
async function firstScriptBodies(request, pagePath, appName = 'web') {
  const app = APPS.find((a) => a.name === appName);
  const origin = `http://${HOST}:${portOf(app, 'prod')}`;
  const res = await request.get(origin + pagePath, { maxRedirects: 0, headers: sessionHeaders(appName) });
  expect(res.status(), `${origin}${pagePath} HTML`).toBe(200);
  const srcs = scriptSrcs(await res.text());
  expect(srcs.length, '스크립트가 없다').toBeGreaterThan(0);
  const bodies = [];
  for (const src of srcs) {
    const js = await request.get(new URL(src, origin + pagePath).href);
    expect(js.status(), src).toBe(200);
    bodies.push(await js.text());
  }
  return bodies;
}

test('CIFIX-WB ① F-05-2 월렛 첫 HTML 스크립트에 Dexie·qrcode·부스 재발급 표지가 없고 첫 JS가 166kB 이하다', async ({ request }) => {
  const path = '/my/tickets';
  const bodies = await firstScriptBodies(request, path);
  const text = bodies.join('\n');
  for (const mark of ['peaket-wallet', 'qrcode', 'booth-reverifications']) {
    expect.soft(text.includes(mark), `${path} 첫 JS에 '${mark}' 표지가 있다(BoothReissueLive·entities/wallet·qrcode가 첫 화면에 실렸다)`).toBe(false);
  }
  const kb = gzipKB(bodies);
  const key = `web ${path}`;
  const budget = budgets.get('월렛');
  const limit = jsLimit(budget, baseline[key]);
  mkdirSync(sizesDir, { recursive: true });
  writeFileSync(new URL('web_my_tickets_markers.json', sizesDir), `${JSON.stringify({ key, kB: kb, budget, limit, markers: ['peaket-wallet', 'qrcode', 'booth-reverifications'], files: bodies.length })}\n`);
  expect(kb, `${key}: ${kb}kB > 한도 ${limit}kB(월렛 예산 ${budget}kB, 기준선 ${baseline[key]}kB)`).toBeLessThanOrEqual(limit);
});

test('CIFIX-WB ② F-05-11 결제 첫 HTML 스크립트에 부정 예매 표지가 없고 첫 JS가 §5.8 결제 예산 이하다', async ({ request }) => {
  const path = '/booking/evt-lumen-1025/checkout';
  const bodies = await firstScriptBodies(request, path);
  const text = bodies.join('\n');
  for (const mark of ['MACRO_BOT', '자동화 프로그램(매크로·봇)']) {
    expect.soft(text.includes(mark), `${path} 첫 JS에 '${mark}' 표지가 있다(entities/appeal이 결제 첫 화면에 실렸다)`).toBe(false);
  }
  const kb = gzipKB(bodies);
  const key = `web ${path}`;
  const budget = budgets.get('결제 화면');
  const limit = jsLimit(budget, baseline[key]);
  mkdirSync(sizesDir, { recursive: true });
  writeFileSync(new URL('web_checkout_markers.json', sizesDir), `${JSON.stringify({ key, kB: kb, budget, limit, markers: ['MACRO_BOT', '자동화 프로그램(매크로·봇)'], files: bodies.length })}\n`);
  expect(kb, `${key}: ${kb}kB > 한도 ${limit}kB(§5.8 결제 화면 첫 JS ${budget}kB)`).toBeLessThanOrEqual(limit);
});

/** 좌석맵 에디터의 늦게 싣는 덩어리 예산(gzip KB, docs/frontend.md §5.6 표 300KB [가정]) */
const EDITOR_LAZY_KB = 300;
const EDITOR_PATH = '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01/seatmap';
/** Konva 배포 파일에만 있는 글자(Stage를 만들 때 붙이는 클래스 이름) */
const KONVA_MARK = 'konvajs-content';

test('FE-T46 ⑬ 에디터 경로 첫 JS에 Konva가 없고 늦게 싣는 에디터 덩어리 합이 300KB 이하다', async ({ page, request }) => {
  const partner = APPS.find((a) => a.name === 'partner');
  const origin = `http://${HOST}:${portOf(partner, 'prod')}`;
  const res = await request.get(origin + EDITOR_PATH, { maxRedirects: 0, headers: sessionHeaders('partner') });
  expect(res.status()).toBe(200);
  const initial = scriptSrcs(await res.text()).map((s) => new URL(s, origin + EDITOR_PATH).pathname);
  const initialText = [];
  for (const p of initial) initialText.push(await (await request.get(origin + p)).text());
  expect(initialText.some((t) => t.includes(KONVA_MARK)), '첫 화면 JS에 Konva가 들었다').toBe(false);
  // 브라우저로 열어 늦게 받은 덩어리를 잰다. 파트너 API는 공연은 있고 배치본은 없음(404)으로 답한다(시작 화면까지 그린다)
  await page.route('https://partner-api.peaket.example/**', (r) => {
    const own = /^\/v1\/partner\/productions\/([^/]+)$/.exec(new URL(r.request().url()).pathname);
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' };
    if (own) return r.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ ...liveDetail([]), productionId: own[1] }) });
    return r.fulfill({ status: 404, headers: { ...headers, 'content-type': 'application/problem+json' }, body: '{"type":"https://peaket.example/problems/not-found","status":404}' });
  });
  const lazy = [];
  page.on('response', async (r) => {
    if (r.request().resourceType() !== 'script') return;
    const path = new URL(r.url()).pathname;
    if (initial.includes(path)) return;
    try {
      lazy.push({ path, text: (await r.body()).toString('utf8') });
    } catch {
      // 본문을 못 읽는 응답은 건너뛴다
    }
  });
  // 시작 화면 → 빈 캔버스 → JSON 내보내기(에디터 Worker를 띄운다): 캔버스·도구·Worker 덩어리를 모두 받는다
  page.on('worker', (w) => w.url() && lazy.push({ path: new URL(w.url()).pathname, text: '' }));
  await signInPartner(page);
  await page.goto(origin + EDITOR_PATH);
  await expect(page.getByRole('heading', { name: '어떻게 시작할까요?' })).toBeVisible();
  await page.getByRole('button', { name: /빈 캔버스에서 그리기/ }).click();
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'JSON으로 내보내기' }).click()]);
  await page.waitForLoadState('networkidle');
  // Worker 안에서 받은 덩어리(부트스트랩과 모듈)는 같은 출처 파일이라 주소로 다시 받아 잰다
  for (const x of lazy.filter((l) => l.text === '')) x.text = await (await request.get(origin + x.path)).text();
  const kb = gzipKB(lazy.map((x) => x.text));
  mkdirSync(sizesDir, { recursive: true });
  writeFileSync(new URL('partner_editor_lazy.json', sizesDir), `${JSON.stringify({ key: `partner ${EDITOR_PATH} lazy`, kB: kb, budget: EDITOR_LAZY_KB, files: lazy.length })}\n`);
  // 늦게 받은 덩어리가 없거나 Konva가 없으면 가르기가 틀렸다
  expect(lazy.length, '늦게 받은 덩어리가 없다').toBeGreaterThan(0);
  expect(lazy.some((x) => x.text.includes(KONVA_MARK)), '늦게 받은 덩어리에 Konva가 없다').toBe(true);
  expect(kb, `늦게 싣는 에디터 덩어리 ${kb}kB > ${EDITOR_LAZY_KB}kB`).toBeLessThanOrEqual(EDITOR_LAZY_KB);
});

// F0112L ⑥ 오류 SDK는 첫 JS에 들지 않는다(FIX-sentry-lazy-2026-12-14, OPS-070, INF-010, docs/frontend.md §5.8 '관측 라이브러리의 몫')
/** SDK의 전역 듣기 통합이 사건에 붙이는 이름. 최소화해도 글자로 남는다(DSN을 넣은 빌드에서 찾아지는 것은 error-sdk.spec.mjs가 본다) */
const ERROR_SDK_MARK = 'auto.browser.global_handlers';
/** 공개 DSN이 있는 빌드에만 첫 JS에 남는 시작 조각의 몫(kB, 정본 §5.8 '0.5kB [가정] 이하'). 이 검사는 DSN 없는 빌드를 재므로 더해서 본다 */
const ERROR_STARTER_SHARE_KB = 0.5;
/** 브라우저 오류를 Sentry로 모으는 앱 넷(observability §11)과 그 운영 빌드가 브라우저에 내는 폴더 */
const ERROR_APPS = { web: '.next/static', partner: '.next/static', console: 'dist', scanner: 'dist' };

/** 폴더 아래 모든 자바스크립트 파일의 본문(소스 맵은 배포하지 않으므로 뺀다) */
function scriptsUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.m?js$/.test(e.name))
    .map((e) => ({ file: path.relative(dir, path.join(e.parentPath, e.name)), text: readFileSync(path.join(e.parentPath, e.name), 'utf8') }));
}

for (const [name, dist] of Object.entries(ERROR_APPS)) {
  const app = APPS.find((a) => a.name === name);

  test(`F0112L ⑥ ${name}: 공개 DSN이 없는 운영 빌드의 산출 폴더 어디에도 오류 SDK가 없다`, () => {
    const scripts = scriptsUnder(path.join(repoRoot, app.dir, dist));
    expect(scripts.length, `${app.dir}/${dist}에 스크립트가 없다`).toBeGreaterThan(0);
    expect(scripts.filter((s) => s.text.includes(ERROR_SDK_MARK)).map((s) => s.file)).toEqual([]);
  });

  for (const page of app.pages) {
    const key = `${name} ${page.path}`;
    test(`F0112L ⑥ ${key}: 잰 첫 JS에 시작 조각 몫 ${ERROR_STARTER_SHARE_KB}kB를 더해도 한도 안이다`, async ({ request }) => {
      const kb = gzipKB(await firstScriptBodies(request, page.path, name));
      const limit = jsLimit(budgets.get(page.row), baseline[key]);
      const withStarter = Math.round((kb + ERROR_STARTER_SHARE_KB) * 10) / 10;
      expect(withStarter, `${key}: ${kb}kB + 시작 조각 ${ERROR_STARTER_SHARE_KB}kB > 한도 ${limit}kB`).toBeLessThanOrEqual(limit);
    });
  }
}

test('F0112L ⑥ 월렛·로그인 첫 JS에 후기 신고 화면의 글자가 실리지 않는다', async ({ request }) => {
  // 오류 화면(error.tsx)이 안내 화면 묶음 전체를 가져오면 미리보기 상태 목록이 모든 경로에 실린다. 글자는 후기 신고 모달의 것이다(FR-024)
  const mark = '신고기관 바로가기';
  for (const p of ['/my/tickets', '/login']) {
    const text = (await firstScriptBodies(request, p)).join('\n');
    expect.soft(text.includes(mark), `${p} 첫 JS에 '${mark}'가 있다`).toBe(false);
  }
  // 짝 확인: 같은 빌드의 다른 덩어리에는 그 글자가 그대로 있다
  const all = scriptsUnder(path.join(repoRoot, 'apps/web', ERROR_APPS.web));
  expect(all.some((s) => s.text.includes(mark)), `빌드 어디에도 '${mark}'가 없다(표지가 낡았다)`).toBe(true);
});
