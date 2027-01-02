// 정적 자산 올리기 목록·소스 맵 링크·SBOM 시험(docs/frontend.md §5.18·§5.14.5, FE-T21, BUILD_ORDER BAS-220)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALLOWED_EXTENSIONS, NOTICE_FILE, bundledPackages, cycloneDx, planUpload, workspaceDeps } from './assets.mjs';
import { repoRoot } from '../lib/canon.mjs';

const md = readFileSync(join(repoRoot, 'docs/frontend.md'), 'utf8');

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-static-'));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

test('[ASVS v5.0.0-13.4.7] 허용 확장자 목록이 정본 §5.18과 같다', () => {
  const line = md.split(/\r?\n/).find((l) => l.startsWith('- **정적 업로드 허용 확장자**'));
  const canon = [...line.split('.')[0].matchAll(/`([a-z0-9]+)`/g)].map((m) => m[1]);
  assert.deepEqual(ALLOWED_EXTENSIONS, canon);
});

test('[ASVS v5.0.0-13.4.7] 앱마다 제3자 고지 파일은 .txt여도 올리고, 같은 이름이 아닌 .txt는 계속 뺀다(ADR-0040 결정 7, HOT-390)', () => {
  const dir = fixture({
    'index.html': '<p>ok</p>',
    [NOTICE_FILE]: 'THIRD-PARTY NOTICES',
    'assets/notes.txt': 'not a notice',
  });
  try {
    const plan = planUpload(dir);
    assert.deepEqual(plan.upload.map((f) => f.path), [NOTICE_FILE, 'index.html']);
    assert.deepEqual(plan.excluded.map((f) => f.path), ['assets/notes.txt']);
    assert.match(plan.excluded[0].reason, /허용 확장자 밖/);
    assert.deepEqual(plan.errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[ASVS v5.0.0-13.4.7] [ASVS v5.0.0-13.4.1] 허용 확장자만 올리고 .map·.env·.git·그 밖 확장자는 까닭과 함께 뺀다', () => {
  const dir = fixture({
    'index.html': '<script src="/a.js"></script>',
    'assets/a.js': 'console.log(1)',
    'assets/a.js.map': '{"version":3,"sources":[]}',
    'assets/f.woff2': 'x',
    '.env': 'SECRET=1',
    '.git/config': '[core]',
    'notes.txt': 'x',
  });
  try {
    const plan = planUpload(dir);
    assert.deepEqual(plan.upload.map((f) => f.path), ['assets/a.js', 'assets/f.woff2', 'index.html']);
    assert.deepEqual(plan.excluded.map((f) => f.path).sort(), ['.env', '.git/config', 'assets/a.js.map', 'notes.txt']);
    assert.match(plan.excluded.find((f) => f.path === 'assets/a.js.map').reason, /소스 맵/);
    assert.deepEqual(plan.errors, []);
    assert.match(plan.upload[0].sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FE-T21 올릴 JS·CSS에 소스 맵 링크가 있으면 오류다', () => {
  const dir = fixture({ 'a.js': 'x()\n//# sourceMappingURL=a.js.map', 'b.css': 'a{}\n/*# sourceMappingURL=b.css.map */', 'c.js': 'ok()' });
  try {
    const plan = planUpload(dir);
    assert.equal(plan.errors.length, 2);
    assert.match(plan.errors[0], /a\.js: 소스 맵 링크/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FE-T21 C-T47 ③ 올릴 JS에 두 사람 승인 시연 막대가 있으면 오류다. 데모 빌드만 지나간다(ADR-0095)', () => {
  const dir = fixture({ 'bar.js': 'const p="/demo/approvals";fetch(p,{method:"POST"})', 'ok.js': 'fetch("/v1/ops/commands")' });
  const blocked = planUpload(dir).errors.filter((e) => e.includes('데모 막대'));
  assert.deepEqual([blocked.length, blocked[0]?.startsWith('bar.js')], [1, true]);
  assert.deepEqual(planUpload(dir, { allowSimulator: true }).errors, []);
});

test('FE-T21 M8 올릴 JS에 데모 결제창 표식이 있으면 오류다. 데모 빌드만 allowSimulator로 지나간다(ADR-0253)', () => {
  const dir = fixture({ 'c.js': 'fetch("/demo/pg-simulator/authenticate",{method:"POST"})', 'ok.js': 'fetch("/v1/home")' });
  const blocked = planUpload(dir);
  assert.equal(blocked.errors.filter((e) => e.includes('데모 결제창')).length, 1);
  assert.equal(planUpload(dir, { allowSimulator: true }).errors.filter((e) => e.includes('데모 결제창')).length, 0);
});

test('FE-T21 올릴 JS·HTML에 MSW 목업 처리기 글자가 있으면 오류다(ADR-0199 결정 2)', () => {
  const dir = fixture({ 'w.js': "navigator.serviceWorker.register('/mockServiceWorker.js')", 'l.js': 'console.log("[MSW] Mocking enabled")', 'ok.js': 'fetch("/v1/home")', 'p.html': '<p>msw 글자만으로는 걸리지 않는다</p>' });
  try {
    const plan = planUpload(dir);
    assert.deepEqual(plan.errors.map((e) => e.split(':')[0]).sort(), ['l.js', 'w.js']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[ASVS v5.0.0-15.1.2] 숨김 소스 맵의 원본 경로에서 묶음에 든 패키지(pnpm 저장 경로·작업 공간 패키지)를 읽어 CycloneDX로 낸다', () => {
  const map = {
    version: 3,
    sources: [
      '../../../node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/cjs/react-dom.production.js',
      '../../../node_modules/.pnpm/@seed-design+css@3.1.0/node_modules/@seed-design/css/base.css',
      'D:/repo/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
      '../../../packages/telemetry/src/lite.ts',
      '../src/main.ts',
    ],
  };
  const dir = fixture({ 'assets/a.js.map': JSON.stringify(map) });
  try {
    const pkgs = bundledPackages(dir, repoRoot);
    assert.deepEqual(pkgs.map((p) => `${p.name}@${p.version}`), ['@peaket/telemetry@0.0.0', '@seed-design/css@3.1.0', 'react@19.3.1', 'react-dom@19.3.1']);
    const bom = cycloneDx({ app: 'console', packages: pkgs, external: ['https://cdn.portone.io'], upload: [] });
    assert.equal(bom.bomFormat, 'CycloneDX');
    assert.equal(bom.specVersion, '1.6');
    assert.equal(bom.components.find((c) => c.name === 'react-dom').purl, 'pkg:npm/react-dom@19.3.1');
    assert.equal(bom.components.find((c) => c.name === '@seed-design/css').purl, 'pkg:npm/%40seed-design/css@3.1.0');
    assert.equal(bom.components.find((c) => c.name === '@peaket/telemetry').purl, undefined);
    assert.deepEqual(bom.metadata.properties.find((p) => p.name === 'peaket:external-script'), { name: 'peaket:external-script', value: 'https://cdn.portone.io' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[ASVS v5.0.0-15.1.2] --package는 앱이 기대는 작업 공간 패키지와 그 실행 의존성을 더한다(CSS로만 실리는 @peaket/ds·@seed-design/css, 구간 1 끝 정리)', () => {
  const deps = workspaceDeps(join(repoRoot, 'apps/web/queue-room'), repoRoot);
  const names = deps.map((d) => d.name);
  assert.ok(names.includes('@peaket/ds'), names.join(', '));
  assert.ok(names.includes('@seed-design/css'), names.join(', '));
  assert.ok(!names.includes('@peaket/config'));
  assert.ok(!names.includes('vite'), '빌드 도구(앱의 devDependencies 가운데 작업 공간 밖)는 넣지 않는다');
  assert.match(deps.find((d) => d.name === '@seed-design/css').version, /^\d+\.\d+\.\d+/);
});

test('[ASVS v5.0.0-15.1.2] --package로 더한 것은 출처를 declared로, 소스 맵에서 읽은 것은 source-map으로 표시한다(묶음에 실제로 든 것과 가른다)', () => {
  const bom = cycloneDx({ app: 'queue-room', upload: [], packages: [{ name: 'react', version: '19.3.1' }, { name: 'chart.js', version: '4.6.0', declared: true }, { name: '@peaket/ds', version: '0.0.0', workspace: true, declared: true }] });
  const src = Object.fromEntries(bom.components.map((c) => [c.name, c.properties.find((p) => p.name === 'peaket:source').value]));
  assert.deepEqual(src, { react: 'source-map', 'chart.js': 'declared', '@peaket/ds': 'declared' });
  assert.equal(bom.components.find((c) => c.name === '@peaket/ds').purl, undefined);
});

// BAT-170 검증 뒤 시험(d02b8d19). 시험 담당(l2w7-BAT170-test)이 썼다. 정본 docs/frontend.md §5.18 '정적 업로드 허용 확장자'(허용 확장자 밖과
// 숨은 파일·폴더는 뺀다), 고지 파일 이름은 BUILD_ORDER HOT-390의 `THIRD-PARTY-NOTICES.txt`(ADR-0040 결정 7) 하나뿐이다.
test('[ASVS v5.0.0-13.4.7] V170-47 고지 파일 예외는 THIRD-PARTY-NOTICES.txt라는 이름 하나뿐이다(비슷한 이름의 .txt는 뺀다)', () => {
  const dir = fixture({
    'index.html': '<p>ok</p>',
    [NOTICE_FILE]: 'THIRD-PARTY NOTICES',
    'assets/NOTICES.txt': 'x',
    'x-THIRD-PARTY-NOTICES.txt': 'x',
    'THIRD-PARTY-NOTICES.txt.bak': 'x',
    // 대소문자만 다른 이름(Windows 파일 시스템은 같은 폴더에 두 이름을 함께 두지 못해 다른 폴더에 둔다)
    'assets/third-party-notices.txt': 'x',
    'assets/NOTICE.txt': 'x',
  });
  try {
    const plan = planUpload(dir);
    assert.deepEqual(plan.upload.map((f) => f.path).sort(), [NOTICE_FILE, 'index.html'].sort());
    assert.deepEqual(plan.excluded.map((f) => f.path).sort(), ['THIRD-PARTY-NOTICES.txt.bak', 'assets/NOTICE.txt', 'assets/NOTICES.txt', 'assets/third-party-notices.txt', 'x-THIRD-PARTY-NOTICES.txt'].sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[ASVS v5.0.0-13.4.1] V170-48 깊은 곳의 숨은 파일·폴더도 허용 확장자여도 뺀다', () => {
  const dir = fixture({
    'index.html': '<p>ok</p>',
    'assets/a.js': 'console.log(1)',
    'assets/.git/config.json': '{}',
    '_next/.cache/a.js': 'x',
    'assets/.secret.json': '{}',
    'a/b/.hidden/c.css': 'x',
  });
  try {
    const plan = planUpload(dir);
    assert.deepEqual(plan.upload.map((f) => f.path).sort(), ['assets/a.js', 'index.html']);
    const hidden = plan.excluded.filter((f) => /숨은/.test(f.reason)).map((f) => f.path).sort();
    assert.deepEqual(hidden, ['_next/.cache/a.js', 'a/b/.hidden/c.css', 'assets/.git/config.json', 'assets/.secret.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// BAT-170 검증 뒤 정한 것(계획 §13 V13-4, docs/security/asvs/frontend.md 13.4.1 소스 관리 메타데이터, docs/frontend.md §5.18):
// 경로의 어느 칸이든 점으로 시작하면(.git·.svn·.hg·.cache·.env 등) 허용 확장자여도 올리지 않는다. 시험 담당(l2w7-BAT170-test)이 썼다.
test('[ASVS v5.0.0-13.4.1] 경로의 어느 칸이든 점으로 시작하면 허용 확장자여도 올리지 않는다', () => {
  const hidden = ['assets/.git/config.json', '_next/.cache/a.js', 'assets/.secret.json', 'a/b/.svn/entries.js', 'x/.hg/store.json'];
  const dir = fixture({ 'index.html': '<p>ok</p>', 'assets/a.b.json': '{}', ...Object.fromEntries(hidden.map((p) => [p, '{}'])) });
  try {
    const plan = planUpload(dir);
    for (const p of hidden) {
      const ex = plan.excluded.find((f) => f.path === p);
      assert.ok(ex, `${p}가 빠지지 않았다`);
      assert.match(ex.reason, /숨은 파일·폴더/, p);
      assert.equal(plan.upload.some((f) => f.path === p), false, `${p}를 올렸다`);
    }
    // 대조군: 이름 가운데의 점은 숨은 파일이 아니다
    assert.deepEqual(plan.upload.map((f) => f.path).sort(), ['assets/a.b.json', 'index.html']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
