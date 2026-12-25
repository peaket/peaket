// SCR-029 실제 값 화면(?state= 없음, ctx.live)에서 원천이 없는 위젯에 '원천 없음' 카드가 있는지(F-03-1 리뷰 RV-04).
// 정본: ADR-0360 결정 9(원천이 있는 위젯은 둘, 나머지 일곱은 원천 기능이 붙기 전), ADR-0371 결정 8(관제 판단 위젯 키 넷),
// docs/features/control-tower.md §12 '그 전에는 퍼블리싱 고정 자료로 그린다', docs/frontend.md §5.7.
// 정본에 실제 값 화면에서 고정 자료를 어떻게 표시할지 문구·꼴이 없어, 구현이 따를 표지로 단언한다:
//   서버 위젯 키가 없는 위젯 요소(WidgetFrame id)에 data-source="unavailable"과 '원천 없음'이 있고,
//   원천이 있는 원격 둘의 자리에는 없다. 위젯 키가 있지만 아직 원천 기능이 없는 진단 힌트는 '원천 연결 전'(data-source="pending")이다.
//   퍼블리싱 화면(ctx.live 아님)에는 표지가 없다(고정 자료가 그 화면의 뜻이다).
// 보드를 React 서버 그리기로 그려 본다(board.test.resolve.mjs가 .tsx를 esbuild로 읽는다).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('./board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('./board.test.app.mjs');
const { MainD, valsD } = await import('./board-d.tsx');
const { TAB_STATE } = await import('../states.ts');
const { NO_SOURCE_TEAM_WIDGETS, SOURCED_TEAM_WIDGETS } = await import('../model/live-widgets.ts');

/** 원천이 없어 '원천 없음' 카드로 그리는 팀 위젯 일곱의 제목 id */
const UNAVAILABLE_WIDGETS = Object.fromEntries(NO_SOURCE_TEAM_WIDGETS.map((w) => [w.id, w.title]));

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** 서버가 그린 HTML을 태그 차례로 훑어, id 붙은 요소마다 자기와 위 요소들의 속성을 모은다 */
function elementsById(html) {
  const out = new Map();
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:="[^"]*")?)*)\s*(\/?)>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [, close, tag, rawAttrs, selfClose] = m;
    if (close) {
      const i = stack.map((s) => s.tag).lastIndexOf(tag.toLowerCase());
      if (i >= 0) stack.length = i;
      continue;
    }
    const attrs = Object.fromEntries([...rawAttrs.matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    const el = { tag: tag.toLowerCase(), attrs };
    if (attrs.id) out.set(attrs.id, [...stack, el]);
    if (!selfClose && !VOID.has(el.tag)) stack.push(el);
  }
  return out;
}

const render = (state, live) =>
  renderToString(
    createElement(MemoryRouter, { initialEntries: ['/dashboard'] }, createElement(MainD, { v: valsD(state), ctx: { live, slot: 'normal', recentReleased: false, tabHref: (t) => `/dashboard?tab=${t}` } })),
  );

const pendingOf = (chain) => chain.some((e) => e.attrs['data-source'] === 'pending');
const unavailableOf = (chain) => chain.some((e) => e.attrs['data-source'] === 'unavailable');

test("F-03-1 RV-04 실제 값 화면의 T=0·판매 중 탭에서 원천이 없는 팀 위젯마다 data-source=\"unavailable\"과 '원천 없음'이 있다", () => {
  const seen = new Set();
  for (const state of ['T=0', '판매 중']) {
    const html = render(state, true);
    const byId = elementsById(html);
    const byCell = widgetCells(html);
    for (const [id, title] of Object.entries(UNAVAILABLE_WIDGETS)) {
      const chain = byId.get(id);
      if (!chain) continue;
      seen.add(id);
      assert.ok(unavailableOf(chain), `${state} 탭 ${id}(${title})에 원천 없음 표지(data-source="unavailable")가 없다`);
      const cell = byCell.find((c) => c.attrs['aria-labelledby'] === id);
      assert.ok(cell && cell.inner.includes('원천 없음'), `${state} 탭 ${id}(${title})에 '원천 없음' 글이 없다`);
      assert.ok(!pendingOf(chain), `${state} 탭 ${id}(${title})에 '원천 연결 전' 표지가 남아 있다`);
    }
  }
  // 두 탭이 일곱을 모두 그린다(어느 것도 빠뜨리고 통과하지 않게)
  assert.deepEqual([...seen].sort(), Object.keys(UNAVAILABLE_WIDGETS).sort());
});

