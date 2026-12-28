// N-T15 웹훅 연동(SCR-025, docs/features/notify.md §9)을 실제로 열고 누른다: 주소 바꾸기, 등록, 비밀 한 번 보기, 끄기, 다시 보내기.
// 서버 대역은 core-svc modules/notify(application/webhooks.ts)처럼 판이 다르면 412, 역할이 모자라면 이름 없는 403으로 답한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, flat, held, nameOf, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { blocked, consoleServer, MEMBER, openConsole } from '../../shared/lib/render.test.console.mjs';

const [A, B, C, D1, D2] = [1, 2, 3, 4, 5].map((n) => `0190f3a1-7c2e-7a00-8000-0000000025${String(n).padStart(2, '0')}`);
const HOOKS = '/v1/partner/webhooks';
const LIST = `GET ${HOOKS}`;
const CREATE = `POST ${HOOKS}`;
const PATCH = (id) => `PATCH ${HOOKS}/${id}`;
const ROTATE = (id) => `POST ${HOOKS}/${id}/secret-rotations`;
const TEST = (id) => `POST ${HOOKS}/${id}/test-deliveries`;
const DELIVERIES = (id) => `GET ${HOOKS}/${id}/deliveries`;
const REDELIVER = (id) => `POST /v1/partner/webhook-deliveries/${id}/redeliveries`;
const SECRET = 'whsec_FRESH0123456789';

const endpointOf = (endpointId, url, over = {}) => ({ endpointId, url, eventTypes: ['order.confirmed'], status: 'ACTIVE', disabledReason: null, secretIssuedAt: '2026-12-01T00:00:00Z', previousSecretValidUntil: null, version: 3, ...over });
const deliveryOf = (deliveryId, over = {}) => ({ deliveryId, webhookId: `evt_${deliveryId.slice(-2)}`, eventType: 'order.confirmed', status: 'DEAD', attemptCount: 8, lastHttpStatus: 500, lastError: null, nextAttemptAt: null, createdAt: '2026-12-20T00:00:00Z', finishedAt: '2026-12-21T00:00:00Z', ...over });

/** 주소 표를 든 서버. 고치면 판이 오르고 목록에 보인다 */
function hookServer(routes = {}) {
  const db = [endpointOf(A, 'https://a.example/hook'), endpointOf(B, 'https://b.example/hook', { eventTypes: ['event.sold_out', 'payout.failed'], version: 7 })];
  const patch = (id) => (req) => {
    const at = db.findIndex((e) => e.endpointId === id);
    if (req.headers['if-match'] !== `"${db[at].version}"`) return status(412, 'precondition-failed')();
    db[at] = { ...db[at], ...JSON.parse(req.body), version: db[at].version + 1 };
    return ok(db[at])();
  };
  const create = (req) => {
    const made = endpointOf(C, '', { ...JSON.parse(req.body), version: 1 });
    db.push(made);
    return done(201, { ...made, secret: SECRET })();
  };
  const real = {
    [LIST]: () => ok({ items: db.map((e) => ({ ...e })), nextCursor: null })(),
    [CREATE]: create,
    ...Object.fromEntries([A, B].map((id) => [PATCH(id), patch(id)])),
    ...Object.fromEntries([A, B].map((id) => [ROTATE(id), done(201, { secret: SECRET, previousSecretValidUntil: '2026-12-28T00:00:00.000Z' })])),
    [DELIVERIES(A)]: ok({ items: [deliveryOf(D1), deliveryOf(D2, { status: 'RETRYING' })], nextCursor: null }),
    [DELIVERIES(B)]: ok({ items: [], nextCursor: null }),
    [DELIVERIES(C)]: ok({ items: [], nextCursor: null }),
    [REDELIVER(D1)]: done(202, deliveryOf(D1, { status: 'PENDING' })),
  };
  return Object.assign(consoleServer({ ...real, ...routes }), { db, real });
}
/** 그 요청들에 쓴 멱등 키 */
const keysOf = (s, route) => new Set(calls(s, route).map((c) => c.headers['idempotency-key']));
async function openHooks(t, routes = {}) {
  const s = await openConsole(t, { server: hookServer(routes), pathname: '/settings/webhooks', module: '_pages/webhooks/ui/WebhooksPage.tsx' });
  await s.until(() => s.buttons('새 웹훅 추가').length > 0, '웹훅 설정');
  return s;
}
const byId = (s, id) => {
  const [node] = s.all((n) => n.getAttribute('id') === id);
  assert.ok(node, `#${id}이(가) 없다`);
  return node;
};
const url = (s) => byId(s, 'wh-url').value;
const typeUrl = (s, value) => s.change(byId(s, 'wh-url'), value);
const boxes = (s) => s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox');
const picked = (s) => boxes(s).filter((n) => n.props.checked).map((n) => /([a-z]+\.[a-z_]+)/.exec(textOf(n.closest('label')))[1]);
const pick = (s, type) => s.check(boxes(s).find((n) => textOf(n.closest('label')).includes(type)));
const statuses = (s) => s.all((n) => n.getAttribute('role') === 'status').map(textOf).join('\n');
const dialog = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true')[0] ?? null;
const calls = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
const sentTo = (s, route) => calls(s, route).map((c) => ({ ifMatch: c.headers['if-match'], ...JSON.parse(c.body) }));

