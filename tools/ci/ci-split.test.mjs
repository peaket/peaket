// CI 잡 나누기(FIX-ci-split, INF-010, ADR-0453 결정 2~4, 계획 docs/review/plans/FIX-ci-split.md §2~§5)의 CIS ①~⑥.
// 긴 잡 셋(node의 통합 시험·kind·reflow)을 나눠 나란히 돌릴 때 도는 시험이 빠지거나 겹치지 않는지, 새 잡이 앞 잡이 남긴 것에 기대지 않는지 본다.
// 워크플로는 YAML로 해석해 구조로 보고, 있어야 할 시험은 저장소의 실제 파일(작업 공간 package.json·tools/local/e2e·playwright.reflow.config.mjs)에서 뽑는다:
// 새 서비스의 통합 시험·새 e2e·새 프로젝트가 생기고 CI에 넣지 않으면 실패한다. Docker·클러스터·브라우저는 쓰지 않는다.
// 시험 담당(ci-split-test)이 구현 전에 썼다(ADR-0372).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = (name) => parse(readFileSync(join(ROOT, '.github/workflows', name), 'utf8').replaceAll('\r\n', '\n'));

function jobOf(wf, name) {
  const job = wf.jobs?.[name];
  assert.ok(job, `${name} 잡이 없다(지금 잡: ${Object.keys(wf.jobs ?? {}).join('·')})`);
  assert.ok(Array.isArray(job.steps) && job.steps.length > 0, `${name} 잡에 단계가 없다`);
  return job;
}

