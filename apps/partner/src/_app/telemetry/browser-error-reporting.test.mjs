// F0112S ② 화면 넷이 같은 출처 /_t/err로만 오류를 보내고, DSN이 없으면 아무것도 보내지 않는다 — 파트너 콘솔
// (F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11, 계획 §3.3).
// 파일은 정적으로 읽고, 설정 함수(config.ts)만 동적으로 불러 값 매핑을 본다. 가짜 DSN만 쓴다(실제 DSN 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..', '..');

function repoRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`저장소 뿌리를 찾지 못했다: ${start}`);
    dir = parent;
  }
}

const REPO = repoRoot(HERE);
const read = (rel) => readFileSync(join(APP, ...rel.split('/')), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const importsOf = (text) => [...text.matchAll(/^import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

const PUBLIC_DSN = 'NEXT_PUBLIC_PEAKET_SENTRY_DSN';
// 공개 키는 16진수다(서버 isSentryDsn의 `^\w+$`). `public-key`처럼 `-`가 있으면 실제 초기화가 꺼진다.
const FAKE_DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';

test('F0112S ② 파트너 콘솔은 공개 DSN만 읽고 app·environment·release·routes를 넘겨 초기화한다', async () => {
  const configPath = join(APP, 'src', '_app', 'telemetry', 'config.ts');
  assert.ok(existsSync(configPath), 'src/_app/telemetry/config.ts가 없다');
  const { browserErrorConfig } = await import(pathToFileURL(configPath).href);
  assert.equal(typeof browserErrorConfig, 'function');

  const cfg = browserErrorConfig({
    [PUBLIC_DSN]: FAKE_DSN,
    NEXT_PUBLIC_PEAKET_ENV: 'production',
    NEXT_PUBLIC_PEAKET_DPL: 'dpl-77',
  });
  assert.equal(cfg.app, 'partner');
  assert.equal(cfg.dsn, FAKE_DSN);
  assert.equal(cfg.environment, 'production');
  assert.equal(cfg.release, 'dpl-77');
  assert.ok(Array.isArray(cfg.routes) && cfg.routes.length > 0, '경로 틀 목록이 비었다');
  assert.ok(cfg.routes.includes('/events/[id]'), `경로 틀에 /events/[id]가 없다: ${cfg.routes}`);
  for (const route of cfg.routes) assert.match(route, /^\/[^\s?#]*$/, `경로 틀 꼴: ${route}`);

  for (const empty of [undefined, '', '   ']) {
    const env = empty === undefined ? {} : { [PUBLIC_DSN]: empty };
    assert.equal(browserErrorConfig(env).dsn, undefined, `DSN ${JSON.stringify(empty)}는 꺼야 한다`);
  }
});

test('F0112S ② 파트너 초기화 조각은 모듈 평가 때 한 번 시작하고 useEffect에 기대지 않는다', () => {
  const file = 'src/_app/telemetry/browser-error-reporting.tsx';
  assert.ok(existsSync(join(APP, ...file.split('/'))), `${file}이 없다`);
  const text = read(file);
  assert.match(text, /['"]use client['"]/, '클라이언트 조각이 아니다');
  assert.match(text, /@peaket\/telemetry\/sentry/, '공용 잠금 모듈을 쓰지 않는다');
  assert.match(text, /startBrowserErrorReporting\s*\(/, '초기화를 부르지 않는다');
  assert.match(text, /browserErrorConfig\s*\(/, '설정 함수를 쓰지 않는다');
  assert.match(text, /\bdsn\s*:/, 'dsn을 넘기지 않는다');
  assert.match(text, /\broutes\s*:/, 'routes를 넘기지 않는다');
  assert.doesNotMatch(text, /useEffect\s*\(/, 'useEffect에서만 초기화하면 첫 그리기 전 오류를 놓친다');
  assert.doesNotMatch(text, /from\s+['"]@sentry\//, '앱이 SDK를 직접 들이면 잠금을 우회할 수 있다');
  assert.doesNotMatch(text, /PEAKET_SENTRY_DSN/, '브라우저 코드가 서버 DSN 환경 변수를 읽는다');
  assert.doesNotMatch(text, /x-peaket-app/i, '브라우저가 X-Peaket-App을 싣는다');
});

test('F0112S ② 파트너 루트 레이아웃이 오류 수집 조각을 한 번 싣는다', () => {
  const text = read('src/_app/layouts/RootLayout.tsx');
  assert.match(text, /from\s+['"]\.\.\/telemetry\/browser-error-reporting['"]/, '루트 레이아웃이 조각을 가져오지 않는다');
  assert.match(text, /<BrowserErrorReporting\b/, '루트 레이아웃이 조각을 그리지 않는다');
  assert.equal(text.match(/<BrowserErrorReporting\b/g)?.length, 1, '조각을 두 번 싣는다');
});

test('F0112S ② 파트너 패키지는 공용 텔레메트리를 쓰고 SDK를 직접 들이지 않는다', () => {
  const pkg = json('package.json');
  assert.equal(pkg.dependencies['@peaket/telemetry'], 'workspace:*');
  assert.equal(pkg.dependencies['@sentry/browser'], undefined, 'SDK는 packages/telemetry 하나만 든다');
  for (const file of ['src/_app/telemetry/browser-error-reporting.tsx', 'src/_app/telemetry/config.ts']) {
    const text = read(file);
    for (const spec of importsOf(text)) assert.doesNotMatch(spec, /^@sentry\//, `${file}: ${spec}`);
    assert.doesNotMatch(text, /PEAKET_SENTRY_DSN/, `${file}: 서버 DSN`);
  }
});

test('F0112S ② 파트너 앱도 대기실 Sentry를 싣지 않는다(앱별 SDK는 넷뿐)', () => {
  // 대기실 경량 페이지는 apps/web/queue-room 하나다. 파트너에는 그런 경량 진입점이 없다는 것만 확인한다.
  const queueSrc = join(REPO, 'apps', 'web', 'queue-room', 'src');
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) {
        assert.doesNotMatch(readFileSync(p, 'utf8'), /@peaket\/telemetry\/sentry|@sentry\//, `${p}: 오류 SDK`);
      }
    }
  };
  walk(queueSrc);
});