test('N-T15 화면 ① 다른 주소를 고르면 그 주소의 값과 발송 기록으로 바뀌고, 저장도 그 주소의 판으로 간다. 고르기 칸의 초점은 남는다', async (t) => {
  const s = await openHooks(t);
  assert.deepEqual([url(s), picked(s)], ['https://a.example/hook', ['order.confirmed']]);
  await typeUrl(s, 'https://draft.example/hook');
  byId(s, 'wh-endpoint').focus();
  await s.change(byId(s, 'wh-endpoint'), B);
  assert.equal(s.focused()?.id, 'wh-endpoint');
  assert.deepEqual([url(s), picked(s)], ['https://b.example/hook', ['event.sold_out', 'payout.failed']]);
  await s.until(() => calls(s, DELIVERIES(B)).length === 1, '고른 주소의 발송 기록');
  await typeUrl(s, ' https://b2.example/hook ');
  await pick(s, 'order.cancelled');
  await s.click(s.button('구독 저장'));
  await s.until(() => statuses(s).includes('저장했습니다'), '저장');
  assert.deepEqual(sentTo(s, PATCH(B)), [{ ifMatch: '"7"', url: 'https://b2.example/hook', eventTypes: ['event.sold_out', 'payout.failed', 'order.cancelled'] }]);
  assert.equal(calls(s, PATCH(A)).length, 0);
  await s.click(s.button('주소 저장'));
  await s.until(() => sentTo(s, PATCH(B)).length === 2, '이어 저장');
  assert.equal(sentTo(s, PATCH(B))[1].ifMatch, '"8"', '새 판을 싣지 않았다');
});

test('N-T15 화면 ② 새 웹훅은 빈 칸으로 시작하고 발송 기록이 없다. 취소하면 첫 주소로 돌아오고 고른 거르기가 남는다', async (t) => {
  const s = await openHooks(t);
  await s.click(s.button('재시도 중'));
  await s.until(() => calls(s, DELIVERIES(A)).some((c) => c.query.includes('RETRYING')), '거른 기록');
  await s.click(s.button('새 웹훅 추가'));
  assert.deepEqual([url(s), picked(s)], ['', []]);
  assert.ok(!s.text().includes('보낸 이벤트와 재시도'));
  assert.equal(s.buttons('서명 비밀 재발급').length + s.buttons('웹훅 끄기').length, 0);
  await s.click(s.button('등록 취소'));
  assert.equal(url(s), 'https://a.example/hook');
  assert.equal(s.button('재시도 중').getAttribute('aria-pressed'), 'true');
});

