// asvs-report: ignore
// 단위 시험의 선택 격리(FIX-ci-unit-import, INF-010, 계획 docs/review/plans/FIX-ci-unit-import.md §3.1) CIU ①②.
// 파일 글을 읽어 가르는 규칙만 본다. 이 패키지의 시험은 ci-web의 budgets 잡에서도 도는데 거기에는 서비스 의존성이 설치되지 않는다.
// 그래서 실제 Vitest를 띄우는 CIU ③과 실제 설정·주간 워크플로를 여는 CIU ④⑥은 전체 설치가 있는 tools/ci/unit-isolation.test.mjs에 있다.
// 시험 담당(ci-unit-import-test·ci-unit-import-test2·ci-unit-import-test3)이 구현 전에 썼다(ADR-0372).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { after, test } from 'node:test';

const MODULE = new URL('./isolation.mjs', import.meta.url);
// 구현이 없을 때 파일 전체가 불러오기 오류로 죽지 않고 시험마다 까닭을 말하게 한다
async function isolation() {
  assert.ok(existsSync(MODULE), 'packages/config/vitest/isolation.mjs가 없다');
  return import(MODULE.href);
}

const temps = [];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
/** 서비스 폴더 하나를 흉내 낸 임시 폴더. files의 키는 서비스 폴더 기준 경로다 */
function service(files) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ciu-')));
  temps.push(base);
  const dir = join(base, 'svc');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const VI = "import { expect, it, vi } from 'vitest';\n";
const SAFE = "import { expect, it } from 'vitest';\nit('셈', () => expect(1 + 1).toBe(2));\n";

