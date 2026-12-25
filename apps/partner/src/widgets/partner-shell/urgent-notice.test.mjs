// 파트너 콘솔의 긴급 공지 팝업(ADR-0518, d5 §3.2·§6.2, SCR-062). 계획 FEAT-partner-urgent-notice-2026-12-22 UN-12~UN-14.
// 콘솔을 실제로 열어 누르고, 보이는 글·초점·서버에 간 요청을 본다. 알림함 속의 긴급 공지는 inbox.test.mjs(UN-15), 시안의 팝업은 preview-shell.test.mjs(SA-12 ④, UN-15)가 본다.
// 서버 대역의 답은 docs/api/openapi.yaml getPartnerNotificationUnreadCount의 urgent와 core-svc의 오류 꼴을 따른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, useState } from 'react';
import { flat, held, nameOf, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, inboxBadge, inboxPanel, LOGOUT, logoutButtons, NOTICES, openAccountMenu, openConsole, openInbox, TOUCHED_KEY, UNREAD } from '../../shared/lib/render.test.console.mjs';

// 실행 환경의 시간대에 기대 시각을 그리면 드러나게, UTC보다 늦은 곳에 고정한다
process.env.TZ = 'America/New_York';

const MIN = 60_000;
/** 1분 조회가 한 번 도는 시간. 주기에 ±20%를 흩으므로(docs/frontend.md §3.1.1) 늦어도 이때까지는 한 번, 더 일찍 돌아도 한 번이다 */
const POLL = 72_000;
const NOW = Date.parse('2026-12-22T15:35:00Z');
const COUNT_PATH = '/v1/partner/notification-unread-count';
const LIST_PATH = '/v1/partner/notifications';
const REFRESH = 'POST /v1/partner/auth/access-tokens';
const CONFIRM = '공지를 확인했습니다';
const TO_INBOX = '알림함에서 보기';
const EMAILED = /이메일로도 보냈습니다/;
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();
const idOf = (n) => `7a1d0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const readOf = (n) => `POST ${LIST_PATH}/${idOf(n)}/read`;

/** 읽지 않은 긴급 공지 하나. 15:30Z는 KST로 다음 날 00:30이다 */
const urgentOf = (n, vars = {}, over = {}) => ({
  notificationId: idOf(n),
  kind: 'URGENT_NOTICE',
  vars: { phase: 'OCCURRED', title: '결제 확정이 늦어지고 있습니다', body: '결제 대행사 응답이 늦습니다.', popup: true, email: true, ...vars },
  targetId: null,
  createdAt: '2026-12-22T15:30:00.000Z',
  readAt: null,
  ...over,
});
/** 공지를 기억하는 서버. 가장 최근(끝) 공지가 읽지 않은 팝업 공지면 urgent로 준다 */
function urgentServer(notices, routes = {}) {
  const server = consoleServer({
    [UNREAD]: () => {
      const latest = notices.at(-1);
      return ok({ count: notices.filter((x) => x.readAt === null).length, capped: false, urgent: latest && latest.readAt === null ? latest : null })();
    },
    [NOTICES]: () => ok({ items: [...notices].reverse(), nextCursor: null })(),
    ...routes,
  });
  server.add = (notice, answer) => {
    notices.push(notice);
    server.routes[`POST ${LIST_PATH}/${notice.notificationId}/read`] = answer ?? (() => ((notice.readAt = '2026-12-22T15:40:00.000Z'), status(204)()));
  };
  for (const n of notices.splice(0)) server.add(n, routes[`POST ${LIST_PATH}/${n.notificationId}/read`]);
  return server;
}

const isModal = (n) => ['dialog', 'alertdialog'].includes(n.getAttribute('role')) && n.getAttribute('aria-modal') === 'true';
const modals = (s) => s.all(isModal);
const buttonIn = (box, name) => flat(box).find((n) => (n.tag === 'button' || n.tag === 'a') && nameOf(n) === name);
const popups = (s) => modals(s).filter((m) => buttonIn(m, CONFIRM));
const popup = (s) => {
  const found = popups(s);
  assert.equal(found.length, 1, `긴급 공지 팝업이 하나가 아니다(${found.length}개): ${s.text()}`);
  return found[0];
};
const appears = (s, title) => s.until(() => popups(s).length === 1 && words(popup(s)).includes(title), `'${title}' 팝업`);
const press = (s, name) => {
  const b = buttonIn(popup(s), name);
  assert.ok(b, `팝업에 [${name}]이 없다: ${words(popup(s))}`);
  return s.click(b);
};
/** 그 뒤에 그려진 그림 가운데 팝업이 보인 것의 수(잠깐 보였다 사라진 것까지) */
const popupFramesSince = (s, from) => s.frames.slice(from).filter((f) => flat(f).some((n) => isModal(n) && buttonIn(n, CONFIRM))).length;

/** 멈춘 시계로 콘솔을 연다. pass(ms)는 그만큼 시간을 보내고 화면을 맞춘다 */
async function openAt(t, server, over = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const s = await openConsole(t, { server, ...over });
  // 브라우저에서는 문서의 visibilitychange가 창까지 올라간다. 서버 값 캐시는 창에서 듣는다
  document.addEventListener('visibilitychange', (e) => window.fire('visibilitychange', e));
  await s.until(() => server.count('GET', COUNT_PATH) >= 1, '첫 수 묻기');
  await s.settle();
  return {
    s,
    asked: () => server.count('GET', COUNT_PATH),
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

/* ---------- UN-12 무엇이 언제 보이는가 ---------- */

for (const [n, phase, prefix] of [['①', 'OCCURRED', '[발생]'], ['②', 'ONGOING', '[진행]'], ['③', 'RESOLVED', '[해결]']]) {
  test(`UN-12 ${n} 띄울 공지가 오면 팝업에 "${prefix} 제목"과 본문·시각(KST)이 보이고, 코드 값은 보이지 않는다`, async (t) => {
    const { s } = await openAt(t, urgentServer([urgentOf(1, { phase })]));
    await appears(s, `${prefix} 결제 확정이 늦어지고 있습니다`);
    const text = words(popup(s));
    for (const word of [/긴급 공지/, /결제 대행사 응답이 늦습니다\./, /12\/23\(수\)|12월 23일\(수\)/, /00:30 KST/]) assert.match(text, word);
    assert.doesNotMatch(text, /OCCURRED|ONGOING|RESOLVED|undefined|null|—|2026-12/);
    assert.equal(inboxBadge(s), '1');
  });
}

/** 사람이 보는 줄. white-space가 줄바꿈을 살리는 자리의 \n, <br>, 문단 나눔만 줄을 바꾼다 */
function linesOf(node, keeps = false) {
  const style = String(node.props.style?.whiteSpace ?? node.getAttribute('class') ?? '');
  const now = /\bpre(-line|-wrap)?\b|break-spaces/.test(style) || keeps;
  const text = node.children.map((c) => (typeof c === 'string' ? (now ? c : c.replace(/\s+/g, ' ')) : c.tag === 'br' ? '\n' : ['p', 'div', 'li', 'h2'].includes(c.tag) ? `\n${linesOf(c, now)}\n` : linesOf(c, now))).join('');
  return node.tag === 'root' || isModal(node) ? text.split('\n').map((l) => l.trim()).filter(Boolean) : text;
}

test('UN-12 ④ 본문의 줄바꿈은 줄로 보이고, HTML 꼴 글자는 해석하지 않고 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const body = '첫 줄입니다.\n<img src=x onerror=alert(1)>&amp;<b>둘째</b>\n\n다음 안내는 16:00입니다.';
  const { s } = await openAt(t, urgentServer([urgentOf(1, { title: '<i>급함</i>', body })]));
  await appears(s, '[발생] <i>급함</i>');
  const lines = linesOf(popup(s));
  for (const line of ['첫 줄입니다.', '<img src=x onerror=alert(1)>&amp;<b>둘째</b>', '다음 안내는 16:00입니다.']) assert.ok(lines.includes(line), `'${line}'이(가) 한 줄이 아니다: ${JSON.stringify(lines)}`);
  assert.deepEqual(flat(popup(s)).filter((x) => x.tag === 'img' || x.tag === 'b' || x.props.dangerouslySetInnerHTML !== undefined).map((x) => x.tag), []);
});

for (const [n, email] of [['⑤', true], ['⑥', false]]) {
  test(`UN-12 ${n} 이메일 안내 글은 이메일도 보낸 공지에만 있다(${email ? '보냄' : '보내지 않음'})`, async (t) => {
    const { s } = await openAt(t, urgentServer([urgentOf(1, { email })]));
    await appears(s, '결제 확정이');
    if (email) assert.match(words(popup(s)), EMAILED);
    else assert.doesNotMatch(words(popup(s)), /이메일/);
  });
}

for (const [n, what, answer] of [['⑦', 'null이면', { count: 1, capped: false, urgent: null }], ['⑧', '없으면(옛 서버)', { count: 1, capped: false }]]) {
  test(`UN-12 ${n} UN-18 urgent가 ${what} 팝업이 없고 배지는 그대로다`, async (t) => {
    const { s, pass } = await openAt(t, consoleServer({ [UNREAD]: ok(answer) }));
    await pass(POLL);
    assert.equal(modals(s).length, 0);
    assert.equal(inboxBadge(s), '1');
  });
}

test('UN-12 ⑨ 이미 열린 화면에도 다음 1분 조회에 새 공지가 오면 팝업이 뜨고, 조회가 실패해도 떠 있는 팝업은 남는다', async (t) => {
  const server = urgentServer([]);
  const { s, pass } = await openAt(t, server);
  await pass(POLL);
  assert.equal(popups(s).length, 0);
  server.add(urgentOf(1));
  await pass(POLL);
  await appears(s, '[발생] 결제 확정이');
  const answer = server.routes[UNREAD];
  server.routes[UNREAD] = status(503);
  await pass(POLL);
  popup(s);
  server.routes[UNREAD] = answer;
  await pass(POLL);
  popup(s);
  assert.deepEqual(server.writes(), []);
});

/* ---------- UN-13 닫기 ---------- */

for (const [n, what, close] of [
  ['①', `[${CONFIRM}]`, (s) => press(s, CONFIRM)],
  ['②', 'Esc', (s) => s.key('Escape')],
]) {
  test(`UN-13 ${n} ${what}로 닫으면 팝업이 사라지고 그 공지의 읽음을 한 번 보내며, 배지 수를 다시 묻고 다시 뜨지 않는다`, async (t) => {
    const server = urgentServer([urgentOf(1)]);
    const { s, asked, pass } = await openAt(t, server);
    await appears(s, '결제 확정이');
    const [before, from] = [asked(), s.frames.length];
    // 답이 늦어도 바로 닫힌다
    const answer = held(server.routes[readOf(1)]);
    server.routes[readOf(1)] = answer;
    await close(s);
    assert.equal(popups(s).length, 0, '읽음의 답을 기다리느라 닫히지 않는다');
    answer.release();
    await s.until(() => asked() > before, '배지 수를 다시 묻기');
    await s.until(() => inboxBadge(s) === '', '배지가 사라짐');
    assert.deepEqual(server.writes(), [readOf(1)]);
    const closedFrom = s.frames.findIndex((f, i) => i >= from && !flat(f).some((x) => isModal(x)));
    await pass(POLL);
    assert.equal(popupFramesSince(s, closedFrom), 0, '닫은 팝업이 잠깐 다시 보였다');
    assert.deepEqual(server.writes(), [readOf(1)]);
  });
}

for (const [n, what, answer] of [['③', '500', status(500)], ['④', '연결 실패', offline], ['⑤', '404', status(404, 'notification-not-found')]]) {
  test(`UN-13 ${n} 읽음이 실패해도(${what}) 그 화면에서 같은 공지는 다시 뜨지 않고, 새 공지는 뜬다`, async (t) => {
    const server = urgentServer([urgentOf(1)], { [readOf(1)]: answer });
    const { s, pass } = await openAt(t, server);
    await appears(s, '결제 확정이');
    await press(s, CONFIRM);
    const from = s.frames.length;
    await s.until(() => server.writes().includes(readOf(1)), '읽음 보내기');
    for (let i = 0; i < 3; i += 1) await pass(POLL);
    await s.show(false);
    await s.show(true);
    assert.equal(popupFramesSince(s, from - 1), 0, '닫은 공지가 다시 떴다');
    assert.equal(inboxBadge(s), '1', '읽지 못한 알림은 배지에 남는다');
    server.add(urgentOf(2, { phase: 'RESOLVED', title: '정상으로 돌아왔습니다' }));
    await pass(POLL);
    await appears(s, '[해결] 정상으로 돌아왔습니다');
  });
}

test('UN-13 ⑥ [알림함에서 보기]는 팝업을 닫고 읽음을 보낸 뒤 알림함을 열며, 다른 화면으로 가지 않는다', async (t) => {
  const server = urgentServer([urgentOf(1)]);
  const { s } = await openAt(t, server);
  await appears(s, '결제 확정이');
  assert.equal(await press(s, TO_INBOX), null, '링크를 따라 다른 화면으로 갔다');
  assert.equal(popups(s).length, 0);
  await s.until(() => words(inboxPanel(s)).includes('[발생] 결제 확정이 늦어지고 있습니다'), '알림함의 공지');
  await s.until(() => inboxBadge(s) === '', '배지가 사라짐');
  assert.deepEqual(server.writes(), [readOf(1)]);
  assert.deepEqual(s.moves, []);
});

test('UN-13 ⑦ 알림함이 이미 열려 있을 때 [알림함에서 보기]를 누르면 알림함이 닫히지 않고 새 공지가 든 목록을 보인다', async (t) => {
  const server = urgentServer([]);
  const { s, pass } = await openAt(t, server);
  await openInbox(s);
  await s.until(() => words(inboxPanel(s)).includes('아직 알림이 없습니다'), '빈 목록');
  server.add(urgentOf(1));
  await pass(POLL);
  await appears(s, '결제 확정이');
  await press(s, TO_INBOX);
  await s.until(() => words(inboxPanel(s)).includes('[발생] 결제 확정이'), '알림함의 공지');
  assert.equal(popups(s).length, 0);
});

test('UN-13 ⑧ 팝업이 떠 있는 사이 더 새로운 공지가 와도 읽던 글이 그대로이고, 닫으면 읽던 공지만 읽음이 된 뒤 새 공지가 바로 뜬다', async (t) => {
  const server = urgentServer([urgentOf(1, { title: '첫 공지' })]);
  const { s, pass } = await openAt(t, server);
  await appears(s, '첫 공지');
  server.add(urgentOf(2, { phase: 'ONGOING', title: '둘째 공지' }));
  for (let i = 0; i < 2; i += 1) {
    await pass(POLL);
    assert.ok(words(popup(s)).includes('첫 공지') && !words(popup(s)).includes('둘째 공지'), `읽던 글이 바뀌었다: ${words(popup(s))}`);
  }
  assert.equal(inboxBadge(s), '2');
  await press(s, CONFIRM);
  // 다음 1분 조회를 기다리지 않는다
  await appears(s, '[진행] 둘째 공지');
  assert.deepEqual(server.writes(), [readOf(1)], '보지 않은 공지를 읽음으로 적었다');
  await press(s, CONFIRM);
  await s.until(() => server.writes().length === 2, '둘째 공지의 읽음');
  assert.deepEqual(server.writes(), [readOf(1), readOf(2)]);
  await pass(POLL);
  assert.equal(popups(s).length, 0);
});

test('UN-13 ⑨ 팝업이 떠 있는 사이 다른 기기에서 읽어 urgent가 null이 되어도 닫을 때까지 두고, 닫은 뒤에는 다시 뜨지 않는다', async (t) => {
  const notice = urgentOf(1);
  const server = urgentServer([notice]);
  const { s, pass } = await openAt(t, server);
  await appears(s, '결제 확정이');
  notice.readAt = '2026-12-22T15:36:00.000Z';
  for (let i = 0; i < 2; i += 1) {
    await pass(POLL);
    assert.ok(words(popup(s)).includes('결제 확정이'));
  }
  assert.equal(inboxBadge(s), '');
  await press(s, CONFIRM);
  assert.equal(popups(s).length, 0);
  await pass(POLL);
  assert.equal(popups(s).length, 0);
  assert.deepEqual(server.writes(), [readOf(1)]);
});

/* ---------- UN-14 아래 화면·초점·유휴 ---------- */

/** 글을 쓰던 화면. 다시 마운트되면 쓴 글이 사라진다 */
function Draft() {
  const [text, setText] = useState('');
  return createElement('label', null, '메모', createElement('input', { id: 'draft', value: text, onChange: (e) => setText(e.target.value) }));
}
const draftPage = { pick: () => async () => createElement(Draft) };
const draftInput = (s) => s.all((n) => n.getAttribute('id') === 'draft')[0];
const holdsFocus = (s, box) => {
  const at = s.focused();
  return at !== null && at !== undefined && box.contains(at);
};

for (const [n, what, close] of [['①', '버튼', (s) => press(s, CONFIRM)], ['②', 'Esc', (s) => s.key('Escape')]]) {
  test(`UN-14 ${n} 글을 쓰던 중에 팝업이 떠도 쓴 글이 남고 초점은 팝업 안으로 가며, ${what} 쪽으로 닫으면 쓰던 칸으로 돌아온다`, async (t) => {
    const server = urgentServer([]);
    const { s, pass } = await openAt(t, server, draftPage);
    await s.click(draftInput(s));
    await s.change(draftInput(s), '쓰던 글');
    server.add(urgentOf(1));
    await pass(POLL);
    await appears(s, '결제 확정이');
    assert.ok(holdsFocus(s, popup(s)), '초점이 팝업 안에 없다');
    assert.equal(draftInput(s).getAttribute('value'), '쓰던 글');
    // 다시 묻는 동안(1분마다 다시 그려도) 초점이 튀지 않는다
    const at = s.focused();
    await pass(POLL);
    assert.equal(s.focused(), at);
    await close(s);
    assert.equal(draftInput(s).getAttribute('value'), '쓰던 글');
    assert.equal(s.focused(), draftInput(s), '초점이 쓰던 칸으로 돌아오지 않았다');
  });
}

/** 겹친 창 가운데 맨 위의 것: 감싼 막의 z-index가 크거나, 같으면 문서에서 나중인 것 */
function topModal(s) {
  const layerOf = (n) => {
    for (let p = n; p; p = p.parent) if (p.props.style?.zIndex !== undefined) return Number(p.props.style.zIndex);
    return 0;
  };
  return modals(s).reduce((top, m) => (top === undefined || layerOf(m) >= layerOf(top) ? m : top), undefined);
}
const IDLE = '2분 뒤 자동으로 잠깁니다';
const idleShown = (s) => modals(s).some((m) => words(m).includes(IDLE));

// 유휴 경고에서 누른 Esc도 사람 입력이라 세션을 늘리고 경고를 거둔다(ADR-0505). 그 Esc가 아래에 가려진 공지까지 닫으면 안 된다
for (const [n, what, first, how, goOn] of [
  ['③', '팝업이 떠 있을 때 유휴 경고가 뜨면', true, '[계속 사용]을', (s) => s.click(buttonIn(topModal(s), '계속 사용'))],
  ['④', '유휴 경고가 떠 있을 때 공지가 오면', false, 'Esc를', (s) => s.key('Escape')],
]) {
  test(`UN-14 ${n} ${what} 유휴 경고가 위이고 초점도 거기 있으며, 거기서 ${how} 누르면 공지가 읽지 않은 채 보인다`, async (t) => {
    const server = urgentServer(first ? [urgentOf(1)] : [], { [REFRESH]: ok({}) });
    const { s, pass } = await openAt(t, server);
    for (let i = 0; i < 58; i += 1) await pass(MIN);
    await s.until(() => idleShown(s), '유휴 경고');
    if (!first) {
      server.add(urgentOf(1));
      await pass(POLL);
      assert.ok(idleShown(s));
    }
    assert.ok(words(topModal(s)).includes(IDLE), `맨 위가 유휴 경고가 아니다: ${words(topModal(s))}`);
    assert.ok(holdsFocus(s, topModal(s)), '초점이 유휴 경고 안에 없다');
    await goOn(s);
    await s.until(() => !idleShown(s), '유휴 경고가 사라짐');
    await appears(s, '결제 확정이');
    assert.deepEqual(server.writes(), [REFRESH]);
    assert.ok(holdsFocus(s, popup(s)), '유휴 경고를 닫은 뒤 초점이 팝업 안에 없다');
    await press(s, CONFIRM);
    assert.equal(popups(s).length, 0);
    assert.deepEqual(server.writes(), [REFRESH, readOf(1)]);
  });
}

test('UN-14 ⑤ 사람이 아무것도 하지 않은 동안 팝업이 떠도 유휴 시간이 늘지 않는다: 세션을 갱신하지 않고 제때 경고와 만료가 온다', async (t) => {
  const server = urgentServer([], { [REFRESH]: ok({}) });
  const { s, pass } = await openAt(t, server);
  const touched = s.localStorage.getItem(TOUCHED_KEY);
  for (let i = 0; i < 30; i += 1) await pass(MIN);
  server.add(urgentOf(1));
  await pass(POLL);
  await appears(s, '결제 확정이');
  for (let i = 0; i < 26; i += 1) await pass(MIN);
  assert.ok(!idleShown(s));
  await pass(MIN);
  await s.until(() => idleShown(s), '58분의 유휴 경고');
  await pass(2 * MIN);
  assert.equal(s.localStorage.getItem(TOUCHED_KEY), touched);
  assert.deepEqual(server.writes(), []);
  assert.deepEqual(s.moves.slice(0, 1), ['/login?next=%2Fsettings%2Faccount']);
});

test('UN-14 ⑥ 로그아웃을 보내는 동안에는 공지가 와도 뜨지 않고, 로그아웃이 실패하면 다시 뜬다', async (t) => {
  const server = urgentServer([]);
  const { s, pass } = await openAt(t, server);
  // 수를 묻는 중에 로그아웃을 누른다. 그 답에 새 공지가 있다
  const late = held(server.routes[UNREAD]);
  server.routes[UNREAD] = late;
  await pass(POLL);
  server.add(urgentOf(1));
  const logout = held(status(500));
  server.routes[LOGOUT] = logout;
  await openAccountMenu(s);
  await s.click(logoutButtons(s)[0]);
  late.release();
  // 로그아웃 요청의 시간 한도가 되기 전까지만 보낸다
  await pass(3_000);
  assert.equal(popups(s).length, 0, '로그아웃하는 중에 팝업이 떴다');
  logout.release();
  await appears(s, '결제 확정이');
});

test('UN-14 ⑦ 로그아웃이 끝나 화면을 떠나는 동안에도 공지가 뜨지 않는다', async (t) => {
  const server = urgentServer([], { [LOGOUT]: status(204) });
  const { s, pass } = await openAt(t, server);
  server.add(urgentOf(1));
  await openAccountMenu(s);
  await s.click(logoutButtons(s)[0]);
  await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
  await pass(2 * MIN);
  assert.equal(popups(s).length, 0);
});