test('N-T15 화면 ③ 등록하면 비밀이 한 번만 보이고, 확인했다고 하면 화면 어디에도 남지 않는다', async (t) => {
  const s = await openHooks(t);
  await s.click(s.button('새 웹훅 추가'));
  await typeUrl(s, 'http://c.example/hook');
  await s.click(s.button('웹훅 등록'));
  assert.match(s.alerts(), /https 주소만/);
  assert.equal(byId(s, 'wh-url').getAttribute('aria-invalid'), 'true');
  assert.deepEqual(s.server.writes(), []);
  await typeUrl(s, 'https://c.example/hook');
  await pick(s, 'order.confirmed');
  const list = held(s.server.real[LIST]);
  s.server.routes[LIST] = list;
  await s.click(s.button('웹훅 등록'));
  await s.until(() => s.text().includes(SECRET), '새 비밀');
  // 목록을 다시 받기 전에도 방금 만든 주소가 골라져 있다
  assert.equal(byId(s, 'wh-endpoint').value, C);
  assert.equal(url(s), 'https://c.example/hook');
  list.release();
  await s.settle();
  assert.equal(calls(s, CREATE).length, 1);
  assert.ok(s.text().includes(SECRET));
  await s.click(s.button('비밀을 확인했습니다'));
  assert.ok(!s.text().includes(SECRET));
  assert.equal(s.remembers(SECRET), false, '비밀이 화면 상태에 남았다');
  assert.ok(![s.localStorage, s.sessionStorage].some((box) => Array.from({ length: box.length }, (_, i) => box.getItem(box.key(i))).join().includes(SECRET)), '비밀을 브라우저에 두었다');
  assert.ok(!s.logs.join().includes(SECRET));
});

test('N-T15 화면 ④ 저장이 412나 500이면 까닭을 알리고 적은 값을 둔다', async (t) => {
  for (const [code, type, words] of [[412, 'precondition-failed', /먼저 고쳤습니다/], [500, 'about:blank', /응답하지 못했습니다/]]) {
    await t.test(String(code), async (inner) => {
      const s = await openHooks(inner, { [PATCH(A)]: status(code, type) });
      await typeUrl(s, 'https://mine.example/hook');
      await pick(s, 'payout.failed');
      await s.click(s.button('주소 저장'));
      await s.until(() => words.test(s.alerts()), '실패');
      assert.deepEqual([url(s), picked(s)], ['https://mine.example/hook', ['order.confirmed', 'payout.failed']]);
      assert.ok(!blocked(s.button('주소 저장')));
    });
  }
});

test('N-T15 화면 ⑤ 저장하는 동안 저장·끄기·이벤트 고르기가 꺼지고, 끄기는 상태만 그 판으로 보낸다', async (t) => {
  const s = await openHooks(t);
  const answer = held(s.server.real[PATCH(A)]);
  s.server.routes[PATCH(A)] = answer;
  await s.click(s.button('웹훅 끄기'));
  for (const name of ['주소 저장', '구독 저장', '웹훅 끄기']) assert.ok(blocked(s.button(name)), name);
  assert.ok(blocked(boxes(s)[0]));
  answer.release();
  await s.until(() => s.buttons('다시 켜기').length > 0, '꺼짐');
  assert.deepEqual(sentTo(s, PATCH(A)), [{ ifMatch: '"3"', status: 'DISABLED' }]);
  assert.match(statuses(s), /웹훅을 껐습니다/);
  assert.ok(!blocked(s.button('주소 저장')));
});

test('N-T15 화면 ⑥ 비밀 재발급은 창에서 다시 묻고, 보내는 동안 다시 누를 수 없으며, 새 비밀을 한 번 보인다', async (t) => {
  const answer = held(done(201, { secret: SECRET, previousSecretValidUntil: '2026-12-28T00:00:00.000Z' }));
  const s = await openHooks(t, { [ROTATE(A)]: answer });
  await s.click(s.button('서명 비밀 재발급'));
  assert.match(textOf(dialog(s)), /24시간 동안 함께 유효합니다/);
  assert.deepEqual(s.server.writes(), []);
  await s.click(s.button('새 비밀 만들기'));
  assert.ok(blocked(s.button('새 비밀 만들기')));
  await s.click(s.button('새 비밀 만들기'));
  await s.key('Escape');
  assert.ok(dialog(s), '보내는 중에 Esc로 닫혔다');
  answer.release();
  await s.until(() => s.text().includes(SECRET), '새 비밀');
  assert.equal(dialog(s), null);
  assert.equal(calls(s, ROTATE(A)).length, 1);
  assert.match(s.text(), /이전 비밀은 12\/28\(월\) 09:00 KST까지/);
  await s.click(s.button('비밀을 확인했습니다'));
  assert.equal(s.remembers(SECRET), false);
});

