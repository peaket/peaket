// 파트너 콘솔의 알림함(ADR-0509, ADR-0505, d5 §3.2·§9.1, SCR-062). 계획 FEAT-partner-inbox-2026-12-22 PI-12~PI-16.
// 콘솔을 실제로 열어 누르고, 서버에 간 요청·이동·보이는 글을 본다. 시안(?state=)의 알림함은 preview-shell.test.mjs가 본다(PI-17).
// 서버 대역의 답은 docs/api/openapi.yaml의 네 경로와 core-svc의 오류 꼴(처리기의 404 notification-not-found, 예상 못한 오류의 about:blank)을 따른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, nameOf, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, everyFrame, inboxBadge, inboxButton, inboxPanel, MOCK_WORDS, NOTICES, openConsole, openInbox, READ_ALL, SESSION, sessionOf, TOUCHED_KEY, UNREAD } from '../../shared/lib/render.test.console.mjs';

const EMPTY = '아직 알림이 없습니다';
const NOT_HERE = '정산·회차 취소·긴급 공지는 아직 여기에 모이지 않습니다';
const UNREAD_MARK = '읽지 않음';
const REFRESH = 'POST /v1/partner/auth/access-tokens';
const LIST_PATH = '/v1/partner/notifications';
const COUNT_PATH = '/v1/partner/notification-unread-count';
const PRODUCTION = '0b8f1f2e-4a1d-4c1e-9b5a-000000000001';
const ENDPOINT = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000e1';
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();
const idOf = (n) => `7a1d0000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const noticeOf = (n, over = {}) => ({ notificationId: idOf(n), kind: 'PAYOUT_POSTPONED', vars: { payoutDate: '2026-12-24' }, targetId: null, createdAt: '2026-12-21T15:30:00.000Z', readAt: null, ...over });
const approved = (n, title, over = {}) => noticeOf(n, { kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: title, reapproval: false }, targetId: PRODUCTION, ...over });
const readOf = (n) => `POST ${LIST_PATH}/${idOf(n)}/read`;

/** 읽음을 기억하는 서버. 배지를 스스로 줄이든 다시 묻든 같은 수를 본다 */
function inboxServer(items, routes = {}) {
  const rows = items.map((i) => ({ ...i }));
  const mark = (pick) => () => {
    for (const r of rows.filter(pick)) r.readAt ??= '2026-12-22T02:00:00.000Z';
    return status(204)();
  };
  const reads = Object.fromEntries(rows.map((r) => [`POST ${LIST_PATH}/${r.notificationId}/read`, mark((x) => x === r)]));
  const count = () => rows.filter((r) => r.readAt === null).length;
  return consoleServer({
    [UNREAD]: () => ok({ count: Math.min(count(), 100), capped: count() >= 100 })(),
    [NOTICES]: () => ok({ items: rows, nextCursor: null })(),
    [READ_ALL]: mark(() => true),
    ...reads,
    ...routes,
  });
}
const badgeIs = (s, want) => s.until(() => inboxBadge(s) === want, `배지 '${want}'`);
const panelHas = (s, word) => s.until(() => textOf(inboxPanel(s)).includes(word), `알림함에 '${word}'`);
/** 그 글이 든 알림의 누를 자리(링크나 버튼, 없으면 글 자체) */
function itemWith(s, word) {
  const hit = flat(inboxPanel(s)).filter((n) => textOf(n).includes(word)).at(-1);
  assert.ok(hit, `알림함에 '${word}'가 없다: ${words(inboxPanel(s))}`);
  return hit.closest('a') ?? hit.closest('button') ?? hit;
}
/** 누르고 간 곳. 링크든 라우터든 문서 이동이든 구현이 고른다. 가지 않으면 null */
async function follow(s, node) {
  const before = s.moves.length;
  const link = await s.click(node);
  return link ?? s.moves.slice(before).at(-1)?.replace(/^router:/, '') ?? null;
}
const panelButton = (s, name) => s.buttons(name).find((b) => inboxPanel(s).contains(b));
const press = async (s, name) => {
  const b = panelButton(s, name);
  assert.ok(b, `알림함에 [${name}]이 없다: ${words(inboxPanel(s))}`);
  return s.click(b);
};
const noFalseWords = (s) => {
  for (const [i, frame] of everyFrame(s).entries()) for (const word of [...MOCK_WORDS, '0건', '모두 읽었습니다']) assert.ok(!frame.text.includes(word), `${i}번째 그림에 '${word}'이(가) 보인다`);
};

/* ---------- PI-12 배지 ---------- */

for (const [n, answer, badge] of [['①', { count: 3, capped: false }, '3'], ['②', { count: 99, capped: false }, '99'], ['③', { count: 100, capped: true }, '99+']]) {
  test(`PI-12 ${n} 읽지 않은 수가 ${answer.count}이면 위 바의 알림함 버튼 배지가 '${badge}'이고 버튼 이름에도 그 수가 있다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [UNREAD]: ok(answer) }) });
    await badgeIs(s, badge);
    assert.ok(nameOf(inboxButton(s)).includes(badge.replace('+', '')), nameOf(inboxButton(s)));
    // 100 이상은 세지 않은 수다. 100건이라고 말하지 않는다
    assert.ok(!nameOf(inboxButton(s)).includes('100'));
  });
}

