// 관제의 파트너 긴급 공지 보내기와 발송 이력(ADR-0518 결정 1·9, d5 §7.16, SCR-068). 계획 FEAT-partner-urgent-notice-2026-12-22 UN-16.
// 연결 화면을 실제로 열어 쓰고 누르고, 서버에 간 요청과 보이는 글을 본다. 서버 대역의 답은 docs/api/openapi.yaml PartnerNotice·PartnerNoticePage와 ops-svc의 오류 꼴을 따른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isOff, nameOf, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

process.env.TZ = 'America/New_York';

const PATH = '/v1/ops/partner-notices';
const LIST = `GET ${PATH}`;
const SEND = `POST ${PATH}`;
const EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000f1';
const EVENT_TITLE = 'LUMEN 콘서트 2026 서울';
const ROUND = 5_000;
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();

let made = 0;
/** 이력의 공지 한 건 */
const noticeOf = (deliveryStatus, over = {}) => ({
  noticeId: `7a1d0000-0000-4000-8000-${String((made += 1)).padStart(12, '0')}`,
  targetKind: 'ALL',
  eventId: null,
  phase: 'OCCURRED',
  title: '결제 지연',
  body: '결제 대행사 응답이 늦습니다.',
  channels: ['CONSOLE_POPUP'],
  sentBy: { adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', displayName: null, role: 'operator' },
  sentAt: '2026-12-22T02:00:00.000Z',
  recipientCount: deliveryStatus === 'DELIVERED' ? 3 : null,
  deliveryStatus,
  ...over,
});
/** 보낸 공지를 기억하는 서버. 보낸 요청의 머리와 본문을 sent에 모은다 */
function opsServer({ notices = [], role = 'operator', routes = {} } = {}) {
  const sent = [];
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ role, displayName: '민호', designations: [] }),
    'GET /v1/ops/events': ok({ items: [{ eventId: EVENT_ID, title: EVENT_TITLE, startsAt: '2026-12-25T09:00:00.000Z', openAt: '2026-11-01T00:00:00.000Z', saleEndsAt: '2026-12-25T00:00:00.000Z', status: 'SCHEDULED' }], hasMore: false }),
    [LIST]: () => ok({ items: [...notices], nextCursor: null })(),
    [SEND]: (req) => {
      const notice = noticeOf('PENDING', JSON.parse(req.body));
      notices.unshift(notice);
      return new Response(JSON.stringify(notice), { status: 202, headers: { 'content-type': 'application/json' } });
    },
    ...routes,
  });
  const inner = server.fetch;
  server.fetch = function fetch(input, init = {}) {
    if (init.method === 'POST') sent.push({ key: new Headers(init.headers).get('idempotency-key'), body: JSON.parse(init.body) });
    return inner.call(server, input, init);
  };
  return Object.assign(server, { sent, notices });
}
async function openNotices(t, server, over = {}) {
  const s = await openConsolePage(t, { server, module: 'pages/notices/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/notices?tab=partner', ...over });
  await s.until(() => server.count('GET', PATH) >= 1, '이력 읽기');
  await s.settle();
  return s;
}
/** 멈춘 시계로 연다 */
async function openAt(t, server, over) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T02:00:03Z') });
  const s = await openNotices(t, server, over);
  return {
    s,
    asked: () => server.count('GET', PATH),
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

const byId = (s, id) => {
  const [found] = s.all((n) => n.getAttribute('id') === id);
  assert.ok(found, `#${id}가 없다: ${s.text()}`);
  return found;
};
const named = (s, name) => s.all((n) => n.getAttribute('name') === name)[0];
async function checkEmail(s) {
  named(s, 'channel-email').props.onChange({ target: { checked: true }, currentTarget: { checked: true } });
  await s.settle();
}
/** 대상을 회차의 파트너로 바꾸고, 고르기 창에서 그 회차를 고른다 */
async function pickEvent(s) {
  await s.change(byId(s, 'pn-target'), 'EVENT');
  await s.click(s.button(/회차를 골라 주세요/));
  await s.until(() => s.buttons(new RegExp(EVENT_TITLE)).length === 1, '회차 목록');
  await s.click(s.button(new RegExp(EVENT_TITLE)));
}
async function write(s, { title = '결제 지연', body = '결제 대행사 응답이 늦습니다.', eventId, email = false } = {}) {
  if (eventId !== undefined) await pickEvent(s);
  await s.change(byId(s, 'pn-phase'), 'OCCURRED');
  await s.change(byId(s, 'pn-title'), title);
  await s.change(byId(s, 'pn-body'), body);
  if (email) await checkEmail(s);
}
const dialogs = (s) => s.all((n) => ['dialog', 'alertdialog'].includes(n.getAttribute('role')) && n.getAttribute('aria-modal') === 'true');
const dialog = (s) => {
  const found = dialogs(s);
  assert.equal(found.length, 1, `확인 창이 하나가 아니다(${found.length}개): ${s.text()}`);
  return found[0];
};
const buttonIn = (box, name) => {
  const found = flat(box).filter((n) => n.tag === 'button' && name.test(nameOf(n)));
  assert.equal(found.length, 1, `창에 ${name} 버튼이 하나가 아니다: ${words(box)}`);
  return found[0];
};
const confirmButton = (s) => buttonIn(dialog(s), /보내|보냅/);
const cancelButton = (s) => buttonIn(dialog(s), /취소|닫기|돌아가기/);
/** 화면의 [보내기]. 창 안의 버튼은 빼고 본다 */
const sendButton = (s) => {
  const found = s.buttons('보내기').filter((b) => !dialogs(s).some((d) => d.contains(b)));
  assert.equal(found.length, 1, `[보내기]가 하나가 아니다. 있는 버튼: ${s.all((n) => n.tag === 'button').map(nameOf).join(' | ')}`);
  return found[0];
};
const ask = async (s) => {
  await s.click(sendButton(s));
  return dialog(s);
};
/** 발송 이력에서 그 제목이 든 줄. 칸 사이를 띄운다(시각과 판매자 수가 붙어 다른 수로 읽히지 않게) */
const rowOf = (s, title) => {
  const hit = s.all((n) => (n.tag === 'tr' || n.tag === 'article' || n.tag === 'li') && words(n).includes(title));
  assert.equal(hit.length, 1, `'${title}' 줄이 하나가 아니다: ${s.text()}`);
  return hit[0].children.map((c) => (typeof c === 'string' ? c : words(c))).join(' ');
};

test('UN-16 ① 화면은 [보내기]와 발송 이력을 보이고, 전달되지 않는다던 옛 글이 없다', async (t) => {
  const s = await openNotices(t, opsServer());
  sendButton(s);
  assert.ok(s.all((n) => /^h\d$/.test(n.tag) && words(n).includes('발송 이력')).length >= 1, `'발송 이력' 제목이 없다: ${s.text()}`);
  assert.doesNotMatch(s.text(), /전달 안 됨|아직 파트너에게 전달되지|저장만|저장하기|저장한 (공지|시각)|따로 연락/);
});

test('UN-16 ② [보내기]를 누르면 대상·채널·제목을 보이는 확인 창이 뜨고, 확인하기 전에는 보내지 않으며, 취소하면 쓴 글이 남는다', async (t) => {
  const server = opsServer();
  const s = await openNotices(t, server);
  await write(s, { email: true });
  const text = words(await ask(s));
  for (const word of ['전체 파트너', '콘솔 팝업', '이메일', '[발생] 결제 지연']) assert.ok(text.includes(word), `'${word}'이(가) 없다: ${text}`);
  assert.deepEqual(server.sent, []);
  await s.click(cancelButton(s));
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(server.sent, []);
  assert.equal(byId(s, 'pn-title').getAttribute('value'), '결제 지연');
});

test('UN-16 ③ 회차의 파트너에게 보낼 때는 창에 그 회차가 보이고, 고르지 않은 채널은 보낸다고 하지 않으며, Esc로 닫아도 보내지 않는다', async (t) => {
  const server = opsServer();
  const s = await openNotices(t, server);
  await write(s, { eventId: EVENT_ID });
  const text = words(await ask(s));
  for (const word of ['회차의 파트너', EVENT_TITLE, '콘솔 팝업']) assert.ok(text.includes(word), `'${word}'이(가) 없다: ${text}`);
  assert.ok(!text.includes('전체 파트너'), text);
  assert.ok(!/이메일/.test(text) || /이메일[^.]{0,8}보내지 않/.test(text), `고르지 않은 이메일을 보낸다고 한다: ${text}`);
  await s.key('Escape');
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(server.sent, []);
});

test('UN-16 ④ 값이 모자라면 [보내기]를 눌러도 확인 창이 뜨지 않고 보내지 않는다', async (t) => {
  const server = opsServer();
  const s = await openNotices(t, server);
  await write(s, { title: '' });
  await s.click(sendButton(s));
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(server.sent, []);
});

test('UN-16 ⑤ 확인하면 쓴 그대로 한 번 보내고, 답이 오기 전에 몇 번을 더 눌러도 한 번이며, 끝나면 창이 닫히고 쓴 글이 비고 이력에 보내는 중으로 뜬다', async (t) => {
  const server = opsServer();
  const answer = held(server.routes[SEND]);
  server.routes[SEND] = answer;
  const s = await openNotices(t, server);
  await write(s, { eventId: EVENT_ID, email: true });
  await ask(s);
  const confirm = confirmButton(s);
  // 다시 그리기 전에 두 번, 다시 그린 뒤에 또 누른다
  await Promise.all([s.click(confirm), s.click(confirm)]);
  for (const d of dialogs(s)) for (const b of flat(d).filter((n) => n.tag === 'button' && /보내|보냅/.test(nameOf(n)))) await s.click(b);
  assert.equal(server.sent.length, 1);
  answer.release();
  await s.until(() => dialogs(s).length === 0 && byId(s, 'pn-title').getAttribute('value') === '', '창이 닫히고 쓴 글이 빔');
  await s.until(() => s.all((n) => n.tag === 'tr' && words(n).includes('결제 지연')).length === 1, '이력의 새 줄');
  assert.match(rowOf(s, '결제 지연'), /보내는 중/);
  assert.deepEqual(server.sent.map((x) => x.body), [{ targetKind: 'EVENT', eventId: EVENT_ID, phase: 'OCCURRED', title: '결제 지연', body: '결제 대행사 응답이 늦습니다.', channels: ['CONSOLE_POPUP', 'EMAIL'] }]);
  assert.match(server.sent[0].key, /^[0-9a-f-]{36}$/);
  assert.doesNotMatch(s.text(), /전달되지(는)? 않았습니다/);
});

/** 확인하고, 실패든 성공이든 끝날 때까지 둔다. 창이 열려 있으면 거기서, 닫혔으면 [보내기]부터 누른다 */
async function confirmSend({ s, pass }, server) {
  const before = server.sent.length;
  if (dialogs(s).length === 0) await ask(s);
  await s.click(confirmButton(s));
  // api-client는 끊긴 요청을 같은 키로 스스로 다시 보내기도 한다. 그것까지 끝나게 둔다
  for (let i = 0; i < 20; i += 1) await pass(1_000);
  assert.ok(server.sent.length > before, '보내지 않았다');
}
const closeDialog = async (s) => {
  if (dialogs(s).length > 0) await s.click(cancelButton(s));
  assert.equal(dialogs(s).length, 0);
};
const keysOf = (requests) => new Set(requests.map((x) => x.key));

for (const [n, what, answer] of [['⑥', '503', status(503)], ['⑦', '연결 실패(답을 잃음)', offline]]) {
  test(`UN-16 ${n} 보내기가 실패하면(${what}) 알리고 쓴 글이 남으며, 바로 다시 누르든 창을 닫고 처음부터 다시 보내든 같은 멱등 키이고, 끝난 뒤에 쓴 같은 글은 새 키다`, async (t) => {
    const server = opsServer();
    const send = server.routes[SEND];
    server.routes[SEND] = answer;
    const page = await openAt(t, server);
    const { s } = page;
    await write(s);
    await confirmSend(page, server);
    await s.until(() => s.alerts() !== '', '실패 알림');
    assert.equal(byId(s, 'pn-title').getAttribute('value'), '결제 지연');
    await confirmSend(page, server);
    assert.equal(keysOf(server.sent).size, 1, '바로 다시 누르자 새 멱등 키로 보냈다');
    // 창을 닫고 [보내기]부터 다시. 두 번 해 창을 여는 것이 키를 바꾸지 않는지 본다
    for (let i = 0; i < 2; i += 1) {
      await closeDialog(s);
      await confirmSend(page, server);
    }
    assert.equal(keysOf(server.sent).size, 1, '창을 닫고 같은 글을 다시 보내자 새 멱등 키로 보냈다');
    await closeDialog(s);
    server.routes[SEND] = send;
    await confirmSend(page, server);
    assert.equal(keysOf(server.sent).size, 1, '마지막 다시 보내기가 새 멱등 키다');
    await s.until(() => dialogs(s).length === 0, '창이 닫힘');
    await write(s);
    await confirmSend(page, server);
    assert.equal(keysOf(server.sent.slice(-2)).size, 2, '새로 쓴 공지가 앞 공지와 같은 멱등 키로 갔다');
  });
}

for (const [n, what, change] of [
  ['⑭', '제목만', (s) => s.change(byId(s, 'pn-title'), '결제 지연(고침)')],
  ['⑮', '본문만', (s) => s.change(byId(s, 'pn-body'), '고친 본문입니다.')],
  ['⑯', '말머리만', (s) => s.change(byId(s, 'pn-phase'), 'ONGOING')],
  ['⑰', '채널만', (s) => checkEmail(s)],
  ['⑱', '대상만(전체 → 회차)', pickEvent],
]) {
  test(`UN-16 ${n} 실패한 뒤 ${what} 고쳐 보내면 새 멱등 키다(같은 키면 서버가 422로 거절한다)`, async (t) => {
    const server = opsServer({ routes: { [SEND]: status(503) } });
    const page = await openAt(t, server);
    await write(page.s);
    await confirmSend(page, server);
    const [first] = server.sent;
    await closeDialog(page.s);
    await change(page.s);
    await confirmSend(page, server);
    const last = server.sent.at(-1);
    assert.notDeepEqual(last.body, first.body);
    assert.notEqual(last.key, first.key);
  });
}

test("UN-16 ⑧ 이력은 '보내는 중'·'N곳에 보냄'·'전달되지 않음'을 구별하고 코드 값은 보이지 않는다", async (t) => {
  const notices = [noticeOf('PENDING', { title: '하나' }), noticeOf('DELIVERED', { title: '둘', recipientCount: 128 }), noticeOf('DELIVERED', { title: '셋', recipientCount: 0 }), noticeOf('NOT_DELIVERED', { title: '넷' })];
  const s = await openNotices(t, opsServer({ notices }));
  const states = [/보내는 중/, /\d+곳에 보냄/, /전달되지 않음/];
  const seen = Object.fromEntries(['하나', '둘', '셋', '넷'].map((title) => [title, states.map((re) => re.exec(rowOf(s, title))?.[0]).filter(Boolean)]));
  assert.deepEqual(seen, { 하나: ['보내는 중'], 둘: ['128곳에 보냄'], 셋: ['0곳에 보냄'], 넷: ['전달되지 않음'] });
  assert.doesNotMatch(s.text(), /PENDING|DELIVERED|null|undefined/);
});

test('SCR-068 이력은 누구에게 보냈는지를 회차 ID가 아니라 공연 이름으로 보인다', async (t) => {
  const notices = [noticeOf('DELIVERED', { title: '하나', targetKind: 'EVENT', eventId: EVENT_ID }), noticeOf('DELIVERED', { title: '둘' })];
  const s = await openNotices(t, opsServer({ notices }));
  assert.match(rowOf(s, '하나'), new RegExp(EVENT_TITLE));
  assert.match(rowOf(s, '둘'), /전체 파트너/);
  assert.ok(!s.text().includes(EVENT_ID));
});

test('UN-16 ⑲ 이력의 보낸 시각은 KST다: UTC로 오후 3시 반에 보낸 공지는 다음 날 00:30으로 보인다', async (t) => {
  const s = await openNotices(t, opsServer({ notices: [noticeOf('DELIVERED', { sentAt: '2026-12-22T15:30:00.000Z' })] }));
  const row = rowOf(s, '결제 지연');
  assert.match(row, /(?<!\d)12(-|\/|월 )23(?!\d)[^\d]*00:30/);
  assert.doesNotMatch(row, /15:30|12(-|\/|월 )22/);
});

test('UN-16 ⑨ 휴대폰에서도 이력의 상태를 보이고 보낼 수는 없다', async (t) => {
  const s = await openNotices(t, opsServer({ notices: [noticeOf('NOT_DELIVERED', { title: '넷' }), noticeOf('DELIVERED', { title: '둘' })] }), { wide: false });
  assert.match(rowOf(s, '넷'), /전달되지 않음/);
  assert.match(rowOf(s, '둘'), /3곳에 보냄/);
  assert.equal(s.buttons('보내기').length, 0);
  assert.doesNotMatch(s.text(), /전달 안 됨|저장한 공지|최근 저장한/);
});

test('UN-16 ⑩ 보내는 중인 줄이 있으면 5초마다 이력을 다시 읽어 상태를 바꾸고, 끝나면 멈추며, 그동안 쓰던 글이 남는다', async (t) => {
  const pending = noticeOf('PENDING');
  const server = opsServer({ notices: [pending] });
  const { s, asked, pass } = await openAt(t, server);
  await s.change(byId(s, 'pn-title'), '쓰던 제목');
  const first = asked();
  await pass(ROUND - 100);
  assert.equal(asked(), first, '5초가 되기 전에 다시 읽었다');
  await pass(100);
  assert.equal(asked(), first + 1);
  // 한 번 실패해도 이력이 남고 다음 바퀴에 잇는다
  const list = server.routes[LIST];
  server.routes[LIST] = status(503);
  await pass(ROUND);
  assert.match(rowOf(s, '결제 지연'), /보내는 중/);
  const failedAt = asked();
  server.routes[LIST] = list;
  Object.assign(pending, { deliveryStatus: 'DELIVERED', recipientCount: 3 });
  await pass(ROUND);
  assert.ok(asked() > failedAt, '한 번 실패하자 멈췄다');
  assert.match(rowOf(s, '결제 지연'), /3곳에 보냄/);
  assert.equal(byId(s, 'pn-title').getAttribute('value'), '쓰던 제목');
  const done = asked();
  for (let i = 0; i < 4; i += 1) await pass(ROUND);
  assert.equal(asked(), done, '끝난 뒤에도 다시 읽는다');
});

test('UN-16 ⑪ 보내는 중인 줄이 없으면 다시 읽지 않고, 보낸 뒤에는 끝날 때까지 다시 읽는다', async (t) => {
  const server = opsServer({ notices: [noticeOf('NOT_DELIVERED', { title: '옛 공지' })] });
  const { s, asked, pass } = await openAt(t, server);
  const first = asked();
  for (let i = 0; i < 4; i += 1) await pass(ROUND);
  assert.equal(asked(), first, '보내는 중인 줄이 없는데 다시 읽는다');
  await write(s);
  await ask(s);
  await s.click(confirmButton(s));
  await s.until(() => server.notices.length === 2 && asked() > first, '보낸 뒤 이력 읽기');
  await s.settle();
  Object.assign(server.notices[0], { deliveryStatus: 'NOT_DELIVERED' });
  await pass(ROUND);
  await pass(ROUND);
  assert.match(rowOf(s, '결제 지연'), /전달되지 않음/);
  const done = asked();
  for (let i = 0; i < 4; i += 1) await pass(ROUND);
  assert.equal(asked(), done);
});

test('UN-16 ⑫ 다른 탭으로 옮기면 이력을 다시 읽지 않는다', async (t) => {
  const server = opsServer({ notices: [noticeOf('PENDING')], routes: { 'GET /v1/ops/notice-templates': ok({ items: [], nextCursor: null }) } });
  const { s, asked, pass } = await openAt(t, server);
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && words(n).includes('대기실 공지 템플릿'))[0]);
  const left = asked();
  for (let i = 0; i < 3; i += 1) await pass(ROUND);
  assert.equal(asked(), left);
});

test('UN-16 ⑬ 제목과 본문의 태그는 확인 창과 이력에서 글자 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const title = '<img src=x onerror=alert(1)>';
  const s = await openNotices(t, opsServer({ notices: [noticeOf('DELIVERED', { title: '<b>옛것</b>', body: title })] }));
  await write(s, { title });
  assert.ok(words(await ask(s)).includes(title));
  assert.ok(s.text().includes('<b>옛것</b>'));
  assert.equal(s.all((n) => ['img', 'b'].includes(n.tag) || n.props.dangerouslySetInnerHTML !== undefined).length, 0);
  assert.ok(!isOff(confirmButton(s)));
});
