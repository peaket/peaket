// F0112S ② 화면 넷이 같은 출처 /_t/err로만 오류를 보내고, DSN이 없으면 아무것도 보내지 않는다 — 현장 스캐너
// (F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11, 계획 §3.3).
// Vite는 VITE_*만 브라우저에 넣으므로, 시험은 초기화·진입점·시험 목록을 파일로 본다. 가짜 DSN만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..');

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

test('F0112S ② 스캐너는 VITE 공개 DSN만 읽어 app·environment·release·routes로 초기화한다', () => {
  const file = 'src/telemetry/sentry.ts';
  assert.ok(existsSync(join(APP, ...file.split('/'))), `${file}이 없다`);
  const text = read(file);
  assert.match(text, /@peaket\/telemetry\/sentry/, '공용 잠금 모듈을 쓰지 않는다');
  assert.match(text, /startBrowserErrorReporting\s*\(/, '초기화를 부르지 않는다');
  assert.match(text, /app\s*:\s*['"]scanner['"]/, 'app 태그가 scanner가 아니다');
  assert.match(text, /VITE_PEAKET_SENTRY_DSN/, '스캐너 공개 DSN 환경 변수를 읽지 않는다');
  assert.match(text, /\bdsn\s*:/, 'dsn을 넘기지 않는다');
  assert.match(text, /\benvironment\s*:/, 'environment를 넘기지 않는다');
  assert.match(text, /\brelease\s*:/, 'release를 넘기지 않는다');
  assert.match(text, /\broutes\s*:/, 'routes를 넘기지 않는다');
  assert.match(text, /\/scan/, '스캐너 경로 틀(/scan)이 없다');
  assert.doesNotMatch(text, /from\s+['"]@sentry\//, '앱이 SDK를 직접 들이면 잠금을 우회할 수 있다');
  assert.doesNotMatch(text, /(^|[^A-Z_])PEAKET_SENTRY_DSN/, '서버 DSN 환경 변수를 읽는다');
  assert.doesNotMatch(text, /x-peaket-app/i, '브라우저가 X-Peaket-App을 싣는다');
});

test('F0112S ② 스캐너 진입점은 오류 수집 초기화를 첫 import로 싣는다', () => {
  const text = read('src/main.tsx');
  const imports = importsOf(text);
  assert.equal(imports[0], './telemetry/sentry', `첫 import가 오류 수집이 아니다: ${imports.slice(0, 4)}`);
});

test('F0112S ② 스캐너 패키지는 공용 텔레메트리를 쓰고 SDK를 직접 들이지 않는다', () => {
  const pkg = json('package.json');
  assert.equal(pkg.dependencies['@peaket/telemetry'], 'workspace:*');
  assert.equal(pkg.dependencies['@sentry/browser'], undefined, 'SDK는 packages/telemetry 하나만 든다');
  for (const spec of importsOf(read('src/telemetry/sentry.ts'))) assert.doesNotMatch(spec, /^@sentry\//, spec);
});

test('F0112S ② 스캐너 시험 목록에 오류 수집 시험이 들어간다(CI가 실제로 돌게)', () => {
  const pkg = json('package.json');
  assert.match(String(pkg.scripts.test), /src\/telemetry\/sentry\.test\.mjs/, 'package.json test 목록에 새 시험이 없다');
});