// §3.1 목록의 꼴. 왼쪽은 이름, 오른쪽은 시험 파일에 있는 글이다
const RISKY = {
  'vi.mock(글)': "vi.mock('../src/x.js', () => ({ a: 1 }));",
  'vi.mock(import)': "vi.mock(import('../src/x.js'), async (orig) => ({ ...(await orig()) }));",
  'vi.doMock': "vi.doMock('../src/x.js', () => ({ a: 1 }));",
  'vi.unmock': "vi.unmock('../src/x.js');",
  'vi.doUnmock': "vi.doUnmock('../src/x.js');",
  'vi.resetModules': 'beforeEach(() => { vi.resetModules(); });',
  'vi.stubGlobal': "vi.stubGlobal('fetch', async () => new Response('{}'));",
  'vi.stubEnv': "vi.stubEnv('PEAKET_A', '1');",
  'vi.useFakeTimers()': 'beforeEach(() => vi.useFakeTimers());',
  'vi.useFakeTimers(설정)': "vi.useFakeTimers({ toFake: ['Date'], now: 0 });",
  'process.env.이름 대입': "process.env.PEAKET_A = '1';",
  'process.env.이름 대입(빈칸 없음)': "process.env.PEAKET_A='1';",
  "process.env['이름'] 대입": "process.env['PEAKET_A'] = '1';",
  'process.env[변수] 대입': "for (const key of ['A', 'B']) process.env[key] = '1';",
  'process.env.이름 ??=': "process.env.PEAKET_A ??= '1';",
  'process.env.이름 ||=': "process.env.PEAKET_A ||= '1';",
  'process.env 통째 대입': 'process.env = { ...saved };',
  'delete process.env.이름': 'afterEach(() => { delete process.env.PEAKET_A; });',
  "delete process.env['이름']": "delete process.env['PEAKET_A'];",
  'delete process.env[변수]': 'delete process.env[key];',
  'Object.assign(process.env)': "Object.assign(process.env, { PEAKET_A: '1' });",
  'globalThis.이름 대입': 'globalThis.fetch = async () => new Response();',
  "globalThis['이름'] 대입": "globalThis['fetch'] = async () => new Response();",
  '형을 바꾼 globalThis 대입': '(globalThis as any).flag = 1;',
  'OpenTelemetry 추적 전역 등록': 'trace.setGlobalTracerProvider(provider);',
  'OpenTelemetry 전파 전역 등록': 'propagation.setGlobalPropagator(new W3CTraceContextPropagator());',
  registerInstrumentations: 'registerInstrumentations({ instrumentations: [] });',
  // 전역 등록은 공용 패키지 안에서 일어나 시험 글에는 이 부르기만 보인다
  startTelemetry: "const telemetry = startTelemetry({ serviceName: 'x-svc', env: 'ci', spanProcessors: [memory] });",
  'startTelemetry(모듈을 거쳐)': "const platform = await import('@peaket/platform/telemetry');\nplatform.startTelemetry({ serviceName: 'x-svc', env: 'ci' });",
  // 저장소가 쓰는 지표 라이브러리의 이름이다. prom-client는 옛 이름으로 들어오는 것을 막으려고 함께 본다
  '@prometheus-io/client 가져오기(이름)': "import { Registry } from '@prometheus-io/client';",
  '@prometheus-io/client 가져오기(여러 줄)': "import {\n  Counter,\n  Registry,\n} from '@prometheus-io/client';",
  '@prometheus-io/client 가져오기(통째, 큰따옴표)': 'import * as prom from "@prometheus-io/client";',
  '@prometheus-io/client 가져오기(동적)': "const { Registry } = await import('@prometheus-io/client');",
  'prom-client 가져오기(기본)': "import client from 'prom-client';",
  'prom-client 가져오기(이름, 큰따옴표)': 'import { register } from "prom-client";',
  'prom-client 가져오기(동적)': "const { register } = await import('prom-client');",
  'vi.spyOn(globalThis)': "vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));",
  '형을 바꾼 vi.spyOn(globalThis)': "vi.spyOn(globalThis as any, 'fetch');",
  'vi.spyOn(global)': "const spy = vi.spyOn(global, 'setTimeout');",
  'vi.spyOn(process)': "vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);",
  'vi.spyOn(process.stdout)': "const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => true) as never);",
  'vi.spyOn(process.stderr)': "vi.spyOn(process.stderr, 'write').mockReturnValue(true);",
  // Vitest는 파일 사이에 vi.spyOn은 되돌리지만 직접 대입은 되돌리지 않는다
  'process.stdout 함수에 직접 대입': 'process.stdout.write = () => true;',
  'process.stderr 함수에 직접 대입': 'process.stderr.write = () => true;',
  '형을 바꾼 process.stdout 직접 대입': '(process.stdout as unknown as { write: (chunk: unknown) => boolean }).write = (chunk: unknown) => {\n  chunks.push(String(chunk));\n  return true;\n};',
  '형을 바꾼 process.stderr 직접 대입': '(process.stderr as any).write = () => true;',
  'vi.spyOn(console)': "beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });",
  'vi.spyOn(console) 여러 줄': "vi.spyOn(\n  console,\n  'warn',\n);",
};

// 전역을 읽기만 하거나 이름만 비슷한 글. 저장소의 실제 시험에 있는 꼴이다
const READ_ONLY = {
  'process.env 읽기': "const before = process.env.PEAKET_A;\nconst all = { ...process.env };\nstart({ env: process.env });",
  'process.env 견주기': "const on = process.env.PEAKET_A === '1' || process.env.PEAKET_B == null || process.env['C'] !== 'x';",
  'process.env 훑기': 'const keys = Object.entries(process.env).filter(([k]) => k);\nconst copy = Object.assign({}, process.env);',
  'globalThis 읽기와 견주기': 'const f = globalThis.fetch;\nconst same = globalThis.fetch === f;\nconst call = () => globalThis.fetch;',
  // 시험이 만든 객체를 가로채는 것은 그 파일 안에서 끝난다. 이름에 전역 이름이 들어 있거나 뒤 인자에만 있는 것도 전역이 아니다
  '다른 객체의 vi.spyOn': "vi.spyOn(store, 'save');\nvi.spyOn(MemoryStore.prototype, 'find');\nvi.spyOn(svc.logs, 'write');",
  '이름만 비슷한 vi.spyOn': "vi.spyOn(processor, 'run');\nvi.spyOn(consoleSink, 'log');\nvi.spyOn(globalStore, 'get');\nvi.spyOn(app.process, 'exit');\nvi.spyOn(store, 'process');",
  '전역 이름이 뒤에만 있는 vi.spyOn': "vi.spyOn(store, 'save').mockImplementation(() => console.log(process.pid));",
  'process.stdout 부르기와 읽기': "process.stdout.write('x');\nprocess.stderr.write('y');\nconst wide = process.stdout.columns >= 80;\nconst original = process.stdout.write.bind(process.stdout);\nconst sink = { write: (line: string) => process.stdout.write(line) };",
  'process.stdout 견주기': 'const same = process.stdout.write === original;\nconst other = process.stderr.write !== original || process.stdout.isTTY == null;',
  '자식 프로세스의 stdout': "vi.spyOn(child.stdout, 'write');\nvi.spyOn(childProcess.stderr, 'write');\nchild.stdout.write = () => true;",
  '전역 출력이 뒤에만 있는 vi.spyOn': "vi.spyOn(sink, 'write').mockImplementation((line) => process.stdout.write(line));",
  '이름만 비슷하거나 형만 쓰는 startTelemetry': "type Options = Parameters<typeof startTelemetry>[0];\nrestartTelemetry({ serviceName: 'x-svc' });\nstartTelemetryReport();",
  '지표 패키지 이름이 글로만 있음': "const name = '@prometheus-io/client';\nexpect(Object.keys(pkg.dependencies)).toContain(name);",
  '가짜 함수만': 'const f = vi.fn<() => number>(() => 1);\nvi.mocked(f).mockReturnValue(2);\nvi.clearAllMocks();',
};