test('PI-12 ④ 읽지 않은 알림이 0이면 버튼만 있고 배지가 없다', async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '수 묻기');
  await s.settle();
  assert.equal(inboxBadge(s), '');
  assert.doesNotMatch(nameOf(inboxButton(s)), /\d/);
});

for (const [n, what, answer] of [['⑤', '500', status(500)], ['⑥', '503', status(503)]]) {
  test(`PI-12 ${n} 수를 읽지 못하면(${what}) 배지 없이 버튼만 보이고 0건이라고 말하지 않는다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [UNREAD]: answer, [NOTICES]: ok({ items: [approved(1, '봄 연극')], nextCursor: 'bmV4dA' }) }) });
    await s.until(() => s.server.count('GET', COUNT_PATH) >= 1, '수 묻기');
    await s.settle();
    assert.equal(inboxBadge(s), '');
    assert.doesNotMatch(nameOf(inboxButton(s)), /\d/);
    // 수를 모르는 채로 열어도 모두 읽었다거나 0건이라고 하지 않는다
    await openInbox(s);
    await panelHas(s, '봄 연극');
    noFalseWords(s);
  });
}

test('PI-12 ⑦ 수를 읽는 동안에도 버튼이 있고, 시안의 3건도 0건도 보이지 않으며, 답이 오면 그 수가 된다', async (t) => {
  const answer = held(ok({ count: 7, capped: false }));
  const s = await openConsole(t, { server: consoleServer({ [UNREAD]: answer }) });
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '수 묻기');
  assert.equal(inboxBadge(s), '');
  assert.doesNotMatch(nameOf(inboxButton(s)), /\d/);
  noFalseWords(s);
  answer.release();
  await badgeIs(s, '7');
});

/* ---------- PI-13 목록 ---------- */

test('PI-13 ① 알림함을 열 때 목록을 읽고, 읽는 동안 빈 목록이라고도 실패라고도 하지 않으며, 온 차례대로 보인다', async (t) => {
  const answer = held(ok({ items: [approved(2, '봄 연극'), approved(1, '여름 페스티벌', { readAt: '2026-12-22T00:00:00.000Z' })], nextCursor: null }));
  const s = await openConsole(t, { server: consoleServer({ [UNREAD]: ok({ count: 1, capped: false }), [NOTICES]: answer }) });
  await badgeIs(s, '1');
  assert.equal(s.server.count('GET', LIST_PATH), 0, '열기 전에 목록을 읽었다');
  await openInbox(s);
  await s.until(() => s.server.count('GET', LIST_PATH) === 1, '목록 읽기');
  const loading = words(inboxPanel(s));
  assert.ok(!loading.includes(EMPTY) && !panelButton(s, '다시 시도'), loading);
  noFalseWords(s);
  answer.release();
  await panelHas(s, '봄 연극');
  const text = words(inboxPanel(s));
  assert.ok(text.indexOf('봄 연극') < text.indexOf('여름 페스티벌'), text);
  assert.ok(text.includes(NOT_HERE), text);
  assert.ok(!panelButton(s, '더 보기'), '다음 쪽이 없는데 [더 보기]가 있다');
  // 읽지 않은 것에만 표시가 있다
  assert.ok(textOf(itemWith(s, '봄 연극')).includes(UNREAD_MARK));
  assert.ok(!textOf(itemWith(s, '여름 페스티벌')).includes(UNREAD_MARK));
});

test(`PI-13 ② 알림이 없으면 "${EMPTY}"와 모이지 않는 종류를 알린다`, async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await openInbox(s);
  await panelHas(s, EMPTY);
  assert.ok(words(inboxPanel(s)).includes(NOT_HERE));
  assert.ok(!panelButton(s, '다시 시도'));
});

test('PI-13 ③ 목록을 읽지 못하면 빈 목록이라고 하지 않고 [다시 시도]를 보이며, 누르면 다시 읽는다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: status(500) }) });
  await openInbox(s);
  await s.until(() => panelButton(s, '다시 시도'), '[다시 시도]');
  assert.ok(!words(inboxPanel(s)).includes(EMPTY));
  s.server.routes[NOTICES] = ok({ items: [approved(1, '봄 연극')], nextCursor: null });
  await press(s, '다시 시도');
  await panelHas(s, '봄 연극');
  assert.ok(!panelButton(s, '다시 시도'));
});

test('PI-13 ④ 다음 쪽이 있으면 [더 보기]가 받은 커서로 이어 읽고, 실패해도 읽은 알림이 남아 다시 할 수 있다', async (t) => {
  const cursor = 'b3BhcXVl+/=';
  let fail = true;
  const pages = (req) => {
    const asked = new URLSearchParams(req.query).get('cursor');
    if (asked === null) return ok({ items: [approved(1, '봄 연극')], nextCursor: cursor })();
    assert.equal(asked, cursor);
    return fail ? status(500)() : ok({ items: [approved(2, '여름 페스티벌')], nextCursor: null })();
  };
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: pages }) });
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await press(s, '더 보기');
  await s.until(() => s.server.count('GET', LIST_PATH) === 2, '다음 쪽 읽기');
  await s.settle();
  assert.ok(words(inboxPanel(s)).includes('봄 연극'), '다음 쪽이 실패하자 읽은 알림이 사라졌다');
  fail = false;
  await press(s, /^(더 보기|다시 시도)$/);
  await panelHas(s, '여름 페스티벌');
  assert.ok(words(inboxPanel(s)).includes('봄 연극'));
  assert.ok(!panelButton(s, '더 보기'));
});

test('PI-13 ⑤ 닫았다가 다시 열면 목록을 새로 읽는다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: ok({ items: [approved(1, '봄 연극')], nextCursor: null }) }) });
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await s.click(inboxButton(s));
  assert.equal(s.all((n) => n.getAttribute('aria-label') === '알림함' && n.getAttribute('role') === 'dialog').length, 0, '닫히지 않았다');
  s.server.routes[NOTICES] = ok({ items: [approved(2, '여름 페스티벌'), approved(1, '봄 연극')], nextCursor: null });
  await openInbox(s);
  await panelHas(s, '여름 페스티벌');
  assert.equal(s.server.count('GET', LIST_PATH), 2);
});

/* ---------- PI-14 글과 가는 곳, PI-15 읽음과 이동 ---------- */

const KINDS = [
  { n: '①', kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: '봄 연극', reapproval: false }, targetId: PRODUCTION, title: '판매가 승인되었습니다', also: ['봄 연극'], to: `/events/${PRODUCTION}` },
  { n: '②', kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: '봄 연극', reapproval: true }, targetId: PRODUCTION, title: '변경한 내용이 승인되었습니다', also: ['봄 연극'], to: `/events/${PRODUCTION}` },
  { n: '③', kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '봄 연극', reason: '신고번호 누락', reapproval: false }, targetId: PRODUCTION, title: '판매 승인이 반려되었습니다', also: ['봄 연극', '신고번호 누락'], to: `/events/${PRODUCTION}/sale-review` },
  { n: '④', kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '봄 연극', reason: '포스터 교체', reapproval: true }, targetId: PRODUCTION, title: '변경 승인이 반려되었습니다', also: ['봄 연극', '포스터 교체'], to: `/events/${PRODUCTION}/sale-review` },
  { n: '⑤', kind: 'SELLER_CHANGE_DECIDED', vars: { result: 'APPROVED' }, targetId: null, title: '판매자 정보 변경이 반영되었습니다', to: '/settings/seller' },
  { n: '⑥', kind: 'SELLER_CHANGE_DECIDED', vars: { result: 'REJECTED' }, targetId: null, title: '판매자 정보 변경이 반려되었습니다', to: '/settings/seller' },
  { n: '⑦', kind: 'WEBHOOK_DELIVERY_FAILED', vars: { date: '2026-12-22' }, targetId: ENDPOINT, title: '웹훅을 받지 못한 건이 있습니다', to: '/settings/webhooks' },
  { n: '⑧', kind: 'WEBHOOK_DISABLED', vars: {}, targetId: ENDPOINT, title: '계속 실패해 웹훅 보내기를 멈췄습니다', to: '/settings/webhooks' },
  { n: '⑨', kind: 'PAYOUT_POSTPONED', vars: { payoutDate: '2026-12-24' }, targetId: null, title: '정산 지급일이 바뀌었습니다', to: '/settings/payout' },
];
for (const { n, kind, vars, targetId, title, also = [], to } of KINDS) {
  test(`PI-14 ${n} PI-15 ${kind}은 "${title}"로 보이고, 누르면 읽음을 보내고 ${to}로 간다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind, vars, targetId })]) });
    await openInbox(s);
    await panelHas(s, title);
    const text = words(inboxPanel(s));
    // 만든 시각 15:30Z는 KST로 다음 날 00:30이다
    for (const word of [...also, '12/22', '00:30']) assert.ok(text.includes(word), `'${word}'이(가) 없다: ${text}`);
    assert.equal(await follow(s, itemWith(s, title)), to);
    await s.until(() => s.server.writes().length > 0, '읽음 보내기');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
  });
}

