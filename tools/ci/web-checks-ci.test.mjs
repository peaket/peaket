// INT-03: tools/web-checks의 scanner-k10 node 시험과 scanner-t1 Playwright 시험이 도구 작업 공간 test·CI에 연결됐는지 본다.
// 계획: docs/review/plans/INT-03-scanner-k10-ci-2026-12-16.md. 브라우저·Docker 없이 파일과 워크플로 구조만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const linesOf = (step) =>
  String(step.run ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
const hasRun = (step, command) => linesOf(step).some((l) => l === command);
const isPlaywrightContainer = (job) =>
  /^mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble@sha256:[0-9a-f]{64}$/.test(String(job?.container?.image ?? ''));

test('INT-03 ① tools/web-checks test 스크립트가 scanner-k10/*.test.mjs를 포함한다', () => {
  const pkg = JSON.parse(read('tools/web-checks/package.json'));
  const script = pkg.scripts?.test ?? '';
  assert.match(script, /^node --test\s/, `test 스크립트가 node --test로 시작하지 않는다: ${script}`);
  const tokens = (script.replace(/^node --test\s+/, '').match(/"[^"]+"|'[^']+'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ''));
  assert.ok(tokens.includes('scanner-k10/*.test.mjs'), `test 스크립트에 scanner-k10/*.test.mjs가 없다: ${script}`);
  const dir = join(ROOT, 'tools/web-checks/scanner-k10');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.test.mjs')) : [];
  assert.ok(files.length > 0, 'tools/web-checks/scanner-k10에 *.test.mjs 시험이 없다');
});

test('INT-03 ② ci-web.yml의 Playwright 컨테이너 잡이 tools/web-checks pnpm test와 scanner-t1을 함께 돈다', () => {
  const wf = parse(read('.github/workflows/ci-web.yml').replaceAll('\r\n', '\n'));
  const jobs = Object.entries(wf.jobs ?? {});
  const hasStep = (job, command) => (job.steps ?? []).some((s) => hasRun(s, command) && s['working-directory'] === 'tools/web-checks');
  const testJobs = jobs.filter(([, job]) => hasStep(job, 'pnpm test'));
  const t1Jobs = jobs.filter(([, job]) => hasStep(job, 'pnpm run scanner-t1'));
  assert.ok(testJobs.length > 0, 'ci-web.yml에 tools/web-checks에서 pnpm test를 도는 잡이 없다');
  assert.ok(t1Jobs.length > 0, 'ci-web.yml에 tools/web-checks에서 pnpm run scanner-t1을 도는 잡이 없다');
  const both = jobs.filter(([name, job]) => hasStep(job, 'pnpm test') && hasStep(job, 'pnpm run scanner-t1'));
  assert.ok(both.length > 0, `pnpm test와 scanner-t1을 함께 도는 잡이 없다(test: ${testJobs.map(([n]) => n).join('·')}, scanner-t1: ${t1Jobs.map(([n]) => n).join('·')})`);

  for (const [name, job] of both) {
    assert.ok(isPlaywrightContainer(job), `${name} 잡이 판을 고정한 Playwright 컨테이너가 아니다`);
    const steps = job.steps ?? [];
    const installAt = steps.findIndex((s) => hasRun(s, 'pnpm install --frozen-lockfile') && s['working-directory'] === 'tools/web-checks');
    const testAt = steps.findIndex((s) => hasRun(s, 'pnpm test') && s['working-directory'] === 'tools/web-checks');
    const t1At = steps.findIndex((s) => hasRun(s, 'pnpm run scanner-t1') && s['working-directory'] === 'tools/web-checks');
    assert.ok(installAt >= 0 && installAt < testAt && installAt < t1At, `${name} 잡에서 tools/web-checks 의존성 설치가 pnpm test·scanner-t1보다 앞이 아니다`);
    for (const [what, step] of [['pnpm test', steps[testAt]], ['pnpm run scanner-t1', steps[t1At]]]) {
      assert.equal(step.if, undefined, `${name} 잡의 ${what} 단계에 if 조건이 있다`);
      assert.ok(!('continue-on-error' in step), `${name} 잡의 ${what} 단계가 실패를 삼킨다`);
    }
    assert.equal(steps[t1At].env?.HOME, '/root', `${name} 잡의 scanner-t1 단계에 HOME: /root가 없다`);
    const beforeT1 = steps.slice(0, t1At).flatMap(linesOf);
    assert.ok(
      !beforeT1.some((l) => /seed-css\/build\.mjs\b.*\bscanner\b/.test(l) || /@peaket\/scanner\b.*\bbuild\b/.test(l)),
      `${name} 잡이 scanner-t1 전에 제품 스캐너를 빌드한다(scanner-t1은 빌드·웹서버가 필요 없다)`,
    );
  }
});

async function scannerT1Config() {
  // @playwright/test는 브라우저를 띄우지 않으므로 설정 객체만 읽도록 defineConfig 대역으로 잇는다.
  const stub = `data:text/javascript,${encodeURIComponent('export const defineConfig = (c) => c; export const devices = new Proxy({}, { get: () => ({}) });')}`;
  const hooks = registerHooks({
    resolve: (spec, ctx, next) => (spec === '@playwright/test' ? { url: stub, shortCircuit: true } : next(spec, ctx)),
  });
  try {
    const url = pathToFileURL(join(ROOT, 'tools/web-checks/playwright.scanner-t1.config.mjs')).href;
    return (await import(url)).default;
  } finally {
    hooks.deregister();
  }
}

test('INT-03 ③ scanner-t1 설정은 제품 빌드·웹서버 없이 대역 API 시험만 고른다', async () => {
  const pkg = JSON.parse(read('tools/web-checks/package.json'));
  assert.equal(pkg.scripts?.['scanner-t1'], 'playwright test -c playwright.scanner-t1.config.mjs', 'scanner-t1 스크립트가 설정 파일을 가리키지 않는다');
  const config = await scannerT1Config();
  assert.equal(config.webServer, undefined, 'scanner-t1 설정에 webServer가 있다(제품 빌드·서버가 필요 없는 시험이다)');
  assert.ok(config.testMatch instanceof RegExp, 'scanner-t1 설정에 testMatch 정규식이 없다');
  assert.ok(config.testMatch.test('scanner-k10/queue-reports.spec.mjs'), 'scanner-t1 설정이 queue-reports.spec.mjs를 고르지 않는다');
  assert.ok(!config.testMatch.test('scanner-k10/k10-measure.spec.mjs'), 'scanner-t1 설정이 K10 측정 실행을 고른다');
  assert.ok(existsSync(join(ROOT, 'tools/web-checks/scanner-k10/queue-reports.spec.mjs')), 'queue-reports.spec.mjs가 없다');
});
