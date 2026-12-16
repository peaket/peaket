// G-4-T4 정적 가드: 온세일 미루기 판정 함수와 상수의 정의가 `packages/onsale-window/src` 한 곳에만 있는지 본다
// (F-07-16 남긴 몫 G-4, ADR-0442 결정 1·2·4, AC-G4-01, docs/architecture.md §8.6).
// - 패키지 밖(services/*/src, packages/*/src)에 같은 함수·상수를 다시 정의하면 빨강이다.
// - purchase·core의 도메인 파일은 `@peaket/onsale-window`에서 재수출만 해야 한다.
// - ops-svc `commands/domain/onsale-window.ts`의 `inOnsaleWindow`·`ONSALE_WINDOW_*`는 회차 하나의 오픈 시각만 보는
//   명령 12 검증 규칙이라 대상이 아니다(ADR-0442 맥락). 그 파일만 건너뛴다.
// 실행: node --test tools/ci/onsale-window-shared.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');

const PACKAGE_SRC = 'packages/onsale-window/src/index.ts';
const OPS_DIFFERENT_RULE = 'services/ops-svc/src/modules/commands/domain/onsale-window.ts';
const PURCHASE_DOMAIN = 'services/purchase-svc/src/modules/refund/domain/onsale-deferral.ts';
const CORE_DOMAIN = 'services/core-svc/src/modules/kopis/domain/onsale-deferral.ts';

// 패키지가 정의해야 하는 공개 이름(ADR-0442 결정 2)
const PACKAGE_DEFINITIONS = [
  'onsaleWindowAt',
  'onsaleDeferralOf',
  'ONSALE_WINDOW_BEFORE_MS',
  'ONSALE_WINDOW_AFTER_MS',
  'ONSALE_DEFERRAL_MAX_MS',
];
// 패키지 밖에서 정의하면 안 되는 이름. core는 `KOPIS_*`·`kopis*` 별칭으로 받는다(ADR-0442 결정 3)
const OUTSIDE_DEFINITIONS = [
  ...PACKAGE_DEFINITIONS,
  'kopisOnsaleWindowAt',
  'kopisDeferralOf',
  'KOPIS_ONSALE_BEFORE_MS',
  'KOPIS_ONSALE_AFTER_MS',
  'KOPIS_DEFERRAL_MAX_MS',
];

/** 이름이 name인 함수·상수 정의 문장. 호출·import·재수출은 정의가 아니므로 세지 않는다 */
const definitionPattern = (name) =>
  new RegExp(`^[ \\t]*(?:export[ \\t]+)?(?:async[ \\t]+)?(?:function|const)[ \\t]+${name}\\b`, 'm');

/** git 추적 여부와 무관하게 실제 `services`·`packages`의 src TypeScript를 읽는다(node_modules·dist는 건너뛴다) */
function sourceFiles(root) {
  const out = [];
  const visit = (rel) => {
    const absolute = join(repoRoot, rel);
    if (!existsSync(absolute)) return;
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.turbo') continue;
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) visit(path);
      else if (path.includes('/src/') && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(path);
    }
  };
  visit(root);
  return out;
}

const files = [...sourceFiles('services'), ...sourceFiles('packages')];

/** 도메인 파일이 공용 패키지에서만 재수출하고 자기 정의를 두지 않는지 본다(정의가 둘이면 판정이 갈린다) */
function assertReexportsOnly(file) {
  const absolute = join(repoRoot, file);
  assert.ok(existsSync(absolute), `${file}가 없다`);
  const source = readFileSync(absolute, 'utf8');
  assert.match(source, /from[ \t]+['"]@peaket\/onsale-window['"]/, `${file}가 @peaket/onsale-window에서 재수출하지 않는다`);
  const local = OUTSIDE_DEFINITIONS.filter((name) => definitionPattern(name).test(source));
  assert.deepEqual(local, [], `${file}가 자기 정의를 둔다: ${local.join(', ')}`);
}

test('G-4-T4 공용 패키지가 미루기 판정 함수와 상수를 정의한다', () => {
  const absolute = join(repoRoot, PACKAGE_SRC);
  assert.ok(existsSync(absolute), `${PACKAGE_SRC}가 없다: 규칙의 정의가 공용 패키지에 있어야 한다`);
  const source = readFileSync(absolute, 'utf8');
  const missing = PACKAGE_DEFINITIONS.filter((name) => !definitionPattern(name).test(source));
  assert.deepEqual(missing, [], `패키지가 정의하지 않는 이름: ${missing.join(', ')}`);
});

test('G-4-T4 판정 함수·상수 정의가 패키지 밖에 없다(ops-svc의 다른 규칙은 제외)', () => {
  const offenders = [];
  for (const file of files) {
    if (file === PACKAGE_SRC || file === OPS_DIFFERENT_RULE) continue;
    const source = readFileSync(join(repoRoot, file), 'utf8');
    for (const name of OUTSIDE_DEFINITIONS) {
      if (definitionPattern(name).test(source)) offenders.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(offenders, [], `패키지 밖에 규칙 정의가 남아 있다:\n${offenders.join('\n')}`);
});

test('G-4-T4 purchase-svc 도메인 파일은 공용 패키지 재수출만 한다', () => {
  assertReexportsOnly(PURCHASE_DOMAIN);
});

test('G-4-T4 core-svc 도메인 파일은 공용 패키지 별칭 재수출만 한다', () => {
  assertReexportsOnly(CORE_DOMAIN);
});
