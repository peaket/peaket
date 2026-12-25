// SCR-029 대시보드 위젯 아홉의 실제 값 연결 시험(F-03-1·F-03-3, UI-CONNECT 묶음 3 #16).
// ① 위젯 키 매핑과 실제 값 상태(서버 WIDGET_KEYS와 화면 표가 어긋나지 않는다)
// ② 서버 키가 없는 위젯의 '원천 없음' 카드(고정 숫자를 그리지 않는다)
// ③ ?state= 미리보기는 기존 보드 고정 자료 그대로
// ④ 원격 노출 목록(remote.ts)과 Module Federation 설정·무결성 적재기
// ⑤ 데스크톱·태블릿·휴대폰 세 배치 모두 실제 값 화면에서 고정 숫자를 그리지 않는다.
// 정본: ADR-0360 결정 9, ADR-0371 결정 8, docs/frontend.md §4.4.5·§4.5·§5.7, docs/review/plans/F-03-1.md '팀 위젯 범위'.
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';
globalThis.__CONSOLE_GRAFANA_URL__ = 'https://grafana.ops.test/d/onsale-f033';
globalThis.__CONSOLE_SENTRY_URL__ = 'https://sentry.ops.test/organizations/peaket/issues/';
globalThis.__CONSOLE_LINK_HOSTS__ = 'grafana.ops.test,sentry.ops.test,runbook.ops.test';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('../board.test.app.mjs');
const { MainD, valsD } = await import('../board-d.tsx');
const { MainT, valsT } = await import('../board-t.tsx');
const { MainM, valsM } = await import('../board-m.tsx');
const { SourceUnavailableCard, FreshnessBadge } = await import('./frame.tsx');
const {
  DASHBOARD_TEAM_WIDGETS,
  DASHBOARD_WIDGET_KEYS,
  NO_SOURCE_TEAM_WIDGETS,
  SOURCED_TEAM_WIDGETS,
  freshnessOf,
  liveValueStateOf,
  teamWidgetOf,
} = await import('../../model/live-widgets.ts');
const { REMOTE_NAMES } = await import('../../../../shared/lib/remotes/remote-loader.ts');

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const AT = '2026-11-23T11:15:00.000Z';
const root = new URL('../../../../../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const BOARDS = [
  ['데스크톱', MainD, valsD],
  ['태블릿', MainT, valsT],
  ['휴대폰', MainM, valsM],
];
const renderBoard = (Main, vals, state, live) =>
  renderToString(
    createElement(
      MemoryRouter,
      { initialEntries: [`/dashboard?event=${E}`] },
      createElement(Main, { v: vals(state), ctx: { live, slot: 'normal', recentReleased: false, eventId: E, tabHref: (t) => `/dashboard?tab=${t}` } }),
    ),
  );

// ---------- ① 위젯 키 매핑 ----------
test('SCR-029 ① 대시보드 위젯 아홉의 표가 서버 WIDGET_KEYS·원격 위젯 이름과 같고, 서버 키가 있는 둘만 실제 값이다', () => {
  const src = read('services/ops-svc/src/modules/live/domain/widgets.ts');
  const block = src.match(/export const WIDGET_KEYS = \[([\s\S]*?)\] as const;/);
  assert.ok(block, '서버 WIDGET_KEYS를 찾지 못했다');
  const serverKeys = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...DASHBOARD_WIDGET_KEYS].sort(), [...serverKeys].sort(), '화면 표의 위젯 키가 서버 WIDGET_KEYS와 다르다(값을 옮겨 적지 말고 서버와 함께 고친다)');

  // 원격 위젯 이름 아홉(각 패키지 index.ts의 QUEUE_WIDGETS·PURCHASE_WIDGETS)
  const names = ['queue', 'purchase'].flatMap((team) =>
    [...read(`apps/widgets/${team}/src/index.ts`).matchAll(/name: '([^']+)'/g)].map((m) => m[1]),
  );
  assert.equal(names.length, 9, `원격 위젯 이름이 아홉이 아니다: ${names.join(', ')}`);
  assert.equal(DASHBOARD_TEAM_WIDGETS.length, 9);
  assert.deepEqual(DASHBOARD_TEAM_WIDGETS.map((w) => w.name).sort(), [...names].sort(), '화면 표의 위젯 이름이 원격 패키지의 위젯 이름과 다르다');

  // 원천이 있는 둘은 서버 키와 원격 이름이 맞는다
  assert.deepEqual(
    SOURCED_TEAM_WIDGETS.map((w) => [w.name, w.key, w.remote]).sort(),
    [
      ['purchase-pg-status', 'purchase-pg-status.summary', 'purchase'],
      ['queue-admission-rate', 'queue-admission-rate.summary', 'queue'],
    ].sort(),
  );
  // 나머지 일곱은 키가 없고, 까닭·원천 자리를 비워 두지 않는다
  assert.equal(NO_SOURCE_TEAM_WIDGETS.length, 7);
  for (const w of NO_SOURCE_TEAM_WIDGETS) {
    assert.equal(w.key, null, `${w.name}에 서버 키가 있다고 적혀 있다`);
    assert.ok(w.reason.length > 0 && w.origin.length > 0, `${w.name}의 원천 없음 까닭이 비었다`);
  }
  // 모르는 이름은 던진다(보드가 이름을 잘못 적으면 조용히 '원천 없음'이 되지 않게)
  assert.throws(() => teamWidgetOf('queue-nope'), /대시보드 위젯 이름이 아니다/);
});