test('PI-14 ⑩ 모르는 종류는 건너뛰지 않고 "새 알림이 있습니다"로 보이고, 눌러도 다른 화면으로 가지 않는다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'STATEMENT_NOTIFIED', vars: {}, targetId: PRODUCTION })]) });
  await openInbox(s);
  await panelHas(s, '새 알림이 있습니다');
  assert.ok(!words(inboxPanel(s)).includes('STATEMENT_NOTIFIED'));
  assert.equal(await follow(s, itemWith(s, '새 알림이 있습니다')), null);
});

test('PI-14 ⑪ 반려 사유와 공연 이름의 태그는 해석하지 않고 글자 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const reason = '<img src=x onerror=alert(1)>&amp;<b>굵게</b>';
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '<i>봄</i>', reason, reapproval: false }, targetId: PRODUCTION })]) });
  await openInbox(s);
  await panelHas(s, reason);
  assert.ok(textOf(inboxPanel(s)).includes('<i>봄</i>'));
  assert.deepEqual(flat(inboxPanel(s)).filter((x) => x.tag === 'img' || x.props.dangerouslySetInnerHTML !== undefined).map((x) => x.tag), []);
});

test('PI-15 ① 하나를 누르면 그 알림만 읽음이 되고 배지가 하나 준다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')]) });
  await badgeIs(s, '2');
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await s.click(itemWith(s, '봄 연극'));
  await badgeIs(s, '1');
  assert.deepEqual(s.server.writes(), [readOf(1)]);
});