test('F-03-1 RV-04 원천이 있는 원격 둘의 자리와 퍼블리싱 화면에는 pending·unavailable 표지가 없다', () => {
  const live = render('판매 중', true);
  // 원격 자리는 서버 그리기에서 스켈레톤(제목 글)으로 그려진다. 그 둘레에는 표지가 없다
  for (const w of SOURCED_TEAM_WIDGETS) assert.ok(live.includes(w.title), `${w.title} 자리가 없다`);
  const byIdLive = elementsById(live);
  for (const id of ['w-lrate', 'w-lpg']) assert.equal(byIdLive.has(id), false, `실제 값 화면에 고정 자료 ${id}가 그려졌다`);
  for (const state of ['T=0', '판매 중']) {
    const html = render(state, false);
    assert.doesNotMatch(html, /data-source="(pending|unavailable)"/, `퍼블리싱 ${state} 화면에 원천 표지가 있다`);
    const byId = elementsById(html);
    assert.ok(byId.has('w-lrate') || byId.has('w-entry'), `퍼블리싱 ${state} 화면이 위젯을 그리지 않았다(시험이 빈 화면을 보고 있다)`);
  }
});

// ---------- 리뷰 반영 2(재리뷰 RV-04 남은 몫): 보드가 직접 그리는 칸까지 모든 .widget 칸 ----------
// 정본: docs/frontend.md §5.7, ADR-0360 결정 9(원천이 있는 팀 위젯 키는 queue-admission-rate·purchase-pg-status 둘),
// ADR-0371 결정 8(관제 판단 위젯 키 넷 — 진단 힌트는 원천(OPS-050·OPS-090) 전이라 '원천 연결 전').
// 칸 id를 손으로 적지 않는다: 그린 HTML의 class="widget" 칸을 모두 모으고, 원천 있는 칸만 뺀 나머지 모두에
//   원천 없음(data-source="unavailable", 서버 키 없음) 또는 원천 연결 전(data-source="pending", 키는 있고 원천 기능 전) 표지를 요구한다.

/** ADR-0360 결정 9의 원천 있는 팀 위젯(원격 위젯 이름) */
const SOURCED = SOURCED_TEAM_WIDGETS.map((w) => w.name);
/** 호스트가 그리는 원천 있는 칸(F-04-1: 관제 실시간 표 rt-sales.summary를 RtSalesCell이 그린다, control-tower §12 '관제 실시간 표는 … 붙였고') */
const HOST_SOURCED = ['구역별 잔여석'];
/** 호스트가 그리는 원천 있는 판단 칸(F-03-3, control-tower §12 '관제 판단 위젯과 링크', ADR-0371 결정 8·10): 칸의 aria-labelledby 제목 id → 원천.
 *  제목 글은 값에 따라 바뀌므로(예 'T-30분 점검 · 필수 n') 이름이 아니라 퍼블리싱과 같은 제목 id로 가린다.
 *  진단 힌트(w-ldiag, ops-diagnostics.summary)는 넣지 않는다: ADR-0371 결정 8대로 원천(OPS-050·OPS-090) 전이라 서버가 늘 원천 실패 값을 내므로 원천 연결 전 칸이다. */
const LIVE_SOURCED = {
  'w-pf': 'GET /v1/ops/events/{eventId}/readiness + ops-readiness.checklist',
  'w-burn': 'ops-budget.journeys',
  'w-lbud': 'ops-budget.journeys',
  'w-lsat': 'ops-saturation.summary',
  'w-alert-h': 'GET /v1/ops/alerts + 늘 여는 흐름 alert',
  'w-ctl': '늘 여는 흐름 control(입장 제어 리더의 Redis 기록)',
};
/** 호스트가 '원천 없음'으로 밝힌 칸(F-05-8 GAT-360): 고정 자료도, '원천 연결 전'도 아니고 계약에 원천 자체가 없다.
 *  readiness·alerts 응답에 없는 입장 지표를 이 칸에 모아 두고, 실제 값 입장 탭은 보드 고정 타일을 그리지 않는다. */