test('CIU ① needsIsolation은 모듈 바꿔치기·전역·환경 변수·지표 등록소를 건드리는 꼴마다 참이다', async (t) => {
  const { needsIsolation } = await isolation();
  for (const [name, code] of Object.entries(RISKY)) {
    await t.test(name, () => {
      const dir = service({ 'test/a.test.ts': `${VI}${code}\n` });
      assert.equal(needsIsolation(join(dir, 'test/a.test.ts')), true, code);
    });
  }
});

test('CIU ① needsIsolation은 읽기만 하는 파일과 src의 코드에는 거짓이다', async (t) => {
  const { needsIsolation } = await isolation();
  for (const [name, code] of Object.entries({ '아무것도 없음': '', ...READ_ONLY })) {
    await t.test(name, () => {
      const dir = service({ 'test/a.test.ts': `${VI}${code}\n` });
      assert.equal(needsIsolation(join(dir, 'test/a.test.ts')), false, code);
    });
  }
  // 따라가는 것은 같은 서비스 test/ 아래뿐이다. 서비스 원본까지 따라가면 거의 모든 파일이 격리돼 고침이 헛일이 된다
  await t.test('가져온 src 파일에 있는 꼴', () => {
    const dir = service({
      'src/metrics.ts': "import client from 'prom-client';\nprocess.env.X = '1';\nexport const m = client;\n",
      'test/a.test.ts': `import { m } from '../src/metrics.js';\n${SAFE}`,
    });
    assert.equal(needsIsolation(join(dir, 'test/a.test.ts')), false);
  });
  await t.test('가져오지 않은 옆 도움 파일에 있는 꼴', () => {
    const dir = service({ 'test/a.test.ts': SAFE, 'test/support.ts': "process.env.X = '1';\n" });
    assert.equal(needsIsolation(join(dir, 'test/a.test.ts')), false);
  });
});

