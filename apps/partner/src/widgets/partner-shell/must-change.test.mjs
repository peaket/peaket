// 비밀번호를 바꿔야 하는 세션의 카드(ADR-0519 결정 1~3, d5 §6.1 '비밀번호를 바꿔야 하는 세션', SCR-020, FR-021, auth-controls §3.5).
// 계획 FEAT-partner-account-security-2026-12-23 AS-01~AS-04·AS-17·AS-20. 콘솔을 실제로 열고, 서버 대역이 이 세션에 주는 답(바꾸기·로그아웃·갱신 밖은 모두 403)만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, Fragment, useState } from 'react';
import { isHidden, nameOf, ok, open, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, LOGOUT, openConsole, SELLER, SESSION, TOUCHED_KEY, UNREAD } from '../../shared/lib/render.test.console.mjs';
import { AGAIN_FIELD, button, buttons, CHANGE, changeFormTests, CURRENT, CURRENT_FIELD, dialogs, everSaid, field, fields, fill, fillChange, NEW, NEW_FIELD, press, REFRESH, says, sendChange } from '../../shared/lib/render.test.auth.mjs';

process.env.TZ = 'America/New_York';

const MIN = 60_000;
/** 1분 조회가 한 번 도는 시간. 주기에 ±20%를 흩으므로(docs/frontend.md §3.1.1) 늦어도 이때까지는 한 번, 더 일찍 돌아도 한 번이다 */
const POLL = 72_000;
const NOW = Date.parse('2026-12-23T03:00:00Z');
const TITLE = '비밀번호를 바꿔 주세요';
const CHANGED = '비밀번호를 바꿨습니다';
const REFUSED = status(403, 'password-change-required');
const SETTINGS = 'GET /v1/partner/auth/security-settings';
const PRODUCTIONS = 'GET /v1/partner/productions';
const TODOS = 'GET /v1/partner/todo-summary';
const ALLOWED = new Set([CHANGE, LOGOUT, REFRESH]);