const LIVE_UNAVAILABLE = { '입장 탭:w-entry-src': '입장 탭 원천 없음 안내' };
/** 원격 자리의 제목: model/live-widgets.ts의 서버 키가 있는 팀 위젯(서버 그리기에서는 그 제목의 스켈레톤 칸이 된다) */
const remoteTitles = new Map(SOURCED_TEAM_WIDGETS.map((w) => [w.name, w.title]));
/** 실제 값 화면이 그리는 상태: ?tab= 탭마다의 대표 상태와 #w-auto로 여는 '자동 조치 걸림'(Page.tsx fallback) */
const LIVE_STATES = [...new Set([...Object.values(TAB_STATE), '자동 조치 걸림'])];

/** class 목록에 widget이 있는 칸마다 자기·위 요소 속성과 안쪽 HTML을 모은다 */
function widgetCells(html) {
  const cells = [];
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:="[^"]*")?)*)\s*(\/?)>/g;
  const closeFrom = (i, at) => {
    for (const e of stack.slice(i)) if (e.cell) e.cell.inner = html.slice(e.innerFrom, at);
    stack.length = i;
  };
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [, close, tag, rawAttrs, selfClose] = m;
    if (close) {
      const i = stack.map((s) => s.tag).lastIndexOf(tag.toLowerCase());
      if (i >= 0) closeFrom(i, m.index);
      continue;
    }
    const attrs = Object.fromEntries([...rawAttrs.matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    const el = { tag: tag.toLowerCase(), attrs, innerFrom: re.lastIndex };
    if ((attrs.class ?? '').split(/\s+/).includes('widget')) {
      el.cell = { attrs, chain: [...stack.map((s) => s.attrs), attrs], inner: '' };
      cells.push(el.cell);
    }
    if (!selfClose && !VOID.has(el.tag)) stack.push(el);
  }
  closeFrom(0, html.length);
  return cells;
}
const nameOf = (c) => c.attrs['aria-labelledby'] ?? c.attrs['aria-label'] ?? c.attrs.id ?? c.inner.replace(/<[^>]+>/g, ' ').trim().slice(0, 30);