/** 단계의 run 글에서 주석과 빈 줄을 뺀 줄 */
const linesOf = (step) =>
  String(step.run ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
const label = (step) => linesOf(step)[0] ?? step.uses ?? step.name ?? '?';
const uses = (step, action) => String(step.uses ?? '').startsWith(`${action}@`);
/** 실패를 삼키는 꼴(단계의 continue-on-error, || true, set +e) */
const swallows = (step) => 'continue-on-error' in step || linesOf(step).some((l) => /\|\|\s*(true|:|exit 0)(\s|;|$)/.test(l) || /\bset\s+\+\w*e/.test(l));

// ---------- 작업 공간 ----------
/** 이름 → { dir, pkg, deps(작업 공간 의존 이름) } */
const WORKSPACES = new Map();
for (const parent of ['apps', 'apps/widgets', 'packages', 'services']) {
  for (const d of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
    const file = join(ROOT, parent, d.name, 'package.json');
    if (!d.isDirectory() || !existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    WORKSPACES.set(pkg.name, { dir: join(ROOT, parent, d.name), pkg, deps: [] });
  }
}
for (const w of WORKSPACES.values()) w.deps = Object.keys({ ...w.pkg.dependencies, ...w.pkg.devDependencies }).filter((n) => WORKSPACES.has(n));

/** 통합 시험이 있지만 CI가 돌지 않는 작업 공간(이름 → 까닭). brief.test.mjs의 INT_CI_EXCEPTIONS와 같은 감독 결정이다 */
const INT_NOT_IN_CI = new Map([['@peaket/v0-monolith', 'v1과 견줄 단순한 비교 기준이고 운영에 배포하지 않는다(감독 결정 2026-11-23, F-06-2 RV-05)']]);
const withIntegration = () => [...WORKSPACES].filter(([, w]) => typeof w.pkg.scripts?.['test:integration'] === 'string').map(([n]) => n);

/** 자기와 의존 전부 */
function closure(name, out = new Set()) {
  if (out.has(name)) return out;
  out.add(name);
  for (const d of WORKSPACES.get(name)?.deps ?? []) closure(d, out);
  return out;
}

const INT_LINE = /^pnpm --filter (@peaket\/[\w-]+) test:integration$/;
const BUILD_LINE = /^pnpm exec turbo run build((?: --filter=@peaket\/[\w-]+(?:\^?\.\.\.)?)+)$/;

/** 의존 빌드 줄이 고른 것: [{ name, mode }] (mode: '' 자기, '...' 자기와 의존, '^...' 의존만) */
const filtersOf = (line) => [...(BUILD_LINE.exec(line)?.[1] ?? '').matchAll(/--filter=(@peaket\/[\w-]+)((?:\^?\.\.\.)?)/g)].map((m) => ({ name: m[1], mode: m[2] }));

/** 그 줄이 dist를 만드는 작업 공간. turbo.json의 build가 ^build에 기대므로 자기만 골라도 의존까지 만든다 */
function built(line) {
  const out = new Set();
  for (const { name, mode } of filtersOf(line)) {
    assert.ok(WORKSPACES.has(name), `없는 작업 공간을 빌드한다: ${line}`);
    for (const n of closure(name)) if (n !== name || mode !== '^...') out.add(n);
  }
  return out;
}

// ---------- integration 잡 ----------
const guardOf = (group) => `\${{ !cancelled() && steps.install.outcome == 'success' && matrix.group == '${group}' }}`;
const GROUP_IF = /^\$\{\{ !cancelled\(\) && steps\.install\.outcome == 'success' && matrix\.group == '([^']+)' \}\}$/;

function integration() {
  const job = jobOf(workflow('ci-node.yml'), 'integration');
  const groups = job.strategy?.matrix?.group;
  assert.ok(Array.isArray(groups) && groups.length > 0, 'integration 잡에 matrix.group 목록이 없다');
  return { job, steps: job.steps, groups };
}
/** 통합 시험 줄: [{ line, name, group, at(단계 자리) }] */
function intRuns(steps) {
  const ran = steps.flatMap((s, at) =>
    linesOf(s)
      .filter((l) => l.includes('test:integration'))
      .map((line) => ({ line, name: INT_LINE.exec(line)?.[1], group: GROUP_IF.exec(String(s.if ?? ''))?.[1], at })),
  );
  assert.ok(ran.length > 0, 'integration 잡에 통합 시험 단계가 없다');
  for (const r of ran) assert.ok(WORKSPACES.has(r.name), `통합 시험 줄이 'pnpm --filter <이름> test:integration' 하나가 아니다: ${r.line}`);
  return ran;
}
/** 그 시험보다 앞이고 같은 무리에서 도는 명령 줄 */
const earlierLines = (steps, r) => steps.slice(0, r.at).filter((s) => s.if === guardOf(r.group)).flatMap(linesOf);

test('CIS ① ⓐ 통합 시험이 있는 작업 공간 전부가 integration 잡의 네 무리 가운데 정확히 하나에서 한 번 돈다', () => {
  const { groups, steps } = integration();
  assert.deepEqual(groups, ['a', 'b', 'c', 'd'], '무리 이름(계획 §2)');
  const want = withIntegration();
  for (const [n, why] of INT_NOT_IN_CI) assert.ok(want.includes(n) && why, `${n}: 예외에 있지만 통합 시험 작업 공간이 아니다`);
  assert.ok(want.includes('@peaket/ops-svc') && want.includes('@peaket/web'), '통합 시험 작업 공간을 뽑지 못했다(빈 결과)');
  const ran = intRuns(steps);
  for (const r of ran) assert.ok(groups.includes(r.group), `${r.name}: 단계 조건이 있는 무리 하나를 가리키지 않는다(if ${steps[r.at].if})`);
  assert.deepEqual(ran.map((r) => r.name).sort(), want.filter((n) => !INT_NOT_IN_CI.has(n)).sort(), '도는 통합 시험과 있는 통합 시험(빠짐·겹침)');
  for (const g of groups) assert.ok(ran.some((r) => r.group === g), `무리 ${g}에 통합 시험이 없다`);
});

test('CIS ① ⓑ integration 잡은 다른 잡을 기다리지 않고 무리마다 끝까지 돌며, 단계는 앞 시험의 실패에 가려지지 않고 실패를 삼키지 않는다', () => {
  const { job, steps } = integration();
  assert.equal(job.needs, undefined, 'integration이 다른 잡을 기다린다');
  assert.equal(job.if, undefined, 'integration 잡에 조건이 있다');
  assert.equal(job.strategy['fail-fast'], false, '한 무리의 실패가 다른 무리를 멈춘다');
  assert.equal(job['timeout-minutes'], 60, '무리 상한 60분(계획 §2)');
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.ok(!('continue-on-error' in job), 'integration 잡이 실패를 삼킨다');

  const install = steps.findIndex((s) => s.id === 'install');
  assert.ok(install >= 0, 'id: install 단계가 없다');
  assert.equal(linesOf(steps[install]).join('\n'), 'pnpm install --frozen-lockfile', 'id: install은 잠금 파일대로의 설치 단계다');
  assert.equal(steps[install].if, undefined, '설치 단계에 조건이 있다');
  for (const [i, s] of steps.entries()) {
    assert.ok(!swallows(s), `실패를 삼킨다: ${label(s)}`);
    if (!linesOf(s).some((l) => /test:integration|turbo run/.test(l))) continue;
    assert.ok(i > install, `설치보다 앞이다: ${label(s)}`);
    assert.equal(linesOf(s).length, 1, `단계 하나에 명령 하나가 아니다(앞 명령 실패가 뒤를 가린다): ${label(s)}`);
    assert.equal(s.if, guardOf(GROUP_IF.exec(String(s.if ?? ''))?.[1] ?? '<무리>'), `단계 조건: ${label(s)}`);
  }
});

// 시험이 자기 dist(dist/main.js 등)를 자식 프로세스로 띄우는 패키지(계획 §2). 자기 dist까지 빌드한다
const NEEDS_OWN_DIST = ['@peaket/bundle', '@peaket/payment-svc', '@peaket/realtime-gw'];

test('CIS ① ⓒ 통합 시험마다 같은 무리의 앞에 그 패키지의 의존 빌드 단계가 있다(시작 파일을 띄우는 셋은 자기 dist까지)', () => {
  const { steps } = integration();
  const bad = [];
  for (const r of intRuns(steps)) {
    const modes = earlierLines(steps, r)
      .flatMap(filtersOf)
      .filter((f) => f.name === r.name)
      .map((f) => f.mode);
    if (!modes.length) bad.push(`${r.name}(무리 ${r.group}): 앞에 의존 빌드가 없다`);
    else if (NEEDS_OWN_DIST.includes(r.name) && modes.every((m) => m === '^...')) bad.push(`${r.name}(무리 ${r.group}): 자기 dist를 만들지 않는다(--filter=${r.name}...)`);
  }
  assert.deepEqual(bad, []);
});

// 통합 시험이 실제로 읽는 dist. 시험 파일에서 시작해 상대 경로 가져오기를 따라가며(CLAUDE.md '의존 선언 밖 상대 경로 가져오기'의 다른 서비스 원본까지)
// dist를 가리키는 작업 공간 패키지를 모은다. 타입만 가져오는 줄은 실행 때 없어지므로 뺀다. Vitest 별칭(원본으로 잇는 것)은 그 설정 파일에서 읽는다.
// 자식 프로세스로 띄우는 dist는 이 방법으로 보이지 않는다(위 NEEDS_OWN_DIST가 본다)
const IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(type\s+)?([^'";]*?\bfrom\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const isFile = (p) => existsSync(p) && statSync(p).isFile();
const fileCache = new Map();
function sourceFile(p) {
  if (!fileCache.has(p)) fileCache.set(p, [p, p.replace(/\.js$/, '.ts'), p.replace(/\.mjs$/, '.mts'), `${p}.ts`, join(p, 'index.ts')].find(isFile));
  return fileCache.get(p);
}

/** package.json exports에서 하위 경로의 대상(Vitest처럼 development 조건이 먼저) */
function exportTarget(pkg, sub) {
  let hit = pkg.exports?.[sub];
  for (const [key, value] of hit === undefined ? Object.entries(pkg.exports ?? {}) : []) {
    const [head, tail] = key.split('*');
    if (tail === undefined || !sub.startsWith(head) || !sub.endsWith(tail)) continue;
    hit = JSON.parse(JSON.stringify(value).replaceAll('*', sub.slice(head.length, sub.length - tail.length)));
    break;
  }
  return typeof hit === 'object' && hit ? (hit.development ?? hit.default) : hit;
}

/** 원본 파일이 실행 때 가져오는 모듈 이름(여러 서비스가 같은 파일을 거치므로 읽은 것을 남겨 둔다) */
const importCache = new Map();
function importsOf(file) {
  if (importCache.has(file)) return importCache.get(file);
  const out = [];
  importCache.set(file, out);
  for (const [, typeOnly, clause, from, dynamic] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
    const names = (/^\{([\s\S]*)\}/.exec(clause?.trim() ?? '')?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!typeOnly && !(names.length && names.every((n) => n.startsWith('type ')))) out.push(from ?? dynamic);
  }
  return out;
}

/** @returns {Promise<Map<string, string>>} dist가 있어야 하는 패키지 → 그것을 가져오는 첫 파일 */
async function distNeeds(name) {
  const { dir } = WORKSPACES.get(name);
  const config = join(dir, 'vitest.integration.config.mjs');
  const alias = existsSync(config) ? ((await import(pathToFileURL(config).href)).default.resolve?.alias ?? []) : [];
  assert.ok(Array.isArray(alias), `${name}: 별칭이 목록이 아니다(이 시험이 읽지 못한다)`);
  const need = new Map();
  const seen = new Set();
  const queue = readdirSync(join(dir, 'test-int'), { recursive: true })
    .filter((f) => /\.int\.test\.(ts|mjs)$/.test(f))
    .map((f) => join(dir, 'test-int', f));
  assert.ok(queue.length > 0, `${name}: 통합 시험 파일이 없다`);
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const raw of importsOf(file)) {
      const a = alias.find(({ find }) => (find instanceof RegExp ? find.test(raw) : raw === find || raw.startsWith(`${find}/`)));
      const spec = a ? raw.replace(a.find, a.replacement) : raw;
      const [, pkgName, sub = ''] = /^(@peaket\/[a-z0-9-]+)(\/.*)?$/.exec(spec) ?? [];
      let target;
      if (WORKSPACES.has(pkgName)) {
        const w = WORKSPACES.get(pkgName);
        const out = exportTarget(w.pkg, `.${sub}`);
        if (!out || out.startsWith('./dist/')) {
          if (!need.has(pkgName)) need.set(pkgName, relative(ROOT, file).replaceAll('\\', '/'));
          continue;
        }
        target = sourceFile(join(w.dir, out));
      } else if (spec.startsWith('.') || /^([A-Za-z]:)?[\\/]/.test(spec)) target = sourceFile(resolve(dirname(file), spec));
      if (target && /\.(ts|mts|mjs|js|tsx)$/.test(target) && !/[\\/](dist|node_modules)[\\/]/.test(target)) queue.push(target);
    }
  }
  return need;
}

test('CIS ① ⓓ 통합 시험이 읽는 dist(다른 서비스 원본을 상대 경로로 읽어 생기는 것까지)를 같은 무리의 앞 단계가 모두 만든다', async () => {
  // 뽑기가 빈 결과로 통과하지 않게: trust-svc의 reassess-chain은 queue-svc 원본을 거쳐서만 @peaket/shuffle의 dist를 읽는다(그 시험 머리 주석). 의존 선언은 source-imports.test.mjs가 본다
  const trust = await distNeeds('@peaket/trust-svc');
  assert.ok(trust.has('@peaket/shuffle'), `trust-svc가 읽는 dist: ${[...trust.keys()].join('·')}`);

  const { steps } = integration();
  const bad = [];
  for (const r of intRuns(steps)) {
    const have = new Set(earlierLines(steps, r).flatMap((l) => [...built(l)]));
    for (const [pkg, file] of await distNeeds(r.name)) if (!have.has(pkg)) bad.push(`${r.name}(무리 ${r.group}): ${pkg}의 dist를 만들지 않는다(읽는 곳 ${file})`);
  }
  assert.deepEqual(bad, []);
});

// ---------- node 잡과 캐시 ----------
const TURBO_IF = "${{ !cancelled() && steps.turbo.outcome == 'success' }}";

test('CIS ② ⓐ node 잡에는 통합 시험과 그 앞 의존 빌드가 없고 turbo·린트·보고 도움 시험이 남아 있다', () => {
  const job = jobOf(workflow('ci-node.yml'), 'node');
  assert.equal(job.needs, undefined);
  assert.equal(job.if, undefined);
  assert.ok(!('continue-on-error' in job), 'node 잡이 실패를 삼킨다');
  assert.deepEqual(job.steps.flatMap(linesOf).filter((l) => /test:integration|turbo run build/.test(l)), [], 'node 잡에 남은 통합 시험·의존 빌드');
  const turbo = job.steps.findIndex((s) => s.id === 'turbo');
  assert.ok(turbo >= 0, 'id: turbo 단계가 없다');
  for (const l of [
    'TURBO_SCM_BASE="$BASE" TURBO_SCM_HEAD=HEAD pnpm exec turbo run typecheck test build --affected',
    'pnpm exec turbo run test --filter=@peaket/platform',
    'pnpm exec turbo run typecheck --filter=@peaket/purchase-svc',
    'pnpm exec turbo run typecheck --filter=@peaket/core-svc',
    // payment-svc만 바뀌어도 정산 사건의 꼴을 대조하는 core-svc 단위 시험이 돈다(PS-01~PS-04, ADR-0517)
    'pnpm exec turbo run test --filter=@peaket/core-svc',
    'pnpm exec turbo run typecheck test build --concurrency=4 --continue=dependencies-successful',
  ]) {
    assert.ok(linesOf(job.steps[turbo]).includes(l), `turbo 단계에 '${l}'가 없다`);
  }
  for (const cmd of ['pnpm lint', 'node --test packages/config/vitest/report.test.mjs']) {
    const at = job.steps.findIndex((s) => linesOf(s).join('\n') === cmd);
    assert.ok(at > turbo, `turbo 뒤에 '${cmd}' 단계가 없다`);
    assert.equal(job.steps[at].if, TURBO_IF, `'${cmd}'의 조건`);
    assert.ok(!swallows(job.steps[at]), `'${cmd}'가 실패를 삼킨다`);
  }
});

test('CIS ② ⓑ Turborepo 캐시는 node만 저장하고, integration은 같은 캐시를 설치 뒤 빌드 앞에서 읽기만 한다', () => {
  const wf = workflow('ci-node.yml');
  const saving = Object.entries(wf.jobs).filter(([, j]) => (j.steps ?? []).some((s) => uses(s, 'actions/cache') || uses(s, 'actions/cache/save')));
  assert.deepEqual(saving.map(([n]) => n), ['node'], '캐시를 저장하는 잡');
  const saved = wf.jobs.node.steps.find((s) => uses(s, 'actions/cache'));
  assert.equal(saved?.with.path, '.turbo/cache');
  const { steps } = integration();
  const at = steps.findIndex((s) => uses(s, 'actions/cache/restore'));
  assert.ok(at > steps.findIndex((s) => s.id === 'install'), 'integration이 설치 뒤에 캐시를 읽지 않는다');
  assert.ok(at < steps.findIndex((s) => linesOf(s).some((l) => l.includes('turbo run build'))), '캐시를 빌드 뒤에 읽는다');
  for (const key of ['path', 'key', 'restore-keys']) assert.equal(steps[at].with?.[key], saved.with[key], `node가 저장한 캐시와 ${key}가 다르다`);
});

// ---------- 시험 보고서와 asvs ----------
const REPORT_IF = '${{ !cancelled() }}';
const trimPath = (p) => posix.normalize(p.replace(/^\$\{\{ github\.workspace \}\}\/?/, './')).replace(/\/$/, '');
/** 산출물·프로젝트 이름 글롭(*·?)이 이름에 맞는가 */
const globMatch = (glob, name, flags = '') => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, flags).test(name);

for (const [name, artifact] of [
  ['node', 'test-reports-node'],
  ['integration', 'test-reports-${{ matrix.group }}'],
]) {
  test(`CIS ③ ⓐ ${name} 잡은 시험 뒤에 JSON·XML 보고서를 폴더 구조째 산출물로 올린다(실패한 실행에서도, 1일 보관)`, () => {
    const { steps } = jobOf(workflow('ci-node.yml'), name);
    const at = steps.findIndex((s) => uses(s, 'actions/upload-artifact') && s.with?.name === artifact);
    assert.ok(at >= 0, `산출물 ${artifact}를 올리지 않는다`);
    assert.equal(steps[at].if, REPORT_IF, '실패한 실행에서도 올리는 조건');
    assert.equal(steps[at].with['retention-days'], 1, '보관 일수');
    const last = steps.findLastIndex((x) => linesOf(x).some((l) => /test:integration|turbo run|node --test/.test(l)));
    assert.ok(at > last, '시험보다 먼저 보고서를 올린다');

    const paths = String(steps[at].with.path ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    const globs = paths.filter((p) => !p.startsWith('!')).map(trimPath);
    assert.ok(globs.length > 0, '올릴 경로가 없다');
    if (globs.some((g) => g.includes('test-report'))) {
      for (const ext of ['json', 'xml']) assert.ok(globs.some((g) => g.endsWith(`test-report*.${ext}`)), `${ext} 보고서를 올리지 않는다`);
      // upload-artifact는 찾을 경로들의 가장 가까운 공통 조상을 뿌리로 삼는다. 저장소 뿌리가 아니면 앞 폴더가 잘려 무리끼리 덮거나 asvs가 찾지 못한다
      const heads = globs.map((g) => g.split('/')[0]).map((h) => (/[*?[]/.test(h) ? '' : h));
      assert.ok(heads.includes('') || new Set(heads).size > 1, `폴더 구조가 뿌리부터 남지 않는다(${globs.join(', ')})`);
      assert.ok(paths.some((p) => p.startsWith('!') && p.includes('node_modules')), 'node_modules(작업 공간 링크)를 빼지 않아 같은 보고서를 거듭 올린다');
      return;
    }
    // 앞 단계가 보고서를 한 폴더에 모아 올리는 꼴
    const gather = steps.slice(last + 1, at).filter((x) => linesOf(x).some((l) => l.includes('test-report')));
    const text = gather.flatMap(linesOf).join('\n');
    for (const ext of ['json', 'xml']) assert.ok(text.includes(`test-report*.${ext}`), `${ext} 보고서를 모으지 않는다`);
    for (const x of gather) assert.equal(x.if, REPORT_IF, '실패한 실행에서도 모으는 조건');
    for (const g of globs) assert.ok(text.includes(g), `모으지 않은 폴더를 올린다(${g})`);
    // 점으로 시작하는 폴더는 upload-artifact가 기본으로 올리지 않는다
    if (globs.some((g) => g.split('/').some((x) => /^\.[^.]/.test(x)))) assert.equal(steps[at].with['include-hidden-files'], true, '점 폴더가 산출물에서 빠진다');
  });
}

test('CIS ③ ⓑ 시험 단계는 지금처럼 보고서를 남긴다: turbo는 둘 다, node --test 통합 시험은 JUnit, 나머지는 JSON', () => {
  const junit = (file) => `--test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=${file}`;
  const turbo = jobOf(workflow('ci-node.yml'), 'node').steps.find((s) => s.id === 'turbo');
  assert.equal(turbo?.env?.PEAKET_TEST_REPORT, 'test-report.json');
  assert.equal(turbo.env.NODE_OPTIONS, junit('test-report.xml'));
  const { steps } = integration();
  for (const r of intRuns(steps)) {
    const env = steps[r.at].env ?? {};
    if (WORKSPACES.get(r.name).pkg.scripts['test:integration'].startsWith('node --test')) assert.equal(env.NODE_OPTIONS, junit('test-report-int.xml'), r.name);
    else assert.equal(env.PEAKET_TEST_REPORT, 'test-report-int.json', r.name);
  }
});

test('CIS ③ ⓒ asvs 잡이 node와 모든 무리의 보고서를 받아 ASVS 리포트를 작업 요약에 쓴다(시험이 실패해도 돌고 막지 않는다)', () => {
  const wf = workflow('ci-node.yml');
  const job = jobOf(wf, 'asvs');
  assert.deepEqual([job.needs].flat().sort(), ['integration', 'node']);
  assert.equal(job.if, REPORT_IF);
  assert.equal(job['continue-on-error'], true);
  const { steps } = job;
  const isReport = (s) => linesOf(s).some((l) => l.includes('tools/ci/asvs-report.mjs'));
  const checkout = steps.findIndex((s) => uses(s, 'actions/checkout'));
  const download = steps.findIndex((s) => uses(s, 'actions/download-artifact'));
  const report = steps.findIndex(isReport);
  assert.ok(checkout >= 0 && checkout < download && download < report, `차례: 체크아웃(${checkout}) → 보고서 받기(${download}) → 리포트(${report})`);
  const opts = steps[download].with ?? {};
  assert.equal(opts.name, undefined, '산출물 하나만 받는다');
  for (const n of ['node', ...integration().groups]) assert.ok(globMatch(String(opts.pattern ?? ''), `test-reports-${n}`), `test-reports-${n}을 받지 않는다(pattern ${opts.pattern})`);

  const text = linesOf(steps[report]).join('\n');
  for (const ext of ['json', 'xml']) assert.ok(text.includes(`test-report*.${ext}`), `${ext} 보고서를 모으지 않는다`);
  // 저장소 뿌리에 풀면 하나로 합쳐야(merge-multiple) 지금 찾는 자리(services·packages·apps·tools)에 놓인다. 다른 폴더에 풀면 그 폴더를 찾아야 한다
  const dir = trimPath(String(opts.path ?? '.'));
  if (dir === '.') {
    assert.equal(opts['merge-multiple'], true, '받은 보고서가 산출물 이름 폴더 아래에 놓여 찾지 못한다');
    assert.match(text, /\bfind services packages apps tools\b/, '보고서를 찾는 자리');
  } else assert.ok(text.includes(dir), `받은 폴더 ${dir}에서 보고서를 찾지 않는다`);
  assert.ok(text.includes('--scan services --scan packages --scan apps --scan tools --scan loadtest'), '시험 원본을 읽는 자리');
  assert.ok(text.includes('--summary "$GITHUB_STEP_SUMMARY"'), '작업 요약에 쓰지 않는다');
  assert.deepEqual(Object.keys(wf.jobs).filter((n) => wf.jobs[n].steps?.some(isReport)), ['asvs'], '나뉜 일부 보고서로 ASVS 리포트를 따로 내는 잡이 있다');
});

// ---------- kind ----------
const E2E_DIR = 'tools/local/e2e';
/**
 * CI kind 잡이 돌지 않는 e2e(파일 → 까닭). 나누기 전 ci-kind.yml에도 없던 것이다. 새 e2e는 여기나 STAGES에 넣어야 한다.
 * 여기 더하려면 그렇게 정한 기록을 까닭에 적는다
 */
const LOCAL_ONLY = new Map([
  ['dast.e2e.mjs', '공개 입구의 ZAP 점검은 야간 워크플로 dast-nightly.yml이 맡는다(docs/devops.md §3, ADR-0323)'],
  ['demo-stage.e2e.mjs', '데모 무대 연기 시험. 로컬 Docker 잠금 안에서만 돈다(BAT-087, ADR-0283 결정 4)'],
  ['f025-control-settings-topic.e2e.mjs', '로컬만, CI kind 잡에 더하지 않는다(감독 결정 D-6, docs/review/plans/F-02-5-close.md)'],
  ['f026-control-roundtrip.e2e.mjs', '이미 떠 있는 데모 무대(lane4-demo)를 잠시 고쳐 쓴다(그 파일 머리 주석, docs/review/plans/F-02-6.md)'],
  ['gateway-admin-auth.e2e.mjs', '로컬 Docker 잠금 안에서 돌렸다(docs/review/plans/BAT-045.md). 빼기로 정한 기록은 찾지 못했다. 정적 몫은 deploy/gateways/test/admin-auth.test.mjs가 본다'],
  ['gateway-seats-stream.e2e.mjs', '로컬 Docker 잠금 안에서 돌렸다(docs/review/plans/F-09-9.md). 빼기로 정한 기록은 찾지 못했다'],
  ['kyverno-metrics.e2e.mjs', '시험이 아니라 kind 무대의 지표를 손으로 확인하는 명령이다(docs/review/plans/F-01-11-kindfix.md)'],
  ['notify-f061.e2e.mjs', '데모 무대(lane4-demo)의 무대 창에서만 돈다(docs/review/plans/F-06-1.md §12.10, ADR-0421)'],
  ['notify-f068.e2e.mjs', '데모 무대(lane4-demo)의 무대 창에서만 돈다(docs/review/plans/F-06-1.md §12.10, ADR-0421)'],
  ['notify-f069.e2e.mjs', '데모 무대(lane4-demo)의 무대 창에서만 돈다(docs/review/plans/F-06-1.md §12.10, ADR-0421)'],
  ['telemetry-browser.e2e.mjs', 'K5는 웹 운영 빌드와 Playwright가 무거워 로컬 전용이다(계획 D-3, docs/devops.md §3.1 ci-kind.yml 행)'],
]);

const cluster = (args) => `node tools/local/cluster.mjs ${args}`;
const e2e = (files, timeout) => `node --test ${timeout ? `--test-timeout=${timeout} ` : ''}${files.map((f) => `${E2E_DIR}/${f}.e2e.mjs`).join(' ')}`;
const DELETE_V0 = 'delete namespace v0 --ignore-not-found --wait=false';
/** 계획 §3의 표: 잡마다 무대 명령과 시험의 차례(시험 상한은 나누기 전 ci-kind.yml의 값). 사이에 다른 줄이 있어도 된다 */
const STAGES = {
  kind: [cluster('up'), cluster('image'), e2e(['aws-emulator', 'relay-takeover']), e2e(['observability']), e2e(['probes'], 900000), e2e(['diagnose'], 900000)],
  'kind-v0-policy': [
    cluster('up --v0-only'),
    cluster('observability'),
    cluster('v0'),
    e2e(['v0-deploy']),
    DELETE_V0,
    cluster('kyverno --env demo'),
    e2e(['kyverno'], 900000),
    cluster('down'),
    cluster('f028'),
    e2e(['f028-leader-swap'], 600000),
  ],
  'kind-gateways': [
    cluster('up --v0-only'),
    cluster('gateways'),
    'pnpm install --frozen-lockfile @ tools/web-checks',
    'pnpm exec playwright install --with-deps chromium firefox webkit @ tools/web-checks',
    e2e(['gateways'], 300000),
    e2e(['queue-cors'], 300000),
    e2e(['gateway-limits'], 300000),
    e2e(['gateway-routes'], 300000),
  ],
  'kind-gateways-auth': [
    cluster('up --v0-only'),
    cluster('gateways'),
    e2e(['gateway-admission'], 300000),
    e2e(['gateway-admission-fault'], 600000),
    cluster('observability'),
    cluster('telemetry-ingest'),
    e2e(['telemetry-ingress'], 600000),
    cluster('mesh-netpol'),
    e2e(['mesh-netpol'], 300000),
  ],
};
const kindJob = (name) => jobOf(workflow('ci-kind.yml'), name);
/** 보통 길의 명령 줄(실패 수집·정리 단계는 뺀다): [{ line, step }]. 작업 폴더가 있으면 ' @ 폴더'를 붙인다 */
const commandsOf = (job) =>
  job.steps
    .filter((s) => !/failure\(\)|always\(\)/.test(String(s.if ?? '')))
    .flatMap((step) => linesOf(step).map((l) => ({ line: step['working-directory'] ? `${l} @ ${step['working-directory']}` : l, step })));
const e2eFilesIn = (line) => (/^node --test\s/.test(line) ? (line.match(/tools\/local\/e2e\/[\w.-]+\.e2e\.mjs/g) ?? []).map((f) => posix.basename(f)) : []);

test('CIS ④ ⓐ kind 잡은 넷이고 서로 기다리지 않으며 저마다 60분 상한의 표준 러너에서 돈다', () => {
  const { jobs } = workflow('ci-kind.yml');
  assert.deepEqual(Object.keys(jobs).sort(), Object.keys(STAGES).sort());
  for (const [name, job] of Object.entries(jobs)) {
    assert.equal(job.needs, undefined, `${name}이 다른 잡을 기다린다`);
    assert.equal(job.if, undefined, `${name}에 조건이 있다`);
    assert.ok(!('continue-on-error' in job), `${name}이 실패를 삼킨다`);
    assert.equal(job['runs-on'], 'ubuntu-24.04', `${name} 러너`);
    assert.equal(job['timeout-minutes'], 60, `${name} 상한`);
  }
});

test('CIS ④ ⓑ tools/local/e2e의 e2e마다 로컬 전용이 아니면 kind 네 잡 가운데 정확히 한 잡에서 한 번 돈다', () => {
  const all = readdirSync(join(ROOT, E2E_DIR)).filter((f) => f.endsWith('.e2e.mjs'));
  for (const [f, why] of LOCAL_ONLY) assert.ok(all.includes(f) && why, `로컬 전용 목록의 ${f}가 없다`);
  const want = all.filter((f) => !LOCAL_ONLY.has(f)).sort();
  assert.ok(want.length >= 16, `CI가 도는 e2e가 나누기 전 16개보다 적다: ${want.join('·')}`);
  const ran = Object.keys(STAGES).flatMap((job) => commandsOf(kindJob(job)).flatMap(({ line }) => e2eFilesIn(line).map((f) => ({ f, job }))));
  assert.deepEqual(ran.map((r) => r.f).sort(), want, `도는 e2e와 있는 e2e(빠짐·겹침): ${ran.map((r) => `${r.f}@${r.job}`).join(', ')}`);
  // 무대·차례를 정한 표에도 있어야 한다(새 e2e가 필요한 무대 없이 끼지 않게)
  assert.deepEqual(Object.values(STAGES).flat().flatMap(e2eFilesIn).sort(), want, '이 파일의 STAGES 표에 없는 e2e');
});

for (const [name, want] of Object.entries(STAGES)) {
  test(`CIS ④ ⓒ ${name} 잡은 자기 무대를 시험보다 먼저 세우고 계획의 차례·상한대로 돌며 실패를 삼키지 않는다`, () => {
    const got = commandsOf(kindJob(name));
    let from = 0;
    for (const w of want) {
      const at = got.findIndex((c, i) => i >= from && (w === DELETE_V0 ? c.line.endsWith(` ${w}`) : c.line === w));
      assert.ok(at >= 0, `'${w}'가 없거나 차례가 다르다. 이 자리 뒤의 명령:\n${got.slice(from).map((c) => c.line).join('\n')}`);
      assert.equal(got[at].step.if, undefined, `'${w}' 단계에 조건이 있다`);
      assert.ok(!swallows(got[at].step), `'${w}' 단계가 실패를 삼킨다`);
      from = at + 1;
    }
    const install = got.findIndex((c) => c.line === 'pnpm install --frozen-lockfile');
    assert.ok(install >= 0 && install < got.findIndex((c) => c.line.includes('tools/local/')), '뿌리 의존성 설치가 클러스터 도구보다 앞이 아니다');
  });
}

// 나누기 전 ci-kind.yml(063406a45) 실패 수집의 조회 전부. 그 무대가 있는 잡에서 남긴다.
// 'k'는 메인 클러스터의 kubectl, 'k:f028'은 f028 전용 클러스터의 kubectl, 'h'는 메인 클러스터의 helm이다
const EVERY = ['node tools/local/cluster.mjs status', 'k get events -A --field-selector reason=FailedScheduling'];
const GATEWAY_QUERIES = [
  'k -n envoy-gateway-system get gateways,httproutes,securitypolicies,clienttrafficpolicies,backendtrafficpolicies,envoyextensionpolicies,pods -o wide',
  'k -n envoy-gateway-system logs deploy/envoy-gateway --tail=200',
  'k -n envoy-gateway-system logs deploy/envoy-ratelimit --tail=100',
  'k -n envoy-gateway-system get svc -o wide',
  'docker port peaket-control-plane',
];
/** [잡, 그 무대의 마지막 e2e, 조회들] */
const QUERIES = [
  [
    'kind',
    'diagnose.e2e.mjs',
    [
      ...EVERY,
      'k -n example logs -l app.kubernetes.io/component=outbox-relay --tail=200 --prefix',
      'k -n diagnose-e2e get pods,events -o wide',
      'k -n diagnose-e2e describe pods',
      'k -n diagnose-e2e logs -l app.kubernetes.io/component=service --all-containers --tail=500 --prefix',
      'k -n diagnose-e2e logs -l app.kubernetes.io/component=service --all-containers --previous --tail=500 --prefix',
      'for p in $(k -n diagnose-e2e get pods -l app.kubernetes.io/component=service -o name); do',
      `k -n diagnose-e2e exec "$p" -- sh -c 'ls -la /diag; for f in /diag/*; do [ -f "$f" ] && { echo "== $f"; head -c 4000 "$f"; echo; }; done'`,
      'h -n diagnose-e2e status diag',
      'h -n diagnose-e2e get values diag -a',
      'h -n diagnose-e2e get manifest diag',
      'k -n peaket-local exec deploy/aws --',
      "urllib.request.urlopen('http://127.0.0.1:5000/peaket-diag-e2e?list-type=2')",
      'k -n peaket-local logs deploy/aws --tail=500 --prefix',
    ],
  ],
  [
    'kind-v0-policy',
    'kyverno.e2e.mjs',
    [
      ...EVERY,
      'k -n v0 get pods,hpa,jobs,events -o wide',
      'k -n v0 logs -l app.kubernetes.io/part-of=peaket --tail=200 --prefix',
      'k get imagevalidatingpolicies,validatingpolicies -o wide',
      'k -n kyverno logs deploy/kyverno-admission-controller --tail=300',
      'k get events -A --field-selector reason=PolicyViolation',
    ],
  ],
  [
    'kind-v0-policy',
    'f028-leader-swap.e2e.mjs',
    [
      'k:f028 -n f028 get pods,leases,services,endpointslices,events -o wide',
      'k:f028 -n f028 describe pods',
      'k:f028 -n f028 logs deploy/admission-ctrl --all-containers --tail=500 --prefix',
      'k:f028 get events -A --field-selector reason=FailedScheduling',
    ],
  ],
  ['kind-gateways', 'gateway-routes.e2e.mjs', [...EVERY, ...GATEWAY_QUERIES]],
  [
    'kind-gateways-auth',
    'mesh-netpol.e2e.mjs',
    [
      ...EVERY,
      ...GATEWAY_QUERIES,
      'for ns in core purchase queue ticket trust web ops-breakglass observability envoy-gateway-system; do',
      'k -n "$ns" get networkpolicies,pods -o wide',
    ],
  ],
];
const isFailureStep = (s) => s.if === '${{ failure() }}';
const isCleanup = (s) => s.if === '${{ always() }}' && linesOf(s).some((l) => l.includes('tools/local/cluster.mjs down'));
/** 실패 수집 단계의 글(클러스터 도구 경로와 kubeconfig를 k·k:f028·h로 줄인다) */
const collected = (steps) =>
  steps
    .filter(isFailureStep)
    .flatMap(linesOf)
    .join('\n')
    .replaceAll('"$k" --kubeconfig .cache/peaket-tools/kubeconfig-peaket ', 'k ')
    .replaceAll('"$k" --kubeconfig .cache/peaket-tools/kubeconfig-lane-obs-f028 ', 'k:f028 ')
    .replaceAll('"$h" --kubeconfig .cache/peaket-tools/kubeconfig-peaket ', 'h ');

test('CIS ⑤ ⓐ kind 잡마다 자기 무대의 실패 수집이 시험 뒤·정리 앞에 있고, 나누기 전 조회가 하나도 빠지지 않는다', () => {
  const missing = [];
  for (const [name, last, queries] of QUERIES) {
    const { steps } = kindJob(name);
    const after = steps.findIndex((s) => linesOf(s).some((l) => e2eFilesIn(l).includes(last)));
    assert.ok(after >= 0, `${name}에 ${last}가 없다`);
    const text = collected(steps.slice(after + 1, steps.findIndex(isCleanup)));
    for (const q of queries) if (!text.includes(q)) missing.push(`${name}(${last} 뒤): ${q}`);
  }
  assert.deepEqual(missing, [], '실패 수집에 없는 조회');
  // 노드의 자원 배정은 어느 무대에도 매이지 않는다. 어느 잡엔가 남아 있다(계획 §3)
  const all = Object.keys(STAGES).map((name) => collected(kindJob(name).steps)).join('\n');
  assert.ok(all.includes("k describe nodes | sed -n '/Allocatable/,/Events/p'"), '노드 자원 배정 조회가 없다');
});

for (const name of Object.keys(STAGES)) {
  test(`CIS ⑤ ⓑ ${name} 잡의 맨 끝은 always() 정리이고, 디스크를 비우지 않고 여유 공간만 로그에 남긴다`, () => {
    const { steps } = kindJob(name);
    const main = 'node tools/local/cluster.mjs down || true';
    const want = name === 'kind-v0-policy' ? [main, `PEAKET_CLUSTER=lane-obs-f028 ${main}`] : [main];
    const cleanups = (list) => list.filter(isCleanup).map((s) => linesOf(s).join('\n'));
    assert.deepEqual(cleanups(steps.slice(-want.length)), want, '마지막 정리 단계');
    assert.deepEqual(cleanups(steps), want, '정리 단계 전부');
    const lines = steps.flatMap(linesOf);
    assert.deepEqual(lines.filter((l) => /\brm\s+-\w*[rf]/.test(l)), [], '디스크 비우기가 있다');
    const disk = lines.indexOf('df -h /');
    assert.ok(disk >= 0 && disk < lines.findIndex((l) => l.includes('cluster.mjs up')), '클러스터를 띄우기 전에 여유 공간을 남기지 않는다');
  });
}

// ---------- reflow ----------
/** playwright.reflow.config.mjs의 프로젝트 이름. 브라우저 검사 도구(@playwright/test)는 따로 둔 작업 공간에만 설치돼 이름 뽑기에 쓰는 둘만 빈 값으로 잇는다 */
async function reflowProjects() {
  const stub = `data:text/javascript,${encodeURIComponent('export const defineConfig = (c) => c; export const devices = new Proxy({}, { get: () => ({}) });')}`;
  const hooks = registerHooks({ resolve: (spec, ctx, next) => (spec === '@playwright/test' ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
  try {
    const config = (await import(pathToFileURL(join(ROOT, 'tools/web-checks/playwright.reflow.config.mjs')).href)).default;
    return config.projects.map((p) => p.name);
  } finally {
    hooks.deregister();
  }
}

test('CIS ⑥ reflow의 브라우저 목록이 설정 파일의 브라우저와 같고, 고르개가 프로젝트를 빠짐도 겹침도 없이 나눈다', async () => {
  const projects = await reflowProjects();
  assert.ok(projects.length > 0 && projects.every((p) => /^[a-z]+-[a-z0-9]+$/.test(p)), `프로젝트 이름: ${projects.join('·')}`);
  const job = jobOf(workflow('ci-web.yml'), 'reflow');
  const browsers = job.strategy?.matrix?.browser;
  assert.ok(Array.isArray(browsers), 'reflow 잡에 matrix.browser 목록이 없다');
  assert.deepEqual([...browsers].sort(), [...new Set(projects.map((p) => p.split('-')[0]))].sort(), '설정 파일의 브라우저');
  assert.deepEqual(Object.keys(job.strategy.matrix), ['browser'], 'matrix에 다른 축이나 제외가 있다');
  assert.equal(job.strategy['fail-fast'], false, '한 브라우저의 실패가 다른 브라우저를 멈춘다');

  const runs = job.steps.filter((s) => linesOf(s).some((l) => /^pnpm (run )?reflow\b/.test(l)));
  assert.equal(runs.length, 1, 'pnpm run reflow 단계가 하나가 아니다');
  const pick = /^pnpm run reflow --project "([^"]+)"$/.exec(linesOf(runs[0]).join('\n'))?.[1];
  assert.ok(pick, `시험 단계의 꼴: ${linesOf(runs[0]).join('\n')}`);
  assert.equal(runs[0].env?.BROWSER, '${{ matrix.browser }}', '브라우저 이름을 환경 변수로 받지 않는다');
  // Playwright의 --project 고르개는 대소문자를 가리지 않고 *만 글롭으로 본다
  const picked = browsers.flatMap((b) => projects.filter((p) => globMatch(pick.replace(/\$\{BROWSER\}|\$BROWSER\b/g, b), p, 'i')));
  assert.deepEqual(picked.sort(), [...projects].sort(), '세 브라우저가 고른 프로젝트와 설정의 프로젝트(빠짐·겹침)');
  const upload = job.steps.find((s) => uses(s, 'actions/upload-artifact'));
  assert.equal(upload?.with?.name, 'reflow-reports-${{ matrix.browser }}', '브라우저마다 다른 산출물 이름이 아니다');
});
