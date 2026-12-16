// 결제 화면(SCR-011 ④)의 정렬 방식 안내(POL-004 세 번째 고지 자리, 소유자 결정 2026-12-16, 계획 OWNER-decisions-2026-12-16 설계 2).
// 앱에 TSX 렌더 시험 틀이 없어 checkout-seller-notice.test.mjs처럼 원본 글로 본다. 글 자체는 shared/config/sort-notice.test.mjs가 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const CHECKOUT = new URL('../', import.meta.url);
/** 주석을 뺀 원본. 주석에 적힌 글로 통과하지 않게 한다 */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

test('FR-003 SORT-HYBRID ④ 결제 화면은 하이브리드의 두 걸음까지 그린다', async () => {
  const view = await import('./view.ts');
  assert.equal('SORT_NOTICE' in view, false, 'view.ts에 안내 글 사본이 있다');

  const form = code(readFileSync(new URL('ui/CheckoutForm.tsx', CHECKOUT), 'utf8'));
  assert.match(form, /import \{[^}]*\bSORT_NOTICE\b[^}]*\} from '@\/shared\/config\/sort-notice'/);
  assert.match(form, /const sort = SORT_NOTICE\[data\.sortMode\]/);

  // 안내 상자 하나(제목부터 다음 안내 상자 앞까지) 안에서 제목 → 소개 → 걸음(때, 설명) 차례로 그린다
  const start = form.indexOf('{sort.title}');
  assert.ok(start > 0, '안내 상자에 sort.title이 없다');
  const end = form.indexOf('className="banner ', start);
  assert.ok(end > start, '정렬 방식 안내 상자의 끝을 찾지 못했다');
  const box = form.slice(start, end);
  const bodyAt = box.indexOf('{sort.body}');
  assert.ok(bodyAt > 0, '안내 상자에 sort.body가 없다');
  const steps = /\bsort\.steps\??\.map\(\s*\(?(\w+)\)?\s*=>/.exec(box);
  assert.ok(steps, '안내 상자가 sort.steps를 그리지 않는다');
  assert.ok(steps.index > bodyAt, '걸음은 소개 글 뒤에 온다');
  const item = box.slice(steps.index);
  const whenAt = item.search(new RegExp(`>\\s*\\{${steps[1]}\\.when\\}\\s*<`));
  const textAt = item.search(new RegExp(`>\\s*\\{${steps[1]}\\.text\\}\\s*<`));
  assert.ok(whenAt > 0, '걸음의 때(오픈 전·오픈 후)를 그리지 않는다');
  assert.ok(textAt > whenAt, '걸음의 설명을 때 뒤에 그리지 않는다');

  const files = readdirSync(CHECKOUT, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.tsx?$/.test(f.name));
  assert.ok(['view.ts', 'CheckoutForm.tsx'].every((n) => files.some((f) => f.name === n)), '결제 폴더의 원본을 찾지 못했다');
  // 앞은 옛 글에만, 뒤는 옛 글과 새 글(계획 OWNER-sort-notice-2026-12-16 '글(정본)')에 다 있는 말이다. 결제 폴더에는 어느 쪽 사본도 두지 않는다
  const copied = files
    .filter((f) => /오픈 시각에 무작위로 순번을 받습니다|일찍 들어와도 유리하지 않습니다/.test(readFileSync(`${f.parentPath}/${f.name}`, 'utf8')))
    .map((f) => f.name);
  assert.deepEqual(copied, [], '결제 폴더에 안내 글 사본이 있다');
});