test('N-T15 화면 ⑦ 재발급이 실패하면 창이 남아 다시 누를 수 있고, 역할 거절이면 창을 닫고 관리자 버튼을 모두 끈다', async (t) => {
  const s = await openHooks(t, { [ROTATE(A)]: status(409, 'conflict') });
  await s.click(s.button('서명 비밀 재발급'));
  await s.click(s.button('새 비밀 만들기'));
  await s.until(() => /지금 상태에서는 할 수 없습니다/.test(textOf(dialog(s))), '창 안의 실패 글');
  assert.equal(s.shown((n) => n.getAttribute('role') === 'alert').length, 1, '창 밖에도 같은 글이 있다');
  assert.ok(dialog(s) && !blocked(s.button('새 비밀 만들기')));
  s.server.routes[ROTATE(A)] = status(403);
  await s.click(s.button('새 비밀 만들기'));
  await s.until(() => dialog(s) === null, '창이 닫힘');
  for (const name of ['새 웹훅 추가', '주소 저장', '웹훅 끄기', '구독 저장', '서명 비밀 재발급', '다시 보내기']) {
    assert.ok(blocked(s.button(name)), name);
    assert.match(s.described(s.button(name)), /파트너 관리자만/, name);
  }
});

test('N-T15 화면 ⑧ 끝난 발송만 다시 보낼 수 있고, 보내는 동안 그 버튼이 꺼지며, 보낸 뒤 기록을 다시 읽는다', async (t) => {
  const s = await openHooks(t);
  await s.until(() => s.buttons('다시 보내기').length > 0, '발송 기록');
  assert.equal(s.buttons('다시 보내기').length, 1, '재시도 중인 발송도 다시 보낼 수 있다');
  const row = s.button('다시 보내기').closest('tr');
  assert.ok(flat(row).some((n) => nameOf(n).includes('evt_')));
  const answer = held(s.server.real[REDELIVER(D1)]);
  s.server.routes[REDELIVER(D1)] = answer;
  await s.click(s.button('다시 보내기'));
  assert.ok(blocked(s.button('다시 보내기')));
  await s.click(s.button('다시 보내기'));
  const reads = calls(s, DELIVERIES(A)).length;
  answer.release();
  await s.until(() => calls(s, DELIVERIES(A)).length > reads, '기록 다시 읽기');
  assert.equal(calls(s, REDELIVER(D1)).length, 1);
  assert.match(statuses(s), /같은 webhook-id로 다시 보냅니다/);
});

test('N-T15 화면 ⑨ 웹훅이 하나도 없으면 고르기 칸 없이 바로 등록하는 칸이다', async (t) => {
  const s = await openHooks(t, { [LIST]: ok({ items: [], nextCursor: null }) });
  assert.equal(s.all((n) => n.getAttribute('id') === 'wh-endpoint').length, 0);
  assert.equal(url(s), '');
  assert.ok(s.button('웹훅 등록'));
  assert.ok(!s.text().includes('보낸 이벤트와 재시도'));
});

/** 고르기 칸에서 주소를 바꾼다 */
const choose = (s, id) => s.change(byId(s, 'wh-endpoint'), id);
async function rotateNow(s) {
  await s.click(s.button('서명 비밀 재발급'));
  await s.click(s.button('새 비밀 만들기'));
}

test('N-T15 화면 ⑩ 새 비밀은 제 주소를 고른 동안에만 보이고, 확인하기 전에는 다른 주소를 보거나 새로 등록하려다 돌아와도 잃지 않는다', async (t) => {
  const s = await openHooks(t, { [ROTATE(B)]: done(201, { secret: 'whsec_OF_B', previousSecretValidUntil: '2026-12-28T00:00:00.000Z' }) });
  await rotateNow(s);
  await s.until(() => s.text().includes(SECRET), '비밀');
  await choose(s, B);
  assert.ok(!s.text().includes(SECRET), 'A의 비밀이 B 아래에 보인다');
  await rotateNow(s);
  await s.until(() => s.text().includes('whsec_OF_B'), 'B의 비밀');
  await s.click(s.button('새 웹훅 추가'));
  assert.ok(!/whsec_(FRESH|OF_B)/.test(s.text()));
  await s.click(s.button('등록 취소'));
  assert.ok(s.text().includes(SECRET) && !s.text().includes('whsec_OF_B'));
  await s.click(s.button('비밀을 확인했습니다'));
  await choose(s, B);
  assert.ok(s.text().includes('whsec_OF_B'), 'A를 확인했는데 B의 비밀까지 지웠다');
});