test('CIU ① needsIsolation은 test/ 아래 도움 파일을 여러 단계까지 따라간다', async (t) => {
  const { needsIsolation } = await isolation();
  const risky = "import { vi } from 'vitest';\nexport const x = 1;\nexport const setup = () => vi.stubEnv('A', '1');\n";
  const cases = {
    '이름 가져오기': { 'test/a.test.ts': `import { setup } from './support.js';\n${SAFE}`, 'test/support.ts': risky },
    '여러 줄 가져오기': { 'test/a.test.ts': `import {\n  setup,\n  x,\n} from './support.js';\n${SAFE}`, 'test/support.ts': risky },
    '효과만 가져오기': { 'test/a.test.ts': `import './support.js';\n${SAFE}`, 'test/support.ts': risky },
    큰따옴표: { 'test/a.test.ts': `import { x } from "./support.js";\n${SAFE}`, 'test/support.ts': risky },
    '동적 가져오기': { 'test/a.test.ts': `const s = await import('./support.js');\n${SAFE}`, 'test/support.ts': risky },
    '하위 폴더의 도움 파일': { 'test/a.test.ts': `import { x } from './support/harness.js';\n${SAFE}`, 'test/support/harness.ts': risky },
    '하위 폴더의 시험이 위 폴더를 가져오기': { 'test/sub/a.test.ts': `import { x } from '../support.js';\n${SAFE}`, 'test/support.ts': risky },
    '.mjs 도움 파일': { 'test/a.test.ts': `import { x } from './support.mjs';\n${SAFE}`, 'test/support.mjs': risky },
    '두 단계(다시 내보내기)': {
      'test/a.test.ts': `import { x } from './first.js';\n${SAFE}`,
      'test/first.ts': "export * from './second.js';\n",
      'test/second.ts': risky,
    },
  };
  for (const [name, files] of Object.entries(cases)) {
    await t.test(name, () => {
      const dir = service(files);
      const file = Object.keys(files).find((f) => f.endsWith('.test.ts'));
      assert.equal(needsIsolation(join(dir, file)), true);
    });
  }
  await t.test('도움 파일이 깨끗하면 거짓이고, 없는 파일을 가져와도 멈추지 않는다', () => {
    const dir = service({
      'test/a.test.ts': `import { x } from './support.js';\nimport { gone } from './gone.js';\nimport pkg from '../package.json';\n${SAFE}`,
      'test/support.ts': 'export const x = process.env.A;\n',
      'package.json': '{}',
    });
    assert.equal(needsIsolation(join(dir, 'test/a.test.ts')), false);
  });
});

test('CIU ① needsIsolation은 서로 가져오는 도움 파일에서 끝나고 어느 쪽부터 물어도 답이 같다', async () => {
  const { needsIsolation } = await isolation();
  const cycle = (extra) =>
    service({
      'test/a.test.ts': `import { b } from './b.js';\n${SAFE}`,
      'test/b.test.ts': `import { c } from './c.js';\n${SAFE}`,
      'test/b.ts': `import { c } from './c.js';\n${extra}export const b = () => c;\n`,
      'test/c.ts': "import { b } from './b.js';\nexport const c = () => b;\n",
      'test/risk.ts': "process.env.A = '1';\n",
    });
  const clean = cycle('');
  assert.equal(needsIsolation(join(clean, 'test/a.test.ts')), false);
  assert.equal(needsIsolation(join(clean, 'test/b.test.ts')), false);
  // b가 c를 본 다음에 위험한 파일을 가져온다. 고리 안에서 낸 중간 답(c는 깨끗하다)을 기억해 두면 c에서 시작하는 b.test.ts가 거짓으로 샌다
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const risky = cycle("import './risk.js';\n");
    for (const name of order) assert.equal(needsIsolation(join(risky, `test/${name}.test.ts`)), true, `${order.join('→')}: ${name}`);
  }
});

// ---- CIU ② ----