/** 비밀번호를 바꿔야 하는 동안 바꾸기·로그아웃·갱신 밖을 모두 403으로 답하는 서버. 바꾸면 풀린다 */
function lockable(routes = {}, { locked = true } = {}) {
  const server = consoleServer({ [CHANGE]: () => ((server.locked = false), status(204)()), [LOGOUT]: status(204), ...routes });
  server.locked = locked;
  server.routes = new Proxy(server.routes, { get: (all, key) => (server.locked && /^[A-Z]+ \//.test(String(key)) && !ALLOWED.has(key) ? REFUSED : all[key]) });
  return server;
}
const cards = (s) => s.shown((n) => n.tag === 'h1' && textOf(n).trim() === TITLE);
const appears = (s) => s.until(() => cards(s).length === 1, '비밀번호를 바꿔야 하는 카드');
/** 카드만 보이고 셸(위 바·메뉴)과 화면은 보이지 않는다 */
function onlyCard(s) {
  assert.equal(cards(s).length, 1);
  assert.deepEqual(s.shown((n) => n.tag === 'h1').map(nameOf), [TITLE]);
  assert.deepEqual(s.shown((n) => (n.getAttribute('class') ?? '').includes('ps-top') || n.tag === 'nav'), [], '셸이 보인다');
  assert.deepEqual(s.shown((n) => n.tag === 'button').map(nameOf).filter((x) => /알림함|계정 메뉴|메뉴 열기|다시 만들기/.test(x)), []);
  assert.match(s.shownText(), /이 계정의 비밀번호가 다른 곳에 노출되었을 수 있어, 비밀번호를 바꾼 뒤에 콘솔을 쓸 수 있습니다\. 바꾸면 이 계정의 다른 로그인 세션은 모두 끝납니다\./);
}
const whole = () => undefined;
async function change(s) {
  await fillChange(s, whole);
  await sendChange(s, whole);
  await s.until(() => cards(s).length === 0, '카드가 사라짐');
}

/** 글을 쓰던 화면. 다시 마운트되면 쓴 글이 사라진다 */
function Draft() {
  const [text, setText] = useState('');
  return createElement('label', null, '메모', createElement('input', { id: 'draft', value: text, onChange: (e) => setText(e.target.value) }));
}
const draftPage = { pick: () => async () => createElement(Draft) };
const draft = (s) => s.all((n) => n.id === 'draft')[0];

/* ---------- AS-01 언제 무엇이 보이는가 ---------- */

test('AS-01 ① 로그인 직후나 주소를 직접 연 때 셸과 화면 대신 카드만 보이고, 주소는 그대로다', async (t) => {
  const s = await openConsole(t, { server: lockable() });
  await appears(s);
  onlyCard(s);
  assert.deepEqual(s.moves, []);
  assert.deepEqual(s.server.writes(), []);
});

test('AS-01 ② 첫 화면에서 요청을 일찍 보내는 홈에서도 같다', async (t) => {
  const s = await openConsole(t, { server: lockable(), pathname: '/events', module: '_pages/partner-home/ui/PartnerHomePage.tsx' });
  await appears(s);
  onlyCard(s);
});

for (const [n, what, route] of [['③', '내 세션 읽기', SESSION], ['④', '판매자 정보 읽기', SELLER], ['⑤', '알림 수 묻기', UNREAD], ['⑥', '화면의 읽기', SETTINGS]]) {
  test(`AS-01 ${n} 어느 요청이 받아도 같다: ${what}만 403이어도 카드가 보인다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [route]: REFUSED }) });
    await appears(s);
    onlyCard(s);
  });
}

test('AS-01 ⑦ 쓰던 중 토큰이 바뀌어 1분 조회가 403을 받으면 카드가 보인다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const server = lockable({}, { locked: false });
  const s = await openConsole(t, { server });
  await says(s, '남은 코드 9개');
  assert.equal(cards(s).length, 0);
  server.locked = true;
  t.mock.timers.tick(POLL);
  await appears(s);
  onlyCard(s);
});

test('AS-01 ⑧ 쓰던 중 누른 일이 403을 받아도 카드가 보인다', async (t) => {
  const server = lockable({ [`POST /v1/partner/auth/reauthentications`]: ok({ next: 'DONE', reauthToken: 'r', factors: ['password', 'totp'], expiresInSeconds: 300 }) }, { locked: false });
  const s = await openConsole(t, { server });
  await says(s, '남은 코드 9개');
  await press(s, /다시 만들기/);
  await fill(s, '비밀번호', CURRENT);
  await fill(s, '인증 앱의 6자리 코드', '123456');
  server.locked = true;
  await press(s, '다시 인증');
  await appears(s);
  onlyCard(s);
});

for (const [n, type] of [['⑨', 'reauth-required'], ['⑩', 'forbidden'], ['⑪', 'about:blank'], ['⑫', 'partner-admin-required']]) {
  test(`AS-01 ${n} 다른 403(${type})은 카드를 띄우지 않는다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [SETTINGS]: status(403, type), [UNREAD]: status(403, type) }) });
    await s.settle();
    assert.equal(everSaid(s, TITLE), false);
    assert.ok(s.shown((n2) => (n2.getAttribute('class') ?? '').includes('ps-top')).length > 0, '셸이 사라졌다');
  });
}

for (const [n, what, start] of [['⑬', '처음부터', true], ['⑭', '쓰던 중에', false]]) {
  test(`AS-01 ${n} 카드가 ${what} 보이는 동안 10분이 지나고 탭을 다시 보아도 서버에 읽기를 되풀이하지 않는다`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
    const server = lockable({}, { locked: start });
    const s = await openConsole(t, { server });
    // 브라우저에서는 문서의 visibilitychange가 창까지 올라간다. 서버 값 캐시는 창에서 듣는다
    document.addEventListener('visibilitychange', (e) => window.fire('visibilitychange', e));
    await s.settle();
    server.locked = true;
    t.mock.timers.tick(POLL);
    await appears(s);
    await s.settle();
    const reads = () => server.calls.filter((c) => c.method === 'GET').length;
    const before = reads();
    for (let i = 0; i < 10; i += 1) {
      t.mock.timers.tick(MIN);
      await s.settle();
    }
    await s.show(false);
    await s.show(true);
    assert.equal(reads(), before);
    onlyCard(s);
  });
}