for (const [n, what, answer] of [['②', '500', status(500)], ['③', '연결 실패', offline], ['④', '404', status(404, 'notification-not-found')]]) {
  test(`PI-15 ${n} 읽음이 실패해도(${what}) 그 화면으로 간다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극')], { [readOf(1)]: answer }) });
    await openInbox(s);
    await panelHas(s, '봄 연극');
    assert.equal(await follow(s, itemWith(s, '봄 연극')), `/events/${PRODUCTION}`);
    await s.until(() => s.server.writes().length > 0, '읽음 보내기');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
  });
}

test('PI-15 ⑤ [모두 읽음]은 성공하면 배지와 읽지 않음 표시가 모두 사라진다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')]) });
  await badgeIs(s, '2');
  await openInbox(s);
  await panelHas(s, UNREAD_MARK);
  await press(s, '모두 읽음');
  await badgeIs(s, '');
  await s.until(() => !textOf(inboxPanel(s)).includes(UNREAD_MARK), '표시가 사라짐');
  assert.ok(words(inboxPanel(s)).includes('봄 연극'));
  assert.deepEqual(s.server.writes(), [READ_ALL]);
});

for (const [n, what, answer] of [['⑥', '500', status(500)], ['⑦', '연결 실패', offline]]) {
  test(`PI-15 ${n} [모두 읽음]이 실패하면(${what}) 배지와 표시가 그대로 남고 알리며, 다시 누를 수 있다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')], { [READ_ALL]: answer }) });
    await badgeIs(s, '2');
    await openInbox(s);
    await panelHas(s, UNREAD_MARK);
    assert.equal(s.alerts(), '');
    await press(s, '모두 읽음');
    await s.until(() => s.alerts() !== '', '실패 알림');
    assert.equal(inboxBadge(s), '2');
    for (const title of ['봄 연극', '여름 페스티벌']) assert.ok(textOf(itemWith(s, title)).includes(UNREAD_MARK), `${title}의 표시가 사라졌다`);
    await press(s, '모두 읽음');
    await s.until(() => s.server.count('POST', '/v1/partner/notification-read-all') === 2, '다시 보내기');
  });
}

