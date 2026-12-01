// F-05-10 T2: 실제 Chromium에서 서비스 워커의 설치·활성·앱 셸 캐시·오프라인 재시작·새 판 대기·근무 준비 적용을 확인한다.
// 단위 시험(test/sw-update.test.ts)은 가짜 caches·registration으로 경계를 보고, 이 시험은 진짜 브라우저 수명주기를 본다.
// 새 판은 dist/sw.js를 잠시 바꿔 설치·활성 표시를 캐시에 남기고(마커) 끝나면 되돌린다. 실행 전 `pnpm --filter @peaket/scanner build`가 필요하다.
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const DIST = new URL('../../../apps/scanner/dist/', import.meta.url);
const SW = new URL('sw.js', DIST);
const PRECACHE = new URL('sw-precache.json', DIST);
const CACHE = 'peaket-scanner-v1';
const SETUP_OLD = `/setup?state=${encodeURIComponent('앱 판이 낮음')}`;

/** 새 서비스 워커 판에만 붙는 표시. 설치(대기)와 활성(적용)을 캐시 항목으로 가른다 */
const MARKER = `
// __peaketSwLifecycleTest
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open('${CACHE}').then((c) => c.put('/__sw-v2-installed', new Response('2'))));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.open('${CACHE}').then((c) => c.put('/__sw-v2-active', new Response('2'))));
});
`;

const cacheState = (page) =>
  page.evaluate(async (name) => {
    const names = await caches.keys();
    const cache = await caches.open(name);
    const requests = await cache.keys();
    return { names, paths: requests.map((r) => new URL(r.url).pathname) };
  }, CACHE);

const markers = (page) =>
  page.evaluate(async (name) => {
    const cache = await caches.open(name);
    return { installed: Boolean(await cache.match('/__sw-v2-installed')), active: Boolean(await cache.match('/__sw-v2-active')) };
  }, CACHE);

/** 서비스 워커가 활성화되고 이 창을 제어할 때까지(첫 설치는 clients.claim이 부른다) */
async function ready(page) {
  await page.goto('/login?live=1');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20_000 });
}

test('GAT-140 실제 Chromium: 서비스 워커가 앱 셸·해시 자산·판정 Worker·zxing wasm을 캐시하고 오프라인에서 다시 연다', async ({ page, context }) => {
  await ready(page);
  const state = await cacheState(page);
  expect(state.names).toContain(CACHE);
  expect(state.paths).toContain('/index.html');
  expect(state.paths).toContain('/manifest.webmanifest');
  expect(state.paths.some((p) => /^\/assets\/index-.*\.js$/.test(p))).toBe(true);
  expect(state.paths.some((p) => /^\/assets\/index-.*\.css$/.test(p))).toBe(true);

  // 빌드가 낸 사전 캐시 목록(해시 JS/CSS·scan.worker·zxing_reader wasm)이 모두 실제 캐시에 들어 있다.
  const precache = JSON.parse(await readFile(PRECACHE, 'utf8'));
  expect(precache.assets.length).toBeGreaterThanOrEqual(6);
  expect(precache.assets.some((p) => /^\/assets\/scan\.worker-.*\.js$/.test(p))).toBe(true);
  expect(precache.assets.some((p) => /^\/assets\/zxing_reader-.*\.wasm$/.test(p))).toBe(true);
  for (const asset of precache.assets) expect(state.paths, asset).toContain(asset);

  // 오프라인에서 주소를 다시 열어도 앱 셸이 Cache API에서 나와 화면이 뜬다(네트워크 요청은 끊긴다).
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '현장 스태프 로그인' })).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
});

test('GAT-140 실제 Chromium: 새 판은 설치되어 대기하고, 입장 중에는 적용되지 않으며, 근무 준비의 [새 버전 적용]에서 활성화된다', async ({ page }) => {
  const original = await readFile(SW, 'utf8');
  // 전체 페이지 이동(page.goto)은 옛 창을 닫아 대기 중인 판이 스스로 활성화될 수 있다.
  // 실제 앱처럼 같은 문서 안에서 경로만 바꾼다(router의 navigate와 같은 이벤트).
  const go = (path) =>
    page.evaluate((p) => {
      window.history.pushState(null, '', p);
      window.dispatchEvent(new Event('peaket-scanner:navigate'));
    }, path);
  try {
    await ready(page);
    // 근무 준비(SCR-033)의 '앱 판이 낮음' 상태에서 [새 버전 적용] 버튼을 쓴다(미리보기 상태라 API 대역이 필요 없다)
    await go(SETUP_OLD);
    expect((await cacheState(page)).paths).not.toContain('/__sw-v2-active');

    // 새 판 바이트를 내려 설치시킨다. skipWaiting을 부르지 않으므로 waiting에 머문다.
    await writeFile(SW, `${original}${MARKER}`);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration?.update();
    });
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting)), { timeout: 20_000 }).toBe(true);
    expect(await markers(page)).toEqual({ installed: true, active: false });

    // 입장 중(SCR-034 미리보기)에는 스스로 적용하지 않는다: 화면이 선 뒤에도 대기 중인 판과 활성 표시가 그대로다.
    await go(`/scan?state=${encodeURIComponent('통과')}`);
    await expect(page.getByRole('heading', { name: '티켓 스캔 및 판정' })).toBeVisible();
    const stillWaiting = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null);
    expect(stillWaiting).toBe(true);
    expect(await markers(page)).toEqual({ installed: true, active: false });

    // 근무 준비의 [새 버전 적용]은 SKIP_WAITING을 보내고, controllerchange 뒤 새 문서를 받는다.
    await go(SETUP_OLD);
    const apply = page.getByRole('button', { name: '새 버전 적용', exact: true });
    await expect(apply).toBeVisible();
    const reloaded = page.waitForEvent('framenavigated', { timeout: 10_000 }).catch(() => undefined);
    await apply.click();
    // 새 판 적용 뒤 새 문서를 받는다(location.reload)
    expect((await reloaded)?.url()).toContain('/setup');
    await expect.poll(() => markers(page), { timeout: 15_000 }).toEqual({ installed: true, active: true });
    const waitingAfter = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null);
    expect(waitingAfter).toBe(false);
  } finally {
    await writeFile(SW, original);
  }
});

test('GAT-140 O-T37 ⑧ 빌드는 판정 Worker 청크와 zxing wasm을 사전 캐시 목록에 넣는다(정적 확인)', async () => {
  const precache = JSON.parse(await readFile(PRECACHE, 'utf8'));
  expect(precache).toMatchObject({ v: 1 });
  expect(precache.assets.some((p) => /^\/assets\/scan\.worker-.*\.js$/.test(p))).toBe(true);
  expect(precache.assets.some((p) => /^\/assets\/zxing_reader-.*\.wasm$/.test(p))).toBe(true);
  const sw = await readFile(SW, 'utf8');
  // 실제 self 조립이 caches·fetch를 넘기고 SPA 이동을 /index.html로 닫는지(빌드 산출물 경계)
  expect(sw).toContain('sw-precache.json');
  expect(sw).toContain('/index.html');
});
