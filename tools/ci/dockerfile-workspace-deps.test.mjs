// Dockerfile 작업 공간 의존 정적 시험(CIFIX-mq-2026-12-07 CIFIXMQ ①, 계획 docs/review/plans/CIFIX-mq-2026-12-07.md 3절 A·4절).
// 이미지 빌드 맥락은 저장소 뿌리이고 Dockerfile은 쓰는 작업 공간 패키지만 골라 COPY한 뒤 그 패키지를 빌드한다(services/*/Dockerfile 머리 주석).
// 서비스가 새 작업 공간 패키지를 dependencies(workspace:)에 더하고 Dockerfile을 고치지 않으면 tsc가 TS2307로 멈춘다
// (2026-12-07 run 47731280586 image bundle: '@peaket/onsale-window'를 찾지 못함, ADR-0442).
// Docker를 부르지 않고 Dockerfile의 COPY 원본과 'pnpm --filter <이름> build'를 읽어 저장소 package.json의 의존과 대조한다.
// - 뿌리: 'pnpm --filter <이름> deploy'로 싣는 패키지(서비스 이미지), deploy가 없으면 Dockerfile이 빌드하는 패키지(화면 앱 이미지)
// - 대조 대상: 뿌리와 그 dependencies의 workspace: 패키지(전이). devDependencies는 이미지에 싣지 않으므로 보지 않는다
// - 규칙(모든 이미지): 대상 패키지의 package.json과 폴더가 COPY된다(부모 폴더 COPY도 덮는다)
// - 규칙(deploy 이미지): package.json은 첫 'pnpm install' 전에 COPY되고, build 스크립트가 있는 대상은
//   'pnpm --filter <이름> build'(또는 build:*)로, 그 패키지를 쓰는 대상보다 먼저 빌드된다('pnpm --filter <X>... build'는 X와 그 의존 전부를 차례대로 빌드한다).
//   화면 앱 이미지(Next·webpack·Vite)는 번들러가 원본(src) exports를 읽어 빌드 규칙을 걸지 않는다
// 실행(저장소 뿌리): node --test tools/ci/dockerfile-workspace-deps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (p) => relative(REPO, p).split('\\').join('/');

/** pnpm-workspace.yaml의 packages 목록(한 단계 '*'만 쓴다) → 이름 → { dir, pkg } */
export function workspacePackages(root = REPO) {
  const text = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages) {
      const m = /^\s+-\s+['"]?([^'"#\s]+)['"]?/.exec(line);
      if (m) globs.push(m[1]);
      else if (/^\S/.test(line)) break;
    }
  }
  assert.ok(globs.length >= 3, `pnpm-workspace.yaml packages를 읽지 못했다: ${JSON.stringify(globs)}`);
  const dirs = new Set();
  for (const g of globs) {
    if (g.endsWith('/*')) {
      const parent = join(root, g.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const n of readdirSync(parent)) if (existsSync(join(parent, n, 'package.json'))) dirs.add(`${g.slice(0, -2)}/${n}`);
    } else if (existsSync(join(root, g, 'package.json'))) dirs.add(g);
  }
  const out = new Map();
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
    if (pkg.name) out.set(pkg.name, { dir, pkg });
  }
  return out;
}

/** 폴더 아래 Dockerfile(node_modules·점 폴더 뺌) */
function dockerfiles(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const n of readdirSync(dir).sort()) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) dockerfiles(p, acc);
    else if (n === 'Dockerfile') acc.push(p);
  }
  return acc;
}

/**
 * Dockerfile 읽기: 맥락에서 가져오는 COPY 원본(--from 빼고)과 그 줄 차례, 첫 'pnpm install' 줄 차례,
 * 'pnpm --filter <이름>[...] <build|build:*|deploy>' 명령의 차례
 */
