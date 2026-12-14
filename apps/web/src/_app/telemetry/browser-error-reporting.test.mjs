// F0112S ② 화면 넷이 같은 출처 /_t/err로만 오류를 보내고, DSN이 없으면 아무것도 보내지 않는다 — 소비자 웹
// (F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11, 계획 §3.3).
// 파일은 정적으로 읽고, 설정 함수(config.ts)만 동적으로 불러 값 매핑을 본다. 가짜 DSN만 쓴다(실제 DSN 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateStarter, importsIn } from '../../../../../packages/telemetry/test/app-starter-harness.mjs';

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
const readRepo = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const importsOf = (text) => [...text.matchAll(/^import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

const PUBLIC_DSN = 'NEXT_PUBLIC_PEAKET_SENTRY_DSN';
const SERVER_DSN = 'PEAKET_SENTRY_DSN';
// 공개 키는 16진수다(서버 isSentryDsn의 `^\w+$`). `public-key`처럼 `-`가 있으면 실제 초기화가 꺼진다.
const FAKE_DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';

test('F0112S ② 소비자 웹은 공개 DSN만 읽고 app·environment·release·routes를 넘겨 초기화한다', async () => {
  const configPath = join(APP, 'src', '_app', 'telemetry', 'config.ts');
  assert.ok(existsSync(configPath), 'src/_app/telemetry/config.ts가 없다');
  const { browserErrorConfig } = await import(pathToFileURL(configPath).href);
  assert.equal(typeof browserErrorConfig, 'function');

  const cfg = browserErrorConfig({
    [PUBLIC_DSN]: FAKE_DSN,
    NEXT_PUBLIC_PEAKET_ENV: 'staging',
    NEXT_PUBLIC_PEAKET_DPL: 'dpl-42',
  });
  assert.equal(cfg.app, 'web');
  assert.equal(cfg.dsn, FAKE_DSN);
  assert.equal(cfg.environment, 'staging');
  assert.equal(cfg.release, 'dpl-42');
  assert.ok(Array.isArray(cfg.routes) && cfg.routes.length > 0, '경로 틀 목록이 비었다');
  assert.ok(cfg.routes.includes('/events/[id]'), `경로 틀에 /events/[id]가 없다: ${cfg.routes}`);
  for (const route of cfg.routes) assert.match(route, /^\/[^\s?#]*$/, `경로 틀 꼴: ${route}`);

  for (const empty of [undefined, '', '   ']) {
    const env = empty === undefined ? {} : { [PUBLIC_DSN]: empty };
    assert.equal(browserErrorConfig(env).dsn, undefined, `DSN ${JSON.stringify(empty)}는 꺼야 한다`);
  }
});

// SDK를 늦게 싣게 되면서(FIX-sentry-lazy-2026-12-14) 공용 잠금 모듈·설정을 부르는 자리는 시작 모듈(browser-error-start.ts)로 옮겼다. 잠금은 두 파일 모두 본다
const STARTER = 'src/_app/telemetry/browser-error-reporting.tsx';
const START = 'src/_app/telemetry/browser-error-start.ts';
const ABSENT = 'src/_app/telemetry/browser-error-reporting-absent.tsx';

test('F0112S ② 초기화 조각은 모듈 평가 때 한 번 시작하고, 첫 그리기의 useEffect에 기대지 않는다', () => {
  for (const file of [STARTER, START]) assert.ok(existsSync(join(APP, ...file.split('/'))), `${file}이 없다`);
  assert.match(read(STARTER), /^\s*(?:\/\/.*\s+)*['"]use client['"]/, '클라이언트 조각이 아니다');
  const start = read(START);
  assert.match(start, /from\s+['"]@peaket\/telemetry\/sentry['"]/, '공용 잠금 모듈을 쓰지 않는다');
  assert.match(start, /startBrowserErrorReporting\s*\(/, '초기화를 부르지 않는다');
  assert.match(start, /browserErrorConfig\s*\(/, '설정 함수를 쓰지 않는다');
  for (const file of [STARTER, START]) {
    const text = read(file);
    assert.doesNotMatch(text, /useEffect\s*\(/, `${file}: useEffect에서만 초기화하면 첫 그리기 전 오류를 놓친다`);
    assert.doesNotMatch(text, /['"]@sentry\//, `${file}: 앱이 SDK를 직접 들이면 잠금을 우회할 수 있다`);
    assert.doesNotMatch(text, /PEAKET_SENTRY_DSN/, `${file}: 브라우저 코드가 서버 DSN 환경 변수를 읽는다`);
    // 앱 이름 머리는 CloudFront가 붙인다. 브라우저가 실으면 원본 확인 뒤 승격 규칙을 우회한다(ADR-0439 결정 4)
    assert.doesNotMatch(text, /x-peaket-app/i, `${file}: 브라우저가 X-Peaket-App을 싣는다`);
  }
});

test('F0112S ② 루트 문서가 오류 수집 조각을 한 번 싣는다', () => {
  const text = read('src/_app/layouts/RootDocument.tsx');
  assert.match(text, /from\s+['"]peaket-browser-errors['"]/, '루트 문서가 조각을 가져오지 않는다');
  assert.match(text, /<BrowserErrorReporting\b/, '루트 문서가 조각을 그리지 않는다');
  assert.equal(text.match(/<BrowserErrorReporting\b/g)?.length, 1, '조각을 두 번 싣는다');
});

test('F0112S ② 웹 패키지는 공용 텔레메트리를 쓰고 SDK를 직접 들이지 않는다', () => {
  const pkg = json('package.json');
  assert.equal(pkg.dependencies['@peaket/telemetry'], 'workspace:*');
  assert.equal(pkg.dependencies['@sentry/browser'], undefined, 'SDK는 packages/telemetry 하나만 든다');
  for (const file of [STARTER, START, ABSENT, 'src/_app/telemetry/config.ts']) {
    const text = read(file);
    for (const spec of importsOf(text)) assert.doesNotMatch(spec, /^@sentry\//, `${file}: ${spec}`);
    assert.doesNotMatch(text, new RegExp(SERVER_DSN), `${file}: 서버 DSN`);
  }
});

test('F0112S ② 대기실 경량 페이지는 오류 SDK를 싣지 않는다(queue-room 제외)', () => {
  const queuePkg = JSON.parse(readRepo('apps/web/queue-room/package.json'));
  for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const name of Object.keys(queuePkg[group] ?? {})) assert.doesNotMatch(name, /^@sentry\//, `queue-room ${group}: ${name}`);
  }
  const queueSrc = join(REPO, 'apps', 'web', 'queue-room', 'src');
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) {
        const text = readFileSync(p, 'utf8');
        assert.doesNotMatch(text, /@peaket\/telemetry\/sentry|@sentry\//, `${p}: 오류 SDK`);
      }
    }
  };
  walk(queueSrc);
});

test('F0112L ⑤ 소비자 웹 첫 묶음 파일은 시작 조각만 값으로 가져오고, 시작 모듈은 import()로만 부른다', () => {
  assert.deepEqual(importsIn(read(STARTER)), { fixed: ['@peaket/telemetry/sentry-lazy'], lazy: ['./browser-error-start'] });
  // 앱의 다른 파일이 SDK가 든 모듈을 값으로 가져오면 첫 묶음으로 되돌아온다
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !p.endsWith('browser-error-start.ts')) {
        for (const spec of importsIn(readFileSync(p, 'utf8')).fixed) if (/^@peaket\/telemetry\/sentry$|browser-error-start$/.test(spec)) bad.push(`${p}: ${spec}`);
      }
    }
  };
  walk(join(APP, 'src'));
  walk(join(APP, 'app'));
  assert.deepEqual(bad, []);
});

test('F0112L ⑤ 소비자 웹 시작 조각은 브라우저에서만 한 번 걸리고, 시작 모듈이 공개 값과 대기열을 그대로 넘긴다', async () => {
  const processEnv = { [PUBLIC_DSN]: FAKE_DSN, NEXT_PUBLIC_PEAKET_ENV: 'staging', NEXT_PUBLIC_PEAKET_DPL: 'dpl-42' };
  const server = await evaluateStarter(join(APP, ...STARTER.split('/')), { browser: false, processEnv });
  assert.equal(server.queueCalls, 0, '서버 렌더링에서 듣기를 건다');

  const starter = await evaluateStarter(join(APP, ...STARTER.split('/')), { processEnv });
  assert.equal(starter.queueCalls, 1);
  assert.equal(starter.sdkLoadedAtStart, false, '첫 묶음 파일이 SDK 모듈을 바로 읽는다');
  const take = () => [];
  const { routes, queued, ...rest } = await starter.startWith(take);
  assert.deepEqual(rest, { app: 'web', dsn: FAKE_DSN, environment: 'staging', release: 'dpl-42' });
  assert.equal(queued, take, '대기열을 넘기지 않는다');
  assert.ok(routes.includes('/events/[id]'), `경로 틀: ${routes}`);
});

test('F0112L ⑤ 소비자 웹 빌드 별칭은 DSN이 없거나 비었거나 공백이면 빈 조각, 있으면 진짜 조각을 고른다', async () => {
  const { browserErrorsModule } = await import(pathToFileURL(join(APP, 'src', '_app', 'telemetry', 'build-alias.mjs')).href);
  const pick = (env) => join(APP, browserErrorsModule(env));
  for (const env of [{}, { [PUBLIC_DSN]: undefined }, { [PUBLIC_DSN]: '' }, { [PUBLIC_DSN]: ' \t ' }, { PEAKET_SENTRY_DSN: FAKE_DSN }]) {
    assert.equal(pick(env), join(APP, ...ABSENT.split('/')), `${JSON.stringify(env)}: 빈 조각이 아니다`);
  }
  assert.equal(pick({ [PUBLIC_DSN]: FAKE_DSN }), join(APP, ...STARTER.split('/')));
  // 빌드 설정이 그 값을 별칭 peaket-browser-errors에 쓴다(타입 검사도 같은 이름을 안다)
  assert.match(read('next.config.ts'), /['"]peaket-browser-errors['"]\s*:\s*browserErrorsModule\(\s*process\.env\s*\)/, '빌드 별칭에 잇지 않았다');
  assert.ok(JSON.parse(read('tsconfig.json')).compilerOptions.paths['peaket-browser-errors'], 'tsconfig paths에 별칭이 없다');
});

test('F0112L ⑤ 소비자 웹 빈 조각은 서버 조각이고 아무것도 가져오지 않고 그리지 않는다', () => {
  const text = read(ABSENT);
  // 'use client'가 있으면 빈 조각도 브라우저 덩어리와 참조가 생긴다
  assert.doesNotMatch(text, /['"]use client['"]/);
  assert.deepEqual(importsIn(text), { fixed: [], lazy: [] });
  assert.match(text, /export function BrowserErrorReporting\(\)(?:\s*:\s*null)?\s*\{\s*return null;\s*\}/);
});
