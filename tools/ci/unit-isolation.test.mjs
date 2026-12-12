// asvs-report: ignore
// 단위 시험의 선택 격리(FIX-ci-unit-import, INF-010, 계획 docs/review/plans/FIX-ci-unit-import.md §3.1·§3.2) CIU ③④.
// 실제 Vitest가 나뉜 설정을 어떻게 읽고 도는지 본다. 가르는 규칙(CIU ①②)은 packages/config/vitest/isolation.test.mjs에 있다.
// 여기 두는 까닭: Vitest와 서비스 의존성이 있어야 하는데 packages/config의 시험은 그것이 설치되지 않은 ci-web budgets 잡에서도 돈다.
// 이 파일이 도는 tools-check는 전체 설치가 있고, 서비스 설정이 바뀌면(js 범위) Turborepo 캐시 없이 늘 돈다. 의존성이 없으면 건너뛰지 않고 실패한다.
// 시험 담당(ci-unit-import-test)이 구현 전에 썼다(ADR-0372).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ISOLATION = join(ROOT, 'packages/config/vitest/isolation.mjs');
const REPORT = join(ROOT, 'packages/config/vitest/report.mjs');
const SERVICES = ['core-svc', 'ops-svc', 'purchase-svc', 'payment-svc', 'identity-svc', 'ticket-svc', 'queue-svc', 'trust-svc', 'admission-ctrl'];
// 멈춘 자식 프로세스를 끊는 값이다. 판정은 시간으로 하지 않는다
const CHILD_LIMIT_MS = 120_000;

/** 저장소가 쓰는 Vitest의 실제 폴더(pnpm 링크를 푼 경로) */
function vitestDir() {
  const link = join(ROOT, 'services/core-svc/node_modules/vitest');
  assert.ok(existsSync(link), `${link}가 없다: 전체 설치(pnpm install --frozen-lockfile)가 있어야 한다`);
  return realpathSync(link);
}

/** 자식 프로세스를 돌린다. 부모 시험 실행기와 CI 잡이 물려주는 값은 떼고 시험이 정한 값만 준다 */
function child(args, cwd, extra = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(VITEST|PEAKET_TEST_|NODE_OPTIONS$|NODE_TEST_CONTEXT$|NODE_ENV$)/.test(k)),
  );
  const r = spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    env: { ...env, NO_COLOR: '1', ...extra },
    timeout: CHILD_LIMIT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.equal(r.error, undefined, `자식 프로세스가 끝까지 돌지 못했다: ${r.error?.message}\n${r.stdout}\n${r.stderr}`);
  return { status: r.status, stdout: r.stdout, output: `${r.stdout}\n${r.stderr}` };
}

// cwd의 vitest.config.mjs를 Vitest가 읽은 뒤의 프로젝트와 파일 목록. 시험은 돌리지 않는다
const INSPECT = `
import { createVitest } from 'vitest/node';
const vitest = await createVitest('test', { watch: false });
const projects = [];
for (const p of vitest.projects) {
  const { testFiles } = await p.globTestFiles();
  projects.push({
    name: p.name,
    isolate: p.config.isolate,
    testTimeout: p.config.testTimeout,
    aliases: p.vite.config.resolve.alias.map((a) => String(a.find)),
    files: testFiles,
  });
}
console.log('CIU-RESULT ' + JSON.stringify({ passWithNoTests: vitest.config.passWithNoTests, projects }));
await vitest.close();
`;
function inspect(dir) {
  const r = child(['--input-type=module', '-e', INSPECT], dir);
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('CIU-RESULT '));
  assert.ok(r.status === 0 && line, `설정을 읽지 못했다(종료 코드 ${r.status}): ${r.output}`);
  const out = JSON.parse(line.slice('CIU-RESULT '.length));
  for (const p of out.projects) p.files = p.files.map((f) => relative(dir, f).replaceAll('\\', '/')).sort();
  return out;
}

// ---- CIU ③ ----

const temps = [];
after(() => {
  for (const { dir, link } of temps) {
    // 저장소의 vitest를 가리키는 연결부터 끊는다(폴더를 지우다 연결 너머를 지우지 않게)
    if (existsSync(link)) unlinkSync(link);
    rmSync(dir, { recursive: true, force: true });
  }
});

const heavy = (kind) =>
  `import { appendFileSync } from 'node:fs';\nappendFileSync(String(process.env.CIU_LOADS), '${kind}\\n');\nexport const loaded = '${kind}';\n`;