export function parseDockerfile(text) {
  const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const copies = [];
  const builds = [];
  const deploys = [];
  let installAt = Infinity;
  let seq = 0;
  lines.forEach((line, i) => {
    const copy = /^\s*(COPY|ADD)\s+(.*)$/i.exec(line);
    if (copy) {
      const args = copy[2].trim().split(/\s+/);
      if (args.some((a) => /^--from=/i.test(a))) return;
      const plain = args.filter((a) => !a.startsWith('--'));
      assert.ok(plain.length >= 2, `COPY 줄을 읽지 못했다: ${line.trim()}`);
      for (const src of plain.slice(0, -1)) copies.push({ path: src.replace(/^\.\//, '').replace(/\/+$/, ''), line: i });
      return;
    }
    if (!/^\s*RUN\s/i.test(line)) return;
    if (installAt === Infinity && /\bpnpm\s+install\b/.test(line)) installAt = i;
    for (const m of line.matchAll(/\bpnpm\s+--filter\s+(\S+)\s+(build(?::\S+)?|deploy)\b/g)) {
      const spec = m[1];
      const withDeps = spec.endsWith('...');
      const name = withDeps ? spec.slice(0, -3) : spec;
      if (m[2] === 'deploy') deploys.push(name);
      else builds.push({ name, withDeps, seq: seq++, line: i });
    }
  });
  return { copies, builds, deploys, installAt };
}

/** dependencies의 workspace: 이름 */
const workspaceDeps = (pkg) =>
  Object.entries(pkg.dependencies ?? {})
    .filter(([, v]) => String(v).startsWith('workspace:'))
    .map(([k]) => k);

/** 뿌리에서 dependencies(workspace:)를 따라간 전이 닫힘(뿌리 포함) */
function closure(packages, roots) {
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const n = stack.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const entry = packages.get(n);
    if (entry) stack.push(...workspaceDeps(entry.pkg));
  }
  return seen;
}

/** 'pnpm --filter X...' 빌드가 덮는 이름(X와 dependencies·devDependencies의 작업 공간 패키지 전부, pnpm 필터 규칙) */
function closureAll(packages, root) {
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const p = packages.get(n)?.pkg;
    if (!p) continue;
    for (const field of ['dependencies', 'devDependencies'])
      for (const [k, v] of Object.entries(p[field] ?? {})) if (String(v).startsWith('workspace:')) stack.push(k);
  }
  return seen;
}

/** 경로가 COPY 원본 하나(같은 경로이거나 부모 폴더)로 덮이는가. 덮는 COPY 가운데 가장 앞의 줄 차례를 돌려준다 */
function copiedAt(copies, path) {
  let at = Infinity;
  for (const c of copies) if (c.path === path || path.startsWith(`${c.path}/`)) at = Math.min(at, c.line);
  return at;
}

/**
 * Dockerfile 하나를 대조해 문제 목록과 본 대상 수를 돌려준다.
 * @param {string} name 보고에 쓸 Dockerfile 경로
 * @param {string} text Dockerfile 원문
 * @param {Map<string, {dir: string, pkg: any}>} packages 작업 공간 패키지
 * @param {string | undefined} ownName Dockerfile 폴더의 package.json 이름(없으면 undefined)
 */
export function checkDockerfile(name, text, packages, ownName) {
  const d = parseDockerfile(text);
  const problems = [];
  const deployImage = d.deploys.length > 0;
  const roots = deployImage ? d.deploys : d.builds.map((b) => b.name).filter((n) => n === ownName);
  if (roots.length === 0) return { problems: [`${name}: 싣는 패키지를 찾지 못했다(pnpm --filter <이름> deploy·build가 없다)`], checked: 0 };
  for (const r of roots) if (!packages.has(r)) problems.push(`${name}: 작업 공간에 없는 패키지 ${r}`);
  const members = [...closure(packages, roots)].filter((n) => packages.has(n)).sort();
  // 'X... build'가 덮는 이름 → 그 빌드 차례
  const coveredByRange = new Map();
  for (const b of d.builds) if (b.withDeps) for (const n of closureAll(packages, b.name)) if (!coveredByRange.has(n)) coveredByRange.set(n, b.seq);
  const explicitSeq = new Map();
  for (const b of d.builds) if (!b.withDeps && !explicitSeq.has(b.name)) explicitSeq.set(b.name, b.seq);
  for (const n of members) {
    const { dir, pkg } = packages.get(n);
    const pkgJsonAt = copiedAt(d.copies, `${dir}/package.json`);
    if (pkgJsonAt === Infinity) problems.push(`${name}: ${n}의 ${dir}/package.json을 COPY하지 않는다`);
    else if (deployImage && pkgJsonAt > d.installAt) problems.push(`${name}: ${n}의 ${dir}/package.json을 pnpm install 뒤에야 COPY한다`);
    if (copiedAt(d.copies, dir) === Infinity) problems.push(`${name}: ${n}의 폴더 ${dir}를 COPY하지 않는다`);
    if (!deployImage || !pkg.scripts?.build) continue;
    const at = explicitSeq.get(n) ?? coveredByRange.get(n);
    if (at === undefined) {
      problems.push(`${name}: ${n}를 빌드하지 않는다(pnpm --filter ${n} build가 없다)`);
      continue;
    }
    // 그 패키지를 dependencies로 쓰는 대상이 따로 빌드되면 그보다 먼저여야 한다
    for (const user of members) {
      if (!workspaceDeps(packages.get(user).pkg).includes(n)) continue;
      const userAt = explicitSeq.get(user);
      if (userAt !== undefined && explicitSeq.has(n) && !coveredByRange.has(n) && at > userAt) problems.push(`${name}: ${n}를 그것을 쓰는 ${user}보다 늦게 빌드한다`);
    }
  }
  return { problems, checked: members.length };
}

test('CIFIXMQ ① 대조기 자체 시험 — 빠진 package.json·빠진 폴더·설치 뒤 COPY·빠진 빌드·늦은 빌드를 잡고, 맞는 Dockerfile은 통과시킨다', () => {
  const pk = (name, deps = {}, build = true) => ({ name, dependencies: deps, scripts: build ? { build: 'tsc' } : {} });
  const packages = new Map([
    ['@x/svc', { dir: 'services/svc', pkg: pk('@x/svc', { '@x/lib': 'workspace:*', '@x/base': 'workspace:*', ext: '^1.0.0' }) }],
    ['@x/lib', { dir: 'packages/lib', pkg: pk('@x/lib', { '@x/base': 'workspace:*' }) }],
    ['@x/base', { dir: 'packages/base', pkg: pk('@x/base') }],
    ['@x/src-only', { dir: 'packages/src-only', pkg: pk('@x/src-only', {}, false) }],
  ]);
  const good = [
    'FROM node AS build',
    'COPY package.json pnpm-lock.yaml ./',
    'COPY packages/base/package.json packages/base/',
    'COPY packages/lib/package.json packages/lib/',
    'COPY services/svc/package.json services/svc/',
    'RUN pnpm install --frozen-lockfile --filter @x/svc...',
    'COPY packages/base packages/base',
    'COPY packages/lib packages/lib',
    'COPY services/svc services/svc',
    'RUN pnpm --filter @x/base build \\',
    ' && pnpm --filter @x/lib build \\',
    ' && pnpm --filter @x/svc build \\',
    ' && pnpm --filter @x/svc deploy --prod --legacy /out',
    'FROM node',
    'COPY --from=build /out /app',
  ].join('\n');
  assert.deepEqual(checkDockerfile('good', good, packages, '@x/svc'), { problems: [], checked: 3 });
  // 'X... build' 하나로 의존을 차례대로 빌드하는 꼴도 맞다
  const ranged = good.replace(/RUN pnpm --filter @x\/base build \\\n && pnpm --filter @x\/lib build \\\n && pnpm --filter @x\/svc build/, 'RUN pnpm --filter @x/svc... build');
  assert.notEqual(ranged, good);
  assert.deepEqual(checkDockerfile('ranged', ranged, packages, '@x/svc').problems, []);
  // 전이 의존(@x/lib → @x/base)을 통째로 빼먹은 꼴: package.json·폴더·빌드 셋 다 잡는다
  const noBase = good
    .split('\n')
    .filter((l) => !l.includes('packages/base'))
    .join('\n')
    .replace('RUN pnpm --filter @x/base build \\\n && pnpm --filter @x/lib build', 'RUN pnpm --filter @x/lib build');
  assert.ok(!noBase.includes('@x/base build') && noBase.includes('RUN pnpm --filter @x/lib build'), '시험 준비: @x/base 빌드만 빠져야 한다');
  assert.deepEqual(checkDockerfile('noBase', noBase, packages, '@x/svc').problems, [
    'noBase: @x/base의 packages/base/package.json을 COPY하지 않는다',
    'noBase: @x/base의 폴더 packages/base를 COPY하지 않는다',
    'noBase: @x/base를 빌드하지 않는다(pnpm --filter @x/base build가 없다)',
  ]);
  // package.json을 설치 뒤에야 넣는 꼴(잠금 파일 설치가 그 패키지를 모른다)
  const late = good.replace('COPY packages/lib/package.json packages/lib/\n', '');
  assert.notEqual(late, good);
  assert.deepEqual(checkDockerfile('late', late, packages, '@x/svc').problems, ['late: @x/lib의 packages/lib/package.json을 pnpm install 뒤에야 COPY한다']);
  // 쓰는 쪽보다 늦게 빌드하는 꼴
  const order = good.replace('RUN pnpm --filter @x/base build \\\n && pnpm --filter @x/lib build', 'RUN pnpm --filter @x/lib build \\\n && pnpm --filter @x/base build');
  assert.notEqual(order, good);
  assert.deepEqual(checkDockerfile('order', order, packages, '@x/svc').problems, ['order: @x/base를 그것을 쓰는 @x/lib보다 늦게 빌드한다']);
  // 싣는 패키지를 못 찾으면 통과가 아니라 문제다
  assert.equal(checkDockerfile('none', 'FROM node\nCOPY a b\n', packages, undefined).problems.length, 1);
  // 화면 앱 꼴(deploy 없음): 부모 폴더 COPY가 package.json·폴더를 덮고, build 규칙은 걸지 않는다
  const app = new Map([...packages, ['@x/app', { dir: 'apps/app', pkg: pk('@x/app', { '@x/src-only': 'workspace:*', '@x/lib': 'workspace:*' }) }]]);
  const appFile = ['COPY apps/app/package.json apps/app/', 'RUN pnpm install --filter @x/app...', 'COPY packages packages', 'COPY apps/app apps/app', 'RUN pnpm --filter @x/app build'].join('\n');
  assert.deepEqual(checkDockerfile('app', appFile, app, '@x/app'), { problems: [], checked: 4 });
  assert.deepEqual(checkDockerfile('app2', appFile.replace('COPY packages packages\n', ''), app, '@x/app').problems, [
    'app2: @x/base의 packages/base/package.json을 COPY하지 않는다',
    'app2: @x/base의 폴더 packages/base를 COPY하지 않는다',
    'app2: @x/lib의 packages/lib/package.json을 COPY하지 않는다',
    'app2: @x/lib의 폴더 packages/lib를 COPY하지 않는다',
    'app2: @x/src-only의 packages/src-only/package.json을 COPY하지 않는다',
    'app2: @x/src-only의 폴더 packages/src-only를 COPY하지 않는다',
  ]);
});

test('CIFIXMQ ① services·apps·틀의 Dockerfile이 빌드하는 작업 공간 패키지의 운영 의존(workspace:, 전이 포함)을 package.json과 폴더 둘 다 COPY하고, 빌드 명령이 그 패키지를 빌드한다', () => {
  const packages = workspacePackages();
  assert.ok(packages.size >= 30, `작업 공간 패키지 수 ${packages.size}`);
  const files = [...dockerfiles(join(REPO, 'services')), ...dockerfiles(join(REPO, 'apps')), join(REPO, 'packages', 'platform', 'template', 'Dockerfile')];
  const names = files.map(rel);
  // 빈 통과를 막는다: 보고된 두 이미지와 다른 꼴(화면 앱·틀)이 모두 있어야 한다
  for (const want of ['services/bundle/Dockerfile', 'services/core-svc/Dockerfile', 'services/v0-monolith/Dockerfile', 'apps/web/Dockerfile', 'packages/platform/template/Dockerfile']) assert.ok(names.includes(want), `${want}를 찾지 못했다`);
  assert.ok(files.length >= 15, `Dockerfile 수 ${files.length}`);
  const problems = [];
  let checked = 0;
  for (const f of files) {
    assert.ok(existsSync(f), `${rel(f)}가 없다`);
    const own = join(dirname(f), 'package.json');
    const ownName = existsSync(own) ? JSON.parse(readFileSync(own, 'utf8')).name : undefined;
    const r = checkDockerfile(rel(f), readFileSync(f, 'utf8'), packages, ownName);
    problems.push(...r.problems);
    checked += r.checked;
  }
  // Dockerfile마다 적어도 자기 패키지 하나, 서비스 이미지는 platform까지 대조한다
  assert.ok(checked >= 40, `대조한 패키지 수 ${checked}`);
  assert.deepEqual(problems, [], 'Dockerfile이 서비스의 작업 공간 의존을 담지 않는다(다른 공용 패키지와 같은 꼴로 package.json·폴더 COPY와 pnpm --filter <이름> build를 더한다)');
});