test("F-03-1 RV-04 ② 실제 값 화면의 모든 탭에서 원천 있는 자리 밖 .widget 칸(보드가 직접 그리는 칸 포함)마다 '원천 없음'(서버 키 없음) 또는 '원천 연결 전'(키는 있고 원천 기능 전) 표지가 있고, 원천 있는 자리에는 없다", () => {
  assert.deepEqual([...remoteTitles.keys()].sort(), [...SOURCED].sort(), '보드의 원격 자리가 ADR-0360 결정 9의 원천 있는 위젯 둘과 다르다');
  const sourcedTitles = new Set([...remoteTitles.values(), ...HOST_SOURCED]);
  /** 원천 있는 칸이면 그 가림 이름(제목 글 또는 #제목 id), 아니면 null */
  const sourcedKeyOf = (c) => {
    if (sourcedTitles.has(c.attrs['aria-label'])) return c.attrs['aria-label'];
    const by = c.attrs['aria-labelledby'];
    return by !== undefined && Object.hasOwn(LIVE_SOURCED, by) ? `#${by}` : null;
  };
  const expectedSourced = [...sourcedTitles, ...Object.keys(LIVE_SOURCED).map((id) => `#${id}`)];
  const missing = [];
  const seenSourced = new Set();
  const seenUnavailable = new Set();
  const seenUnavailableCells = new Set();
  const compared = new Set();
  let noSource = 0;
  let pending = 0;
  for (const state of LIVE_STATES) {
    const html = render(state, true);
    const cells = widgetCells(html);
    // 칸 찾기가 HTML의 widget 칸을 하나도 놓치지 않는다(시험이 빈 목록을 보고 통과하지 않게)
    assert.equal(cells.length, html.match(/class="widget(?:\s[^"]*)?"/g)?.length ?? 0, `${state} 탭의 칸 찾기가 widget 칸을 놓쳤다`);
    assert.ok(cells.length > 0, `${state} 탭이 위젯 칸을 그리지 않았다`);
    // 같은 상태의 퍼블리싱 칸(제목 id별 안쪽 HTML): 원천 있는 판단 칸이 고정 자료를 그대로 그리면서 표지만 빠진 것을 가린다
    const published = new Map(widgetCells(render(state, false)).flatMap((c) => (c.attrs['aria-labelledby'] ? [[c.attrs['aria-labelledby'], c.inner]] : [])));
    for (const c of cells) {
      const noSourceInChain = c.chain.some((a) => a['data-source'] === 'unavailable');
      const pendingInChain = c.chain.some((a) => a['data-source'] === 'pending');
      const noSourceKey = `${state}:${c.attrs['aria-labelledby']}`;
      if (Object.hasOwn(LIVE_UNAVAILABLE, noSourceKey)) {
        assert.equal(c.attrs['data-source'], 'unavailable', `${noSourceKey}에 data-source="unavailable"이 없다`);
        assert.match(c.inner, /원천 없음/, `${noSourceKey}에 '원천 없음' 표시가 없다`);
        seenUnavailable.add(noSourceKey);
        continue;
      }
      const key = sourcedKeyOf(c);
      if (key !== null) {
        seenSourced.add(key);
        assert.equal(pendingInChain || noSourceInChain, false, `${state} 탭의 원천 있는 자리 ${key}에 원천 표지가 있다`);
        assert.doesNotMatch(c.inner, /원천 연결 전|원천 없음/, `${state} 탭의 원천 있는 자리 ${key}에 원천 표지 글이 있다`);
        const by = c.attrs['aria-labelledby'];
        if (key.startsWith('#') && published.has(by)) {
          compared.add(by);
          assert.notEqual(c.inner, published.get(by), `${state} 탭의 원천 있는 자리 ${key}가 퍼블리싱 고정 자료를 그대로 그렸다`);
        }
        continue;
      }
      if (noSourceInChain) {
        noSource += 1;
        seenUnavailableCells.add(c.attrs['aria-labelledby'] ?? nameOf(c));
        if (!c.inner.includes('원천 없음')) missing.push(`${state}:${nameOf(c)}(원천 없음 글 없음)`);
        continue;
      }
      pending += 1;
      if (!pendingInChain || !c.inner.includes('원천 연결 전')) missing.push(`${state}:${nameOf(c)}${pendingInChain ? '(배지 없음)' : ''}`);
    }
  }
  // 원천 있는 칸(원격 둘·실시간 표 칸·F-03-3 판단 칸)을 모두 실제로 봤다(제목·id가 바뀌어 원천 있는 칸이 '없는 칸'으로 섞이거나 목록만 남지 않게)
  assert.deepEqual([...seenSourced].sort(), [...expectedSourced].sort());
  // '원천 없음' 칸도 실제로 봤다(입장 탭 안내 칸이 사라지거나 pending으로 되돌아가면 실패)
  assert.deepEqual([...seenUnavailable].sort(), Object.keys(LIVE_UNAVAILABLE).sort());
  // 팀 위젯 일곱은 실제 값 화면의 어느 탭에서든 '원천 없음' 칸이다
  for (const id of Object.keys(UNAVAILABLE_WIDGETS)) assert.ok(seenUnavailableCells.has(id), `${id}(${UNAVAILABLE_WIDGETS[id]})가 '원천 없음' 칸이 아니다`);
  // 고정 자료 대조가 실제로 돌았다. 경보 패널만 빠진다: 퍼블리싱 경보 패널은 ds AlertPanel이라 같은 제목 id가 없다
  assert.deepEqual([...compared].sort(), Object.keys(LIVE_SOURCED).filter((id) => id !== 'w-alert-h').sort(), '퍼블리싱 고정 자료와 대조한 원천 있는 판단 칸이 모자란다');
  assert.ok(noSource >= 7, `원천 없는 칸이 ${noSource}개뿐이다(팀 위젯 일곱보다 적다)`);
  assert.ok(pending >= 1, '원천 연결 전 칸(진단 힌트)이 하나도 없다: 키는 있고 원천 기능이 붙기 전인 칸을 잃었다');
  assert.deepEqual(missing, [], `원천 표지가 없는 칸 ${missing.length}개`);
});

test('F-04-1 C-T20 실제 값 화면의 구역별 잔여석 칸은 관제 실시간 표 원천(RtSalesCell)이 그리고, 퍼블리싱 화면은 고정 자료 그대로다', () => {
  for (const state of ['T=0', '판매 중']) {
    const live = render(state, true);
    // 서버 그리기는 값을 받기 전이라 스켈레톤(aria-busy)이고, 고정 자료 숫자(R1 4석 등)를 그리지 않는다
    assert.match(live, /aria-label="구역별 잔여석" aria-busy="true"/, `${state} 실제 값 화면에 실시간 표 칸 자리가 없다`);
    assert.doesNotMatch(live, /R1 4석, R2 12석/, `${state} 실제 값 화면에 고정 자료 잔여석이 그려졌다`);
    const pub = render(state, false);
    assert.match(pub, /R1 4석, R2 12석/, `${state} 퍼블리싱 화면의 고정 자료가 없다`);
  }
});
