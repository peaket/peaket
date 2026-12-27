// 파트너 로그인 두 단계를 오가는 흐름(SCR-020, FR-021, d5 §6.1). 로그인 화면을 실제로 열어 누른다. 막힌 길(해제 링크·사람 확인)은 login-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, open, serverOf, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, buttons, field, fields, fill, forgets, leavesNoTrace, press, says, TIMED } from '../../shared/lib/render.test.auth.mjs';

const LOGIN = 'POST /v1/partner/auth/sessions';
const EMAIL = 'hana@haeoreum.example';
const PASSWORD = '로그인-비밀번호 quiet river';
const STEP = 'L'.repeat(43);
const TOTP = '인증 앱의 6자리 코드';
const RECOVERY = '복구 코드';
const RECOVERY_CODE = 'ABCD-EFGH-JKMN-PQRS';
const EXPIRED = '로그인 단계가 만료되었습니다. 처음부터 다시 로그인해 주세요';
const PASSED = ok({ next: 'TOTP', loginStep: STEP, expiresInSeconds: 300 });

const openLogin = (t) =>
  open(t, {
    pathname: '/login',
    server: serverOf({ [LOGIN]: PASSED }),
    screen: async (load) => (await load('_pages/partner-auth/ui/LoginPage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
  });
const sent = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === LOGIN);
async function toCodeStep(s) {
  s.server.routes[LOGIN] = PASSED;
  if (field(s, '업무용 이메일').value === '') await fill(s, '업무용 이메일', EMAIL);
  await fill(s, '비밀번호', PASSWORD);
  await press(s, '다음');
}
async function sendCode(s, code, answer) {
  s.server.routes[LOGIN] = answer;
  await fill(s, TOTP, code);
  await press(s, '로그인');
}

test('SCR-020 로그인 ① 2단계로 넘어가면 비밀번호를 버리고, [이전]은 이메일만 남긴 1단계로 돌아가며 단계 토큰과 코드도 버린다', async (t) => {
  const s = await openLogin(t);
  await toCodeStep(s);
  assert.ok(s.shownText().includes(EMAIL));
  forgets(s, [PASSWORD]);
  await fill(s, TOTP, '123456');
  await press(s, '이전');
  assert.deepEqual([field(s, '업무용 이메일').value, field(s, '비밀번호').value], [EMAIL, '']);
  assert.equal(alertsShown(s), '');
  forgets(s, [STEP, '123456']);
  leavesNoTrace(s, [PASSWORD, STEP, '123456']);
});

test('SCR-020 로그인 ② 코드가 틀리면 코드만 지우고 같은 단계 토큰으로 다시 보낸다', async (t) => {
  const s = await openLogin(t);
  await toCodeStep(s);
  await sendCode(s, '123456', status(401, 'admin-login-code-invalid', {}, { remainingAttempts: 3 }));
  await says(s, '인증 앱 코드가 맞지 않습니다. 남은 시도 3회');
  assert.equal(field(s, TOTP).value, '');
  assert.equal(field(s, TOTP).getAttribute('aria-invalid'), 'true');
  assert.match(s.described(field(s, TOTP)), /남은 시도 3회/);
  await sendCode(s, '654321', ok({ next: 'DONE' }));
  await s.until(() => s.moves.length > 0, '파트너 홈으로 이동');
  assert.deepEqual(await bodyOf(sent(s).at(-1), 'AdminLoginSecondStep'), { loginStep: STEP, code: '654321' });
  assert.equal(field(s, TOTP).value, '');
});

test('SCR-020 로그인 ③ 6자리가 아니면 보내지 않고 까닭을 보이며, 서버에 닿지 못하면 넣은 코드로 [다시 시도]한다', async (t) => {
  const s = await openLogin(t);
  await toCodeStep(s);
  await sendCode(s, '123', PASSED);
  assert.match(alertsShown(s), /인증 앱의 6자리 코드를 적어 주세요/);
  assert.equal(sent(s).length, 1);
  await sendCode(s, '123456', offline);
  await says(s, '서버에 연결하지 못했습니다');
  assert.equal(field(s, TOTP).value, '123456');
  const answer = held(ok({ next: 'DONE' }));
  s.server.routes[LOGIN] = answer;
  const again = button(s, '다시 시도');
  await Promise.all([s.click(again), s.click(again)]);
  assert.equal(sent(s).length, 3);
  for (const name of ['이전', '로그인', '복구 코드로 로그인']) assert.equal(button(s, name).props.disabled, true, name);
  answer.release();
  await s.until(() => s.moves.length > 0, '파트너 홈으로 이동');
  assert.equal((await bodyOf(sent(s).at(-1), 'AdminLoginSecondStep')).code, '123456');
});

test('SCR-020 로그인 ④ 단계가 만료되면 까닭과 함께 1단계로 돌아가고, 고른 복구 코드 방식은 다시 2단계에 와도 남는다', async (t) => {
  const s = await openLogin(t);
  await toCodeStep(s);
  await fill(s, TOTP, '123456');
  await press(s, '복구 코드로 로그인');
  assert.equal(field(s, RECOVERY).value, '');
  s.server.routes[LOGIN] = status(401, 'admin-login-step-invalid');
  await fill(s, RECOVERY, RECOVERY_CODE);
  await press(s, '로그인');
  await says(s, EXPIRED);
  assert.match(s.described(field(s, '업무용 이메일')), /만료되었습니다/);
  assert.deepEqual([field(s, '업무용 이메일').value, field(s, '비밀번호').value], [EMAIL, '']);
  forgets(s, [STEP, RECOVERY_CODE]);
  await toCodeStep(s);
  assert.ok(!s.shownText().includes(EXPIRED));
  field(s, RECOVERY);
  // [이전]으로 돌아가면 처음 방식으로 되돌린다
  await press(s, '이전');
  await toCodeStep(s);
  field(s, TOTP);
});

test('SCR-020 로그인 ⑤ 2단계에서 잠기면 아래 안내 없이 잠금만 보이고, 돌아가면 이메일만 남은 1단계다', async (t) => {
  const s = await openLogin(t);
  assert.ok(s.shownText().includes('재초대를 요청하세요'));
  await toCodeStep(s);
  assert.ok(s.shownText().includes('재초대를 요청하세요'));
  await sendCode(s, '123456', TIMED);
  await says(s, '계정이 잠겼습니다');
  assert.ok(!s.shownText().includes('재초대를 요청하세요'));
  assert.equal(fields(s, TOTP).length, 0);
  await press(s, '로그인 화면으로 돌아가기');
  assert.deepEqual([field(s, '업무용 이메일').value, field(s, '비밀번호').value], [EMAIL, '']);
  assert.equal(alertsShown(s), '');
  forgets(s, [STEP, '123456', PASSWORD]);
});

test('SCR-020 로그인 ⑥ 1단계에서 잠겨도 돌아가면 비밀번호가 비어 있고, 답을 못 들은 1단계는 넣은 값 그대로 [다시 시도]한다', async (t) => {
  const s = await openLogin(t);
  await fill(s, '업무용 이메일', EMAIL);
  await fill(s, '비밀번호', PASSWORD);
  s.server.routes[LOGIN] = TIMED;
  await press(s, '다음');
  await press(s, '로그인 화면으로 돌아가기');
  assert.deepEqual([field(s, '업무용 이메일').value, field(s, '비밀번호').value], [EMAIL, '']);
  await press(s, '다음');
  assert.match(alertsShown(s), /업무용 이메일과 비밀번호를 적어 주세요/);
  assert.equal(sent(s).length, 1);
  await fill(s, '비밀번호', PASSWORD);
  s.server.routes[LOGIN] = offline;
  await press(s, '다음');
  await says(s, '서버에 연결하지 못했습니다');
  s.server.routes[LOGIN] = PASSED;
  await press(s, '다시 시도');
  field(s, TOTP);
  assert.equal(JSON.parse(sent(s).at(-1).body).password, PASSWORD);
  assert.equal(buttons(s, '다시 시도').length, 0);
});
