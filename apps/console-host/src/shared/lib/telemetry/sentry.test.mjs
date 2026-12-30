// F0112S ② 화면 넷이 같은 출처 /_t/err로만 오류를 보내고, DSN이 없으면 아무것도 보내지 않는다 — 관제 콘솔
// (F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11, 계획 §3.3).
// webpack DefinePlugin이 빌드 때 값을 넣으므로, 시험은 초기화·진입점·빌드 설정을 파일로 본다. 가짜 DSN만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateStarter, importsIn } from '../../../../../../packages/telemetry/test/app-starter-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..', '..', '..');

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

// SDK를 늦게 싣게 되면서(FIX-sentry-lazy-2026-12-14) 공용 잠금 모듈을 부르는 자리는 시작 모듈(sentry-start.ts)로 옮겼다. 잠금은 두 파일 모두 본다
const STARTER = 'src/shared/lib/telemetry/sentry.ts';
const START = 'src/shared/lib/telemetry/sentry-start.ts';
// 공개 키는 16진수다(서버 isSentryDsn의 `^\w+$`). 가짜 값이다
const FAKE_DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';

test('F0112S ② 관제 콘솔은 자기 공개 DSN을 읽어 app·environment·release·routes로 초기화한다', async () => {
  for (const file of [STARTER, START]) assert.ok(existsSync(join(APP, ...file.split('/'))), `${file}이 없다`);
  assert.match(read(START), /from\s+['"]@peaket\/telemetry\/sentry['"]/, '공용 잠금 모듈을 쓰지 않는다');
  // webpack DefinePlugin이 넣는 빌드 상수다(환경 변수는 빌드 때만 읽는다). 서버 DSN(A)과 섞지 않는다
  assert.match(read(STARTER), /__CONSOLE_SENTRY_DSN__/, 'webpack이 넣는 관제 공개 DSN 상수를 읽지 않는다');
  for (const file of [STARTER, START]) {
    const text = read(file);
    assert.doesNotMatch(text, /['"]@sentry\//, `${file}: 앱이 SDK를 직접 들이면 잠금을 우회할 수 있다`);
    // 서버 DSN(A)과 브라우저 공개 DSN(B)을 섞지 않는다
    assert.doesNotMatch(text, /(^|[^A-Z_])PEAKET_SENTRY_DSN/, `${file}: 서버 DSN 환경 변수를 읽는다`);
    assert.doesNotMatch(text, /useEffect\s*\(/, `${file}: useEffect에서만 초기화하면 첫 그리기 전 오류를 놓친다`);
    assert.doesNotMatch(text, /x-peaket-app/i, `${file}: 브라우저가 X-Peaket-App을 싣는다`);
  }
});

test('F0112S ② 관제 콘솔 진입점은 오류 수집 초기화를 첫 import로 싣는다', () => {
  const text = read('src/bootstrap.tsx');
  const imports = importsOf(text);
  assert.equal(imports[0], './shared/lib/telemetry/sentry', `첫 import가 오류 수집이 아니다: ${imports.slice(0, 3)}`);
});

test('F0112S ② 관제 webpack 빌드는 공개 DSN을 DefinePlugin으로 넣는다', () => {
  const text = read('webpack.config.mjs');
  assert.match(text, /DefinePlugin/, '빌드 때 값을 넣는 자리가 없다');
  // 기존 DefinePlugin이 이미 있어 이름만 보면 통과한다. 새 정의 키와 process.env 값이 짝인지 함께 본다
  assert.match(
    text,
    /__CONSOLE_SENTRY_DSN__\s*:\s*JSON\.stringify\(\s*process\.env\.PEAKET_CONSOLE_SENTRY_DSN\b/,
    '관제 공개 DSN 정의 키와 process.env.PEAKET_CONSOLE_SENTRY_DSN 값이 짝이 아니다',
  );
});

test('F0112S ② 관제 패키지는 공용 텔레메트리를 쓰고 SDK를 직접 들이지 않는다', () => {
  const pkg = json('package.json');
  assert.equal(pkg.dependencies['@peaket/telemetry'], 'workspace:*');
  assert.equal(pkg.dependencies['@sentry/browser'], undefined, 'SDK는 packages/telemetry 하나만 든다');
  for (const file of [STARTER, START]) for (const spec of importsOf(read(file))) assert.doesNotMatch(spec, /^@sentry\//, `${file}: ${spec}`);
});

test('F0112L ⑤ 관제 콘솔 첫 묶음 파일은 시작 조각만 값으로 가져오고, 시작 모듈은 import()로만 부른다', () => {
  assert.deepEqual(importsIn(read(STARTER)), { fixed: ['@peaket/telemetry/sentry-lazy'], lazy: ['./sentry-start'] });
  // 앱의 다른 파일이 SDK가 든 모듈을 값으로 가져오면 첫 묶음으로 되돌아온다
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !p.endsWith('sentry-start.ts')) {
        for (const spec of importsIn(readFileSync(p, 'utf8')).fixed) if (/^@peaket\/telemetry\/sentry$|\/sentry-start$/.test(spec)) bad.push(`${p}: ${spec}`);
      }
    }
  };
  walk(join(APP, 'src'));
  assert.deepEqual(bad, []);
});

test('F0112L ⑤ 관제 콘솔 시작 조각은 공개 DSN이 있을 때만 걸리고, 시작 모듈이 공개 값과 대기열을 그대로 넘긴다', async () => {
  const file = join(APP, ...STARTER.split('/'));
  const off = await evaluateStarter(file, { define: { __CONSOLE_SENTRY_DSN__: '', __CONSOLE_ENV__: 'staging', __CONSOLE_DPL__: 'dpl-42' } });
  assert.equal(off.queueCalls, 0, 'DSN이 없는데 오류를 듣는다');

  const starter = await evaluateStarter(file, { define: { __CONSOLE_SENTRY_DSN__: FAKE_DSN, __CONSOLE_ENV__: 'staging', __CONSOLE_DPL__: 'dpl-42' } });
  assert.equal(starter.queueCalls, 1);
  assert.equal(starter.sdkLoadedAtStart, false, '첫 묶음 파일이 SDK 모듈을 바로 읽는다');
  const take = () => [];
  const { routes, queued, ...rest } = await starter.startWith(take);
  assert.deepEqual(rest, { app: 'console', dsn: FAKE_DSN, environment: 'staging', release: 'dpl-42' });
  assert.equal(queued, take, '대기열을 넘기지 않는다');
  assert.ok(routes.includes('/cs/inbox/[caseId]'), `경로 틀: ${routes}`);
});
