// SCR-028 로그인 두 단계와 잠금·역할 없음 카드를 실제로 누른다(FR-028, POL-020). 대역은 서버의 답뿐이다. 사람 확인은 human-check.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { alertsShown, button, buttons, field, fields, fill, forgets, leavesNoTrace, press, says } from '../../../../../partner/src/shared/lib/render.test.auth.mjs';

const SESSIONS = '/v1/ops/auth/sessions';
const LOGIN = `POST ${SESSIONS}`;
const ME = `GET ${SESSIONS}/me`;
const LOGOUT = `DELETE ${SESSIONS}/me`;
const LINK = 'POST /v1/ops/auth/unlock-links';
const EMAIL = 'duty@ops.peaket.example';
const PASSWORD = '로그인-비밀번호 quiet river';
const CODE = '482913';
const STEP = 'L'.repeat(43);
const CODE_FIELD = '인증 앱의 6자리 코드';
const NEXT = '다음: 인증 앱 코드 입력';
const FINISH = '관제 콘솔에 로그인';
const SENDING = '확인하는 중…';
const AGAIN = '다시 로그인하기';
const OTHER_ACCOUNT = '다른 계정으로 로그인';
const PASSED = ok({ next: 'TOTP', loginStep: STEP, expiresInSeconds: 300 });
const DONE = ok({ next: 'DONE' });
const session = (role) => ok({ adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', role, displayName: '수진', designations: [] });

/** 1단계와 2단계는 같은 경로라 본문으로 가른다 */
const steps = (password, totp) => (req) => (JSON.parse(req.body).loginStep ? totp : password)(req);
const openLogin = (t, routes, notice = '', next = '') =>
  openConsolePage(t, { server: serverOf({ [ME]: session('commander'), ...routes }), module: 'pages/login/ui/ConnectedLogin.tsx', name: 'ConnectedLogin', url: `/login?${new URLSearchParams({ ...(notice && { notice }), ...(next && { next }) })}` });
const sent = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route).map((c) => (c.body ? JSON.parse(c.body) : undefined));

async function enterPassword(s, submit = NEXT) {
  await fill(s, '업무용 이메일', EMAIL);
  await fill(s, '비밀번호', PASSWORD);
  await press(s, submit);
}
async function enterCode(s, code = CODE) {
  await fill(s, CODE_FIELD, code);
  await press(s, FINISH);
}

test('SCR-028 단계 ① 비밀번호는 1단계가 끝나면 바로 지우고, 2단계는 loginStep과 코드만 보낸 뒤 대시보드 문서를 연다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE) });
  await enterPassword(s);
  assert.ok(s.shownText().includes(EMAIL), '누구로 로그인하는지 2단계에도 보인다');
  forgets(s, [PASSWORD]);
  await enterCode(s);
  await s.until(() => s.moves.length > 0, '대시보드로 이동');
  const [first, second] = sent(s, LOGIN);
  assert.deepEqual([first.email, first.password, first.loginStep], [EMAIL, PASSWORD, undefined]);
  assert.deepEqual(second, { loginStep: STEP, code: CODE });
  assert.deepEqual(s.moves, ['/dashboard']);
  leavesNoTrace(s, [PASSWORD, CODE, STEP]);
});

test('SCR-028 단계 ② 단계가 바뀌어도 보내기 버튼의 초점이 남고, 칸의 자동 완성이 단계마다 맞다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE) });
  assert.equal(field(s, '업무용 이메일').props.autoComplete, 'username');
  assert.equal(field(s, '비밀번호').props.autoComplete, 'current-password');
  await enterPassword(s);
  assert.equal(field(s, CODE_FIELD).props.autoComplete, 'one-time-code');
  assert.equal(s.focused(), button(s, FINISH));
});

for (const how of ['이전 단계', '이메일 바꾸기']) {
  test(`SCR-028 단계 ③ [${how}]은 이메일만 남기고 비밀번호·코드·loginStep·오류를 지운다`, async (t) => {
    const s = await openLogin(t, { [LOGIN]: steps(PASSED, status(401, 'admin-login-code-invalid')) });
    await enterPassword(s);
    await enterCode(s);
    assert.match(alertsShown(s), /인증 앱 코드가 맞지 않습니다/);
    await press(s, how);
    assert.equal(field(s, '업무용 이메일').value, EMAIL);
    assert.equal(field(s, '비밀번호').value, '');
    assert.equal(alertsShown(s), '');
    forgets(s, [PASSWORD, CODE, STEP]);
  });
}

