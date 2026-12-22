// 시안(?state=)의 글과 누를 것이 그대로인가(d5 §6.1, ADR-0508 결정 5, SCR-020). 계획 FEAT-partner-account-security-2026-12-23 AS-18.
// preview-auth.fixture.json은 이 기능을 시작하기 전(develop 1f1abebdb)의 시안에서 뽑은 글과 누를 것의 이름이다. 시안을 일부러 바꿀 때만 고친다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { flat, isHidden, nameOf, open, serverOf, shownTextOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';

const PAGES = {
  '/login': '_pages/partner-auth/ui/LoginPage.tsx',
  '/unlock': '_pages/partner-auth/ui/UnlockPage.tsx',
  '/settings/account': '_pages/partner-settings/ui/AccountPage.tsx',
  '/settings/team': '_pages/partner-settings/ui/TeamPage.tsx',
};
const expected = JSON.parse(readFileSync(new URL('./preview-auth.fixture.json', import.meta.url), 'utf8'));

/** 상태 고르기 판(개발용)은 시안이 아니라 뺀다 */
const SWITCHER = 'aside[aria-label="퍼블리싱 상태 고르기"]';
const squash = (text) => text.replace(/\s+/g, ' ').trim();
/** 보이는 글과, 누르거나 적는 것마다의 '태그 이름 → 가는 곳(꺼짐·오류)' */
function outline(main) {
  const switcher = main.querySelector(SWITCHER);
  const control = (n) =>
    [n.tag, n.tag === 'input' ? `#${n.id}=${n.value}` : nameOf(n), n.getAttribute('href') && `→ ${decodeURIComponent(n.getAttribute('href'))}`, (n.props.disabled || n.getAttribute('aria-disabled') === 'true') && '(꺼짐)', n.getAttribute('aria-invalid') === 'true' && '(오류)'].filter(Boolean).join(' ');
  return {
    text: squash(shownTextOf(main).replace(switcher ? shownTextOf(switcher) : '', '')),
    controls: flat(main).filter((n) => ['a', 'button', 'input'].includes(n.tag) && !isHidden(n) && n.closest(SWITCHER) === null).map(control),
  };
}

for (const [i, [path, state, role]] of Object.keys(expected).map((k) => k.split('|')).entries()) {
  test(`AS-18 ⑥-${i + 1} 시안 ${path}의 '${state}'${role ? `(${role})` : ''}은 그대로이고, 눌러도 서버를 부르거나 외부 스크립트를 싣지 않는다`, async (t) => {
    const search = `?${new URLSearchParams({ state, ...(role ? { role } : {}) })}`;
    const s = path.startsWith('/settings')
      ? await openConsole(t, { server: consoleServer(), pathname: path, search, module: PAGES[path] })
      : await open(t, { pathname: path, search, server: serverOf({}), screen: async (load) => (await load(PAGES[path])).default({ params: Promise.resolve({}), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(search))) }) });
    const now = outline(s.all((n) => n.tag === 'main')[0]);
    assert.deepEqual(now, expected[`${path}|${state}|${role}`]);
    for (const b of s.shown((n) => n.tag === 'button' && n.closest('main') !== null && n.closest(SWITCHER) === null)) if (b.isConnected) await s.click(b);
    assert.deepEqual([s.server.calls, s.scripts, s.moves], [[], [], []]);
  });
}