/* ---------- AS-02 바꾼 뒤 ---------- */

test('AS-02 ① 처음 연 화면은 바꾼 뒤 새로 읽혀 계정과 내용이 모두 보이고, 홈으로 보내지 않는다', async (t) => {
  const s = await openConsole(t, { server: lockable() });
  await appears(s);
  await change(s);
  assert.ok(everSaid(s, CHANGED), `"${CHANGED}"를 알리지 않았다`);
  await says(s, '남은 코드 9개');
  await says(s, '해오름컴퍼니');
  assert.ok(s.shownText().includes('한하늘'));
  assert.doesNotMatch(s.shownText(), /불러오지 못했습니다|비밀번호를 먼저 바꾼/);
  assert.deepEqual(s.moves, []);
});

test('AS-02 ② 홈을 처음 열었어도 바꾼 뒤 목록을 새로 읽는다', async (t) => {
  const server = lockable({
    'GET /v1/partner/drafts': ok({ items: [] }),
    [PRODUCTIONS]: ok({ items: [{ productionId: '0190f3a1-7c2e-7a00-8000-00000000a001', title: '바다의 노래', eventCount: 2, saleReview: 'APPROVED', hasApprovalHistory: true, rejectionReason: null, suspensionReasonCode: null, saleStatus: 'ON_SALE', pgPrimary: 'TOSS', payoutHoldReason: null }], nextCursor: null }),
    [TODOS]: ok({ asOf: '2026-12-23T03:00:00.000Z', rejectedSaleReviewCount: 0, settlementDisputeDueCount: 0, settlementDisputeEarliestDueAt: null, openGateFlagCount: 0, pendingStaffInvitationCount: 0 }),
  });
  const s = await openConsole(t, { server, pathname: '/events', module: '_pages/partner-home/ui/PartnerHomePage.tsx' });
  await appears(s);
  await change(s);
  await says(s, '바다의 노래');
  assert.doesNotMatch(s.shownText(), /불러오지 못했습니다|비밀번호를 먼저 바꾼/);
  assert.deepEqual(s.moves, []);
});

test('AS-02 ③ 쓰던 화면은 가려졌다가 적어 둔 글과 요소가 그대로 돌아오고, 알림 조회가 다시 돈다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const server = lockable({}, { locked: false });
  const s = await openConsole(t, { server, ...draftPage });
  await says(s, '해오름컴퍼니');
  await s.change(draft(s), '쓰던 글');
  const before = draft(s);
  server.locked = true;
  t.mock.timers.tick(POLL);
  await appears(s);
  onlyCard(s);
  assert.equal(fields(s, '메모').length, 0, '쓰던 화면이 카드 뒤에 보인다');
  await change(s);
  assert.equal(draft(s).value, '쓰던 글');
  assert.equal(draft(s), before, '쓰던 화면을 새로 만들었다');
  assert.equal(fields(s, '메모').length, 1);
  await says(s, '해오름컴퍼니');
  const asked = server.count('GET', '/v1/partner/notification-unread-count');
  t.mock.timers.tick(POLL);
  await s.settle();
  assert.ok(server.count('GET', '/v1/partner/notification-unread-count') > asked, '알림 조회가 멈춘 채다');
  // 그 뒤 다시 이 상태가 되면 카드도 다시 뜬다
  server.locked = true;
  t.mock.timers.tick(POLL);
  await appears(s);
});