test('SCR-029 ① 값의 상태(로딩·오류·원천 실패·오래된 값·값)와 신선도 경계가 5초에서 갈린다', () => {
  const ok = { at: AT };
  assert.equal(liveValueStateOf(undefined, false, 0), 'loading');
  assert.equal(liveValueStateOf(undefined, true, 0), 'error');
  assert.equal(liveValueStateOf({ error: 'source-unavailable', at: AT }, false, 0), 'unavailable');
  assert.equal(liveValueStateOf(ok, false, Date.parse(AT) + 3_000), 'value');
  assert.equal(liveValueStateOf(ok, false, Date.parse(AT) + 6_000), 'stale');
  assert.equal(freshnessOf(AT, Date.parse(AT) + 3_000)?.text, '3초 전');
  assert.equal(freshnessOf(AT, Date.parse(AT) + 6_000)?.text, '오래된 값 · 6초 전');
  assert.equal(freshnessOf(AT, Date.parse(AT) + 6_000)?.stale, true);
  assert.equal(freshnessOf(undefined, 0), null);
  assert.equal(freshnessOf('not-a-date', 0), null);
  // 머리의 신선도 글(5초 경계에서 '오래된 값'으로 바뀐다)
  const fresh = renderToString(createElement(FreshnessBadge, { at: AT, nowMs: Date.parse(AT) + 3_000 }));
  assert.match(fresh, /3초 전/);
  assert.match(fresh, /slo-ok/);
  const stale = renderToString(createElement(FreshnessBadge, { at: AT, nowMs: Date.parse(AT) + 6_000 }));
  assert.match(stale, /오래된 값 · 6초 전/);
  assert.match(stale, /slo-burning/);
});

// ---------- ② 원천 없음 카드 ----------
test("SCR-029 ② 서버 키가 없는 위젯은 data-source=\"unavailable\"과 '원천 없음', 원천 자리·까닭을 글로 보이고 고정 숫자를 그리지 않는다", () => {
  const html = renderToString(
    createElement(SourceUnavailableCard, {
      id: 'w-test',
      title: '테스트 위젯',
      origin: '테스트 팀 원천(지표 이름)',
      reason: '아직 위젯 키에 연결되지 않았습니다.',
      eventId: E,
      widget: 'queue-test',
    }),
  );
  assert.match(html, /data-source="unavailable"/);
  assert.match(html, /data-widget="queue-test"/);
  assert.match(html, /원천 없음/);
  assert.match(html, /이 위젯은 아직 원천이 없습니다/);
  assert.match(html, /아직 위젯 키에 연결되지 않았습니다/);
  assert.match(html, /테스트 팀 원천\(지표 이름\)/);
  assert.doesNotMatch(html, /data-source="pending"/);
  assert.doesNotMatch(html, /\d{1,3}(,\d{3})*(건|석|ms|%)/);
});

// ---------- ③ 미리보기 유지 ----------
test('SCR-029 ③ ?state= 미리보기 보드는 세 배치 모두 기존 고정 자료를 그대로 그리고 실제 값 판·원천 없음 카드를 그리지 않는다', () => {
  for (const [name, Main, vals] of BOARDS) {
    for (const state of ['T=0', '판매 중']) {
      const html = renderBoard(Main, vals, state, false);
      assert.doesNotMatch(html, /data-live-board=/, `${name} ${state} 미리보기가 실제 값 판을 그린다`);
      assert.doesNotMatch(html, /data-source="unavailable"/, `${name} ${state} 미리보기에 원천 없음 카드가 있다`);
      assert.doesNotMatch(html, /이 위젯은 아직 원천이 없습니다/, `${name} ${state} 미리보기에 원천 없음 글이 있다`);
    }
  }
  // 데스크톱 T=0·판매 중 미리보기의 고정 숫자가 남아 있다(시험이 빈 화면을 보고 있지 않다)
  for (const [state, fixture] of [['T=0', '4,812건'], ['판매 중', '16.0%']]) {
    assert.ok(renderBoard(MainD, valsD, state, false).includes(fixture), `데스크톱 ${state} 미리보기에 고정 자료 '${fixture}'가 없다`);
  }
});

