// SCR-045 알림 다시 보내기와 CS 건 다시 열기를 눌러 보는 시험(N-T30 ⑩·⑬, F-06-9). 진짜 패널을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { done, freshQueryClient, held, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/notification-deliveries';
const REAUTH = 'POST /v1/ops/auth/reauthentications';
const resendOf = (id) => `POST ${LIST}/${id}/resends`;
const retryOf = (id) => `POST ${LIST}/${id}/cs-case-retries`;
const delivery = (deliveryId, over = {}) => ({ deliveryId, kind: 'BOOKING_CONFIRMED', channel: 'EMAIL', requestedChannel: 'EMAIL', status: 'DEAD', providerStatus: null, providerResultCode: null, recipientMasked: `${deliveryId}***@example.com`, attempts: 3, lastAttemptAt: '2026-12-20T00:00:00.000Z', resendNo: 0, orderIdMasked: '****1234', csCaseQueue: null, ...over });

function deliveryServer(routes = {}, items = [delivery('d1'), delivery('d2')]) {
  let issued = 0;
  return serverOf({
    [`GET ${LIST}`]: ok({ items, nextCursor: null }),
    [REAUTH]: () => ok({ next: 'DONE', reauthToken: `token-${(issued += 1)}`, factors: ['password', 'totp', 'passkey'], expiresInSeconds: 60 })(),
    [resendOf('d1')]: done(202, { deliveryId: 'd1' }),
    [resendOf('d2')]: done(202, { deliveryId: 'd2' }),
    ...routes,
  });
}
async function openPanel(t, server, role = 'cs_lead') {
  const s = await open(t, {
    pathname: '/cs/inbox',
    server,
    wide: true,
    screen: async () => {
      const { NotificationDeliveriesPanel } = await import('./NotificationDeliveriesPanel.tsx');
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(NotificationDeliveriesPanel, { role }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '목록');
  return s;
}
const rowOf = (s, id) => s.all((n) => n.tag === 'tr' && textOf(n).includes(`${id}***`))[0];
const inside = (s, box, name) => s.buttons(name).find((b) => box.contains(b));
const dialog = (s) => s.all((n) => n.getAttribute('aria-labelledby') === 'h-resend')[0];
const reasonOf = (s) => s.all((n) => n.tag === 'textarea')[0];
const openResend = (s, id) => s.click(inside(s, rowOf(s, id), '다시 보내기'));
const press = (s) => s.click(inside(s, dialog(s), '다시 보내기'));
/** 비밀번호와 코드를 넣고 재인증을 마친다 */
async function reauth(s) {
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
  await s.change(s.all((n) => n.getAttribute('autoComplete') === 'one-time-code' || n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
  await s.settle();
}
const isReauthOpen = (s) => s.buttons('확인하고 계속').length > 0;
const resends = (s) => s.server.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/resends'));

test('N-T30 ⑩ 사유를 적고 재인증하면 그 토큰과 멱등 키로 한 번 보내고 창을 닫고 목록을 다시 읽는다', async (t) => {
  const s = await openPanel(t, deliveryServer());
  await openResend(s, 'd1');
  assert.equal(s.focused(), reasonOf(s));
  await s.change(reasonOf(s), '  주소를 확인했다  ');
  await press(s);
  assert.deepEqual([isReauthOpen(s), resends(s).length], [true, 0]);
  await reauth(s);
  await s.until(() => s.text().includes('다시 보내기를 요청했습니다'), '알림');
  const [call] = resends(s);
  assert.deepEqual([call.path, JSON.parse(call.body)], [`${LIST}/d1/resends`, { reason: '주소를 확인했다' }]);
  assert.deepEqual([call.headers['x-reauth-token'], call.headers['x-requested-with']], ['token-1', 'XMLHttpRequest']);
  assert.ok(call.headers['idempotency-key']);
  assert.equal(dialog(s), undefined);
  assert.equal(s.server.count('GET', LIST), 2);
  assert.equal(JSON.parse(s.server.calls.find((c) => c.path.endsWith('reauthentications')).body).act, 'OPS_COMMAND');
});

test('N-T30 ⑩ 사유가 비었거나 200자를 넘으면 재인증을 묻지 않고 오류를 알리며 칸으로 초점을 옮긴다', async (t) => {
  const s = await openPanel(t, deliveryServer());
  await openResend(s, 'd1');
  for (const reason of ['   ', '가'.repeat(201)]) {
    await s.change(reasonOf(s), reason);
    await press(s);
    assert.ok(s.alerts().includes('사유는 1~200자로 적어 주세요'));
    assert.equal(s.focused(), reasonOf(s));
  }
  assert.deepEqual(s.server.writes(), []);
  await s.change(reasonOf(s), '고친 사유');
  assert.equal(s.alerts(), '');
});

for (const [name, answer, isKeyKept] of [
  ['끊김', offline, true],
  ['429', status(429, 'rate-limited'), true],
  ['503', status(503, 'unavailable'), true],
  ['409 상한', status(409, 'notification-resend-not-allowed'), true],
  ['409 키 재사용', status(409, 'idempotency-key-reused'), false],
  ['422', status(422, 'validation-error'), false],
]) {
  test(`N-T30 ⑩ ${name} 뒤에는 사유를 남기고, 다시 누르면 새로 인증해 ${isKeyKept ? '같은' : '새'} 멱등 키로 보낸다`, async (t) => {
    const s = await openPanel(t, deliveryServer({ [resendOf('d1')]: answer }));
    await openResend(s, 'd1');
    await s.change(reasonOf(s), '사유');
    await press(s);
    await reauth(s);
    await s.until(() => s.alerts() !== '', '오류');
    assert.equal(reasonOf(s).value, '사유');
    // 끊기면 API 클라이언트도 같은 요청을 몇 번 다시 보내므로 누를 때마다의 첫 요청을 본다
    const before = resends(s).length;
    await press(s);
    assert.equal(isReauthOpen(s), true);
    await reauth(s);
    // 클라이언트의 다시 보내기가 다음 시험으로 새지 않게 끝난 답까지 기다린다
    await s.until(() => resends(s).length > before && s.alerts() !== '', '두 번째 답');
    const [first, second] = [resends(s)[0], resends(s)[before]];
    assert.equal(first.headers['idempotency-key'] === second.headers['idempotency-key'], isKeyKept);
    assert.deepEqual([first, second].map((c) => c.headers['x-reauth-token']), ['token-1', 'token-2']);
  });
}

test('N-T30 ⑩ 재인증이 만료됐으면(403) 다시 인증하기로 이어 보내고, 재인증 창을 닫으면 보내지 않는다', async (t) => {
  const s = await openPanel(t, deliveryServer({ [resendOf('d1')]: status(403, 'reauth-required') }));
  await openResend(s, 'd1');
  await s.change(reasonOf(s), '사유');
  await press(s);
  await s.click(s.buttons('취소').at(-1));
  assert.deepEqual([isReauthOpen(s), resends(s).length, reasonOf(s).value], [false, 0, '사유']);
  await press(s);
  await reauth(s);
  await s.until(() => s.alerts().includes('다시 인증해 주세요'), '재인증 요구');
  s.server.routes[resendOf('d1')] = done(202, { deliveryId: 'd1' });
  await s.click(s.button('다시 인증하기'));
  await reauth(s);
  await s.until(() => dialog(s) === undefined, '보냄');
  assert.deepEqual(resends(s).map((c) => c.headers['x-reauth-token']), ['token-1', 'token-2']);
});

test('N-T30 ⑩ 보내는 동안에는 창을 닫지도 다른 배송을 열지도 못하고 한 번만 보낸다', async (t) => {
  const answer = held(status(503, 'unavailable'));
  const s = await openPanel(t, deliveryServer({ [resendOf('d1')]: answer }));
  await openResend(s, 'd1');
  await s.change(reasonOf(s), '사유');
  await press(s);
  await reauth(s);
  const box = dialog(s);
  assert.deepEqual([inside(s, box, '보내는 중…'), inside(s, box, '취소'), inside(s, rowOf(s, 'd2'), '다시 보내기')].map((b) => b.props.disabled), [true, true, true]);
  await s.key('Escape');
  assert.ok(dialog(s));
  answer.release();
  await s.until(() => s.alerts().includes('알림 발송기에 닿지 못했습니다'), '오류');
  assert.equal(resends(s).length, 1);
});

test('N-T30 ⑩ 다른 배송을 열면 사유가 비고 그 배송으로 보내며, Esc로 닫으면 아무것도 남지 않는다', async (t) => {
  const s = await openPanel(t, deliveryServer());
  await openResend(s, 'd1');
  await s.change(reasonOf(s), '첫 배송의 사유');
  await openResend(s, 'd2');
  assert.equal(reasonOf(s).value, '');
  assert.match(textOf(dialog(s)), /d2\*\*\*@example\.com/);
  reasonOf(s).focus();
  await s.key('Escape');
  assert.equal(dialog(s), undefined);
  await openResend(s, 'd2');
  await s.change(reasonOf(s), '둘째 배송의 사유');
  await press(s);
  await reauth(s);
  await s.until(() => dialog(s) === undefined, '보냄');
  assert.deepEqual(resends(s).map((c) => [c.path, JSON.parse(c.body).reason]), [[`${LIST}/d2/resends`, '둘째 배송의 사유']]);
});

test('N-T30 ⑩ cs_agent에게는 줄마다 꺼진 단추 대신 까닭이 표 위에 한 번만 있고, 연락처와 주문은 가린 값만 보인다', async (t) => {
  const s = await openPanel(t, deliveryServer({}, [delivery('d1', { recipient: 'real@example.com', orderId: 'order-real-1234' }), delivery('d2')]), 'cs_agent');
  assert.deepEqual(s.buttons('다시 보내기'), []);
  assert.equal(s.text().split('다시 보내기는 CS 책임자(cs_lead)만 합니다').length - 1, 1);
  assert.ok(s.text().includes('d1***@example.com') && s.text().includes('****1234'));
  assert.ok(!s.text().includes('real'));
});

test('N-T30 ⑬-d operator에게는 열지 못한 줄에만 꺼진 단추와 까닭을 보이고, 눌러도 보내지 않는다', async (t) => {
  const s = await openPanel(t, deliveryServer({}, [delivery('d1', { csCaseQueue: 'DEAD' }), delivery('d2')]), 'operator');
  const button = inside(s, rowOf(s, 'd1'), 'CS 건 다시 열기');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  const reason = s.all((n) => n.getAttribute('id') === button.getAttribute('aria-describedby'))[0];
  assert.match(textOf(reason), /CS 담당자\(cs_agent·cs_lead\)만/);
  assert.equal(inside(s, rowOf(s, 'd2'), 'CS 건 다시 열기'), undefined);
  assert.equal(s.buttons('다시 보내기').length, 0);
  await s.click(button);
  assert.equal(s.server.calls.filter((c) => c.method === 'POST').length, 0);
});

test('N-T30 ⑬-d CS 건 다시 열기는 한 번에 하나만 보내고, 된 때와 이미 열린 때만 목록을 다시 읽는다', async (t) => {
  const answer = held(done(202, {}));
  const dead = (id) => delivery(id, { csCaseQueue: 'DEAD' });
  const s = await openPanel(t, deliveryServer({ [retryOf('d1')]: answer, [retryOf('d2')]: status(404, 'not-found') }, [dead('d1'), dead('d2')]), 'cs_agent');
  await s.click(inside(s, rowOf(s, 'd1'), 'CS 건 다시 열기'));
  assert.equal(inside(s, rowOf(s, 'd1'), '여는 중…').props.disabled, true);
  assert.equal(inside(s, rowOf(s, 'd2'), 'CS 건 다시 열기').props.disabled, true);
  answer.release();
  await s.until(() => s.text().includes('다시 열기를 요청했습니다'), '요청함');
  assert.equal(s.server.count('GET', LIST), 2);
  await s.click(inside(s, rowOf(s, 'd2'), 'CS 건 다시 열기'));
  await s.until(() => s.alerts().includes('대기열 기록이 없습니다'), '없음');
  assert.equal(s.server.count('GET', LIST), 2);
  s.server.routes[retryOf('d2')] = status(409, 'notification-cs-case-already-open');
  await s.click(inside(s, rowOf(s, 'd2'), 'CS 건 다시 열기'));
  await s.until(() => s.server.count('GET', LIST) === 3, '다시 읽기');
  const [call] = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual([call.body, call.headers['x-requested-with'], call.headers['idempotency-key'], call.headers['x-reauth-token']], [undefined, 'XMLHttpRequest', undefined, undefined]);
});

test('N-T30 ⑩ 답을 듣지 못한 다시 보내기는 창을 닫았다 열어 같은 사유로 보내도 같은 멱등 키다', async (t) => {
  const s = await openPanel(t, deliveryServer({ [resendOf('d1')]: offline }));
  const once = async () => { await openResend(s, 'd1'); await s.change(reasonOf(s), '사유'); await press(s); await reauth(s); };
  await once();
  await s.until(() => s.alerts() !== '', '끊김');
  await s.click(inside(s, dialog(s), '취소'));
  s.server.routes[resendOf('d1')] = done(202, { deliveryId: 'd1' });
  await once();
  await s.until(() => dialog(s) === undefined, '보냄');
  assert.equal(new Set(resends(s).map((x) => x.headers['idempotency-key'])).size, 1);
});