test('AS-02 ④ 쓰던 중 메뉴로 새로 연 화면도 처음 연 화면이라, 바꾼 뒤 그 내용이 보인다', async (t) => {
  let go;
  const server = lockable({}, { locked: false });
  const s = await open(t, {
    pathname: '/memo',
    server,
    storage: { [TOUCHED_KEY]: String(Date.now()) },
    screen: async (load) => {
      const { default: Layout } = await load('_app/layouts/ConsoleLayout.tsx');
      const { default: Account } = await load('_pages/partner-settings/ui/AccountPage.tsx');
      const account = await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
      // Next처럼 레이아웃은 남고 페이지 자리만 바뀐다
      return createElement(function App() {
        const [page, setPage] = useState({ key: '/memo', body: createElement(Draft) });
        go = () => {
          globalThis.testNext.pathname = '/settings/account';
          setPage({ key: '/settings/account', body: account });
        };
        return createElement(Layout, null, createElement(Fragment, { key: page.key }, page.body));
      });
    },
  });
  await says(s, '해오름컴퍼니');
  server.locked = true;
  go();
  await appears(s);
  await change(s);
  await says(s, '남은 코드 9개');
  assert.doesNotMatch(s.shownText(), /불러오지 못했습니다|비밀번호를 먼저 바꾼/);
});

test('AS-02 ⑤ [ 로그아웃 ]은 서버 세션을 끝내고 유휴 기록을 지운 뒤 로그인 화면으로 간다', async (t) => {
  const s = await openConsole(t, { server: lockable() });
  await appears(s);
  await fillChange(s, whole);
  await press(s, '로그아웃');
  await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
  assert.deepEqual(s.moves, ['/login']);
  assert.deepEqual(s.server.writes(), [LOGOUT]);
  assert.equal(s.localStorage.getItem(TOUCHED_KEY), null);
});

test('AS-02 ⑥ [ 로그아웃 ]이 실패하면 카드에 머물러 알리고 다시 할 수 있다', async (t) => {
  const s = await openConsole(t, { server: lockable({ [LOGOUT]: status(500) }) });
  await appears(s);
  await press(s, '로그아웃');
  await says(s, '로그아웃하지 못했습니다');
  assert.deepEqual(s.moves, []);
  s.server.routes[LOGOUT] = status(204);
  await s.click(buttons(s, /로그아웃|다시 시도/)[0]);
  await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
  assert.deepEqual(s.moves, ['/login']);
});

test('AS-02 ⑦ 카드는 Esc로 닫히지 않고, 두 버튼이 이름 그대로 있다', async (t) => {
  const s = await openConsole(t, { server: lockable() });
  await appears(s);
  await s.key('Escape');
  onlyCard(s);
  button(s, '로그아웃');
  button(s, '비밀번호 바꾸기');
  assert.match(s.shownText(), /15자 이상 · 문자 조합 규칙 없음 · 유출된 적 있는 비밀번호는 쓸 수 없습니다/);
});

/* ---------- AS-20 카드가 보이는 동안의 유휴 시계(ADR-0505 결정 4) ---------- */

const IDLE = '2분 뒤 자동으로 잠깁니다';
/** 보이는 유휴 경고. 가려진 셸 안의 것은 사람이 볼 수 없으므로 세지 않는다 */
const warnings = (s) => dialogs(s).filter((d) => d.getAttribute('role') === 'alertdialog' && textOf(d).includes(IDLE));
const IDLE_STARTS = [
  ['처음부터 뜬 카드', true, {}],
  ['쓰던 중에 뜬 카드', false, draftPage],
];
/** 카드가 떠 있는 화면. 서버 세션을 늘린 때는 NOW이고, 돌려준 때는 그 1분 12초 뒤다. pass(분)은 1분씩 보낸다 */
async function idleCard(t, startLocked, page, routes = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const server = lockable(routes, { locked: startLocked });
  const s = await openConsole(t, { server, ...page });
  await s.settle();
  server.locked = true;
  const pass = async (minutes) => {
    for (let i = 0; i < minutes; i += 1) {
      t.mock.timers.tick(MIN);
      await s.settle();
    }
  };
  t.mock.timers.tick(POLL);
  await appears(s);
  return { s, pass, reads: () => server.calls.filter((c) => c.method === 'GET').length };
}

