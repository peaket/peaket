// 시험이 다른 서비스의 원본을 상대 경로로 가져오면, 그 원본이 쓰는 우리 패키지도 그 서비스의 의존에 있어야 한다.
// 없으면 바뀐 서비스만 도는 CI(turbo --affected)가 그 패키지를 빌드하지 않아 타입 검사가 '모듈을 찾지 못했다'로 끝난다(2026-12-26 ops-svc).
// 실행(저장소 뿌리): node --test tools/ci/source-imports.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const SERVICES = join(REPO, 'services');
const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g;

const tsFiles = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.parentPath.includes('node_modules')).map((e) => join(e.parentPath, e.name))
    : [];
const imports = new Map();
/** 파일이 가져오는 것: 상대 경로는 실제 .ts 파일로, 우리 패키지는 이름으로 */
function importsOf(file) {
  if (!imports.has(file)) {
    const out = { files: [], packages: [] };
    for (const [, , spec] of readFileSync(file, 'utf8').matchAll(SPEC)) {
      if (spec.startsWith('@peaket/')) out.packages.push(spec.split('/').slice(0, 2).join('/'));
      else if (spec.startsWith('.')) {
        const path = resolve(dirname(file), spec).replace(/\.js$/, '.ts');
        if (path.endsWith('.ts') && existsSync(path)) out.files.push(path);
      }
    }
    imports.set(file, out);
  }
  return imports.get(file);
}
/** 시작 파일에서 상대 경로를 따라 닿는 모든 파일이 쓰는 우리 패키지 */
function packagesFrom(starts) {
  const seen = new Set(starts);
  const packages = new Set();
  for (const file of seen) {
    const next = importsOf(file);
    for (const p of next.packages) packages.add(p);
    for (const f of next.files) seen.add(f);
  }
  return { packages, seen };
}

test('BAS-010 서비스가 상대 경로로 닿는 다른 서비스 원본의 우리 패키지는 모두 그 서비스의 의존에 있다', () => {
  const missing = [];
  let crossing = 0;
  for (const name of readdirSync(SERVICES)) {
    const manifest = join(SERVICES, name, 'package.json');
    if (!existsSync(manifest)) continue;
    const own = JSON.parse(readFileSync(manifest, 'utf8'));
    const declared = new Set([own.name, ...Object.keys({ ...own.dependencies, ...own.devDependencies })]);
    const { packages, seen } = packagesFrom(['src', 'test', 'test-int', 'test-sim'].flatMap((d) => tsFiles(join(SERVICES, name, d))));
    if ([...seen].some((f) => !f.startsWith(join(SERVICES, name) + (process.platform === 'win32' ? '\\' : '/')))) crossing += 1;
    for (const p of packages) if (!declared.has(p)) missing.push(`${name}: ${p}`);
  }
  // 따라가기가 고장 나 아무것도 보지 않으면 통과로 세지 않는다
  assert.ok(crossing >= 4, `다른 폴더의 원본에 닿은 서비스가 ${crossing}개뿐이다`);
  assert.deepEqual(missing, [], '빠진 것을 그 서비스의 devDependencies에 workspace:*로 더한다');
});
