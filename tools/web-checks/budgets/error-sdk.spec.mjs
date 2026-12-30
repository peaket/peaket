// F0112L ⑦ 오류 SDK가 첫 그리기 뒤에 켜져, 그 사이 난 오류를 가려 같은 출처로 보낸다 — DSN을 넣은 스캐너 운영 빌드와 진짜 SDK
// (FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8·§5.16 '늦게 싣기'·'놓치는 오류', docs/observability.md §11, ADR-0457).
// 빌드: `node budgets/build-error-sdk.mjs`(apps/scanner/dist-error-sdk, 가짜 DSN, 환경 ci). 서버는 이 프로젝트의 webServer가 ERROR_SDK_PORT에 띄운다.
// 앱 화면·시작 조각·SDK·가림은 모두 진짜다. 정적 서버에는 수집기가 없어 `/_t/err` 응답(204)만 흉내 내고, 수집기 쪽은 F0112S ③이 본다.
import { test, expect } from '@playwright/test';
import { gunzipSync } from 'node:zlib';
import { APPS, HOST, portOf, scriptSrcs } from '../seed-css/apps.mjs';

/** DSN을 넣은 스캐너 빌드의 정적 서버 포트(운영 빌드 4104 + 20). serve-all.mjs --budgets와 설정이 같은 번호를 쓴다 */
const ERROR_SDK_PORT = 4124;
const ORIGIN = `http://${HOST}:${ERROR_SDK_PORT}`;
const PLAIN_ORIGIN = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'scanner'), 'prod')}`;
const SDK_MARK = 'auto.browser.global_handlers';
const EMAIL = 'fan.secret@example.com';

// 서비스 워커가 덩어리를 대신 주면 막기·세기가 새므로 끈다(서비스 워커는 이 시험의 대상이 아니다)
test.use({ serviceWorkers: 'block', viewport: { width: 412, height: 915 } });

const bodyOf = (request) => {
  const raw = request.postDataBuffer() ?? Buffer.alloc(0);
  return (raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8');
};

/** 화면을 열기 전에 건다: 오류 보고·다른 출처 요청·늦게 받은 스크립트·화면 오류를 적는다 */
async function observe(page, origin) {
  const seen = { reports: [], foreign: [], scripts: [], pageErrors: [] };
  // 다른 출처로 가는 요청은 세기만 하고 밖으로 내보내지 않는다(틀린 구현이 실제 Sentry 주소로 보내는 것을 막는다)
  await page.route((u) => /^https?:$/.test(u.protocol) && u.origin !== origin, (route) => route.abort('blockedbyclient'));
  await page.route(`${origin}/_t/err*`, async (route) => {
    const r = route.request();
    seen.reports.push({ url: new URL(r.url()), method: r.method(), body: bodyOf(r) });
    await route.fulfill({ status: 204 });
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && u.origin !== origin) seen.foreign.push(r.url());
    if (r.resourceType() === 'script') seen.scripts.push(u.pathname);
  });
  page.on('pageerror', (e) => seen.pageErrors.push(e.message));
  return seen;
}

/** DOMContentLoaded에서(첫 묶음이 실행된 뒤, load 앞) 처리되지 않은 예외를 낸다 */
const throwEarly = (page, message) =>
  page.addInitScript((m) => {
    document.addEventListener('DOMContentLoaded', () => {
      throw new Error(m);
    });
  }, message);

/** SDK가 켜진 뒤의 오류 하나. 이것이 닿으면 앞의 것이 더 올 일이 없다(고정 대기 대신 쓰는 차례 표지) */
const throwLate = (page, message) => page.evaluate((m) => void setTimeout(() => { throw new Error(m); }, 0), message);

const screen = (page) => expect(page.getByRole('heading', { level: 1 })).toBeVisible();

/** 첫 HTML이 싣는 스크립트와, 화면을 열어 늦게 받은 SDK 덩어리의 경로 */
async function sdkChunk(page, request) {
  const initial = scriptSrcs(await (await request.get(`${ORIGIN}/login`)).text()).map((s) => new URL(s, ORIGIN).pathname);
  const text = async (p) => (await request.get(ORIGIN + p)).text();
  const seen = await observe(page, ORIGIN);
  const sdkResponse = page.waitForResponse(async (r) => r.request().resourceType() === 'script' && (await r.text()).includes(SDK_MARK));
  await page.goto(`${ORIGIN}/login`);
  const path = new URL((await sdkResponse).url()).pathname;
  return { initial, path, text, seen };
}

test('F0112L ⑦ 첫 HTML 스크립트에는 SDK가 없고, load 뒤에 같은 출처 덩어리로 받는다', async ({ page, request }) => {
  // 스캐너 로그인은 첫 묶음 실행과 load 사이가 거의 없다. 그림 하나를 붙잡아 화면이 그려진 뒤에야 load가 나게 해, load를 기다리지 않는 구현을 가른다
  const hold = Promise.withResolvers();
  await page.route('**/hold-load.png', async (route) => {
    await hold.promise;
    await route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.append(Object.assign(new Image(), { src: '/hold-load.png', alt: '' }));
    });
  });
  const opened = sdkChunk(page, request);
  await screen(page);
  expect(await page.evaluate(() => document.readyState)).toBe('interactive');
  hold.resolve();
  const { initial, path, text, seen } = await opened;
  expect(initial.length).toBeGreaterThan(0);
  for (const p of initial) expect((await text(p)).includes(SDK_MARK), `첫 HTML이 싣는 ${p}에 SDK가 있다`).toBe(false);
  expect(initial).not.toContain(path);
  const times = await page.evaluate((p) => ({
    load: performance.getEntriesByType('navigation')[0].loadEventStart,
    sdk: performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === p)?.startTime,
  }), path);
  expect(times.load).toBeGreaterThan(0);
  expect(times.sdk, '문서 load 사건 앞에 SDK를 받기 시작했다').toBeGreaterThanOrEqual(times.load);
  expect(seen.foreign).toEqual([]);
  // 오프라인으로 켠 기기도 뒤의 오류를 모으게, 서비스 워커의 미리 저장 목록에 SDK 덩어리가 있다
  expect((await (await request.get(`${ORIGIN}/sw-precache.json`)).json()).assets).toContain(path);
});

test('F0112L ⑦ SDK가 오기 전에 난 오류는 한 번만, 이메일을 가려 같은 출처 /_t/err로 간다', async ({ page }) => {
  const seen = await observe(page, ORIGIN);
  await throwEarly(page, `입장 준비 실패 ${EMAIL}`);
  await page.goto(`${ORIGIN}/login`);
  await screen(page);
  await expect.poll(() => seen.reports.length).toBe(1);
  await throwLate(page, '켜진 뒤의 오류');
  await expect.poll(() => seen.reports.some((r) => r.body.includes('켜진 뒤의 오류'))).toBe(true);

  const early = seen.reports.filter((r) => r.body.includes('입장 준비 실패'));
  expect(early, '같은 오류를 두 번 보냈다').toHaveLength(1);
  expect(seen.reports).toHaveLength(2);
  for (const r of seen.reports) {
    expect(`${r.method} ${r.url.origin}${r.url.pathname}`).toBe(`POST ${ORIGIN}/_t/err`);
    expect(r.body).not.toContain(EMAIL);
  }
  expect(early[0].body).toContain('입장 준비 실패 [REDACTED]');
  expect(early[0].body).toContain('"type":"auto.browser.global_handlers.onerror"');
  expect(early[0].body).toContain('"handled":false');
  expect(seen.foreign).toEqual([]);
});

test('F0112L ⑦ 오류가 없으면 SDK가 켜져도 아무것도 보내지 않는다', async ({ page, request }) => {
  const { seen } = await sdkChunk(page, request);
  await screen(page);
  // 켜진 뒤의 오류 하나가 첫 요청이면, 그 앞에는 아무것도 보내지 않은 것이다
  await throwLate(page, '차례 표지');
  await expect.poll(() => seen.reports.length).toBe(1);
  expect(seen.reports[0].body).toContain('차례 표지');
  expect(seen.foreign).toEqual([]);
});

test('F0112L ⑦ SDK 덩어리를 받지 못하면 화면은 그대로이고 보내는 것과 새 화면 오류가 0이다', async ({ page, request, browser }) => {
  const probe = await browser.newContext({ serviceWorkers: 'block' });
  const { path } = await sdkChunk(await probe.newPage(), request);
  await probe.close();

  const seen = await observe(page, ORIGIN);
  const blocked = [];
  await page.route(`**${path}`, async (route) => {
    blocked.push(route.request().url());
    await route.abort('blockedbyclient');
  });
  await throwEarly(page, `입장 준비 실패 ${EMAIL}`);
  await page.goto(`${ORIGIN}/login`);
  await screen(page);
  await expect.poll(() => blocked.length).toBe(1);
  // 뒤에 난 오류도 보내지 않고, SDK를 다시 받지 않는다. 화면이 계속 동작하는 동안 본다
  await throwLate(page, '막힌 뒤의 오류');
  await expect.poll(() => seen.pageErrors).toEqual([`입장 준비 실패 ${EMAIL}`, '막힌 뒤의 오류']);
  await page.goto(`${ORIGIN}/error`);
  await screen(page);
  await expect.poll(() => blocked.length).toBe(2);
  expect(seen.reports).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('F0112L ⑦ 공개 DSN이 없는 스캐너 빌드는 같은 오류에도 SDK를 받지 않고 아무것도 보내지 않는다', async ({ page, request }) => {
  const initial = scriptSrcs(await (await request.get(`${PLAIN_ORIGIN}/login`)).text()).map((s) => new URL(s, PLAIN_ORIGIN).pathname);
  const seen = await observe(page, PLAIN_ORIGIN);
  await throwEarly(page, `입장 준비 실패 ${EMAIL}`);
  await page.goto(`${PLAIN_ORIGIN}/login`);
  await screen(page);
  await throwLate(page, '뒤의 오류');
  await expect.poll(() => seen.pageErrors).toEqual([`입장 준비 실패 ${EMAIL}`, '뒤의 오류']);
  await page.waitForLoadState('load');
  for (const p of new Set([...initial, ...seen.scripts])) {
    expect((await (await request.get(PLAIN_ORIGIN + p)).text()).includes(SDK_MARK), `${p}에 SDK가 있다`).toBe(false);
  }
  expect(seen.reports).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('F0112U ⑥ 토큰이 든 화면 주소에서 스크립트 주소 없는 오류를 내도 봉투에 토큰·경로 속 ID가 없고 프레임은 경로 틀이다', async ({ page }) => {
  const seen = await observe(page, ORIGIN);
  // 우리 정적 파일처럼 실은 스크립트 하나(이 파일에서 난 오류는 파일과 줄 번호가 남아야 한다)
  await page.route(`${ORIGIN}/assets/f0112u-own-file.js*`, (route) => route.fulfill({ contentType: 'text/javascript', body: "'use strict';\nsetTimeout(function ownFile() {\n  throw new Error('자기 파일 오류');\n}, 0);\n" }));
  await page.goto(`${ORIGIN}/scan/evt-1025?token=query-secret&q=${encodeURIComponent('아이유')}#frag-secret`);
  await screen(page);
  // SDK가 켜진 뒤에 낸다(그 앞의 오류는 대기열이 글만 넘겨 프레임이 없다)
  await throwLate(page, '차례 표지');
  await expect.poll(() => seen.reports.some((r) => r.body.includes('차례 표지'))).toBe(true);
  expect(page.url(), '화면이 주소를 바꿔 이 시험이 보려는 값이 없다').toContain('/scan/evt-1025?token=query-secret');
  await page.evaluate(() => void window.dispatchEvent(new ErrorEvent('error', { message: `주소 없는 오류 ${location.href}` })));
  await expect.poll(() => seen.reports.some((r) => r.body.includes('주소 없는 오류'))).toBe(true);
  // 아는 화면이면 그 틀이 남는다. 주소만 바꾸고 같은 차례에 오류를 내 화면이 옮겨 갈 틈을 주지 않는다
  await page.evaluate(() => {
    window.history.replaceState(null, '', '/scan?token=query-secret');
    window.dispatchEvent(new ErrorEvent('error', { message: `아는 화면 오류 ${location.href}` }));
  });
  await expect.poll(() => seen.reports.some((r) => r.body.includes('아는 화면 오류'))).toBe(true);
  await page.addScriptTag({ url: `${ORIGIN}/assets/f0112u-own-file.js?dpl=d1` });
  await expect.poll(() => seen.reports.some((r) => r.body.includes('자기 파일 오류'))).toBe(true);

  for (const r of seen.reports) {
    for (const leak of ['evt-1025', 'query-secret', 'token=', 'frag-secret', '아이유', encodeURIComponent('아이유')]) expect(r.body.includes(leak), `'${leak}'가 봉투에 있다: ${r.body.slice(0, 900)}`).toBe(false);
  }
  const framesOf = (text) => {
    const line = seen.reports.find((r) => r.body.includes(text)).body.split('\n').find((l) => l.includes('"exception"'));
    return JSON.parse(line).exception.values[0].stacktrace.frames;
  };
  // 스캐너에 회차 ID가 든 주소는 없다. 틀에 없는 주소는 통째로 (unknown)이 되어 ID가 남지 않는다
  expect(framesOf('주소 없는 오류').map((f) => f.filename)).toEqual(['app:///(unknown)']);
  expect(framesOf('아는 화면 오류').map((f) => f.filename)).toEqual(['app:///scan']);
  expect(framesOf('자기 파일 오류').at(-1)).toMatchObject({ filename: `${ORIGIN}/assets/f0112u-own-file.js`, function: 'ownFile', lineno: 3 });
  expect(seen.foreign).toEqual([]);
});