test('SCR-028 단계 ④ 코드가 틀리면 2단계에 머물러 같은 loginStep으로 다시 보내고, loginStep이 끝났으면 1단계로 돌아간다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, status(401, 'admin-login-code-invalid')) });
  await enterPassword(s);
  await press(s, FINISH);
  assert.match(alertsShown(s), /6자리 코드를 입력해 주세요/);
  assert.equal(sent(s, LOGIN).length, 1, '빈 코드를 보냈다');
  await enterCode(s, '111111');
  s.server.routes[LOGIN] = steps(PASSED, status(401, 'admin-login-step-invalid'));
  await enterCode(s);
  assert.deepEqual(sent(s, LOGIN).slice(1), [{ loginStep: STEP, code: '111111' }, { loginStep: STEP, code: CODE }]);
  assert.match(alertsShown(s), /로그인이 만료되었습니다/);
  assert.equal(field(s, '비밀번호').value, '');
  forgets(s, [STEP]);
});

test('SCR-028 단계 ⑤ 보내는 동안 다시 눌러도, 1단계로 돌아가 눌러도 요청을 더 보내지 않는다', async (t) => {
  const first = held(PASSED);
  const second = held(status(401, 'admin-login-code-invalid'));
  const s = await openLogin(t, { [LOGIN]: steps(first, second) });
  await enterPassword(s);
  await press(s, SENDING);
  assert.equal(sent(s, LOGIN).length, 1);
  first.release();
  await s.until(() => fields(s, CODE_FIELD).length === 1, '2단계');
  await enterCode(s);
  await press(s, SENDING);
  await press(s, '이전 단계');
  await fill(s, '비밀번호', PASSWORD);
  await press(s, SENDING);
  assert.equal(sent(s, LOGIN).length, 2);
  second.release();
  await s.until(() => alertsShown(s) !== '', '늦은 답의 오류');
  assert.equal(field(s, '비밀번호').value, PASSWORD, '늦은 답이 새로 적은 값을 지웠다');
});

test('SCR-028 단계 ⑥ 만료 안내에서 코드까지 넣으면 두 단계를 이어 보내고, 코드가 틀리면 그 카드에 남는다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, status(401, 'admin-login-code-invalid')) }, 'expired');
  assert.ok(s.shownText().includes('1시간 동안 동작이 없어'));
  await fill(s, CODE_FIELD, CODE);
  await enterPassword(s, AGAIN);
  assert.deepEqual(sent(s, LOGIN)[1], { loginStep: STEP, code: CODE });
  assert.match(alertsShown(s), /인증 앱 코드가 맞지 않습니다/);
  assert.equal(field(s, '비밀번호').value, PASSWORD);
  s.server.routes[LOGIN] = steps(PASSED, DONE);
  await press(s, AGAIN);
  await s.until(() => s.moves.length > 0, '대시보드로 이동');
  assert.equal(sent(s, LOGIN).length, 4);
});

test('SCR-028 단계 ⑦ 2단계를 마쳤는데 세션이 없으면 만료 안내와 함께 1단계로 돌아간다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE), [ME]: status(401, 'unauthorized') });
  await enterPassword(s);
  await enterCode(s);
  await says(s, '1시간 동안 동작이 없어');
  assert.equal(field(s, '비밀번호').value, '');
  assert.equal(alertsShown(s), '');
  assert.deepEqual(s.moves, []);
});

test('SCR-028 단계 ⑧ 잠긴 계정은 해제 링크를 다시 받고, 다른 계정으로 돌아가면 비밀번호를 지운다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: status(423, 'admin-account-locked', {}, { lock: 'TIMED' }), [LINK]: status(503) });
  await enterPassword(s);
  await says(s, '계정이 잠겼습니다');
  await press(s, '해제 링크 다시 받기');
  await says(s, '지금은 링크를 보낼 수 없습니다');
  s.server.routes[LINK] = () => new Response(null, { status: 202 });
  await press(s, '해제 링크 다시 받기');
  await says(s, '새 해제 링크를 보냈습니다');
  assert.deepEqual(sent(s, LINK), [{ email: EMAIL }, { email: EMAIL }]);
  await press(s, OTHER_ACCOUNT);
  assert.equal(field(s, '업무용 이메일').value, EMAIL);
  assert.equal(field(s, '비밀번호').value, '');
  assert.doesNotMatch(s.shownText(), /해제 링크를 보냈습니다/);
  forgets(s, [PASSWORD]);
});

for (const [what, more, title, words] of [
  ['이 브라우저만 막혔으면(초)', { lock: 'TIMED', retryAfterSeconds: 40 }, '잠시 뒤 다시 로그인하세요', '40초 뒤에 다시 시도할 수 있습니다'],
  ['이 브라우저만 막혔으면(분)', { lock: 'TIMED', retryAfterSeconds: 61 }, '잠시 뒤 다시 로그인하세요', '약 2분 뒤에 다시 시도할 수 있습니다'],
  ['보호 잠금이면', { lock: 'PROTECT' }, '계정이 잠겼습니다', '보안을 위해 계정을 잠갔습니다'],
]) {
  test(`SCR-028 단계 ⑨ ${what} 까닭을 보이고 해제 링크는 권하지 않는다`, async (t) => {
    const s = await openLogin(t, { [LOGIN]: status(423, 'admin-account-locked', {}, more) });
    await enterPassword(s);
    await says(s, title);
    assert.ok(s.shownText().includes(words), s.shownText());
    assert.equal(buttons(s, '해제 링크 다시 받기').length, 0);
    await press(s, OTHER_ACCOUNT);
    forgets(s, [PASSWORD]);
  });
}

