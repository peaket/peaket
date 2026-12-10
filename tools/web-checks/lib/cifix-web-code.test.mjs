// CIFIX-web-code-2026-12-06: 웹 검사 설정이 되돌아가지 않게 막는 가드 시험(docs/review/plans/CIFIX-web-code-2026-12-06.md §3).
// 기준 트리에서는 serviceWorkers·test:console-commands가 없어 2건 실패한다. 실행: cd tools/web-checks && pnpm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** 시험 파일 기준 상대 경로를 UTF-8 글자로 읽는다 */
function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('CIFIX-WEB-01 scanner-enroll 설정은 서비스 워커를 막는다', () => {
  const config = read('../playwright.scanner-enroll.config.mjs');
  // 최상위 use 객체를 다음 최상위 키(projects) 앞까지로 자른다. 중괄호 세지 않기: baseURL 템플릿 안의 `}`에 걸리지 않게.
  const use = config.match(/\n {2}use:\s*([\s\S]*?)\n {2}projects:/);
  assert.ok(use, 'scanner-enroll 설정에서 최상위 use 객체를 찾지 못했다');
  assert.match(use[1], /serviceWorkers\s*:\s*'block'/, "use 객체에 serviceWorkers: 'block'이 없다");
});

test('CIFIX-WEB-02 visual 잡의 기본 test는 console-commands를 돌리지 않는다', () => {
  const { scripts } = JSON.parse(read('../package.json'));
  assert.equal(typeof scripts.test, 'string', 'scripts.test가 없다');
  assert.ok(!scripts.test.includes('console-commands/*.test.mjs'), `scripts.test가 console-commands/*.test.mjs를 아직 돌린다: ${scripts.test}`);
  assert.equal(typeof scripts['test:console-commands'], 'string', "scripts['test:console-commands']가 없다");
  assert.ok(
    scripts['test:console-commands'].includes('console-commands/*.test.mjs'),
    "scripts['test:console-commands']가 console-commands/*.test.mjs를 돌리지 않는다",
  );
});