const sharedTest = (n) => `import { expect, it } from 'vitest';
import { loaded } from '@ciu/heavy';
import { price } from '../src/price.js';
it('함께 ${n}', () => {
  expect(loaded).toBe('heavy');
  expect(price()).toBe('진짜');
});
`;
const mockedTest = (n) => `import { expect, it, vi } from 'vitest';
import { loaded } from '../src/heavy-isolated.js';
import { price } from '../src/price.js';
vi.mock('../src/price.js', () => ({ price: () => '가짜 ${n}' }));
it('격리 ${n}', () => {
  expect(loaded).toBe('heavy-isolated');
  expect(price()).toBe('가짜 ${n}');
});
`;
const FAILING = "import { expect, it } from 'vitest';\nit('일부러 실패', () => expect(1).toBe(2));\n";
const BASE = {
  'package.json': '{ "private": true, "type": "module" }\n',
  'vitest.config.mjs': `import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import { withIsolation } from ${JSON.stringify(pathToFileURL(ISOLATION).href)};
import { testReport } from ${JSON.stringify(pathToFileURL(REPORT).href)};
const src = (p) => fileURLToPath(new URL(p, import.meta.url));
export default withIsolation(
  defineConfig({
    resolve: { alias: [{ find: /^@ciu\\/heavy$/, replacement: src('./src/heavy.ts') }] },
    test: {
      ...testReport(),
      environment: 'node',
      include: ['test/**/*.test.ts'],
      exclude: [...configDefaults.exclude, 'test/migration-*.test.ts'],
      testTimeout: 12_345,
      passWithNoTests: false,
    },
  }),
  { root: src('.') },
);
`,
  'src/heavy.ts': heavy('heavy'),
  'src/heavy-isolated.ts': heavy('heavy-isolated'),
  'src/price.ts': "export const price = () => '진짜';\n",
  'test/shared-1.test.ts': sharedTest(1),
  'test/shared-2.test.ts': sharedTest(2),
  'test/shared-3.test.ts': sharedTest(3),
  'test/mocked-1.test.ts': mockedTest(1),
  'test/mocked-2.test.ts': mockedTest(2),
  // 제외한 시험이 돌면 실패한다
  'test/migration-1.test.ts': FAILING,
};
const RUN_FILES = ['mocked-1.test.ts', 'mocked-2.test.ts', 'shared-1.test.ts', 'shared-2.test.ts', 'shared-3.test.ts'];

