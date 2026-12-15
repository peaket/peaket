// F0112U ⑧~⑩ 소비자 웹 오류 수집 경로 틀 목록이 실제 화면 경로 파일과 같은가
// (F-01-12, OPS-070, FIX-sentry-route-list-2026-12-16, docs/frontend.md §5.16, docs/observability.md §11).
// 기대 목록을 손으로 베끼지 않고 apps/web/app 아래 page 파일에서 유도한다. 경로 묶음 (…)는 주소에 없고 [이름]은 그대로 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..', '..');
const ROUTE_ROOT = join(APP, 'app');
const configPath = join(APP, 'src', '_app', 'telemetry', 'config.ts');
const { WEB_ROUTES, browserErrorConfig } = await import(pathToFileURL(configPath).href);

/** apps/web/app 아래 화면 경로 파일(page.*)에서 경로 템플릿을 유도한다. 서버 처리기(route.*)는 화면이 아니다 */
function actualPageRoutes(dir = ROUTE_ROOT) {
  const out = [];
  const walk = (at, segs) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name);
      if (statSync(full).isDirectory()) {
        // 경로 묶음 (cached)·(request) 등은 주소에 드러나지 않는다. 비공개 _·병렬 @ 폴더는 라우트가 아니다
        if (/^\(.*\)$/.test(name)) walk(full, segs);
        else if (name.startsWith('_') || name.startsWith('@')) continue;
        else walk(full, [...segs, name]);
      } else if (/^page\.(tsx|ts|jsx|js)$/.test(name)) {
        out.push(`/${segs.join('/')}`);
      }
    }
  };
  walk(dir, []);
  return out;
}

test('F0112U ⑧ 소비자 웹 오류 수집 경로 틀에는 실제 화면 경로 파일의 틀이 하나도 빠지지 않는다', () => {
  assert.ok(Array.isArray(WEB_ROUTES), 'WEB_ROUTES가 배열이 아니다');
  const actual = actualPageRoutes();
  assert.ok(actual.length > 0, 'apps/web/app 아래에서 화면 경로 파일을 찾지 못했다');
  const have = new Set(WEB_ROUTES);
  const missing = [...new Set(actual)].filter((route) => !have.has(route));
  assert.deepEqual(missing, [], `실제 화면 경로인데 WEB_ROUTES에 없는 템플릿: ${missing.join(', ')}`);
});

test('F0112U ⑨ 소비자 웹 오류 수집 경로 틀에는 실제 화면 경로 파일에 없는 틀이 없다', () => {
  const actual = new Set(actualPageRoutes());
  assert.ok(actual.size > 0, 'apps/web/app 아래에서 화면 경로 파일을 찾지 못했다');
  const extra = [...new Set(WEB_ROUTES)].filter((route) => !actual.has(route));
  assert.deepEqual(extra, [], `실제 화면 경로 파일에 없는데 WEB_ROUTES에 있는 템플릿: ${extra.join(', ')}`);
});

test('F0112U ⑩ 경로 틀 목록은 실제 화면 경로 원천에서 유도하고 꼴·중복·설정 연결을 지킨다', () => {
  const routes = actualPageRoutes();
  const actual = new Set(routes);
  // 짝 확인: 빈 결과나 처리기 경로·묶음 이름이 섞여도 통과하지 않게 실제 라우트 원천의 대표 경로를 본다
  for (const sample of ['/events/[id]', '/my/tickets', '/booking/[eventId]/checkout', '/[locale]/events/[id]', '/[locale]/login']) {
    assert.ok(actual.has(sample), `실제 화면 경로 유도에서 ${sample}을 찾지 못했다`);
  }
  assert.ok(!actual.has('/logout'), '서버 처리기 route.ts가 화면 경로로 섞였다');
  assert.ok([...actual].every((route) => !route.includes('(') && !route.includes(')')), '경로 묶음 이름이 주소에 남았다');

  assert.equal(new Set(WEB_ROUTES).size, WEB_ROUTES.length, `WEB_ROUTES에 중복이 있다: ${WEB_ROUTES}`);
  for (const route of WEB_ROUTES) assert.match(route, /^\/[^\s?#]*$/, `경로 틀 꼴: ${route}`);
  for (const route of routes) assert.match(route, /^\/[^\s?#]*$/, `실제 화면 경로 틀 꼴: ${route}`);
  assert.deepEqual(browserErrorConfig({}).routes, WEB_ROUTES, 'browserErrorConfig가 WEB_ROUTES와 다른 목록을 넘긴다');
});
