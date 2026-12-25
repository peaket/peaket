// 파트너 로그인의 막힌 길: 해제 링크 다시 받기와 사람 확인(d5 §6.1 '잠김'·'해제 링크 다시 받기 한도'·'사람 확인', SCR-020, FR-021, auth-controls §2.3·§3.3, ADR-0519 결정 4·5).
// 계획 FEAT-partner-account-security-2026-12-23 AS-07~AS-10·AS-17·AS-19. 로그인 화면을 실제로 열어 누른다. 대역은 서버의 답과 Cloudflare 위젯(바깥 스크립트가 window에 두는 것)뿐이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, open, serverOf, status, API } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, buttons, field, fields, fill, forgets, leavesNoTrace, press, PROTECT, says, TIMED, UNAVAILABLE } from '../../shared/lib/render.test.auth.mjs';

// 실행 환경의 시간대로 다음 가능 시각을 그리면 드러나게, UTC보다 늦은 곳에 고정한다
process.env.TZ = 'America/New_York';

const realFetch = globalThis.fetch;
const LOGIN = 'POST /v1/partner/auth/sessions';
const RESEND = 'POST /v1/partner/auth/unlock-links';
const EMAIL = 'hana@haeoreum.example';
const PASSWORD = '로그인-비밀번호 quiet river';
const TOTP = '인증 앱의 6자리 코드';
const RESEND_BUTTON = '해제 링크 다시 받기';
const SITE_KEY = '1x00000000000000000000AA';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const NONCE = 'dGhlLW5vbmNlLW9mLXRoaXMtcGFnZQ==';
const PASSED = ok({ next: 'TOTP', loginStep: 'L'.repeat(43), expiresInSeconds: 300 });
/** admin-login.controller.ts FAILED */
const failed = (remainingAttempts, humanCheckRequired) => status(401, 'admin-login-failed', {}, { remainingAttempts, humanCheckRequired });
const HUMAN_REQUIRED = status(428, 'human-check-required');
const HUMAN_DOWN = status(503, 'human-check-unavailable', { 'retry-after': '5' });

