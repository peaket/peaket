// 관제 로그인의 사람 확인(SCR-028, auth-controls §2.3, ADR-0590). 로그인 화면을 실제로 열어 누른다.
// 대역은 서버의 답과 Cloudflare 위젯(바깥 스크립트가 window에 두는 것)뿐이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { alertsShown, button, buttons, field, fill, press, says } from '../../../../../partner/src/shared/lib/render.test.auth.mjs';

const LOGIN = 'POST /v1/ops/auth/sessions';
const LINK = 'POST /v1/ops/auth/unlock-links';
const EMAIL = 'duty@ops.peaket.example';
const PASSWORD = '로그인-비밀번호 quiet river';
const NEXT = '다음: 인증 앱 코드 입력';
const AGREE = '동의하고 사람 확인하기';
const DECLINE = '동의하지 않고 이메일로 확인하기';
const HUMAN_REQUIRED = status(428, 'human-check-required');
const PASSED = ok({ next: 'TOTP', loginStep: 'L'.repeat(43), expiresInSeconds: 300 });

const openLogin = (t, answer, routes = {}) => openConsolePage(t, { server: serverOf({ [LOGIN]: answer, ...routes }), module: 'pages/login/ui/ConnectedLogin.tsx', name: 'ConnectedLogin', url: '/login' });
const callsOf = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route).map((c) => JSON.parse(c.body));
async function login(s) {
  await fill(s, '업무용 이메일', EMAIL);
  await fill(s, '비밀번호', PASSWORD);
  await press(s, NEXT);
}
/** 화면이 실은 스크립트를 받은 것으로 치고, 뜬 창을 돌려준다 */
async function widgetAppears(s) {
  await s.until(() => s.scripts.length > 0, '사람 확인 스크립트 싣기');
  const made = [];
  s.window.turnstile = { render: (_el, options) => (made.push(options), `cf-${made.length}`), remove: () => undefined };
  s.scripts.at(-1).fire('load');
  await s.until(() => made.length > 0, '사람 확인 창');
  return made;
}

test('ADR-0590 ① 사람 확인이 필요 없는 로그인에는 동의도 외부 스크립트도 없다', async (t) => {
  const s = await openLogin(t, status(401, 'admin-login-failed', {}, { remainingAttempts: 4, humanCheckRequired: false }));
  await login(s);
  await s.until(() => alertsShown(s) !== '', '실패 글');
  assert.equal(buttons(s, AGREE).length, 0);
  assert.deepEqual(s.scripts, []);
});

test('ADR-0590 ② 요구받으면 동의한 뒤에만 창을 띄우고, 마친 토큰을 한 번 실어 다음 단계로 간다', async (t) => {
  const s = await openLogin(t, HUMAN_REQUIRED);
  await login(s);
  await says(s, AGREE);
  assert.match(s.shownText(), /Cloudflare/);
  assert.deepEqual(s.scripts, []);
  // 마치기 전에는 보내지 않는다
  await press(s, NEXT);
  assert.equal(callsOf(s, LOGIN).length, 1);
  assert.match(alertsShown(s), /사람 확인/);
  await press(s, AGREE);
  const made = await widgetAppears(s);
  assert.match(String(s.scripts[0].src), /^https:\/\/challenges\.cloudflare\.com\/turnstile\//);
  assert.equal(made[0].action, 'login');
  s.server.routes[LOGIN] = PASSED;
  made[0].callback('token-one');
  await s.settle();
  await press(s, NEXT);
  field(s, '인증 앱의 6자리 코드');
  assert.deepEqual(callsOf(s, LOGIN).map((b) => b.humanCheckToken), [undefined, 'token-one']);
});

test('ADR-0590 ③ 토큰을 실은 로그인이 실패하면 동의를 다시 묻지 않고 새 창을 띄우며, 쓴 토큰을 다시 보내지 않는다', async (t) => {
  const s = await openLogin(t, status(401, 'admin-login-failed', {}, { remainingAttempts: 2, humanCheckRequired: true }));
  await login(s);
  await press(s, AGREE);
  const made = await widgetAppears(s);
  made[0].callback('token-one');
  await s.settle();
  await press(s, NEXT);
  await s.until(() => made.length === 2, '새 창');
  assert.equal(buttons(s, AGREE).length, 0);
  await press(s, NEXT);
  assert.equal(callsOf(s, LOGIN).length, 2, '새로 마치기 전에는 보내지 않는다');
});

test('ADR-0590 ④ 동의하지 않으면 업무 이메일로 확인 링크를 받고, 도구는 뜨지 않는다. 계정이 있는지는 알리지 않는다', async (t) => {
  const s = await openLogin(t, HUMAN_REQUIRED, { [LINK]: () => new Response(null, { status: 202 }) });
  await login(s);
  await press(s, DECLINE);
  await says(s, '계정이 있으면 업무 이메일로 링크를 보냈습니다');
  assert.match(s.shownText(), /30분 안에 이 화면에서 다시 로그인하면 사람 확인을 묻지 않습니다/);
  assert.deepEqual(callsOf(s, LINK), [{ email: EMAIL }]);
  assert.deepEqual(s.scripts, []);
  assert.ok(button(s, AGREE), '마음을 바꿔 동의할 수도 있다');
});

test('ADR-0590 ⑤ 창을 싣지 못하면 까닭과 다시 하기를, 서버가 확인 서비스에 닿지 못하면 그 까닭을 보인다', async (t) => {
  const s = await openLogin(t, HUMAN_REQUIRED);
  await login(s);
  await press(s, AGREE);
  await s.until(() => s.scripts.length > 0, '스크립트 싣기');
  s.scripts[0].fire('error');
  await s.until(() => /불러오지 못했습니다/.test(alertsShown(s)), '까닭');
  await press(s, '사람 확인 다시 하기');
  await s.until(() => s.scripts.length === 2, '새로 싣기');
  const made = await widgetAppears(s);
  s.server.routes[LOGIN] = status(503, 'human-check-unavailable', { 'retry-after': '5' });
  made[0].callback('token-two');
  await s.settle();
  await press(s, NEXT);
  await s.until(() => /연결하지 못했습니다/.test(alertsShown(s)), '서비스 장애의 까닭');
});

test('ADR-0590 ⑥ 잠기면 사람 확인을 거두고, 다른 화면의 문서에서 온 로그인만 문서를 새로 연다', async (t) => {
  const s = await openLogin(t, status(423, 'admin-account-locked', {}, { lock: 'TIMED' }));
  await login(s);
  await says(s, '계정이 잠겼습니다');
  assert.equal(buttons(s, AGREE).length, 0);
  const before = globalThis.window;
  const { isForeignDocument, rememberOpenedPath } = await import('../../../shared/lib/login-document.ts');
  assert.equal(isForeignDocument(), false);
  assert.ok(before);
  const path = s.window.location.pathname;
  assert.equal(path, '/login');
  rememberOpenedPath();
  assert.equal(isForeignDocument(), false);
});
