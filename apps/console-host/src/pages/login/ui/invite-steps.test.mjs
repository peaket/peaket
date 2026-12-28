// SCR-028 초대 수락 네 단계를 실제로 누른다(d5 §7.1, POL-020). 대역은 서버의 답과 브라우저의 패스키 창·클립보드뿐이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { held, isOff, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { alertsShown, button, buttons, field, fill, forgets, leavesNoTrace, press, says } from '../../../../../partner/src/shared/lib/render.test.auth.mjs';

const BASE = 'POST /v1/ops/auth/invitation-';
const OPEN = `${BASE}acceptances`;
const PASSWORD_ROUTE = `${BASE}passwords`;
const ENROLL = `${BASE}totp-enrollments`;
const CONFIRM = `${BASE}totp-confirmations`;
const PASSKEY_BEGIN = `${BASE}passkey-registrations`;
const PASSKEY = `${BASE}passkeys`;
const COMPLETE = `${BASE}completions`;

const TOKEN = 'T'.repeat(43);
const STEP = 'S'.repeat(43);
const NEW = 'quiet river 함께 걷는 종이배';
const SECRET = 'JBSWY3DPEHPK3PXP';
const CODES = ['ABCD-1111', 'EFGH-2222'];
const buffer = Uint8Array.from([1, 2, 3]).buffer;
const CREATED = { id: 'AQID', rawId: buffer, response: { clientDataJSON: buffer, attestationObject: buffer } };
const OPTIONS = { rp: { id: 'console.peaket.example', name: 'PEAKET' }, user: { id: 'AQID', name: 'a', displayName: 'a' }, challenge: 'AQID', pubKeyCredParams: [{ type: 'public-key', alg: -7 }] };

const invited = (next, passkeyRequired = true) => ok({ acceptanceStep: STEP, emailMasked: 'du**@ops.peaket.example', role: 'operator', passkeyRequired, next });
const ROUTES = {
  [OPEN]: invited('PASSWORD'),
  [PASSWORD_ROUTE]: ok({ next: 'TOTP' }),
  [ENROLL]: ok({ otpauthUri: `otpauth://totp/PEAKET:duty?secret=${SECRET}&issuer=PEAKET` }),
  [CONFIRM]: ok({ recoveryCodes: CODES, next: 'PASSKEY' }),
  [PASSKEY_BEGIN]: ok({ registrationId: 'r'.repeat(43), publicKey: OPTIONS, expiresInSeconds: 300 }),
  [PASSKEY]: ok({ next: 'COMPLETE' }),
  [COMPLETE]: status(204),
};

function stubNavigator(t, name, value) {
  const before = Object.getOwnPropertyDescriptor(navigator, name);
  Object.defineProperty(navigator, name, { value, configurable: true });
  t.after(() => (before ? Object.defineProperty(navigator, name, before) : delete navigator[name]));
}

const openInvite = (t, routes = {}, hash = `#token=${TOKEN}`) =>
  open(t, {
    pathname: '/invite',
    hash,
    wide: true,
    server: serverOf({ ...ROUTES, ...routes }),
    screen: async () => {
      // 셸 없는 카드는 body에 테마 클래스를 붙인다. 도우미의 body에는 classList가 없다
      document.body.classList = { add() {}, remove() {}, toggle() {} };
      const { InvitePage } = await import('./InvitePage.tsx');
      return createElement(MemoryRouter, { initialEntries: ['/invite'] }, createElement(InvitePage));
    },
  });
const sent = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route).map((c) => JSON.parse(c.body));
const headingIs = (s, words) => s.until(() => s.focused()?.tag === 'h2' && textOf(s.focused()).trim() === words, `'${words}' 제목의 초점`);
const saved = (s) => s.all((n) => n.tag === 'input' && n.props.type === 'checkbox')[0];

async function setPassword(s, again = NEW) {
  await s.until(() => buttons(s, '비밀번호 정하기').length === 1, '비밀번호 단계');
  await fill(s, '새 비밀번호', NEW);
  await fill(s, '새 비밀번호 다시 입력', again);
  await press(s, '비밀번호 정하기');
}
async function confirmCode(s, code = '482 913') {
  await s.until(() => buttons(s, 'QR을 찍을 수 없나요?').length === 1, '등록 정보');
  await fill(s, '인증 앱의 6자리 코드', code);
  await press(s, '인증 앱 등록하기');
}