test('SCR-028 단계 ⑩ 역할 없는 계정은 로그아웃하면 서버 세션을 끝내고 처음 로그인 카드로 간다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE), [ME]: session('partner_admin'), [LOGOUT]: status(204) });
  await enterPassword(s);
  await enterCode(s);
  await says(s, '관제 역할이 없는 계정입니다');
  assert.deepEqual(s.moves, []);
  await press(s, '로그아웃');
  await says(s, '운영자 로그인');
  assert.equal(sent(s, LOGOUT).length, 1);
  forgets(s, [PASSWORD, CODE, STEP]);
});

test('SCR-028 단계 ⑪ 역할이 바뀌거나 비밀번호가 바뀌거나 계정이 지워져 온 사람에게 까닭을 보이고 코드 칸은 두지 않는다', async (t) => {
  for (const [notice, words] of [['role-changed', '계정 권한이 바뀌어'], ['password-changed', '비밀번호가 바뀌어'], ['removed', '계정이 삭제되어']]) {
    const s = await openLogin(t, {}, notice);
    assert.ok(s.shownText().includes(words), notice);
    assert.equal(fields(s, CODE_FIELD).length, 0);
    await s.leave();
  }
  const s = await openLogin(t, {}, 'no-role');
  assert.ok(s.shownText().includes('관제 역할이 없는 계정입니다'));
});

test('SCR-028 단계 ⑬ loginStep이 끝나 처음부터 다시 하면 앞에서 넣은 인증 앱 코드가 새 2단계에 남지 않는다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, status(401, 'admin-login-step-invalid')) });
  await enterPassword(s);
  await enterCode(s);
  await fill(s, '비밀번호', PASSWORD);
  await press(s, NEXT);
  assert.equal(field(s, CODE_FIELD).value, '');
});

test('SCR-028 단계 ⑭ 유휴로 끝나 왔으면 보던 화면의 이름을 보이고, 로그인하면 그 화면으로 간다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE) }, 'expired', '/audit?event=e1');
  await says(s, '세션이 끝났습니다');
  await says(s, '보던 화면(감사·리플레이)으로 돌아갑니다');
  await fill(s, CODE_FIELD, CODE);
  await enterPassword(s, '다시 로그인하고 돌아가기');
  await s.until(() => s.moves.length > 0, '보던 화면으로 이동');
  assert.deepEqual(s.moves, ['/audit?event=e1']);
});

test('SCR-028 단계 ⑮ 다른 사이트의 next는 쓰지 않고, 다른 계정으로 로그인하면 앞사람이 보던 화면으로 가지 않는다', async (t) => {
  for (const [notice, next] of [['ended', '//evil.example/accounts'], ['ended', '/accounts']]) {
    const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE) }, notice, next);
    await says(s, '로그인이 끝났습니다');
    if (next === '/accounts') await press(s, OTHER_ACCOUNT);
    await enterPassword(s);
    await enterCode(s);
    await s.until(() => s.moves.length > 0, '이동');
    assert.deepEqual(s.moves, ['/dashboard'], next);
    await s.leave();
  }
});

test('SCR-028 단계 ⑯ 복구 코드 칸은 글자 자판을 열고, 바꾸면 적은 코드를 지운다', async (t) => {
  const s = await openLogin(t, { [LOGIN]: steps(PASSED, DONE) });
  await enterPassword(s);
  await fill(s, CODE_FIELD, CODE);
  await press(s, '복구 코드로 로그인');
  const recovery = field(s, '복구 코드');
  assert.deepEqual([recovery.value, recovery.props.inputMode, recovery.props.autoComplete], ['', 'text', 'off']);
  await fill(s, '복구 코드', 'ABCD-EFGH');
  await press(s, FINISH);
  assert.deepEqual(sent(s, LOGIN)[1], { loginStep: STEP, code: 'ABCD-EFGH' });
});

test('SCR-028 단계 ⑰ 역할 없는 계정의 로그아웃이 실패하면 카드에 남아 알리고 다시 시도하게 한다', async (t) => {
  const s = await openLogin(t, { [LOGOUT]: status(503) }, 'no-role');
  await press(s, '로그아웃');
  await s.until(() => alertsShown(s).includes('로그아웃하지 못했습니다'), '실패 글');
  s.server.routes[LOGOUT] = status(204);
  await press(s, '다시 시도');
  await says(s, '운영자 로그인');
});