const FILES = {
  'test/a.test.ts': SAFE,
  'test/b.test.ts': SAFE,
  'test/deep/c.test.ts': SAFE,
  'test/helped.test.ts': `import './support.js';\n${SAFE}`,
  'test/mock.test.ts': `${VI}vi.mock('../src/x.js');\n`,
  'test/deep/env.test.ts': "process.env.A = '1';\n",
  'test/migration-1.test.ts': "process.env.A = '1';\n",
  'test/migration-2.test.ts': SAFE,
  'test/support.ts': "import { vi } from 'vitest';\nvi.useFakeTimers();\n",
  'src/x.ts': 'export const x = 1;\n',
};
const SHARED = ['test/a.test.ts', 'test/b.test.ts', 'test/deep/c.test.ts'];
const ISOLATED = ['test/deep/env.test.ts', 'test/helped.test.ts', 'test/mock.test.ts'];
// core-svc의 설정과 같은 꼴(exclude에 Vitest 기본값 + migration 시험)
const config = () => ({
  resolve: { alias: [{ find: /^@peaket\/platform$/, replacement: '/platform/src/index.ts' }] },
  test: {
    reporters: ['default', 'json'],
    outputFile: { json: 'test-report.json' },
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.git/**', 'test/migration-*.test.ts'],
    passWithNoTests: false,
    testTimeout: 30_000,
  },
});

/** PEAKET_TEST_ISOLATE를 정해 놓고 withIsolation을 부른다. value가 undefined면 변수를 지운다 */
async function split(dir, value, cfg = config()) {
  const { withIsolation } = await isolation();
  const before = process.env.PEAKET_TEST_ISOLATE;
  try {
    if (value === undefined) delete process.env.PEAKET_TEST_ISOLATE;
    else process.env.PEAKET_TEST_ISOLATE = value;
    return withIsolation(cfg, { root: dir });
  } finally {
    if (before === undefined) delete process.env.PEAKET_TEST_ISOLATE;
    else process.env.PEAKET_TEST_ISOLATE = before;
  }
}

/**
 * 프로젝트마다 어느 파일을 도는지 설정만 보고 셈한다: { 이름: { isolate, files } }.
 * Vitest 5의 인라인 프로젝트는 맨 위 설정을 물려받고 배열 값은 이어 붙인다(extends가 false일 때만 안 물려받는다). 그래서 맨 위에
 * include를 남기고 프로젝트에 파일 목록을 더하면 두 프로젝트가 모두 전체를 돈다. 실제 Vitest의 해석은 CIU ③④가 본다
 */
function assigned(out, dir) {
  const top = out.test ?? {};
  const files = Object.keys(FILES).filter((f) => f.startsWith('test/'));
  const result = {};
  for (const project of top.projects ?? []) {
    assert.equal(typeof project, 'object', '프로젝트는 설정 객체여야 한다');
    const own = project.test ?? {};
    const merged = (key) => [...(project.extends === false ? [] : (top[key] ?? [])), ...(own[key] ?? [])];
    const hit = (globs, f) => {
      const abs = join(dir, f).replaceAll('\\', '/');
      return globs.some((g) => [f, abs].some((p) => posix.matchesGlob(p, g.replaceAll('\\', '/').replace(/^\.\//, ''))));
    };
    assert.ok(!(own.name in result), `프로젝트 이름이 겹친다: ${own.name}`);
    result[own.name] = {
      isolate: own.isolate,
      files: files.filter((f) => hit(merged('include'), f) && !hit(merged('exclude'), f)).sort(),
    };
  }
  return result;
}

test('CIU ② withIsolation은 시험 파일을 빠짐도 겹침도 없이 두 프로젝트로 나누고 exclude를 지킨다', async () => {
  const dir = service(FILES);
  assert.deepEqual(assigned(await split(dir, undefined), dir), {
    shared: { isolate: false, files: SHARED },
    isolated: { isolate: true, files: ISOLATED },
  });
});

test('CIU ② 보고서와 passWithNoTests는 맨 위에 남고 받은 설정 객체는 바뀌지 않는다', async () => {
  const dir = service(FILES);
  const input = config();
  const out = await split(dir, undefined, input);
  assert.deepEqual(out.test.reporters, ['default', 'json']);
  assert.deepEqual(out.test.outputFile, { json: 'test-report.json' });
  assert.equal(out.test.passWithNoTests, false);
  assert.deepEqual(input, config());
});

test('CIU ② 한쪽이 비면 그 프로젝트를 만들지 않는다', async () => {
  const pick = (keep) => Object.fromEntries(Object.entries(FILES).filter(([f]) => !f.endsWith('.test.ts') || keep.includes(f)));
  const names = async (keep) => (await split(service(pick(keep)), undefined)).test.projects.map((p) => p.test.name);
  assert.deepEqual(await names(SHARED), ['shared']);
  assert.deepEqual(await names(ISOLATED), ['isolated']);
});

test('CIU ② PEAKET_TEST_ISOLATE=all이면 모든 시험 파일을 격리하고, 빈 값이면 지금대로 나눈다', async () => {
  const dir = service(FILES);
  assert.deepEqual(assigned(await split(dir, 'all'), dir), {
    isolated: { isolate: true, files: [...SHARED, ...ISOLATED].sort() },
  });
  assert.deepEqual(assigned(await split(dir, ''), dir).shared, { isolate: false, files: SHARED });
});
