// V-T39 ⑤ 오류 사건의 화면 이름표(route)가 실제 화면 목록과 같은지 본다(ADR-0663, docs/observability.md §11).
// 목록이 낡으면 오류가 어느 화면에서 났는지 알 수 없게 된다. 소비자 웹은 apps/web의 F0112U ⑧·⑨가 본다.
// 실행(저장소 뿌리): node --test tools/ci/error-routes.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const read = (path) => readFileSync(join(REPO, path), 'utf8');
const sorted = (routes) => [...new Set(routes)].sort();

/** 원본에 적힌 경로 이름표 목록 */
function declaredRoutes(path, name) {
  const list = read(path).match(new RegExp(`${name}: readonly string\\[\\] = \\[([^;]*)\\];`))?.[1];
  assert.ok(list, `${path}에서 ${name}을 찾지 못했다`);
  return [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

/** Next.js 앱 폴더의 page 파일 → 주소 틀. 묶음 폴더 (…)는 주소에 없다 */
function pageRoutes(root) {
  return readdirSync(join(REPO, root), { recursive: true })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /(?:^|\/)page\.tsx$/.test(file))
    .map((file) => `/${file.split('/').slice(0, -1).filter((segment) => !/^\(.*\)$/.test(segment)).join('/')}`);
}

test('V-T39 ⑤ 파트너 콘솔의 오류 경로 목록이 화면 파일과 같다', () => {
  assert.deepEqual(sorted(declaredRoutes('apps/partner/src/_app/telemetry/config.ts', 'PARTNER_ROUTES')), sorted(pageRoutes('apps/partner/app')));
});

test('V-T39 ⑤ 관제 콘솔의 오류 경로 목록이 라우터와 같다', () => {
  const paths = [...read('apps/console-host/src/app/router.tsx').matchAll(/path: '([^']+)'/g)].map((m) => m[1]).filter((path) => path !== '*' && path !== '/');
  const routes = paths.map((path) => `/${path.replace(/:(\w+)/g, '[$1]')}`);
  assert.deepEqual(sorted(declaredRoutes('apps/console-host/src/shared/lib/telemetry/sentry-start.ts', 'CONSOLE_ROUTES')), sorted(['/', ...routes]));
});

test('V-T39 ⑤ 스캐너의 오류 경로 목록이 경로표와 같다', () => {
  const titles = read('apps/scanner/src/app/App.tsx').match(/const TITLES[^{]*\{([^}]*)\}/)?.[1] ?? '';
  const routes = [...titles.matchAll(/"(\/[^"]*)":/g)].map((m) => m[1]);
  assert.deepEqual(sorted(declaredRoutes('apps/scanner/src/shared/telemetry/sentry-start.ts', 'SCANNER_ROUTES')), sorted(routes));
});
