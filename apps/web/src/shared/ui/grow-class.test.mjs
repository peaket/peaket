// 디자인 키트의 .grow는 'flex: 1 1 0; min-width: 0'이다(packages/ds/src/styles/kit.css). 넓은 화면에서 grow-0만 붙이면
// 늘어나기만 꺼지고 기본 폭 0은 남아, 버튼이 안쪽 여백만큼(42px)으로 찌그러진다. 넓은 화면에서는 flex-none으로 끈다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../', import.meta.url));

/** 클래스 글 하나에서 폭 0이 남는가: grow와 md:grow-0이 함께 있고 같은 폭의 flex-none이 없다 */
function collapses(classText) {
  const classes = classText.split(/\s+/);
  if (!classes.includes('grow')) return false;
  return classes.some((c) => /^(sm|md|lg|xl):grow-0$/.test(c) && !classes.includes(c.replace('grow-0', 'flex-none')));
}

test('SCR-011 넓은 화면에서 grow를 grow-0으로만 끄지 않는다(태블릿에서 결제 버튼이 42px로 찌그러짐)', () => {
  assert.equal(collapses('btn grow md:grow-0'), true);
  assert.equal(collapses('btn grow md:flex-none'), false);
  const files = readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.tsx'));
  assert.ok(files.length > 100, `화면 파일을 찾았다(${files.length}개)`);
  // 따옴표마다 따로 훑는다: 백틱 글 안의 '…' 클래스도 놓치지 않는다
  const QUOTED = [/'([^'\n]*)'/g, /"([^"\n]*)"/g, /`([^`]*)`/g];
  const found = files.flatMap((f) => {
    const source = readFileSync(join(SRC, f), 'utf8');
    return QUOTED.flatMap((quoted) => [...source.matchAll(quoted)].filter((m) => collapses(m[1])).map((m) => `${f}: ${m[1]}`));
  });
  assert.deepEqual(found, []);
});