test('N-T15 화면 ⑪ 비밀을 만드는 동안에는 창을 닫을 수 없어 늦은 비밀이 다른 주소에 나오지 않는다', async (t) => {
  const s = await openHooks(t);
  const answer = held(s.server.real[ROTATE(A)]);
  s.server.routes[ROTATE(A)] = answer;
  await rotateNow(s);
  assert.ok(blocked(s.button('지금 비밀 그대로 두기')));
  await s.click(s.button('지금 비밀 그대로 두기'));
  assert.ok(dialog(s));
  answer.release();
  await s.until(() => dialog(s) === null, '끝');
  assert.ok(s.text().includes(SECRET));
});

for (const [what, code] of [['연결이 끊기면', null], ['502면', 502]]) {
  test(`N-T15 화면 ⑫ 재발급의 답을 잃으면(${what}) 이미 바뀌었을 수 있다고 창 안에서 알리고, 다시 열어 눌러도 같은 멱등 키로 가 비밀을 또 바꾸지 않는다. 성공하면 알림이 사라진다(ADR-0616)`, async (t) => {
    const s = await openHooks(t, { [ROTATE(A)]: code === null ? offline : status(code) });
    await rotateNow(s);
    const WARN = /이미 바뀌었을 수 있습니다.*또 바꾸지 않고/;
    await s.until(() => WARN.test(textOf(dialog(s))), '알림');
    await s.click(s.button('지금 비밀 그대로 두기'));
    await s.click(s.button('서명 비밀 재발급'));
    assert.match(textOf(dialog(s)), WARN);
    s.server.routes[ROTATE(A)] = s.server.real[ROTATE(A)];
    await s.click(s.button('새 비밀 만들기'));
    await s.until(() => s.text().includes(SECRET), '새 비밀');
    assert.equal(keysOf(s, ROTATE(A)).size, 1, '다시 보낼 때 새 키를 썼다');
    await s.click(s.button('비밀을 확인했습니다'));
    await s.click(s.button('서명 비밀 재발급'));
    assert.doesNotMatch(textOf(dialog(s)), WARN);
    // 비밀을 받았으니 다음 재발급은 새 요청이다
    await s.click(s.button('새 비밀 만들기'));
    await s.until(() => dialog(s) === null, '끝');
    assert.equal(keysOf(s, ROTATE(A)).size, 2);
  });
}

test('N-T15 화면 ⑬ 등록의 답을 잃으면 이미 등록됐을 수 있다고 알리고, 그대로 다시 누르면 같은 멱등 키로 가 하나 더 등록되지 않고 비밀을 보인다(ADR-0616)', async (t) => {
  for (const isEmpty of [false, true]) {
    await t.test(isEmpty ? '첫 웹훅' : '둘째부터', async (inner) => {
      const s = await openHooks(inner, isEmpty ? { [LIST]: ok({ items: [], nextCursor: null }) } : {});
      s.server.routes[CREATE] = async (req) => {
        await s.server.real[CREATE](req);
        if (isEmpty) s.server.db.splice(0, s.server.db.length, endpointOf(C, 'https://c.example/hook', { version: 1 }));
        s.server.routes[LIST] = s.server.real[LIST];
        throw new TypeError('Failed to fetch');
      };
      if (!isEmpty) await s.click(s.button('새 웹훅 추가'));
      await typeUrl(s, 'https://c.example/hook');
      const reads = calls(s, LIST).length;
      await s.click(s.button('웹훅 등록'));
      await s.until(() => /이미 등록됐을 수 있습니다/.test(s.alerts()), '알림');
      assert.match(s.alerts(), /하나 더 만들지 않고/);
      assert.equal(calls(s, LIST).length, reads + 1, '목록을 다시 읽지 않았다');
      assert.equal(url(s), 'https://c.example/hook', '적은 주소를 지웠다');
      s.server.routes[DELIVERIES(C)] = ok({ items: [], nextCursor: null });
      const made = s.server.db.find((e) => e.endpointId === C);
      s.server.routes[CREATE] = done(201, { ...made, secret: SECRET });
      await s.click(s.button('웹훅 등록'));
      await s.until(() => s.text().includes(SECRET), '비밀');
      assert.equal(keysOf(s, CREATE).size, 1, '다시 보낼 때 새 키를 썼다');
      assert.equal(url(s), 'https://c.example/hook');
      assert.ok(s.button('주소 저장'));
    });
  }
});

