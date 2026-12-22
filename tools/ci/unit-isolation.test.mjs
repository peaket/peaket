// asvs-report: ignore
// 단위 시험의 선택 격리(FIX-ci-unit-import, INF-010, 계획 docs/review/plans/FIX-ci-unit-import.md §3.1·§3.2·§3.4) CIU ③④⑥.
// 실제 Vitest가 나뉜 설정을 어떻게 읽고 도는지, 주간 워크플로와 Turborepo가 무엇을 도는지 본다. 가르는 규칙(CIU ①②)은 packages/config/vitest/isolation.test.mjs에 있다.
// 여기 두는 까닭: Vitest와 서비스 의존성이 있어야 하는데 packages/config의 시험은 그것이 설치되지 않은 ci-web budgets 잡에서도 돈다.
// 이 파일이 도는 tools-check는 전체 설치가 있고, 서비스 설정이 바뀌면(js 범위) Turborepo 캐시 없이 늘 돈다. 의존성이 없으면 건너뛰지 않고 실패한다.
// 시험 담당(ci-unit-import-test·ci-unit-import-test2·ci-unit-import-test3)이 구현 전에 썼다(ADR-0372).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ISOLATION = join(ROOT, 'packages/config/vitest/isolation.mjs');
const REPORT = join(ROOT, 'packages/config/vitest/report.mjs');
// 위험한 파일만 격리하는 일곱(ADR-0454 결정 1)과 모든 파일을 격리하는 셋(결정 2)
const SERVICES = ['core-svc', 'ops-svc', 'identity-svc', 'ticket-svc', 'queue-svc', 'trust-svc', 'admission-ctrl'];
const ALL_ISOLATED = ['services/purchase-svc', 'services/payment-svc', 'packages/platform'];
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
const DIRECT = new RegExp(
  [
    /\bvi\.(mock|doMock|unmock|doUnmock|resetModules|stubGlobal|stubEnv|useFakeTimers)\(/,
    /\bvi\.spyOn\((globalThis|global|process|process\.stdout|process\.stderr|console),/,
    // 형을 바꾼 꼴((process.stdout as …).write = )까지 본다
    /\bprocess\.std(out|err)( as .*?\))?\.\w+ = /,
    /\bdelete process\.env\b|\bprocess\.env\.\w+ = /,
    /\bstartTelemetry\(/,
    /^import (?!type\b)[^;]*?['"]@prometheus-io\/client['"]|\bimport\(['"]@prometheus-io\/client['"]\)/,
  ]
    .map((r) => r.source)
    .join('|'),
  'm',
);
// 실제로 전역을 남기는 것을 본 파일(계획 '리뷰' RV-01·02). 글의 꼴이 바뀌어 위 눈금과 needsIsolation이 함께 놓쳐도 이름으로 잡는다.
// 파일을 옮기거나 지우면 여기도 고친다
const KNOWN_LEAKS = {
  'identity-svc': ['test/outbound-trace.test.ts'],
  'trust-svc': ['test/outbound-trace.test.ts'],
  'ops-svc': ['test/research-export-http.test.ts'],
};

/** 나누기 전의 목록: include는 test 아래의 모든 .test.ts다. core-svc만 node --test로 도는 migration 시험을 뺀다 */
function unitTests(dir) {
  const files = readdirSync(join(dir, 'test'), { recursive: true })
    .map((f) => `test/${f.replaceAll('\\', '/')}`)
    .filter((f) => f.endsWith('.test.ts') && !(basename(dir) === 'core-svc' && /^test\/migration-[^/]*$/.test(f)))
    .sort();
  assert.ok(files.length > 10, `${dir}의 시험 파일을 찾지 못했다`);
  return files;
}

for (const name of SERVICES) {
  test(`CIU ④ ${name}의 설정은 위험한 파일만 격리하고 나누기 전과 같은 파일을 돈다`, async () => {
    const dir = join(ROOT, 'services', name);
    const before = unitTests(dir);
    const got = inspect(dir);
    assert.equal(got.passWithNoTests, false);
    // 두 프로젝트가 겹치면 같은 파일이 두 번 나와 어긋난다
    assert.deepEqual(got.projects.flatMap((p) => p.files).sort(), before);

    const shared = got.projects.filter((p) => p.isolate === false);
    assert.deepEqual(shared.map((p) => p.name), ['shared'], '작업자를 함께 쓰는 프로젝트(isolate: false)가 없다');
    const isolated = got.projects.filter((p) => p.isolate !== false);
    const isolatedFiles = isolated.flatMap((p) => p.files);
    assert.deepEqual((KNOWN_LEAKS[name] ?? []).filter((f) => !isolatedFiles.includes(f)), [], '전역을 남기는 파일이 격리되지 않았다');
    const { needsIsolation } = await import(pathToFileURL(ISOLATION).href);
    const risky = before.filter((f) => needsIsolation(join(dir, f)));
    assert.deepEqual(isolated.map((p) => [p.name, p.files]), risky.length ? [['isolated', risky]] : []);
    assert.deepEqual(shared[0].files.filter((f) => DIRECT.test(readFileSync(join(dir, f), 'utf8'))), []);
    for (const p of got.projects) assert.ok(p.aliases.some((a) => a.includes('@peaket\\/platform$')), `${p.name}: 별칭을 물려받지 않았다`);
  });
}

for (const path of ALL_ISOLATED) {
  test(`CIU ④ ${path}는 모든 시험 파일을 격리한다`, () => {
    const dir = join(ROOT, path);
    const got = inspect(dir);
    assert.equal(got.passWithNoTests, false);
    assert.deepEqual(got.projects.filter((p) => p.isolate !== true).map((p) => p.name), [], '격리를 끈 프로젝트가 있다');
    assert.deepEqual(got.projects.flatMap((p) => p.files).sort(), unitTests(dir));
  });
}

/** 저장소 파일 목록(아직 커밋하지 않은 새 파일도 든다. 무시하는 파일은 빠진다) */
function repoFiles() {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', 'ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: CHILD_LIMIT_MS,
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.equal(r.status, 0, r.stderr);
  return [...new Set(r.stdout.split('\n').filter(Boolean))].filter((f) => existsSync(join(ROOT, f))).sort();
}
// 줄 주석은 뗀다(왜 쓰지 않는지 적은 글을 쓴 것으로 세지 않게)
const codeOf = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/(^|\s)(\/\/|#).*$/gm, '$1');
const VITEST_CONFIG = /(^|\/)vite(st)?\.([^/]+\.)?(config|workspace|projects)\.[cm]?[jt]s$/;
/** withIsolation을 쓰는 실제 설정 파일들 */
const isolationUsers = () => repoFiles().filter((f) => VITEST_CONFIG.test(f) && /\bwithIsolation\b/.test(codeOf(f)));

test('CIU ④ withIsolation은 일곱 서비스의 단위 시험 설정만 쓴다', () => {
  assert.deepEqual(isolationUsers(), SERVICES.map((s) => `services/${s}/vitest.config.mjs`).sort());
});

test('CIU ④ 격리를 끄는 글은 isolation.mjs에만 있다', () => {
  const files = repoFiles();
  const configs = files.filter((f) => VITEST_CONFIG.test(f));
  for (const f of ['services/core-svc/vitest.config.mjs', 'services/core-svc/vitest.integration.config.mjs', 'packages/platform/vitest.config.mjs'])
    assert.ok(configs.includes(f), `설정 파일을 찾지 못했다: ${f}`);
  // 설정들이 펼쳐 넣는 공용 도움 파일(report.mjs 등)도 같은 규칙이다
  const helpers = files.filter((f) => /^packages\/config\/vitest\/[^/]+$/.test(f) && !f.endsWith('.test.mjs') && join(ROOT, f) !== ISOLATION);
  assert.ok(helpers.includes('packages/config/vitest/report.mjs'));
  assert.deepEqual([...configs, ...helpers].filter((f) => /\bisolate\b["']?\s*(:(?!\s*true\b)|=(?!=))/.test(codeOf(f))), []);
  // 명령줄 값으로 끄는 길
  const commands = files.filter((f) => /(^|\/)package\.json$/.test(f) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  assert.deepEqual(commands.filter((f) => /--no-isolate\b|--(poolOptions\.\w+\.)?isolate[= ]["']?false\b/.test(codeOf(f))), []);
});

// ---- CIU ⑥ ----

const WEEKLY = join(ROOT, '.github/workflows/unit-isolated-weekly.yml');
const TURBO = join(ROOT, 'node_modules/turbo/bin/turbo');
// GitHub이 실행 때 채우는 값. 시험이 정한 값이라 나온 글에서 그대로 찾을 수 있다
const CONTEXT = {
  'github.server_url': 'https://github.example',
  'github.repository': 'example/repo',
  'github.run_id': '4242',
  'github.workflow': 'unit-isolated-weekly',
  'github.ref': 'refs/heads/develop',
  'github.token': 'ciu-token',
  'secrets.GITHUB_TOKEN': 'ciu-token',
};
const RUN_URL = 'https://github.example/example/repo/actions/runs/4242';

function weekly() {
  assert.ok(existsSync(WEEKLY), '.github/workflows/unit-isolated-weekly.yml이 없다');
  return parseYaml(readFileSync(WEEKLY, 'utf8'));
}
/** ${{ 이름 }}을 정한 값으로 바꾼다. 모르는 이름은 조용히 비우지 않고 실패한다 */
const render = (text, context) =>
  String(text).replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, name) => {
    assert.ok(name in context, `시험이 모르는 식이다: ${name}`);
    return String(context[name]);
  });

/** 잡의 matrix를 펼친 문맥 목록. matrix가 없으면 하나다 */
function variants(job) {
  const matrix = job.strategy?.matrix ?? {};
  let out = [{ ...CONTEXT }];
  for (const [key, values] of Object.entries(matrix)) {
    assert.ok(Array.isArray(values) && key !== 'include' && key !== 'exclude', `시험이 읽는 matrix는 값 목록뿐이다: ${key}`);
    out = out.flatMap((c) => values.map((v) => ({ ...c, [`matrix.${key}`]: v })));
  }
  return out;
}

/**
 * 워크플로 단계의 run 글을 실제 bash로 돌린다. GitHub처럼 -e를 주고, shell: bash면 pipefail도 준다.
 * stub 명령(pnpm·gh)은 진짜 대신 받은 인자와 넘겨받은 환경 변수를 기록하고 정한 답과 종료 코드를 준다
 */
function runStep({ flow, job, step, context, stub, answer = '', exit = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), 'ciu-step-'));
  temps.push({ dir, link: join(dir, 'none') });
  const env = {};
  for (const level of [flow.env, job.env, step.env]) for (const [k, v] of Object.entries(level ?? {})) env[k] = render(v, context);
  assert.ok(step.shell === undefined || step.shell === 'bash', `시험이 모르는 shell이다: ${step.shell}`);
  // 한 번 부를 때마다 '\x1e', 칸마다 '\x1f'로 나눈다(본문에 줄바꿈이 있어도 된다). printenv는 내보낸 값만 준다
  const head = `${stub}() { { printf '\\x1e%s' "$(printenv PEAKET_TEST_ISOLATE)"; printf '\\x1f%s' "$@"; } >> calls.log; printf '%s' "$CIU_ANSWER"; return "$CIU_EXIT"; }\n`;
  writeFileSync(join(dir, 'step.sh'), head + render(step.run, context));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PEAKET_TEST_|GITHUB_|GH_)/.test(k)));
  const r = spawnSync('bash', [...(step.shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e']), 'step.sh'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: CHILD_LIMIT_MS,
    env: { ...clean, GITHUB_REPOSITORY: 'example/repo', GITHUB_OUTPUT: 'output', GITHUB_STEP_SUMMARY: 'summary', ...env, CIU_ANSWER: answer, CIU_EXIT: String(exit) },
  });
  assert.equal(r.error, undefined, r.error?.message);
  const log = existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8') : '';
  const calls = log.split('\x1e').slice(1).map((c) => {
    const [isolate, ...args] = c.split('\x1f');
    return { isolate, args };
  });
  return { status: r.status, output: `${r.stdout}\n${r.stderr}`, calls, env };
}

const isTest = (step) => /\bturbo\b/.test(step.run ?? '') && /\btest\b/.test(step.run);
const testJobs = (flow) => Object.entries(flow.jobs).filter(([, job]) => (job.steps ?? []).some(isTest));
/** 시험을 도는 모든 단계를 matrix까지 펼쳐 돌린 결과 */
const testRuns = (flow, exit = 0) =>
  testJobs(flow).flatMap(([, job]) =>
    variants(job).flatMap((context) => job.steps.filter(isTest).map((step) => runStep({ flow, job, step, context, stub: 'pnpm', exit }))),
  );

/** 실제 Turborepo에게 무엇을 돌릴지만 묻는다(--dry). 시험은 돌리지 않는다 */
function dryTests(args, extra = {}) {
  const r = child([TURBO, args[0], '--dry=json', ...args.slice(1)], ROOT, { TURBO_TELEMETRY_DISABLED: '1', ...extra });
  assert.equal(r.status, 0, r.output);
  return JSON.parse(r.stdout).tasks.filter((t) => t.task === 'test');
}

test('CIU ⑥ 주간 워크플로는 withIsolation을 쓰는 모든 서비스를 PEAKET_TEST_ISOLATE=all로 캐시 없이 돈다', () => {
  const flow = weekly();
  // 목록은 실제 설정에서 뽑는다. 서비스가 늘었는데 주간 목록에 없으면 여기서 어긋난다
  const expected = isolationUsers().map((f) => JSON.parse(readFileSync(join(ROOT, dirname(f), 'package.json'), 'utf8')).name);
  assert.ok(expected.length >= SERVICES.length, `withIsolation을 쓰는 설정이 모자란다: ${expected}`);
  const calls = testRuns(flow).flatMap((r) => {
    assert.equal(r.status, 0, r.output);
    return r.calls.filter((c) => c.args.includes('turbo') && c.args.includes('test'));
  });
  assert.ok(calls.length > 0, '시험을 도는 pnpm exec turbo run test 명령이 없다');
  const ran = calls.flatMap(({ isolate, args }) => {
    assert.equal(isolate, 'all', `PEAKET_TEST_ISOLATE=all이 시험까지 닿지 않는다: ${args.join(' ')}`);
    assert.deepEqual(args.slice(0, 3), ['exec', 'turbo', 'run']);
    assert.ok(args.includes('--force'), `캐시를 쓴다(--force가 없다): ${args.join(' ')}`);
    assert.ok(!args.includes('--affected'), '바뀐 서비스만 돌면 안 된다');
    return dryTests(args.slice(2)).map((t) => t.package);
  });
  assert.deepEqual(ran.sort(), expected.sort());
});

test('CIU ⑥ 주간 워크플로는 시험 실패를 삼키지 않는다', () => {
  const flow = weekly();
  const jobs = testJobs(flow);
  assert.ok(jobs.length > 0, '시험을 도는 잡이 없다');
  for (const [id, job] of jobs) {
    assert.equal(job['continue-on-error'], undefined, id);
    assert.equal(job.if, undefined, `${id}: 조건이 있으면 조용히 건너뛸 수 있다`);
    for (const step of job.steps) assert.equal(step['continue-on-error'], undefined, step.run ?? step.uses);
    for (const step of job.steps.filter(isTest)) assert.equal(step.if, undefined, step.run);
  }
  for (const r of testRuns(flow, 1)) {
    assert.ok(r.calls.length > 0, r.output);
    assert.notEqual(r.status, 0, '시험 명령이 1로 끝났는데 단계가 통과한다');
  }
});

test('CIU ⑥ 주간 워크플로는 일요일 03:00 KST 예약과 수동으로만 돌고, 잠금 파일대로 설치하며, 상한이 60분이다', () => {
  const flow = weekly();
  assert.deepEqual(Object.keys(flow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(flow.on.schedule, [{ cron: '0 18 * * 6' }]);
  for (const [id, job] of testJobs(flow)) {
    assert.equal(job['timeout-minutes'], 60, id);
    const install = job.steps.findIndex((s) => /\bpnpm install --frozen-lockfile\b/.test(s.run ?? ''));
    assert.ok(install >= 0 && install < job.steps.findIndex(isTest), `${id}: 시험 앞에 전체 설치가 없다`);
  }
});

/** 잡의 if 식을 셈한다. 상태 함수가 없으면 GitHub처럼 success()를 앞에 붙인 것으로 본다 */
function runsWhen(expr, { event, status }) {
  const body = String(expr ?? '').replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, '$1').trim();
  const values = { 'failure()': status === 'failure', 'success()': status === 'success', 'cancelled()': false, 'always()': true, 'github.event_name': event };
  const hasStatus = /\b(failure|success|cancelled|always)\(\)/.test(body);
  const tokens = body.match(/'[^']*'|\w+\(\)|==|!=|&&|\|\||[()!]|[\w.-]+|\S/g) ?? ['true'];
  const js = tokens.map((t) => {
    if (/^'|^(==|!=|&&|\|\||[()!]|true|false)$/.test(t)) return t;
    assert.ok(t in values, `시험이 모르는 식이다: ${t}`);
    return JSON.stringify(values[t]);
  });
  return Boolean(new Function(`return (${js.join(' ')});`)()) && (hasStatus || status === 'success');
}
const issueJobs = (flow) => Object.entries(flow.jobs).filter(([, job]) => (job.steps ?? []).some((s) => /\bgh issue\b/.test(s.run ?? '')));

test('CIU ⑥ 이슈는 예약 실행이 실패했을 때만 열고, 이미 열린 이슈가 있으면 거기에 덧붙인다', () => {
  const flow = weekly();
  const found = issueJobs(flow);
  assert.equal(found.length, 1, '이슈를 여는 잡은 하나다');
  const [, job] = found[0];
  // failure()는 needs로 이은 잡의 실패만 본다
  assert.deepEqual([job.needs].flat().sort(), testJobs(flow).map(([id]) => id).sort());
  const when = (event, status) => runsWhen(job.if, { event, status });
  assert.equal(when('schedule', 'failure'), true);
  assert.equal(when('schedule', 'success'), false);
  assert.equal(when('workflow_dispatch', 'failure'), false);

  const step = job.steps.find((s) => /\bgh issue\b/.test(s.run ?? ''));
  assert.equal(step.if, undefined);
  const sent = (answer) => {
    const r = runStep({ flow, job, step, context: CONTEXT, stub: 'gh', answer });
    assert.equal(r.status, 0, r.output);
    assert.equal(r.env.GH_TOKEN ?? r.env.GITHUB_TOKEN, 'ciu-token', 'gh에 줄 토큰이 없다');
    return r.calls.map((c) => c.args);
  };
  const option = (args, name) => args[args.indexOf(name) + 1];
  const verbs = (calls) => calls.map((a) => a.slice(0, 2).join(' '));

  const fresh = sent('');
  assert.deepEqual(verbs(fresh), ['issue list', 'issue create']);
  const title = option(fresh[1], '--title');
  assert.match(title, /^\[SEV3\] \S/);
  assert.ok(option(fresh[1], '--body').includes(RUN_URL), '본문에 실행 주소가 없다');
  // 찾는 글이 여는 제목과 달라지면 매주 새 이슈가 쌓인다
  const phrase = /"([^"]+)"/.exec(option(fresh[0], '--search'))?.[1];
  assert.ok(phrase && title.includes(phrase), `찾는 글과 제목이 다르다: ${phrase} / ${title}`);
  assert.equal(option(fresh[0], '--state'), 'open');

  const again = sent('77');
  assert.deepEqual(verbs(again), ['issue list', 'issue comment']);
  assert.equal(again[1][2], '77');
  assert.ok(option(again[1], '--body').includes(RUN_URL));
});

test('CIU ⑥ 주간 워크플로의 권한은 읽기뿐이고 이슈 쓰기는 이슈를 여는 잡만 갖는다', () => {
  const flow = weekly();
  assert.deepEqual(flow.permissions, { contents: 'read' });
  const [[issueId] = []] = issueJobs(flow);
  assert.ok(issueId, '이슈를 여는 잡이 없다');
  for (const [id, job] of Object.entries(flow.jobs)) {
    if (id !== issueId) assert.deepEqual(job.permissions ?? { contents: 'read' }, { contents: 'read' }, id);
    else assert.deepEqual({ contents: 'read', ...job.permissions }, { contents: 'read', issues: 'write' }, id);
  }
});

test('CIU ⑥ turbo.json의 test 작업은 PEAKET_TEST_ISOLATE와 격리 규칙 파일이 바뀌면 옛 결과를 꺼내지 않는다', () => {
  const { env, inputs } = JSON.parse(readFileSync(join(ROOT, 'turbo.json'), 'utf8')).tasks.test;
  // 있던 값은 그대로 두고 더한다
  for (const name of ['PEAKET_TEST_REPORT', 'NODE_OPTIONS', 'PEAKET_TEST_ISOLATE']) assert.ok(env.includes(name), `env에 ${name}이 없다`);
  for (const glob of ['$TURBO_DEFAULT$', '$TURBO_ROOT$/docs/api/**', '$TURBO_ROOT$/packages/config/vitest/**']) assert.ok(inputs.includes(glob), `inputs에 ${glob}이 없다`);

  // 적은 글이 실제 캐시 열쇠(해시)에 닿는지 Turborepo에게 묻는다
  const args = ['run', 'test', ...SERVICES.map((s) => `--filter=@peaket/${s}`)];
  const plain = dryTests(args);
  const all = new Map(dryTests(args, { PEAKET_TEST_ISOLATE: 'all' }).map((t) => [t.package, t.hash]));
  assert.deepEqual(plain.map((t) => t.package).sort(), SERVICES.map((s) => `@peaket/${s}`).sort());
  for (const t of plain) {
    assert.notEqual(all.get(t.package), t.hash, `${t.package}: 모두 격리한 실행이 나눈 실행의 캐시를 쓴다`);
    for (const f of ['isolation.mjs', 'report.mjs']) assert.ok(`../../packages/config/vitest/${f}` in t.inputs, `${t.package}: ${f}가 캐시 열쇠에 없다`);
  }
});

test('FE-T4 LR-09 I-06 팬 웹 시험이 읽는 파트너 앱의 그리기 도우미가 바뀌면 옛 결과를 꺼내지 않는다', () => {
  const [web, ...others] = dryTests(['run', 'test', '--filter=@peaket/web']).filter((t) => t.package === '@peaket/web');
  assert.ok(web && others.length === 0, '@peaket/web의 시험 작업이 하나가 아니다');
  for (const f of ['harness', 'resolve']) assert.ok(`../partner/src/shared/lib/render.test.${f}.mjs` in web.inputs, `render.test.${f}.mjs가 캐시 열쇠에 없다`);
  // 팬 웹만 따로 적더라도 함께 쓰던 입력을 잃지 않는다
  for (const f of ['../../docs/api/openapi.yaml', '../../docs/frontend.md', 'package.json']) assert.ok(f in web.inputs, `${f}가 캐시 열쇠에서 빠졌다`);
});
