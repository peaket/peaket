// 공연 화면 여섯의 시안(?state=)이 그대로인가(ADR-0170·0520, d5 §6). 계획 FEAT-partner-event-truth-2026-12-23 ET-19.
// preview-event-screens.fixture.json은 이 기능을 시작하기 전(f61e7ed9d)의 시안에서 뽑은 보이는 글과 누를 것이다. 시안을 일부러 바꿀 때만 고친다.
// 도움말 풍선(role="tooltip")의 글은 뺀다: 닫힌 풍선을 그리지 않는 것도 맞는 고침이다(ET-21).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isHidden, isOff, nameOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';

const EVENT = 'evt-lumen-2026';
const SCREENS = [
  ['home', '/events', '_pages/partner-home/ui/PartnerHomePage.tsx', 'scr062', 'HOME_STATES'],
  ['overview', `/events/${EVENT}`, '_pages/event-overview/ui/EventOverviewPage.tsx', 'scr063', 'OVERVIEW_STATES'],
  ['policy', `/events/${EVENT}/policy`, '_pages/sale-policy/ui/SalePolicyPage.tsx', 'scr024', 'POLICY_STATES'],
  ['seatmap', `/events/${EVENT}/seatmap`, '_pages/seatmap-editor/ui/SeatmapEditorPage.tsx', 'scr022', 'SEATMAP_STATES'],
  ['live', `/events/${EVENT}/live`, '_pages/sales-live/ui/SalesLivePage.tsx', 'scr026', 'LIVE_STATES'],
  ['cancellation', `/events/${EVENT}/cancellation`, '_pages/cancellation-request/ui/CancellationRequestPage.tsx', 'scr044', 'CANCELLATION_STATES'],
];
/** 화면마다 lines는 서로 다른 줄의 목록이고 states는 상태마다 그 줄들의 번호다(같은 줄이 상태마다 되풀이돼 한 번만 적는다) */
const fixture = JSON.parse(readFileSync(new URL('./preview-event-screens.fixture.json', import.meta.url), 'utf8'));
const expectedOf = (name, state) => fixture[name].states[state].map((i) => fixture[name].lines[i]);

const CONTROLS = ['a', 'button', 'input', 'select', 'textarea'];
/** 옆 칸의 숫자와 붙지 않게 띄우는 것(그림의 글과 표의 칸) */
const CELLS = ['text', 'td', 'th', 'dt', 'dd', 'li'];
/** 시안이 아닌 것: 상태 고르기 판(개발용)과 도움말 풍선 */
const apart = (n) => n.getAttribute('role') === 'tooltip' || (n.tag === 'aside' && n.getAttribute('aria-label') === '퍼블리싱 상태 고르기');
/** 보이는 글을 화면의 차례대로 적은 줄들. 누를 것은 '[태그 이름 → 가는 곳(꺼짐)]' 한 줄이고, 그 사이의 글은 한 줄로 잇는다 */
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
  return lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

for (const [i, [name, pathname, module, file, list]] of SCREENS.entries()) {
  test(`ET-19 ⑧-${i + 1} 시안 ${name}의 모든 상태가 글과 누를 것까지 그대로이고 서버를 부르지 않는다`, async (t) => {
    const states = (await import(`../../shared/config/states/${file}.ts`))[list];
    assert.deepEqual(Object.keys(fixture[name].states), [...states]);
    for (const state of states) {
      await t.test(state, async (t2) => {
        const s = await openConsole(t2, { server: consoleServer(), pathname, search: `?${new URLSearchParams({ state })}`, params: { id: EVENT }, module });
        assert.deepEqual(outline(s.all((n) => n.tag === 'main')[0]), expectedOf(name, state));
        assert.deepEqual(s.server.calls, []);
      });
    }
  });
}