test('N-T15 화면 ⑱ 답을 잃은 뒤 주소를 바꾸면 새 키로 보내고, 앞 등록의 비밀이 그 뒤 바뀌었다는 답(409)이면 목록에서 확인하라고 한다(ADR-0616)', async (t) => {
  const s = await openHooks(t, { [CREATE]: offline });
  await s.click(s.button('새 웹훅 추가'));
  await typeUrl(s, 'https://c.example/hook');
  await s.click(s.button('웹훅 등록'));
  await s.until(() => /이미 등록됐을 수 있습니다/.test(s.alerts()), '알림');
  await typeUrl(s, 'https://d.example/hook');
  s.server.routes[CREATE] = status(409, 'idempotent-result-superseded');
  await s.click(s.button('웹훅 등록'));
  await s.until(() => /서명 비밀이 그 뒤에 바뀌었습니다/.test(s.alerts()), '까닭');
  assert.equal(keysOf(s, CREATE).size, 2);
});

test('N-T15 화면 ⑭ 켜고 끄거나 비밀을 다시 만들어도 적던 주소와 고르던 이벤트가 남고, 저장은 새 판으로 간다', async (t) => {
  const s = await openHooks(t);
  await typeUrl(s, 'https://draft.example/hook');
  await pick(s, 'payout.failed');
  await s.click(s.button('웹훅 끄기'));
  await s.until(() => s.buttons('다시 켜기').length > 0, '꺼짐');
  await rotateNow(s);
  await s.until(() => s.text().includes(SECRET), '비밀');
  await s.settle();
  assert.deepEqual([url(s), picked(s)], ['https://draft.example/hook', ['order.confirmed', 'payout.failed']]);
  await s.click(s.button('주소 저장'));
  assert.deepEqual(sentTo(s, PATCH(A)).at(-1), { ifMatch: '"4"', url: 'https://draft.example/hook', eventTypes: ['order.confirmed', 'payout.failed'] });
});

test('N-T15 화면 ⑮ 결과 글과 주소 오류는 그 주소에만 보인다', async (t) => {
  const s = await openHooks(t);
  const answer = held(s.server.real[PATCH(A)]);
  s.server.routes[PATCH(A)] = answer;
  await s.click(s.button('웹훅 끄기'));
  await choose(s, B);
  answer.release();
  await s.settle();
  assert.doesNotMatch(statuses(s), /웹훅을 껐습니다/);
  await choose(s, A);
  assert.match(statuses(s), /웹훅을 껐습니다/);
  await typeUrl(s, 'http://a.example');
  await s.click(s.button('주소 저장'));
  assert.match(s.alerts(), /https 주소만/);
  await choose(s, B);
  assert.equal(s.alerts(), '');
  assert.equal(byId(s, 'wh-url').getAttribute('aria-invalid'), null);
});

test('N-T15 화면 ⑯ 처음 등록한 비밀에는 이전 비밀 이야기를 하지 않는다', async (t) => {
  const s = await openHooks(t);
  await s.click(s.button('새 웹훅 추가'));
  await typeUrl(s, 'https://c.example/hook');
  await s.click(s.button('웹훅 등록'));
  await s.until(() => s.text().includes(SECRET), '비밀');
  assert.ok(!s.text().includes('이전 비밀은'));
});

test('N-T15 화면 ⑰ 방금 바꾼 비밀이라 거절되면(409) 창 안에 1분 뒤에 다시 하라고 한다', async (t) => {
  const s = await openHooks(t, { [ROTATE(A)]: status(409, 'rotation-too-soon') });
  await s.click(s.button('서명 비밀 재발급'));
  await s.click(s.all((n) => n.tag === 'button' && n.closest('[aria-modal]')).at(-1));
  await s.until(() => /방금 바꿨습니다/.test(s.alerts()), '까닭');
  assert.match(s.alerts(), /1분 뒤에 다시/);
  assert.doesNotMatch(s.alerts(), /새로 고친 뒤/);
});