// ---------- ④ 원격 노출 목록 ----------
test('SCR-029 ④ 원격 노출 목록은 원천이 있는 둘뿐이고, Module Federation은 ./widgets를 내보내며 적재기는 목록·sha384 무결성을 본다', () => {
  const exposed = ['queue', 'purchase'].flatMap((team) =>
    [...read(`apps/widgets/${team}/src/remote.ts`).matchAll(/defineWidget\(\{\s*name: '([^']+)'/g)].map((m) => [team, m[1]]),
  );
  assert.deepEqual(
    exposed.sort(),
    [
      ['purchase', 'purchase-pg-status'],
      ['queue', 'queue-admission-rate'],
    ].sort(),
    '원격 노출 목록이 원천이 있는 위젯 둘과 다르다(원천 없는 위젯을 지어내지 않는다)',
  );
  for (const w of NO_SOURCE_TEAM_WIDGETS) assert.ok(!exposed.some(([, n]) => n === w.name), `${w.name}을 원천 없이 원격으로 노출했다`);
  assert.deepEqual([...REMOTE_NAMES].sort(), ['purchase', 'queue']);

  const webpack = read('apps/console-host/webpack.config.mjs');
  assert.match(webpack, /exposes: \{ '\.\/widgets': path\.join\(r\.dir, 'src\/remote\.ts'\) \}/, 'Module Federation이 ./widgets를 내보내지 않는다');
  assert.match(webpack, /new webpack\.container\.ModuleFederationPlugin/, 'Module Federation 플러그인이 없다');
  for (const team of ['queue', 'purchase']) assert.match(webpack, new RegExp(`${team}: \\{ dir:`), `${team} 원격이 설정에 없다`);

  const loader = read('apps/console-host/src/shared/lib/remotes/remote-loader.ts');
  assert.match(loader, /parseRemoteList/, '적재기가 원격 목록을 검사하지 않는다');
  assert.match(loader, /hostMajor/, '적재기가 계약 판을 보지 않는다');
  const browser = read('apps/console-host/src/shared/lib/remotes/load-remote.ts');
  assert.match(browser, /script\.integrity = r\.integrity/, '적재기가 sha384 무결성을 붙이지 않는다');
  assert.match(browser, /peaket-remote/, 'Trusted Types 정책 peaket-remote가 없다');
});

// ---------- ⑤ 세 배치 실제 값 화면 ----------
test('SCR-029 ⑤ 데스크톱·태블릿·휴대폰 모두 실제 값 화면에서 팀 위젯 고정 숫자를 지우고 원천 없음·원격 자리로 바꾼다', () => {
  const t0 = ['w-entry', 'w-file', 'w-cdn', 'w-hold', 'w-pay'];
  const live = ['w-lfun', 'w-lord'];
  for (const [name, Main, vals] of BOARDS) {
    const desktop = name === '데스크톱';
    const t0Html = renderBoard(Main, vals, 'T=0', true);
    if (desktop) assert.match(t0Html, /id="panel-t0"/, `${name} T=0 실제 값 판이 없다`);
    else assert.match(t0Html, /data-live-board="t0"/, `${name} T=0 실제 값 판이 없다`);
    for (const id of t0) assert.match(t0Html, new RegExp(`id="${id}"`), `${name} T=0에 ${id} 자리가 없다`);
    for (const fixed of ['4,960', '1.3초', '98.4%', '41ms', '99.97%']) {
      assert.equal(t0Html.includes(fixed), false, `${name} T=0 실제 값 화면에 고정값 '${fixed}'가 남아 있다`);
    }
    const liveHtml = renderBoard(Main, vals, '판매 중', true);
    if (desktop) assert.match(liveHtml, /id="panel-live"/, `${name} 판매 중 실제 값 판이 없다`);
    else assert.match(liveHtml, /data-live-board="live"/, `${name} 판매 중 실제 값 판이 없다`);
    for (const id of live) assert.match(liveHtml, new RegExp(`id="${id}"`), `${name} 판매 중에 ${id} 자리가 없다`);
    for (const title of SOURCED_TEAM_WIDGETS.map((w) => w.title)) assert.ok(liveHtml.includes(title), `${name} 판매 중에 원격 자리 '${title}'가 없다`);
    for (const fixed of ['4,960', '16.0%', '92%', '99.2%']) {
      assert.equal(liveHtml.includes(fixed), false, `${name} 판매 중 실제 값 화면에 고정값 '${fixed}'가 남아 있다`);
    }
    // 위젯 아홉의 자리에는 모두 원천 없음 또는 원격(스켈레톤) 자리가 있다
    const unavail = (t0Html + liveHtml).match(/data-source="unavailable"/g)?.length ?? 0;
    assert.ok(unavail >= 7, `${name} 실제 값 화면의 원천 없음 카드가 ${unavail}개뿐이다`);
  }
});
