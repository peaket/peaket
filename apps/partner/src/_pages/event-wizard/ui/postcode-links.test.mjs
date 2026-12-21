// 공연 등록·등록 정보 고치기로 가는 링크는 문서를 새로 연다(ADR-0507 결정 5, 계획 WI-05·I-9). 보통 <a>면 새로 열고, next/link는 앱 안 이동이라 CSP가 바뀌지 않는다.
// next/link만 표시(data-soft)를 단 <a>로 바꿔 그린다. 서버 그리기로는 둘이 같은 <a>라 가를 수 없기 때문이다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('./render.test.resolve.mjs', import.meta.url);
const LINK = `import { createElement } from 'react';
export default ({ href, prefetch, replace, scroll, ...rest }) => createElement('a', { ...rest, href, 'data-soft': '' });`;
const linkUrl = new URL('./next-link.stub.mjs', import.meta.url).href;
register(
  `data:text/javascript,${encodeURIComponent(`
const url = ${JSON.stringify(linkUrl)};
export const resolve = (s, c, n) => (s === 'next/link' ? { url, shortCircuit: true, format: 'module' } : n(s, c));
export const load = (u, c, n) => (u === url ? { format: 'module', source: ${JSON.stringify(LINK)}, shortCircuit: true } : n(u, c));`)}`,
);
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { EventTabs } = await import('../../../widgets/event-context/EventTabs.tsx');
const { default: EventOverviewPage } = await import('../../event-overview/ui/EventOverviewPage.tsx');
const { default: PartnerHomePage } = await import('../../partner-home/ui/PartnerHomePage.tsx');
const { EventWizardPage } = await import('./EventWizardPage.tsx');
const { OVERVIEW_STATES } = await import('../../../shared/config/states/scr063.ts');
const { HOME_STATES } = await import('../../../shared/config/states/scr062.ts');
const { EDIT_WIZARD_STATES, NEW_WIZARD_STATES } = await import('../../../shared/config/states/scr021.ts');

const ID = 'evt-autumn-fest';
const TARGET = /^\/events\/(new|[^/]+\/edit)(\?|$)/;
/** 두 화면으로 가는 링크의 [주소, 앱 안 이동인가] */
const links = (html) => [...html.matchAll(/<a\b[^>]*>/g)].map(([t]) => [/ href="([^"]*)"/.exec(t)?.[1] ?? '', t.includes('data-soft')]).filter(([href]) => TARGET.test(href));
const page = async (Page, state, id = ID) => renderToStaticMarkup(await Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(state ? { state } : {}) }));
const soft = (html) => links(html).filter(([, s]) => s);

test('WI-05 ⑩ 공연 문맥 탭의 [등록 정보]는 문서를 새로 열고, 다른 탭은 앱 안 이동 그대로다', () => {
  const html = renderToStaticMarkup(createElement(EventTabs, { eventId: ID, current: 'overview' }));
  assert.deepEqual(links(html), [[`/events/${ID}/edit`, false]]);
  assert.match(html, /<a\b[^>]*href="\/events\/evt-autumn-fest\/seatmap"[^>]*data-soft/);
});

test('WI-05 ⑪ 공연 관리와 공연 개요에서 두 화면으로 가는 링크는 모두 문서를 새로 연다', async () => {
  let seen = 0;
  for (const [Page, states] of [
    [PartnerHomePage, HOME_STATES],
    [EventOverviewPage, OVERVIEW_STATES],
  ]) {
    for (const state of states) {
      const html = await page(Page, state);
      seen += links(html).length;
      assert.deepEqual(soft(html), [], state);
    }
  }
  assert.ok(seen > 0);
});

/** src 아래 화면 소스(시험 제외) */
const SRC = new URL('../../../', import.meta.url);
const tsx = readdirSync(SRC, { recursive: true })
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.tsx'))
  .map((name) => ({ name, code: readFileSync(new URL(name, SRC), 'utf8') }));

const using = (re) => tsx.filter(({ code }) => re.test(code)).map(({ name }) => name).sort();

test('WI-05 ⑫ 서버 값이 있어야 그리는 화면(판매 승인 등)도 두 화면으로 갈 때 next/link를 쓰지 않는다', () => {
  assert.ok(tsx.length > 0);
  assert.deepEqual(using(/<Link\b[^>]*\bhref=\{routes\.(eventNew\(\)|eventTab\([^)]*'edit'\))\}/), []);
});

test('WI-05 ⑬ 붙을 때 문서를 확인하는 곳은 실제 등록·고치기 화면 둘뿐이다(미리보기 보드는 다시 열지 않는다)', () => {
  assert.deepEqual(using(/\busePostcodeDocument\(\)/), ['_pages/event-wizard/ui/LiveEditProduction.tsx', '_pages/event-wizard/ui/live/LiveWizard.tsx']);
});

test('WI-05 ⑭ /preview가 여는 두 화면의 미리보기 보드는 상태마다 그려진다', () => {
  for (const [mode, states, o] of [
    ['new', NEW_WIZARD_STATES, { path: '/events/new' }],
    ['edit', EDIT_WIZARD_STATES, { path: `/events/${ID}/edit`, eventId: ID }],
  ]) {
    for (const state of states) {
      const html = renderToStaticMarkup(createElement(EventWizardPage, { mode, searchParams: { state }, ...o }));
      assert.ok(html.includes('<h1'), `${mode} ${state}`);
      assert.ok(html.includes(encodeURIComponent(states[1])) || html.includes(states[1]), `${mode} ${state}: 상태 전환기`);
    }
  }
});
