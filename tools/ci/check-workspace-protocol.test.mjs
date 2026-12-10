// check-workspace-protocol.mjs를 바깥에서 돌려 보는 시험. 실행: node --test "tools/ci/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './git-fixture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'check-workspace-protocol.mjs');
const repoRoot = join(here, '..', '..');

function write(root, files) {
  for (const [path, manifest] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  }
}

// files: { '상대 경로/package.json': { ...manifest } }. git으로 추적하는 저장소를 만들고 돌린다.
// untracked: 추적하지 않은 채 두는 파일(검사가 보지 않아야 한다)
function run(files, untracked = {}) {
  const root = tempDir('workspace-protocol-');
  write(root, files);
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['add', '-A'], { cwd: root });
  write(root, untracked);
  return spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
}

test('저장소는 통과한다', () => {
  const r = spawnSync(process.execPath, [script], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('workspace: 판은 통과한다', () => {
  const r = run({
    'package.json': { name: 'peaket', private: true },
    'apps/web/package.json': { dependencies: { '@peaket/ds': 'workspace:*' }, devDependencies: { '@peaket/config': 'workspace:^' } },
  });
  assert.equal(r.status, 0, r.stderr);
});

test('레지스트리 판으로 적은 @peaket/*은 실패한다', () => {
  const r = run({ 'apps/web/package.json': { dependencies: { '@peaket/ds': '^1.0.0' } } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /dependencies\.@peaket\/ds/);
});

test('네 의존성 칸을 모두 본다', () => {
  const r = run({
    'a/package.json': { peerDependencies: { '@peaket/platform': '1.0.0' } },
    'b/package.json': { optionalDependencies: { '@peaket/telemetry': 'latest' } },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /peerDependencies\.@peaket\/platform/);
  assert.match(r.stderr, /optionalDependencies\.@peaket\/telemetry/);
});

test('다른 범위의 패키지는 보지 않는다', () => {
  const r = run({ 'package.json': { dependencies: { '@other/ds': '^1.0.0', react: '19.3.0' } } });
  assert.equal(r.status, 0, r.stderr);
});

test('node_modules 안은 건너뛴다', () => {
  const r = run({
    'package.json': { name: 'peaket' },
    'node_modules/@peaket/ds/package.json': { dependencies: { '@peaket/config': '^1.0.0' } },
  });
  assert.equal(r.status, 0, r.stderr);
});

test('읽을 수 없는 package.json은 실패한다', () => {
  const r = run({ 'package.json': '{ 깨진 JSON' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /JSON으로 읽을 수 없다/);
});

// 코드 리뷰 반영(2026-10-30): 내부 패키지를 레지스트리로 돌리는 다른 길들
test('overrides로 @peaket/*을 바꾸면 실패한다', () => {
  const r = run({ 'package.json': { name: 'peaket', overrides: { '@peaket/ds': '1.0.0' } } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /overrides/);
});

test('pnpm.overrides와 resolutions도 본다', () => {
  const r = run({
    'package.json': { name: 'peaket', pnpm: { overrides: { 'foo>@peaket/ds': '^1' } }, resolutions: { '@peaket/config': '2.0.0' } },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pnpm\.overrides/);
  assert.match(r.stderr, /resolutions/);
});

test('npm: 별칭으로 @peaket/*을 받으면 실패한다', () => {
  const r = run({ 'apps/web/package.json': { dependencies: { ds: 'npm:@peaket/ds@^1.0.0' } } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /npm: 별칭/);
});

test('pnpm-workspace.yaml에 @peaket/ 이름이 있으면 실패한다', () => {
  const r = run({
    'package.json': { name: 'peaket' },
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\noverrides:\n  '@peaket/ds': 1.0.0\n",
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pnpm-workspace\.yaml/);
});

test('pnpm-workspace.yaml의 주석에 쓴 @peaket/ 이름은 괜찮다', () => {
  const r = run({ 'package.json': { name: 'peaket' }, 'pnpm-workspace.yaml': "# @peaket/* 패키지는 workspace:로만 잇는다\npackages:\n  - 'apps/*'\n" });
  assert.equal(r.status, 0, r.stderr);
});

test('git이 추적하지 않는 package.json은 보지 않는다', () => {
  const r = run({ 'package.json': { name: 'peaket' } }, { 'scratch/package.json': { dependencies: { '@peaket/ds': '^1.0.0' } } });
  assert.equal(r.status, 0, r.stderr);
});

// FIXCIOW ①: ops-svc 시험이 상대 경로로 읽는 purchase-svc 환불 사슬이 @peaket/onsale-window에 닿는다면,
// ops-svc가 그 패키지를 workspace:로 선언해야 turbo ^build가 dist를 먼저 만든다.
// 선언이 빠지면 ops-svc의 tsc가 상대 경로로 따라간 purchase-svc 원본에서 TS2307을 낸다
// (docs/review/plans/FIX-ci-onsale-window-2026-12-09.md §3.2·§4.2, ADR-0442 결정 5).
// FIXTI ④: 선언 자리는 런타임 의존인 dependencies가 정본이다(FIX-train3-2026-12-10 §4.4가 devDependencies에서 옮겼다).
// devDependencies에 남아 있어도 workspace:일 때만 허용한다(중복 줄 제거는 별도 정리).
function opsOnsaleWindowProblems(manifest) {
  const problems = [];
  const runtime = manifest?.dependencies?.['@peaket/onsale-window'];
  const dev = manifest?.devDependencies?.['@peaket/onsale-window'];
  if (runtime !== 'workspace:*') problems.push('dependencies["@peaket/onsale-window"]가 workspace:*가 아니다');
  if (dev !== undefined && dev !== 'workspace:*') problems.push('devDependencies["@peaket/onsale-window"]가 workspace:*가 아니다');
  return problems;
}

test('FIXTI ④ ops-svc 시험이 닿는 @peaket/onsale-window를 dependencies에 workspace:로 선언한다', () => {
  const read = (relative) => readFileSync(join(repoRoot, relative), 'utf8');
  const opsTest = read('services/ops-svc/test/cs-cases-intake.test.ts');
  const adapter = read('services/purchase-svc/src/modules/refund/adapters/http-refund-failure-notice.ts');
  const ports = read('services/purchase-svc/src/modules/refund/domain/event-refund-ports.ts');
  const deferral = read('services/purchase-svc/src/modules/refund/domain/onsale-deferral.ts');

  // ㉮ ops-svc 시험이 purchase-svc 환불 어댑터를 의존 선언 밖 상대 경로로 가져온다
  assert.match(
    opsTest,
    /from '\.\.\/\.\.\/purchase-svc\/src\/modules\/refund\/adapters\/http-refund-failure-notice\.js'/,
    '㉮ ops-svc 시험이 purchase-svc http-refund-failure-notice 어댑터를 상대 경로로 가져오지 않는다. 사슬이 바뀌었으면 이 시험이 보는 이유를 다시 정한다.',
  );

  // ㉯ 어댑터 → event-refund-ports → onsale-deferral → @peaket/onsale-window 사슬이 남아 있다
  assert.match(
    adapter,
    /from '\.\.\/domain\/event-refund-ports\.js'/,
    '㉯ 환불 실패 알림 어댑터가 event-refund-ports를 더 이상 가져오지 않는다. 사슬이 짧아졌으면 ㉰의 필요를 다시 정한다.',
  );
  assert.match(
    ports,
    /from '\.\/onsale-deferral\.js'/,
    '㉯ event-refund-ports가 onsale-deferral을 더 이상 가져오지 않는다. 사슬이 짧아졌으면 ㉰의 필요를 다시 정한다.',
  );
  assert.match(
    deferral,
    /from '@peaket\/onsale-window'/,
    '㉯ onsale-deferral이 @peaket/onsale-window를 재수출하지 않는다. 사슬이 짧아졌으면 ㉰의 필요를 다시 정한다.',
  );

  // ㉰ 그 사슬의 끝 패키지를 ops-svc가 dependencies에 workspace:로 선언한다(turbo ^build가 dist를 먼저 빌드한다).
  // dev-only 옛 모양은 dependencies가 없으므로 문제 1개이고, 실제 선언은 문제 0개다.
  const opsPackage = JSON.parse(read('services/ops-svc/package.json'));
  assert.deepEqual(
    opsOnsaleWindowProblems(opsPackage),
    [],
    '㉰ services/ops-svc/package.json dependencies["@peaket/onsale-window"]가 workspace:*가 아니다. 빠지면 CI typecheck가 TS2307로 깨진다(ADR-0442 결정 5, FIX-train3-2026-12-10 §4.4).',
  );
  assert.deepEqual(
    opsOnsaleWindowProblems({ dependencies: { '@peaket/onsale-window': 'workspace:*' } }),
    [],
    '㉰ dependencies만 둔 올바른 모양을 문제로 보면 안 된다(FIXCIOW ①의 정본).',
  );
  assert.equal(
    opsOnsaleWindowProblems({ devDependencies: { '@peaket/onsale-window': 'workspace:*' } }).length,
    1,
    '㉰ dependencies가 빠진 dev-only 옛 모양은 문제 1개여야 한다.',
  );
  assert.equal(
    opsOnsaleWindowProblems({ dependencies: { '@peaket/onsale-window': '^1.0.0' } }).length,
    1,
    '㉰ dependencies가 workspace:가 아니면 문제여야 한다.',
  );
});