for (const [i, [what, startLocked, page]] of IDLE_STARTS.entries()) {
  const mark = (n) => `AS-20 ${n}-${i + 1} ${what}`;

  test(`${mark('①')}: 57분에는 경고가 없고 58분에 카드 위로 하나가 보인다. 셸은 계속 가려져 있고 그동안 읽기를 되풀이하지 않는다`, async (t) => {
    const { s, pass, reads } = await idleCard(t, startLocked, page);
    const before = reads();
    await pass(56);
    assert.equal(warnings(s).length, 0);
    await pass(1);
    assert.equal(warnings(s).length, 1, '58분인데 보이는 경고가 없다');
    assert.equal(buttons(s, '계속 사용', warnings(s)[0]).length, 1);
    onlyCard(s);
    assert.equal(reads(), before);
    assert.deepEqual([s.server.writes(), s.moves], [[], []]);
  });

  test(`${mark('②')}: [ 계속 사용 ]은 갱신을 한 번 보내고 경고를 닫으며, 적은 글을 두고, 그때부터 다시 센다`, async (t) => {
    const { s, pass } = await idleCard(t, startLocked, page, { [REFRESH]: status(204) });
    await fillChange(s, whole);
    await pass(57);
    await press(s, '계속 사용', warnings(s)[0]);
    await s.until(() => warnings(s).length === 0, '경고가 닫힘');
    assert.deepEqual(s.server.writes(), [REFRESH]);
    onlyCard(s);
    assert.deepEqual([CURRENT_FIELD, NEW_FIELD, AGAIN_FIELD].map((name) => field(s, name).value), [CURRENT, NEW, NEW]);
    await pass(57);
    assert.deepEqual([warnings(s).length, s.moves], [0, []], '갱신한 때부터 다시 세지 않는다');
    await pass(1);
    assert.equal(warnings(s).length, 1);
  });

  test(`${mark('③')}: 60분이면 지금 주소를 next로 로그인 화면에 한 번만 보낸다`, async (t) => {
    const { s, pass } = await idleCard(t, startLocked, page);
    await pass(58);
    assert.deepEqual(s.moves, []);
    await pass(1);
    assert.deepEqual(s.moves, ['/login?next=%2Fsettings%2Faccount']);
    await pass(3);
    assert.equal(s.moves.length, 1);
  });

  test(`${mark('④')}: 로그아웃해 떠나는 중에는 경고도 다른 이동도 없이 로그인 화면으로만 간다`, async (t) => {
    // 누른 것이 사람 입력이라 세션을 늘리면 시계가 새로 돌아 이 시험이 아무것도 보지 못한다. 갱신이 안 되는 때로 둔다
    const { s, pass } = await idleCard(t, startLocked, page, { [REFRESH]: status(503) });
    await pass(56);
    await press(s, '로그아웃');
    await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
    const from = s.frames.length;
    await pass(6);
    assert.deepEqual(s.moves, ['/login']);
    const warned = s.frames.slice(from).some((f) => f.querySelectorAll('[role="alertdialog"]').some((d) => !isHidden(d)));
    assert.equal(warned, false, '떠나는 중에 유휴 경고가 떴다');
  });
}

/* ---------- AS-03·AS-04·AS-17 폼 ---------- */

changeFormTests('AS-03', '카드', {
  open: async (t, routes) => {
    const server = lockable();
    const free = routes[CHANGE];
    if (free) server.routes[CHANGE] = free;
    if (routes[REFRESH]) server.routes[REFRESH] = routes[REFRESH];
    const send = server.fetch;
    // 어느 답이든 바꾸기가 204로 끝나면 제한이 풀린다
    server.fetch = async function (...a) {
      const res = await send.apply(this, a);
      if (String(a[0]).endsWith('/password-changes') && res.status === 204) this.locked = false;
      return res;
    };
    const s = await openConsole(t, { server });
    await appears(s);
    return { s, box: whole };
  },
  sees: (s) => s.until(() => cards(s).length === 0 && s.shownText().includes('남은 코드 9개'), '바꾼 뒤의 화면'),
});