/* ---------- PI-16 1분마다 묻기 ---------- */

const MIN = 60_000;
/** 멈춘 시계로 콘솔을 연다. pass(ms)는 그만큼 시간을 보내고 화면을 맞춘다 */
async function openAt(t, server) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T02:00:00Z') });
  const s = await openConsole(t, { server });
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '첫 수 묻기');
  await s.settle();
  return {
    s,
    asked: () => s.server.count('GET', COUNT_PATH),
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

test('PI-16 ① 화면이 보이는 동안 1분마다 수를 다시 묻고 배지를 바꾼다', async (t) => {
  const { s, asked, pass } = await openAt(t, consoleServer({ [UNREAD]: ok({ count: 1, capped: false }) }));
  await pass(59_000);
  assert.equal(asked(), 1, '1분이 되기 전에 다시 물었다');
  s.server.routes[UNREAD] = ok({ count: 4, capped: false });
  await pass(1_000);
  assert.equal(asked(), 2);
  assert.equal(inboxBadge(s), '4');
  await pass(MIN);
  await pass(MIN);
  assert.equal(asked(), 4);
  assert.equal(s.server.count('GET', LIST_PATH), 0, '목록까지 주기로 읽는다');
});

test('PI-16 ② 화면이 숨으면 묻지 않고, 다시 보이면 바로 한 번 묻고 1분마다 한 번씩만 잇는다', async (t) => {
  const { s, asked, pass } = await openAt(t, consoleServer());
  await s.show(false);
  for (let i = 0; i < 5; i += 1) await pass(MIN);
  assert.equal(asked(), 1, '숨은 화면이 물었다');
  await s.show(true);
  await s.until(() => asked() === 2, '다시 보이면 바로 묻기');
  // 숨기고 보이기를 되풀이해도 주기가 겹쳐 쌓이지 않는다
  await s.show(false);
  await s.show(true);
  await s.until(() => asked() === 3, '다시 보이면 바로 묻기');
  await pass(MIN);
  assert.equal(asked(), 4);
  await pass(MIN);
  assert.equal(asked(), 5);
});

test('PI-16 ③ 한 번 실패해도 다음 주기에 다시 물어 배지가 돌아온다', async (t) => {
  const { s, pass } = await openAt(t, consoleServer({ [UNREAD]: status(500) }));
  assert.equal(inboxBadge(s), '');
  s.server.routes[UNREAD] = ok({ count: 2, capped: false });
  await pass(MIN);
  await badgeIs(s, '2');
});

test('PI-16 ④ 사람이 아무것도 하지 않은 동안 주기 조회가 401을 받아도 세션을 늘리지 않고 로그인 화면으로 보내지 않는다', async (t) => {
  // 문서를 연 것은 사람 동작이라 첫 401은 갱신한다(ADR-0505 결정 1). 그 뒤로는 입력이 없다
  let expired = true;
  const session = () => (expired ? ((expired = false), status(401)()) : ok(sessionOf())());
  const { s, asked, pass } = await openAt(t, consoleServer({ [SESSION]: session, [REFRESH]: ok({}) }));
  await s.until(() => s.server.writes().length === 1, '문서를 연 뒤의 갱신');
  await s.settle();
  const touched = s.localStorage.getItem(TOUCHED_KEY);
  s.server.routes[UNREAD] = status(401);
  s.server.routes[REFRESH] = status(401);
  for (let i = 0; i < 3; i += 1) await pass(MIN);
  await s.show(false);
  await s.show(true);
  assert.ok(asked() >= 4, `401 뒤로 묻지 않았다(${asked()}번)`);
  assert.deepEqual(s.server.writes(), [REFRESH], '자동 조회가 세션을 늘렸다');
  assert.equal(s.localStorage.getItem(TOUCHED_KEY), touched);
  assert.deepEqual(s.moves, []);
});