test('SCR-028 초대 ① 링크 토큰을 주소에서 떼고 네 단계를 차례로 마치며, 단계마다 제목에 초점을 옮기고 쓴 비밀 값을 지운다', async (t) => {
  stubNavigator(t, 'credentials', { create: async () => CREATED });
  const s = await openInvite(t);
  assert.equal(s.window.location.hash, '', '토큰이 주소에 남았다');
  await headingIs(s, '비밀번호 만들기');
  assert.match(s.shownText(), /du\*\*@ops\.peaket\.example 계정의 관제 콘솔 초대입니다\(역할 operator\)/);
  for (const name of ['새 비밀번호', '새 비밀번호 다시 입력']) {
    assert.deepEqual([field(s, name).getAttribute('type'), field(s, name).props.autoComplete], ['password', 'new-password']);
  }
  await setPassword(s);
  await headingIs(s, '인증 앱 등록');
  forgets(s, [NEW]);
  assert.equal(field(s, '인증 앱의 6자리 코드').props.autoComplete, 'one-time-code');
  await confirmCode(s);
  await headingIs(s, '패스키 등록');
  forgets(s, [SECRET, '482 913']);
  await press(s, '패스키 등록');
  await headingIs(s, '복구 코드 확인');
  for (const code of CODES) assert.ok(s.shownText().includes(code));
  await press(s, '계정 활성화하기');
  assert.match(alertsShown(s), /안전한 곳에 보관했는지/);
  assert.equal(sent(s, COMPLETE).length, 0);
  await s.check(saved(s));
  await press(s, '계정 활성화하기');
  await says(s, '계정을 활성화했습니다');
  forgets(s, CODES);

  assert.deepEqual(sent(s, OPEN), [{ invitationToken: TOKEN }]);
  assert.deepEqual(sent(s, PASSWORD_ROUTE), [{ acceptanceStep: STEP, password: NEW }]);
  assert.deepEqual(sent(s, ENROLL), [{ acceptanceStep: STEP }]);
  assert.deepEqual(sent(s, CONFIRM), [{ acceptanceStep: STEP, code: '482913' }]);
  assert.deepEqual([sent(s, PASSKEY)[0].registrationId, sent(s, PASSKEY)[0].credential.rawId], ['r'.repeat(43), 'AQID']);
  assert.deepEqual(sent(s, COMPLETE), [{ acceptanceStep: STEP, recoveryCodesSaved: true }]);
  // 처음 주소에는 토큰이 있다. 그 뒤로 화면이 쓴 주소·기록·저장소에는 없다
  leavesNoTrace(s, [TOKEN, STEP, NEW, SECRET, ...CODES]);
});

test('SCR-028 초대 ② 토큰이 없으면 묻지 않고 끝 카드를 보이고, 끝난 초대(410)도 끝 카드로 옮긴다', async (t) => {
  const none = await openInvite(t, {}, '');
  assert.match(alertsShown(none), /초대 링크가 온전하지 않습니다/);
  assert.deepEqual(none.server.calls, []);
  await none.leave();
  const s = await openInvite(t, { [OPEN]: status(410, 'invitation-invalid') });
  await says(s, '초대를 이어 갈 수 없습니다');
  assert.match(alertsShown(s), /더 쓸 수 없습니다/);
});

test('SCR-028 초대 ③ 초대를 열지 못하면 같은 토큰으로 다시 시도한다', async (t) => {
  const s = await openInvite(t, { [OPEN]: status(503) });
  await says(s, '지금은 처리할 수 없습니다');
  s.server.routes[OPEN] = ROUTES[OPEN];
  await press(s, '다시 시도');
  await headingIs(s, '비밀번호 만들기');
  assert.deepEqual(sent(s, OPEN), [{ invitationToken: TOKEN }, { invitationToken: TOKEN }]);
});

test('SCR-028 초대 ④ 두 비밀번호가 다르면 보내지 않고, 서버가 거절하면 적은 값을 남긴다. 단계 시간이 지났으면 끝 카드다', async (t) => {
  const s = await openInvite(t, { [PASSWORD_ROUTE]: status(422, 'password-rejected', {}, { reason: 'BREACHED' }) });
  await setPassword(s, `${NEW}!`);
  assert.match(alertsShown(s), /두 비밀번호가 서로 다릅니다/);
  assert.equal(sent(s, PASSWORD_ROUTE).length, 0);
  await setPassword(s);
  assert.match(alertsShown(s), /유출된 적이 있는 비밀번호/);
  assert.equal(field(s, '새 비밀번호').value, NEW);
  assert.equal(field(s, '새 비밀번호').getAttribute('aria-invalid'), 'true');
  s.server.routes[PASSWORD_ROUTE] = status(410, 'acceptance-step-invalid');
  await press(s, '비밀번호 정하기');
  await says(s, '초대 수락 시간이 지났습니다');
});