function fixture(extra = {}) {
  assert.ok(existsSync(ISOLATION), 'packages/config/vitest/isolation.mjs가 없다');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ciu-vitest-')));
  const link = join(dir, 'node_modules/vitest');
  temps.push({ dir, link });
  for (const [path, text] of Object.entries({ ...BASE, ...extra })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  mkdirSync(dirname(link), { recursive: true });
  // junction은 Windows에서 권한 없이 만드는 폴더 연결이고 다른 운영체제에서는 보통 심볼릭 링크다
  symlinkSync(vitestDir(), link, 'junction');
  return dir;
}

/** 작업자 하나로 돌린다. 함께 도는 파일이 모두 같은 작업자에 들어가 불러온 횟수가 정해진다 */
function run(dir, { args = [], env = {} } = {}) {
  const loadsFile = join(dir, 'loads.txt');
  const reportFile = join(dir, 'test-report.json');
  rmSync(loadsFile, { force: true });
  rmSync(reportFile, { force: true });
  const r = child([join(vitestDir(), 'vitest.mjs'), 'run', '--maxWorkers=1', ...args], dir, {
    CIU_LOADS: loadsFile,
    PEAKET_TEST_REPORT: 'test-report.json',
    ...env,
  });
  const counts = {};
  if (existsSync(loadsFile)) for (const k of readFileSync(loadsFile, 'utf8').split('\n').filter(Boolean)) counts[k] = (counts[k] ?? 0) + 1;
  const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null;
  return {
    ...r,
    counts,
    report,
    ran: report?.testResults.map((x) => basename(x.name)).sort(),
    reports: readdirSync(dir).filter((f) => f.startsWith('test-report')),
  };
}

test('CIU ③ 함께 도는 파일은 무거운 모듈을 한 번만, 격리한 파일은 저마다 불러오고 vi.mock이 새지 않는다', () => {
  const dir = fixture();
  const r = run(dir);
  assert.equal(r.status, 0, r.output);
  assert.deepEqual(r.counts, { heavy: 1, 'heavy-isolated': 2 });
  // 보고서 하나에 두 프로젝트의 결과가 모두 든다. 제외한 migration 시험은 없다
  assert.deepEqual(r.reports, ['test-report.json']);
  assert.deepEqual(r.ran, RUN_FILES);
  assert.equal(r.report.numPassedTests, 5);
  assert.equal(r.report.numTotalTests, 5);

  const all = run(dir, { env: { PEAKET_TEST_ISOLATE: 'all' } });
  assert.equal(all.status, 0, all.output);
  assert.deepEqual(all.counts, { heavy: 3, 'heavy-isolated': 2 }, 'PEAKET_TEST_ISOLATE=all이면 파일마다 새로 불러온다');
  assert.deepEqual(all.ran, RUN_FILES);
});

for (const [side, text] of [
  ['함께 도는', FAILING],
  ['격리한', `${FAILING}process.env.CIU_X = '1';\n`],
]) {
  test(`CIU ③ ${side} 파일의 실패가 종료 코드 1과 보고서에 나온다`, () => {
    const r = run(fixture({ 'test/z-failing.test.ts': text }));
    assert.equal(r.status, 1, r.output);
    assert.ok(r.report, r.output);
    assert.equal(r.report.success, false);
    assert.equal(r.report.numFailedTests, 1);
    assert.equal(r.report.numPassedTests, 5);
    assert.deepEqual(r.ran, [...RUN_FILES, 'z-failing.test.ts']);
  });
}

test('CIU ③ 파일 하나만 주면 그 파일만 돌고, 맞는 파일이 없으면 실패한다', () => {
  const dir = fixture();
  for (const name of ['shared-2.test.ts', 'mocked-2.test.ts']) {
    const r = run(dir, { args: [`test/${name}`] });
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(r.ran, [name]);
  }
  const none = run(dir, { args: ['test/no-such.test.ts'] });
  assert.equal(none.status, 1, none.output);
});

test('CIU ③ 두 프로젝트가 별칭과 시간 한도를 물려받는다', () => {
  const got = inspect(fixture());
  assert.equal(got.passWithNoTests, false);
  const rows = got.projects.map((p) => [p.name, p.isolate, p.testTimeout, p.aliases.filter((a) => a.includes('@ciu'))]);
  assert.deepEqual(rows.sort((a, b) => (a[0] < b[0] ? -1 : 1)), [
    ['isolated', true, 12_345, ['/^@ciu\\/heavy$/']],
    ['shared', false, 12_345, ['/^@ciu\\/heavy$/']],
  ]);
});

// ---- CIU ④ ----

// 가르는 함수와 따로 둔 눈금: 파일 글에 이 꼴이 그대로 있으면 반드시 격리해야 한다
const DIRECT = /\bvi\.(mock|doMock|unmock|doUnmock|resetModules|stubGlobal|stubEnv|useFakeTimers)\(|\bdelete process\.env\b|\bprocess\.env\.\w+ = /;

for (const name of SERVICES) {
  test(`CIU ④ ${name}의 설정은 위험한 파일만 격리하고 나누기 전과 같은 파일을 돈다`, async () => {
    const dir = join(ROOT, 'services', name);
    // 나누기 전의 목록: include 'test/**/*.test.ts'. core-svc만 node --test로 도는 migration 시험을 뺀다
    const before = readdirSync(join(dir, 'test'), { recursive: true })
      .map((f) => `test/${f.replaceAll('\\', '/')}`)
      .filter((f) => f.endsWith('.test.ts') && !(name === 'core-svc' && /^test\/migration-[^/]*$/.test(f)))
      .sort();
    assert.ok(before.length > 10, `${name}의 시험 파일을 찾지 못했다`);

    const got = inspect(dir);
    assert.equal(got.passWithNoTests, false);
    // 두 프로젝트가 겹치면 같은 파일이 두 번 나와 어긋난다
    assert.deepEqual(got.projects.flatMap((p) => p.files).sort(), before);

    const shared = got.projects.filter((p) => p.isolate === false);
    assert.deepEqual(shared.map((p) => p.name), ['shared'], '작업자를 함께 쓰는 프로젝트(isolate: false)가 없다');
    const { needsIsolation } = await import(pathToFileURL(ISOLATION).href);
    const risky = before.filter((f) => needsIsolation(join(dir, f)));
    const isolated = got.projects.filter((p) => p.isolate !== false);
    assert.deepEqual(isolated.map((p) => [p.name, p.files]), risky.length ? [['isolated', risky]] : []);
    assert.deepEqual(shared[0].files.filter((f) => DIRECT.test(readFileSync(join(dir, f), 'utf8'))), []);
    for (const p of got.projects) assert.ok(p.aliases.some((a) => a.includes('@peaket\\/platform$')), `${p.name}: 별칭을 물려받지 않았다`);
  });
}
