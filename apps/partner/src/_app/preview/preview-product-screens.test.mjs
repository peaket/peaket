// 상품 화면의 시안(?state=)이 그대로인가(ADR-0170, d5 §6.6). 계획 FEAT-partner-merch-screens-2026-12-23 MS-18.
// preview-product-screens.fixture.json은 이 기능을 시작하기 전(efb1cd2a0)의 시안에서 뽑은 보이는 글과 누를 것이다. 시안을 일부러 바꿀 때만 고친다.
// 뽑는 법은 preview-event-screens.test.mjs와 같다(그 시험은 고정돼 있어 함수를 옮기지 않고 같은 꼴로 둔다).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isHidden, isOff, nameOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';
import { PRODUCT_STATES } from '../../shared/config/states/scr023.ts';

const ROLES = ['admin', 'member'];
/** lines는 서로 다른 줄의 목록이고 states는 상태마다 그 줄들의 번호다 */
const fixture = JSON.parse(readFileSync(new URL('./preview-product-screens.fixture.json', import.meta.url), 'utf8'));

const CONTROLS = ['a', 'button', 'input', 'select', 'textarea'];
const CELLS = ['text', 'td', 'th', 'dt', 'dd', 'li'];
const apart = (n) => n.getAttribute('role') === 'tooltip' || (n.tag === 'aside' && n.getAttribute('aria-label') === '퍼블리싱 상태 고르기');
/** 시안의 송장·주문 번호(12자리 이상)는 넷씩 끊어 적는다. 문서 점검이 12자리 숫자를 계정 번호로 읽는다 */
const inFours = (digits) => digits.match(/.{1,4}/g).join('-');
/** 보이는 글을 화면의 차례대로 적은 줄들. 누를 것은 '[태그 이름 → 가는 곳(꺼짐)]' 한 줄이다 */
function outline(main) {
  const lines = [''];
  const walk = (n) => {
    if (typeof n === 'string') return void (lines[lines.length - 1] += n);
    if (isHidden(n) || apart(n)) return;
    if (!CONTROLS.includes(n.tag)) {
      n.children.forEach(walk);
      if (CELLS.includes(n.tag)) lines[lines.length - 1] += ' ';
      return;
    }
    const href = n.getAttribute('href');
    const value = ['a', 'button'].includes(n.tag) ? nameOf(n) : `${n.id}=${n.props.checked ?? n.value}`;
    lines.push(`[${n.tag} ${value}${href ? ` → ${decodeURIComponent(href)}` : ''}${isOff(n) ? ' (꺼짐)' : ''}]`, '');
  };
  walk(main);
  return lines.map((l) => l.replace(/\s+/g, ' ').replace(/\d{12,}/g, inFours).trim()).filter(Boolean);
}

for (const [i, role] of ROLES.entries()) {
  test(`MS-18 ⑤-${i + 1} 상품 시안의 모든 상태가 ${role === 'admin' ? '관리자' : '실무자'} 보기에서 글과 누를 것까지 그대로이고 서버를 부르지 않는다`, async (t) => {
    assert.deepEqual(Object.keys(fixture.states[role]), [...PRODUCT_STATES]);
    for (const state of PRODUCT_STATES) {
      await t.test(state, async (t2) => {
        const search = `?${new URLSearchParams({ state, ...(role === 'member' ? { role } : {}) })}`;
        const s = await openConsole(t2, { server: consoleServer(), pathname: '/products', search, module: '_pages/product-builder/ui/routes.tsx', pick: (m) => m.ProductsPage });
        assert.deepEqual(outline(s.all((n) => n.tag === 'main')[0]), fixture.states[role][state].map((at) => fixture.lines[at]));
        assert.deepEqual(s.server.calls, []);
      });
    }
  });
}