test('N-T15 화면 ⑲ 실무자는 등록된 주소와 고른 이벤트를 채워진 채로 보되 고칠 수 없다', async (t) => {
  const s = await openHooks(t, { 'GET /v1/partner/auth/sessions/me': ok(MEMBER) });
  await s.until(() => byId(s, 'wh-url').props.disabled === true, '잠긴 주소 칸');
  assert.deepEqual([url(s), picked(s)], ['https://a.example/hook', ['order.confirmed']]);
  assert.ok(boxes(s).every((n) => blocked(n)));
  // 다른 주소를 골라 보는 것은 된다
  await s.change(byId(s, 'wh-endpoint'), B);
  assert.equal(url(s), 'https://b.example/hook');
  await s.click(s.button('시험 웹훅 보내기'));
  assert.deepEqual(s.server.writes(), []);
});

test('N-T15 화면 ⑳ 시험 웹훅을 보내면 기록을 다시 읽어 결과를 보이고, 1분 안에 또 보내면 까닭을 알린다', async (t) => {
  const s = await openHooks(t);
  const sent = deliveryOf(D2, { eventType: 'webhook.test', status: 'PENDING', attemptCount: 0, lastHttpStatus: null, finishedAt: null });
  s.server.routes[TEST(A)] = done(202, sent);
  s.server.routes[DELIVERIES(A)] = ok({ items: [{ ...sent, status: 'SUCCEEDED', attemptCount: 1, lastHttpStatus: 204 }], nextCursor: null });
  await s.click(s.button('시험 웹훅 보내기'));
  await s.until(() => /시험 웹훅을 보냈습니다/.test(statuses(s)), '보냄');
  await s.until(() => s.all((n) => n.tag === 'tr' && /시험 웹훅/.test(textOf(n)) && /204/.test(textOf(n)) && /성공/.test(textOf(n))).length === 1, '결과');
  s.server.routes[TEST(A)] = status(409, 'webhook-test-too-soon');
  await s.click(s.button('시험 웹훅 보내기'));
  await s.until(() => /1분에 한 번/.test(s.alerts()), '까닭');
});

test('N-T15 화면 ㉑ 계속 실패해 꺼진 주소는 까닭을 알리고, 시험·다시 보내기를 막는다', async (t) => {
  const off = endpointOf(A, 'https://a.example/hook', { status: 'DISABLED', disabledReason: 'FAILING' });
  const s = await openHooks(t, { [LIST]: ok({ items: [off], nextCursor: null }) });
  await s.until(() => s.buttons('다시 보내기').length > 0, '발송 기록');
  assert.match(statuses(s), /5일 동안 한 번도 받지 못해 보내기를 멈췄습니다/);
  assert.equal(s.buttons('시험 웹훅 보내기').length, 0);
  assert.ok(blocked(s.button('다시 보내기')));
  assert.match(s.described(s.button('다시 보내기')), /다시 켠 뒤에 보내세요/);
  assert.ok(!blocked(s.button('다시 켜기')));
});

test('N-T15 화면 ㉒ 서버가 받지 않는 주소라고 하면(400) 주소 칸 아래에 까닭을 보이고 적은 값을 둔다', async (t) => {
  const s = await openHooks(t, { [PATCH(A)]: status(400, 'webhook-url-not-allowed') });
  await typeUrl(s, 'https://no-such-name.example/hook');
  await s.click(s.button('주소 저장'));
  await s.until(() => /이 주소는 등록할 수 없습니다/.test(s.alerts()), '까닭');
  assert.equal(byId(s, 'wh-url').getAttribute('aria-invalid'), 'true');
  assert.equal(url(s), 'https://no-such-name.example/hook');
});

test('N-T15 화면 ㉓ 개발자에게 전달할 내용은 펼칠 때 보이고, 본문 예는 계약의 칸과 같다', async (t) => {
  const s = await openHooks(t);
  assert.ok(!s.text().includes('standardwebhooks'));
  await s.click(s.button('개발자에게 전달할 내용'));
  const [example] = s.all((n) => n.tag === 'pre' && /본문 예/.test(n.getAttribute('aria-label') ?? ''));
  const { PartnerWebhookEvent } = await import('../../../../../packages/contracts/src/gen/openapi/model/partnerWebhookEvent.zod.ts');
  const parsed = PartnerWebhookEvent.parse(JSON.parse(textOf(example)));
  assert.deepEqual(Object.keys(parsed.data).sort(), ['amount', 'confirmedAt', 'eventId', 'orderId', 'ticketCount', 'tiers']);
  assert.ok(s.text().includes('standardwebhooks'));
});