const openLogin = (t, { answer = PASSED, routes = {}, env = {}, search = '' } = {}) =>
  open(t, {
    pathname: '/login',
    search,
    nonce: NONCE,
    env: { NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY: SITE_KEY, ...env },
    server: serverOf({ [LOGIN]: answer, ...routes }),
    screen: async (load) => (await load('_pages/partner-auth/ui/LoginPage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(search))) }),
  });
const sent = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === LOGIN);
/** 1단계 본문. 브라우저 기기 식별값(deviceId, D25-8 바3)은 늘 실리므로 꼴만 보고 나머지를 돌려준다 */
const firstStep = async (s, i = -1) => {
  const { deviceId, ...rest } = await bodyOf(sent(s).at(i), 'AdminLoginPasswordStep');
  assert.match(deviceId, /^[A-Za-z0-9_-]{22}$/);
  return rest;
};
const AGREE = '동의하고 사람 확인하기';
/** 1단계를 보낸다. 사람 확인의 동의를 처음 물으면 동의한다(동의 자체는 AS-08 ⑨가 본다) */
async function login(s, { email = EMAIL, password = PASSWORD, agree = true } = {}) {
  await fill(s, '업무용 이메일', email);
  await fill(s, '비밀번호', password);
  await press(s, '다음');
  if (agree) for (const b of buttons(s, AGREE)) await s.click(b);
}

/* ---------- AS-07 해제 링크 다시 받기 ---------- */

const SENT_WORDS = '잠긴 계정이면 업무 이메일로 새 링크를 보냈습니다. 앞에 받은 링크는 쓸 수 없습니다';
const accepted = () => new Response(null, { status: 202 });
const limited = (seconds) => status(429, 'unlock-link-resend-limit', { 'retry-after': String(seconds) });

test('AS-07 ① 시간 잠금 안내의 [ 해제 링크 다시 받기 ]는 넣었던 이메일로 한 번 부르고, 계정 유무를 알리지 않는 글을 보인다 [ASVS v5.0.0-6.3.8]', async (t) => {
  const answer = held(accepted);
  const s = await openLogin(t, { answer: TIMED, routes: { [RESEND]: answer } });
  await login(s, { email: ` ${EMAIL} ` });
  await says(s, '계정이 잠겼습니다');
  assert.ok(!s.shownText().includes(SENT_WORDS));
  const resend = button(s, RESEND_BUTTON);
  await Promise.all([s.click(resend), s.click(resend)]);
  for (const b of buttons(s, RESEND_BUTTON)) await s.click(b);
  assert.ok(!s.shownText().includes(SENT_WORDS), '답이 오기 전에 보냈다고 알렸다');
  answer.release();
  await says(s, SENT_WORDS);
  const calls = s.server.calls.filter((c) => `${c.method} ${c.path}` === RESEND);
  assert.equal(calls.length, 1);
  assert.deepEqual(await bodyOf(calls[0], 'AdminUnlockLinkCreate'), { email: EMAIL });
  leavesNoTrace(s, [EMAIL, PASSWORD]);
});

test('AS-07 ⑪ 남은 시간이 있는 잠금은 이 브라우저만 막힌 것이라 해제 링크 버튼이 없고 다른 브라우저를 안내한다(ADR-0571)', async (t) => {
  const s = await openLogin(t, { answer: status(423, 'admin-account-locked', { 'retry-after': '900' }, { lock: 'TIMED', retryAfterSeconds: 900 }) });
  await login(s);
  await says(s, '이 브라우저에서는 15분 뒤에 다시 로그인할 수 있습니다');
  assert.equal(buttons(s, RESEND_BUTTON).length, 0);
});

test('AS-07 ② 2단계에서 잠겨도 같은 버튼이 있고 1단계에 넣은 이메일로 부른다', async (t) => {
  const s = await openLogin(t, { routes: { [RESEND]: accepted } });
  await login(s);
  await fill(s, TOTP, '123456');
  s.server.routes[LOGIN] = TIMED;
  await press(s, '로그인');
  await press(s, RESEND_BUTTON);
  await says(s, SENT_WORDS);
  assert.deepEqual(await bodyOf(s.server.calls.at(-1), 'AdminUnlockLinkCreate'), { email: EMAIL });
});

for (const [n, what, seconds, at] of [['③', '41분 뒤', 41 * 60, '20:41 KST'], ['④', '초가 남으면 올린 분', 20 * 60 + 30, '20:21 KST'], ['⑤', '자정을 넘으면 다음 날 시각', 5 * 3600, '01:00 KST']]) {
  test(`AS-07 ${n} 한도(429)를 넘으면 다음 가능 시각을 KST로 보인다: ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T11:00:00Z') });
    const s = await openLogin(t, { answer: TIMED, routes: { [RESEND]: limited(seconds) } });
    await login(s);
    await press(s, RESEND_BUTTON);
    await says(s, '해제 링크는 1시간에 3번까지 다시 받을 수 있습니다.');
    assert.ok(alertsShown(s).includes(at), alertsShown(s));
    assert.match(alertsShown(s), /KST 뒤에 다시 시도하세요/);
    assert.ok(!s.shownText().includes(SENT_WORDS));
  });
}

for (const [n, what, answer] of [['⑥', '장애(503)', UNAVAILABLE], ['⑦', '연결 실패', offline]]) {
  test(`AS-07 ${n} ${what}이면 보냈다고 하지 않고 다시 할 수 있다`, async (t) => {
    const s = await openLogin(t, { answer: TIMED, routes: { [RESEND]: answer } });
    await login(s);
    await press(s, RESEND_BUTTON);
    await s.until(() => /다시 시도/.test(alertsShown(s)), '실패 글');
    assert.ok(!s.shownText().includes(SENT_WORDS));
    s.server.routes[RESEND] = accepted;
    await press(s, RESEND_BUTTON);
    await says(s, SENT_WORDS);
  });
}

test('AS-07 ⑧ 보호 잠금에는 이 버튼이 없다', async (t) => {
  const s = await openLogin(t, { answer: PROTECT });
  await login(s);
  await says(s, '보안을 위해 계정을 잠갔습니다');
  assert.equal(buttons(s, RESEND_BUTTON).length, 0);
});

/* ---------- 사람 확인 위젯(Cloudflare 스크립트가 window.turnstile로 두는 것)의 대역 ---------- */

/** 스크립트가 실리면 window에 놓이는 것. render·reset마다 새 확인 하나가 생기고 remove하면 끝난다 */
function widgetApi(s) {
  const made = [];
  const live = () => made.filter((w) => !w.ended);
  const end = (id) => made.filter((w) => w.id === id).forEach((w) => (w.ended = true));
  let n = 0;
  s.window.turnstile = {
    render: (el, options) => (made.push({ id: `cf-${++n}`, el, options, ended: false }), `cf-${n}`),
    reset: (id = live()[0]?.id) => {
      const { el, options } = made.findLast((w) => w.id === id);
      end(id);
      made.push({ id, el, options, ended: false });
    },
    remove: (id = live()[0]?.id) => end(id),
    getResponse: () => undefined,
    ready: (fn) => fn(),
  };
  return {
    made,
    live,
    /** 지금 떠 있는 확인 하나의 콜백을 부른다 */
    async tell(name, ...args) {
      assert.equal(live().length, 1, `떠 있는 사람 확인 창이 하나가 아니다(${live().length}개)`);
      live()[0].options[name]?.(...args);
      await s.settle();
    },
  };
}
const turnstileScripts = (s) => s.scripts.filter((x) => String(x.src).startsWith(SCRIPT));
/** 화면이 실은 스크립트를 받은 것으로 친다. 창이 뜰 때까지 기다린다 */
async function widgetAppears(s) {
  await s.until(() => turnstileScripts(s).length > 0, '사람 확인 스크립트 싣기');
  const widget = widgetApi(s);
  const script = turnstileScripts(s).at(-1);
  script.fire('load');
  const named = new URL(script.src).searchParams.get('onload');
  if (named) s.window[named]?.();
  await s.until(() => widget.live().length === 1, '사람 확인 창');
  return widget;
}
const AGAIN = /사람 확인.*다시/;
/** 사람 확인을 마치지 않고 [다음]을 누르면 보내지 않고 까닭을 보인다 */
async function blockedUntilChecked(s) {
  const before = sent(s).length;
  if (fields(s, '비밀번호')[0].value === '') await fill(s, '비밀번호', PASSWORD);
  const next = button(s, '다음');
  await s.click(next);
  assert.equal(sent(s).length, before, '사람 확인을 마치지 않았는데 보냈다');
  assert.match(`${alertsShown(s)} ${s.described(button(s, '다음'))}`, /사람 확인/);
}

/* ---------- AS-08 필요할 때만, 토큰은 한 번만 ---------- */

test('AS-08 ① 필요 없는 로그인은 실패하든 성공하든 창도 외부 스크립트도 싣지 않고 토큰 없이 보낸다', async (t) => {
  const s = await openLogin(t, { answer: failed(4, false), search: `?next=${encodeURIComponent('/settings/team')}` });
  await login(s);
  await says(s, '남은 시도 4회');
  s.server.routes[LOGIN] = PASSED;
  await login(s);
  await fill(s, TOTP, '123456');
  s.server.routes[LOGIN] = ok({ next: 'DONE' });
  await press(s, '로그인');
  await s.until(() => s.moves.length > 0, '열려던 화면으로 이동');
  // 라우터로 옮기든 문서를 새로 열든 열려던 주소로 한 번만 간다
  assert.deepEqual(s.moves.map((to) => to.replace(/^router:/, '')), ['/settings/team']);
  assert.deepEqual(s.scripts, []);
  for (const i of [0, 1]) assert.deepEqual(await firstStep(s, i), { email: EMAIL, password: PASSWORD });
  leavesNoTrace(s, [PASSWORD, '123456']);
});

test('AS-08 ② AS-10 실패 답이 사람 확인을 요구하면 창을 action login과 사이트 키로 띄우고, 스크립트에 이 응답의 nonce를 붙인다', async (t) => {
  const s = await openLogin(t, { answer: failed(2, true) });
  assert.deepEqual(s.scripts, []);
  await login(s);
  await says(s, '남은 시도 2회');
  const widget = await widgetAppears(s);
  assert.equal(turnstileScripts(s).length, 1);
  assert.equal(turnstileScripts(s)[0].nonce, NONCE);
  assert.deepEqual([widget.live()[0].options.sitekey, widget.live()[0].options.action], [SITE_KEY, 'login']);
  assert.ok(widget.live()[0].el, '창을 그릴 자리를 주지 않았다');
  await blockedUntilChecked(s);
});

test('AS-08 ③ 마친 토큰은 다음 1단계 요청에 한 번만 싣고, 그 요청이 실패하면 창을 새로 띄워 새 토큰을 받는다', async (t) => {
  const s = await openLogin(t, { answer: failed(2, true) });
  await login(s);
  const widget = await widgetAppears(s);
  await widget.tell('callback', 'token-one');
  await login(s);
  assert.equal((await firstStep(s)).humanCheckToken, 'token-one');
  await s.until(() => widget.made.length === 2 && widget.live().length === 1, '새 창');
  await blockedUntilChecked(s);
  s.server.routes[LOGIN] = PASSED;
  await widget.tell('callback', 'token-two');
  await login(s);
  assert.equal((await firstStep(s)).humanCheckToken, 'token-two');
  field(s, TOTP);
  assert.deepEqual((await Promise.all(sent(s).map((_, i) => firstStep(s, i)))).map((b) => b.humanCheckToken), [undefined, 'token-one', 'token-two']);
  // 2단계로 넘어가면 창을 거두고 토큰도 버린다. 2단계 본문에는 싣지 않는다
  assert.equal(widget.live().length, 0);
  forgets(s, [PASSWORD, 'token-one', 'token-two']);
  await fill(s, TOTP, '123456');
  s.server.routes[LOGIN] = ok({ next: 'DONE' });
  await press(s, '로그인');
  assert.deepEqual(await bodyOf(sent(s).at(-1), 'AdminLoginSecondStep'), { loginStep: 'L'.repeat(43), code: '123456' });
  leavesNoTrace(s, [PASSWORD, 'token-one', 'token-two']);
});

test('AS-08 ④ 428이면 넣은 이메일과 비밀번호를 지우지 않아, 사람 확인만 마치면 그대로 보낼 수 있다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  const widget = await widgetAppears(s);
  assert.equal(field(s, '업무용 이메일').value, EMAIL);
  assert.equal(field(s, '비밀번호').value, PASSWORD);
  await blockedUntilChecked(s);
  s.server.routes[LOGIN] = PASSED;
  await widget.tell('callback', 'token-428');
  await press(s, '다음');
  assert.deepEqual(await firstStep(s), { email: EMAIL, password: PASSWORD, humanCheckToken: 'token-428' });
  assert.equal(sent(s).length, 2);
});

// 서버는 토큰을 확인하지 못하면 다시 428을 준다(identity-svc login-password-step.ts)
for (const [n, what, answer] of [['⑤', '장애(503)', UNAVAILABLE], ['⑥', '연결 실패', offline], ['⑦', '바쁨(429)', status(429, 'admin-login-busy', { 'retry-after': '1' })], ['⑨', '다시 428', HUMAN_REQUIRED]]) {
  test(`AS-08 ${n} 토큰을 실은 요청이 ${what}(으)로 끝나도 그 토큰을 다시 쓰지 않는다([다시 시도]도 같다)`, async (t) => {
    const s = await openLogin(t, { answer: HUMAN_REQUIRED });
    await login(s);
    const widget = await widgetAppears(s);
    s.server.routes[LOGIN] = answer;
    await widget.tell('callback', 'token-lost');
    await press(s, '다음');
    await s.until(() => widget.made.length === 2 && widget.live().length === 1, '새 창');
    assert.deepEqual([field(s, '업무용 이메일').value, field(s, '비밀번호').value], [EMAIL, PASSWORD], '비밀번호가 틀린 것이 아닌데 지웠다');
    const before = sent(s).length;
    for (const b of buttons(s, '다시 시도')) await s.click(b);
    assert.equal(sent(s).length, before, '쓴 토큰이나 토큰 없이 다시 보냈다');
    await blockedUntilChecked(s);
    s.server.routes[LOGIN] = PASSED;
    await widget.tell('callback', 'token-new');
    await press(s, '다음');
    assert.deepEqual(await firstStep(s), { email: EMAIL, password: PASSWORD, humanCheckToken: 'token-new' });
  });
}

test('AS-08 ⑧ 토큰을 실은 요청의 답을 기다리는 동안 다시 눌러도 한 번만 간다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  const widget = await widgetAppears(s);
  await widget.tell('callback', 'token-once');
  const answer = held(PASSED);
  s.server.routes[LOGIN] = answer;
  const next = button(s, '다음');
  await Promise.all([s.click(next), s.click(next)]);
  assert.equal(sent(s).length, 2);
  answer.release();
  await s.until(() => fields(s, TOTP).length === 1, '2단계');
  assert.equal(sent(s).length, 2);
});

/* ---------- AS-09 창의 실패 ---------- */

/** 까닭과 [사람 확인 … 다시 …] 버튼이 보이고, 그동안 로그인은 나가지 않는다 */
async function explains(s) {
  await s.until(() => /사람 확인/.test(alertsShown(s)) && buttons(s, AGAIN).length === 1, '사람 확인 실패의 까닭과 다시 하기');
  await blockedUntilChecked(s);
}

test('AS-08 ⑨ ADR-0590 동의하기 전에는 창도 외부 스크립트도 싣지 않고, 동의하지 않을 때의 길을 알린다. 동의하면 이 화면에서는 다시 묻지 않는다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s, { agree: false });
  await says(s, AGREE);
  assert.deepEqual(s.scripts, []);
  assert.match(s.shownText(), /Cloudflare/);
  assert.match(s.shownText(), /업무 이메일로 받은 링크에서 인증 앱 코드를 넣으면/);
  await blockedUntilChecked(s);
  await press(s, AGREE);
  const widget = await widgetAppears(s);
  await widget.tell('callback', 'token-agreed');
  await press(s, '다음');
  assert.equal((await firstStep(s)).humanCheckToken, 'token-agreed');
  await s.until(() => widget.made.length === 2, '실패 뒤 새 창(동의를 다시 묻지 않는다)');
  assert.equal(buttons(s, AGREE).length, 0);
});

test('AS-08 ⑩ ADR-0590 동의하지 않으면 업무 이메일로 확인 링크를 받는다. 도구는 뜨지 않고, 한도를 넘으면 그 까닭을 보인다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED, routes: { [RESEND]: accepted } });
  await login(s, { agree: false });
  await press(s, '동의하지 않고 이메일로 확인하기');
  await says(s, '계정이 있으면 업무 이메일로 링크를 보냈습니다');
  assert.match(s.shownText(), /30분 안에 이 화면에서 다시 로그인하면 사람 확인을 묻지 않습니다/);
  assert.deepEqual(s.scripts, []);
  assert.deepEqual(await bodyOf(s.server.calls.at(-1), 'AdminUnlockLinkCreate'), { email: EMAIL });
  s.server.routes[RESEND] = limited(600);
  await press(s, '동의하지 않고 이메일로 확인하기');
  await says(s, '해제 링크는 1시간에 3번까지 다시 받을 수 있습니다');
});

test('AS-09 ① 스크립트를 싣지 못하면 까닭과 다시 하기를 보이고, 다시 하면 새로 실어 이어진다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  await s.until(() => turnstileScripts(s).length === 1, '스크립트 싣기');
  turnstileScripts(s)[0].fire('error');
  await explains(s);
  await press(s, AGAIN);
  await s.until(() => turnstileScripts(s).length === 2, '스크립트를 새로 싣기');
  const widget = await widgetAppears(s);
  s.server.routes[LOGIN] = PASSED;
  await widget.tell('callback', 'token-after-reload');
  await press(s, '다음');
  assert.equal((await firstStep(s)).humanCheckToken, 'token-after-reload');
});

test('AS-09 ② 스크립트는 왔는데 창을 쓸 수 없어도(차단 확장 등) 같다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  await s.until(() => turnstileScripts(s).length === 1, '스크립트 싣기');
  turnstileScripts(s)[0].fire('load');
  await explains(s);
});

test('AS-09 ③ 사이트 키가 없는 빌드는 외부 스크립트를 싣지 않고 까닭을 보인다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED, env: { NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY: '' } });
  await login(s);
  await explains(s);
  assert.deepEqual(s.scripts, []);
});

for (const [n, what, callback, solvedFirst] of [
  ['④', '사람 확인에 실패하면', 'error-callback', false],
  ['⑤', '시간이 지나면', 'timeout-callback', false],
  ['⑥', '마친 뒤 토큰의 시간이 지나면', 'expired-callback', true],
]) {
  test(`AS-09 ${n} ${what} 까닭과 다시 하기를 보이고, 다시 마친 토큰으로만 보낸다`, async (t) => {
    const s = await openLogin(t, { answer: HUMAN_REQUIRED });
    await login(s);
    const widget = await widgetAppears(s);
    if (solvedFirst) await widget.tell('callback', 'token-stale');
    await widget.tell(callback);
    await explains(s);
    const before = widget.made.length;
    await press(s, AGAIN);
    await s.until(() => widget.made.length > before && widget.live().length === 1, '새 창');
    s.server.routes[LOGIN] = PASSED;
    await widget.tell('callback', 'token-fresh');
    await press(s, '다음');
    assert.equal((await firstStep(s)).humanCheckToken, 'token-fresh');
    assert.equal(sent(s).length, 2);
  });
}

test('AS-09 ⑦ 서버가 사람 확인 서비스에 닿지 못하면(503 human-check-unavailable) 그 까닭과 다시 하기를 보이고, 넣은 값을 지우지 않는다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  const widget = await widgetAppears(s);
  s.server.routes[LOGIN] = HUMAN_DOWN;
  await widget.tell('callback', 'token-down');
  await press(s, '다음');
  assert.equal(field(s, '비밀번호').value, PASSWORD);
  await explains(s);
  const before = widget.made.length;
  await press(s, AGAIN);
  // 실패한 때 이미 새 창을 띄워 두었어도 된다
  await s.until(() => widget.made.length >= before && widget.live().length === 1, '새 창');
  s.server.routes[LOGIN] = PASSED;
  await widget.tell('callback', 'token-up');
  await press(s, '다음');
  assert.equal((await firstStep(s)).humanCheckToken, 'token-up');
});

test('AS-09 ⑧ 로그인 화면을 떠나면 창을 거둔다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  const widget = await widgetAppears(s);
  await s.leave();
  assert.equal(widget.live().length, 0, '떠난 화면의 창이 남았다');
});

test('AS-09 ⑨ 스크립트를 싣는 중에 떠났으면 늦게 온 스크립트가 창을 띄우지 않는다', async (t) => {
  const s = await openLogin(t, { answer: HUMAN_REQUIRED });
  await login(s);
  await s.until(() => turnstileScripts(s).length === 1, '스크립트 싣기');
  await s.leave();
  const late = widgetApi(s);
  turnstileScripts(s)[0].fire('load');
  await s.settle();
  assert.equal(late.live().length, 0, '떠난 화면에 창이 떴다');
});

test('AS-09 ⑩ 사람 확인 뒤 계정이 잠기면 창을 거둔다', async (t) => {
  const s = await openLogin(t, { answer: failed(1, true) });
  await login(s);
  const widget = await widgetAppears(s);
  s.server.routes[LOGIN] = TIMED;
  await widget.tell('callback', 'token-last');
  await login(s);
  await says(s, '계정이 잠겼습니다');
  assert.equal(widget.live().length, 0);
});

/* ---------- AS-19 개발용 흉내 ---------- */

const DEV = { NODE_ENV: 'development', NEXT_PUBLIC_PARTNER_API_ORIGIN: API, NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY: '' };

test('AS-19 ① 개발 서버의 흉내 창은 외부 스크립트 없이 토큰을 내고, 로컬 흉내 검증 서버가 그 토큰을 login으로 한 번만 받는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const s = await openLogin(t, { answer: HUMAN_REQUIRED, env: DEV });
  await login(s);
  await blockedUntilChecked(s);
  t.mock.timers.tick(2_000);
  await s.settle();
  s.server.routes[LOGIN] = PASSED;
  await press(s, '다음');
  const { humanCheckToken } = await firstStep(s);
  assert.ok(humanCheckToken, '개발용 흉내 창이 2초 안에 토큰을 내지 않았다');
  assert.deepEqual(s.scripts, []);
  t.mock.timers.reset();

  const { startSiteverify } = await import('../../../../../tools/local/mock-siteverify.mjs');
  const verifier = await startSiteverify({ port: 0, env: { PEAKET_ENV: 'local' } });
  t.after(() => verifier.close());
  const verify = async () => (await realFetch(verifier.url, { method: 'POST', body: new URLSearchParams({ secret: 'local', response: humanCheckToken }) })).json();
  assert.partialDeepStrictEqual(await verify(), { success: true, action: 'login' });
  assert.equal((await verify()).success, false);
});

test('AS-19 ② 운영 빌드에서는 흉내가 돌지 않는다: 사이트 키가 없으면 시간이 지나도 보내지 못한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const s = await openLogin(t, { answer: HUMAN_REQUIRED, env: { ...DEV, NODE_ENV: 'production', NEXT_PUBLIC_PEAKET_HUMAN_CHECK: 'simulator' } });
  await login(s);
  for (let i = 0; i < 5; i += 1) {
    t.mock.timers.tick(1_000);
    await s.settle();
  }
  await explains(s);
  assert.equal(sent(s).length, 1);
});
