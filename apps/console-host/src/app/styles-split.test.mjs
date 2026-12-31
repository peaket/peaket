// 화면마다 나눈 모양 파일(FE-T36)의 차례 규칙: 화면 CSS는 공용 CSS보다 늦게 실린다.
// 한 클래스의 기본 규칙과 넓은 화면 규칙이 두 파일에 갈리면 늦게 실린 기본 규칙이 이겨 배치가 무너진다. 그래서 한 클래스는 한 파일에만 둔다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';

const SRC = new URL('../', import.meta.url);

/** 클래스 하나로만 된 선택자(.sr-desk)를 고르는 규칙의 클래스 이름 */
function ownClasses(file) {
  const css = readFileSync(new URL(file, SRC), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.matchAll(/([^{};]+)\{/g)].flatMap((m) => m[1].split(','));
  return new Set(selectors.map((s) => /^\.([\w-]+)$/.exec(s.trim())?.[1]).filter(Boolean));
}

test('FE-T36 한 클래스의 모양은 공용 파일이나 화면 파일 하나에만 있다', () => {
  const pages = globSync(['pages/*/*.css', 'widgets/*/*.css', 'shared/ui/*.css'], { cwd: SRC }).map((f) => f.replaceAll('\\', '/'));
  assert.ok(pages.length > 10, '화면 모양 파일을 찾지 못했다');
  const owners = new Map();
  for (const file of ['app/styles.css', ...pages]) for (const name of ownClasses(file)) owners.set(name, [...(owners.get(name) ?? []), file]);
  assert.deepEqual([...owners].filter(([, files]) => files.length > 1), []);
});