test('SCR-028 초대 ⑤ 보내는 동안 다시 눌러도 비밀번호를 한 번만 보낸다', async (t) => {
  const answer = held(ROUTES[PASSWORD_ROUTE]);
  const s = await openInvite(t, { [PASSWORD_ROUTE]: answer });
  await setPassword(s);
  const send = button(s, '비밀번호 정하기');
  assert.ok(isOff(send));
  await s.click(send);
  assert.equal(sent(s, PASSWORD_ROUTE).length, 1);
  answer.release();
  await headingIs(s, '인증 앱 등록');
});

test('SCR-028 초대 ⑥ 등록 정보를 받지 못하면 보내기를 막고 다시 받으며, 코드가 틀리면 설정 키를 남긴다', async (t) => {
  const s = await openInvite(t, { [OPEN]: invited('TOTP'), [ENROLL]: status(503), [CONFIRM]: status(422, 'reauth-code-invalid', {}, { remainingAttempts: 2 }) });
  await says(s, '등록 정보를 받지 못했습니다');
  assert.ok(isOff(button(s, '인증 앱 등록하기')));
  s.server.routes[ENROLL] = ROUTES[ENROLL];
  await press(s, '다시 받기');
  await confirmCode(s, '12345');
  assert.match(alertsShown(s), /숫자 6자리를 넣어 주세요/);
  assert.equal(sent(s, CONFIRM).length, 0);
  await confirmCode(s);
  assert.match(alertsShown(s), /2번 더 시도할 수 있습니다/);
  await press(s, 'QR을 찍을 수 없나요?');
  assert.ok(s.shownText().includes('JBSW Y3DP EHPK 3PXP'));
  assert.equal(sent(s, ENROLL).length, 2, '코드가 틀렸다고 설정 키를 새로 받았다');
});

test('SCR-028 초대 ⑦ 설정 키와 복구 코드를 복사하고, 복사했다는 표시는 다음 단계로 넘어가지 않는다', async (t) => {
  const copied = [];
  stubNavigator(t, 'clipboard', { writeText: async (text) => void copied.push(text) });
  const s = await openInvite(t, { [OPEN]: invited('TOTP'), [CONFIRM]: ok({ recoveryCodes: CODES, next: 'COMPLETE' }) });
  await s.until(() => buttons(s, 'QR을 찍을 수 없나요?').length === 1, '등록 정보');
  assert.equal(buttons(s, '설정 키 복사').length, 0, '묻기 전에 설정 키를 보였다');
  await press(s, 'QR을 찍을 수 없나요?');
  await press(s, '설정 키 복사');
  await says(s, '복사했습니다');
  await confirmCode(s);
  await headingIs(s, '복구 코드 확인');
  await press(s, '복구 코드 모두 복사');
  await says(s, '복사했습니다');
  assert.deepEqual(copied, [SECRET, CODES.join('\n')]);
});

test('SCR-028 초대 ⑧ 패스키 창을 닫으면 다시 할 수 있고, 의무가 없는 역할만 나중으로 미룬다', async (t) => {
  stubNavigator(t, 'credentials', { create: async () => { throw new DOMException('x', 'NotAllowedError'); } });
  const s = await openInvite(t, { [OPEN]: invited('PASSKEY', false) });
  await headingIs(s, '패스키 등록');
  await press(s, '패스키 등록');
  await s.until(() => /패스키 등록을 마치지 못했습니다/.test(alertsShown(s)), '까닭');
  assert.equal(sent(s, PASSKEY).length, 0);
  await press(s, '나중에 등록');
  await headingIs(s, '복구 코드 확인');
  assert.doesNotMatch(alertsShown(s), /마치지 못했습니다/);
  // 앞서 복구 코드를 받고 화면을 떠났던 사람이다
  assert.match(alertsShown(s), /복구 코드를 보지 못했다면/);
  await s.leave();
  const required = await openInvite(t, { [OPEN]: invited('PASSKEY') });
  await headingIs(required, '패스키 등록');
  assert.equal(buttons(required, '나중에 등록').length, 0);
});
