// SCR-029 실제 값 화면(ctx.live)에 보드 견본이 남지 않았는지. 세 배치 × 서버가 정할 수 있는 모든 단계를 서버 그리기로 그려,
// 보드에만 있는 공연·숫자·시각이 하나라도 보이면 실패한다. 같은 상태의 보드(?state=)에는 견본이 있어야 한다(시험이 빈 화면을 보지 않게).
import { register } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from './live/live.test.html.mjs';

register('./board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';
globalThis.__CONSOLE_GRAFANA_URL__ = '';
globalThis.__CONSOLE_SENTRY_URL__ = '';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('./board.test.app.mjs');
const D = await import('./board-d.tsx');
const T = await import('./board-t.tsx');
const M = await import('./board-m.tsx');
const { valsD } = await import('./vals-d.ts');
const { valsT } = await import('./vals-t.ts');
const { valsM } = await import('./vals-m.ts');
const { TAB_STATE } = await import('../states.ts');
const { hostStore, hostActions, INITIAL_HOST } = await import('../../../shared/model/live-host.ts');

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const LAYOUTS = [
  ['데스크톱', D.MainD, valsD],
  ['태블릿', T.MainT, valsT],
  ['휴대폰', M.MainM, valsM],
];
const STATES = [...new Set([...Object.values(TAB_STATE), '대상 없음', '자동 조치 걸림'])];
/** 보드에만 있는 것: 지어낸 공연·결제사 줄·시각·판정 숫자·없는 도구 주소 */
const SAMPLE = [/LUMEN/, /피켓 아레나/, /2,400석/, /대체 포트원/, /\d{2}:\d{2}:\d{2} KST/, /3\.2×/, /6분 38초/, /61\.7%/, /20\.8%/, /노드 2대/, /No-Go/, /4건 · 다음 업무일/, /10\/(14|15|16|25)/];

const html = (Main, vals, state, live, eventId = E) =>
  renderToString(
    createElement(MemoryRouter, { initialEntries: ['/dashboard'] }, createElement(Main, { v: vals(state), ctx: { live, eventId, role: 'commander', nowTab: null, slot: 'normal', recentReleased: false, tabHref: (t) => `/dashboard?tab=${t}` } })),
  );

test('SCR-029 실제 값 화면은 세 배치·모든 단계에서 견본 공연·숫자·시각을 그리지 않는다', () => {
  hostStore.setState(INITIAL_HOST);
  for (const [name, Main, vals] of LAYOUTS) {
    for (const state of STATES) {
      const h = html(Main, vals, state, true);
      const text = textOf(h);
      for (const re of SAMPLE) assert.doesNotMatch(text, re, `${name} '${state}' 실제 화면에 견본 ${re}가 있다`);
      assert.doesNotMatch(h, /href="https:\/\/(grafana|runbook|sentry)\.ops\.peaket\.example/, `${name} '${state}'에 견본 도구 주소가 있다`);
      assert.ok(text.includes(E.slice(-8)), `${name} '${state}' 머리에 고른 회차가 없다`);
      assert.equal(text.includes(E), false, `${name} '${state}'에 회차 ID가 통째로 보인다`);
      if (state !== '대상 없음') assert.match(textOf(html(Main, vals, state, false)), /LUMEN/, `${name} '${state}' 보드에 견본이 없다(시험이 빈 화면을 보고 있다)`);
    }
  }
});

test('SCR-029 실패 카드는 보드(sample)에서만 견본 시각·주소를 그리고, 부르는 쪽이 아무것도 넘기지 않으면 그리지 않는다', async () => {
  const { FailCard } = await import('./WidgetSlot.tsx');
  const card = (props) => renderToString(createElement(FailCard, { title: '구역별 잔여석', ...props }));
  assert.doesNotMatch(card({}), /KST|peaket\.example|다시 시도/);
  assert.match(card({ onRetry: () => undefined }), /다시 시도/);
  assert.doesNotMatch(card({ onRetry: () => undefined }), /KST|peaket\.example/);
  assert.match(card({ sample: true }), /20:03:52 KST/);
});

test("SCR-029 '지금' 배지는 고른 탭이 아니라 서버가 정한 단계의 탭에만 붙는다", () => {
  const at = (nowTab) => {
    const h = renderToString(createElement(MemoryRouter, null, createElement(D.MainD, { v: valsD(TAB_STATE.t0), ctx: { live: true, eventId: E, nowTab, slot: 'normal', recentReleased: false, tabHref: (t) => `?tab=${t}` } })));
    return [...h.matchAll(/id="tab-([a-z0-9]+)"[^>]*>([\s\S]*?)<\/a>/g)].filter((m) => m[2].includes('지금')).map((m) => m[1]);
  };
  assert.deepEqual(at(null), []);
  assert.deepEqual(at('live'), ['live']);
  assert.deepEqual(at('entry'), ['entry']);
});

test("SCR-029 경보 목록을 받지 못했으면 '울리는 경보 없음'이 아니라 받지 못했다고 하고, 받은 뒤 0건이면 없다고 한다", () => {
  hostStore.setState(INITIAL_HOST);
  const before = textOf(html(D.MainD, valsD, TAB_STATE.t0, true));
  assert.equal(before.includes('울리는 경보 없음'), false);
  assert.ok(before.includes('경보 목록을 받지 못했습니다'));
  hostActions.replaceAlerts([]);
  assert.equal(hostStore.getState().alertsKnown, true);
  // 서버 그리기는 저장소의 처음 값을 읽는다. 처음 값에 넣고 되돌린다
  const first = hostStore.getInitialState();
  first.alertsKnown = true;
  const after = textOf(html(D.MainD, valsD, TAB_STATE.t0, true));
  first.alertsKnown = false;
  assert.ok(after.includes('울리는 경보 없음'));
  assert.equal(after.includes('경보 목록을 받지 못했습니다'), false);
});

test('SCR-029 회차를 고르지 않았으면 그렇게 말하고 고를 곳을 잇는다', () => {
  for (const [name, Main, vals] of LAYOUTS) {
    const h = html(Main, vals, TAB_STATE.t0, true, null);
    assert.ok(textOf(h).includes('회차를 고르지 않았습니다'), name);
    assert.ok(textOf(h).includes('회차 고르기'), name);
  }
});

test('실제 화면 파일은 견본(entities 목업 사람·회차, fixtures, 위 상태 바 덮어쓰기)을 가져오지 않는다', () => {
  const pages = new URL('../../', import.meta.url);
  const live = readdirSync(pages, { recursive: true }).map(String).map((p) => p.replaceAll('\\', '/')).filter((p) => /(\/Connected[A-Za-z]*\.tsx|\/connected\/[^/]+\.tsx|\/ui\/live\/[^/]+\.tsx)$/.test(p));
  assert.ok(live.length > 25, `실제 화면 파일을 찾지 못했다(${live.length}개)`);
  for (const p of live) {
    const src = readFileSync(new URL(p, pages), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    assert.doesNotMatch(src, /usePreviewHost|BOARD_PEOPLE|\bOPERATORS\b|CURRENT_RUN|\bBOARD_ME\b|fixtures'/, p);
    assert.doesNotMatch(src, />\s*운영 환경\s*</, `${p}: 환경 배지는 빌드 값(envLabelOf)으로 적는다`);
  }
});
