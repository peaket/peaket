// SCR-020 ④ 파트너 초대 수락(d5 §6.1 ④, POL-020, docs/features/identity.md §6). 초대 화면을 실제로 열어 네 단계를 누른다.
// 대역은 서버의 답과 브라우저의 패스키 창뿐이다. 실패 갈래마다의 글은 model/invite-live.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, offline, ok, open, serverOf, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, buttons, contractOf, field, fields, fill, forgets, leavesNoTrace, press, says, fieldName } from '../../shared/lib/render.test.auth.mjs';
import { passkeyWindow, windowError } from '../../shared/lib/render.test.passkey.mjs';

const at = (name) => `POST /v1/partner/auth/invitation-${name}`;
const START = at('acceptances');
const SET_PASSWORD = at('passwords');
const TOTP_BEGIN = at('totp-enrollments');
const TOTP_CONFIRM = at('totp-confirmations');
const PASSKEY_BEGIN = at('passkey-registrations');
const PASSKEY_FINISH = at('passkeys');
const COMPLETE = at('completions');
const TOKEN = 'Invite_Token-0123456789abcdefghijklmnopqrst';
const OTHER = 'Second_Token-0123456789abcdefghijklmnopqrst';
const STEP = 'A'.repeat(43);
const OTHER_STEP = 'B'.repeat(43);
const PASSWORD = 'quiet river 함께 걷는 종이배';
const KEY = 'JBSWY3DPEHPK3PXP';
const CODES = ['ABCD-EFGH-JKMN-PQRS', 'TVWX-YZ01-2345-6789'];
const TOTP = '인증 앱의 6자리 코드';
const SAVED = '복구 코드를 안전한 곳에 보관했습니다';
const ACTIVATE = '계정 활성화하기';

const invited = (over = {}) => ({ acceptanceStep: STEP, expiresInSeconds: 1800, emailMasked: 'ha***@haeoreum.example', displayName: '한하늘', role: 'partner_admin', promoterName: '해오름컴퍼니', passkeyRequired: true, next: 'PASSWORD', ...over });
const CREATION = {
  registrationId: 'R'.repeat(43),
  expiresInSeconds: 300,
  publicKey: { rp: { id: 'partner.peaket.example', name: 'PEAKET' }, user: { id: 'AQID', name: 'hana@haeoreum.example', displayName: '한하늘' }, challenge: 'CQgH', pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 300_000, excludeCredentials: [], authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, attestation: 'none' },
};
const PASSKEY = { passkeyId: '0190f3a1-7c2e-7a00-8000-000000000001', name: '패스키', createdAt: '2026-12-23T03:00:00.000Z', lastUsedAt: null, backedUp: true, deviceType: 'multiDevice', transports: ['internal'] };

function openInvite(t, { hash = `#token=${TOKEN}`, routes = {} } = {}) {
  let enrolled = 0;
  return open(t, {
    pathname: '/invite',
    hash,
    server: serverOf({
      [START]: done(201, invited()),
      [SET_PASSWORD]: ok({ next: 'TOTP' }),
      [TOTP_BEGIN]: () => ok({ otpauthUri: `otpauth://totp/PEAKET:hana?secret=${KEY}${'234567'[enrolled++]}&issuer=PEAKET` })(),
      [TOTP_CONFIRM]: ok({ recoveryCodes: CODES, next: 'PASSKEY' }),
      [PASSKEY_BEGIN]: done(201, CREATION),
      [PASSKEY_FINISH]: done(201, PASSKEY),
      [COMPLETE]: status(204),
      ...routes,
    }),
    screen: async (load) => (await load('_pages/partner-auth/ui/InvitePage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
  });
}
const calls = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
/** QR 아래를 펼쳐야 보이는 설정 키 */
async function setupKey(s) {
  await press(s, 'QR을 찍을 수 없나요?');
  return textOf(s.shown((n) => n.getAttribute('aria-labelledby') && fieldName(s, n) === '설정 키')[0]).replace(/\s/g, '');
}
const focusedText = (s) => (s.focused() ? textOf(s.focused()) : '');
async function setPassword(s) {
  await fill(s, '새 비밀번호', PASSWORD);
  await fill(s, '새 비밀번호 다시 입력', PASSWORD);
  await press(s, '비밀번호 만들기');
}
async function toTotp(s) {
  await setPassword(s);
  await s.until(() => fields(s, TOTP).length === 1, '인증 앱 코드 칸');
}
async function toPasskey(s) {
  await toTotp(s);
  await fill(s, TOTP, '123 456');
  await press(s, '인증 앱 등록하기');
  await s.until(() => buttons(s, '패스키 등록').length === 1, '패스키 단계');
}
async function toCodes(s) {
  await toPasskey(s);
  await press(s, '패스키 등록');
  await says(s, CODES[1]);
}
const saveCodes = async (s) => s.check(s.all((n) => n.tag === 'input' && textOf(n.parent).includes(SAVED))[0]);

test('SCR-020 ④ 준비: 대역이 돌려주는 답이 계약과 같다', async () => {
  (await contractOf('AdminInvitationAcceptance')).parse(invited());
  (await contractOf('AdminInvitationTotpConfirmed')).parse({ recoveryCodes: CODES, next: 'PASSKEY' });
  (await contractOf('AdminPasskeyRegistration')).parse(CREATION);
});

test('SCR-020 ④ ① 네 단계를 차례로 마치면 단계마다 한 번씩 보내고 제목으로 초점을 옮기며, 끝나면 비밀 값을 모두 버린다 [ASVS v5.0.0-14.3.3]', async (t) => {
  passkeyWindow(t);
  const s = await openInvite(t);
  await says(s, '초대받은 계정 ha***@haeoreum.example · 파트너 관리자');
  assert.match(s.shownText(), /해오름컴퍼니의 파트너 콘솔 초대입니다/);
  assert.equal(focusedText(s), '비밀번호 만들기');
  await toTotp(s);
  assert.equal(focusedText(s), '인증 앱 등록');
  assert.equal(await setupKey(s), `${KEY}2`);
  forgets(s, [PASSWORD]);
  await fill(s, TOTP, '123 456');
  await press(s, '인증 앱 등록하기');
  await s.until(() => buttons(s, '패스키 등록').length === 1, '패스키 단계');
  assert.equal(focusedText(s), '패스키 등록');
  forgets(s, [KEY]);
  assert.equal(buttons(s, '나중에 등록').length, 0, '관리자에게 건너뛰기를 보였다');
  await press(s, '패스키 등록');
  await says(s, CODES[1]);
  assert.equal(focusedText(s), '복구 코드 보관');
  await press(s, ACTIVATE);
  assert.match(alertsShown(s), /확인 칸을 체크해 주세요/);
  assert.equal(calls(s, COMPLETE).length, 0);
  await saveCodes(s);
  await press(s, ACTIVATE);
  await says(s, '계정을 활성화했습니다');
  assert.equal(focusedText(s), '파트너 초대 수락');
  assert.deepEqual(s.server.calls.map((c) => `${c.method} ${c.path}`), [START, SET_PASSWORD, TOTP_BEGIN, TOTP_CONFIRM, PASSKEY_BEGIN, PASSKEY_FINISH, COMPLETE]);
  assert.deepEqual(await bodyOf(calls(s, START)[0], 'AdminInvitationAcceptanceCreate'), { invitationToken: TOKEN });
  assert.deepEqual(await bodyOf(calls(s, SET_PASSWORD)[0], 'AdminInvitationPasswordCreate'), { acceptanceStep: STEP, password: PASSWORD });
  assert.deepEqual(await bodyOf(calls(s, TOTP_CONFIRM)[0], 'AdminInvitationTotpConfirmationCreate'), { acceptanceStep: STEP, code: '123456' });
  assert.deepEqual(await bodyOf(calls(s, COMPLETE)[0], 'AdminInvitationCompletionCreate'), { acceptanceStep: STEP, recoveryCodesSaved: true });
  forgets(s, [TOKEN, STEP, PASSWORD, KEY, ...CODES]);
  leavesNoTrace(s, [TOKEN, STEP, PASSWORD, KEY, ...CODES]);
});

test('SCR-020 ④ ② 단계마다 두 번 눌러도 요청은 하나이고, 기다리는 동안 버튼이 꺼진다', async (t) => {
  passkeyWindow(t);
  const s = await openInvite(t);
  await fill(s, '새 비밀번호', PASSWORD);
  await fill(s, '새 비밀번호 다시 입력', PASSWORD);
  const answer = held(ok({ next: 'TOTP' }));
  s.server.routes[SET_PASSWORD] = answer;
  const next = button(s, '비밀번호 만들기');
  await Promise.all([s.click(next), s.click(next)]);
  assert.equal(calls(s, SET_PASSWORD).length, 1);
  assert.equal(button(s, '비밀번호 만들기').props.disabled, true);
  answer.release();
  await s.until(() => fields(s, TOTP).length === 1, '인증 앱 코드 칸');
  assert.equal(calls(s, TOTP_BEGIN).length, 1);
});

test('SCR-020 ④ ③ 비밀번호를 거절하면 넣은 값을 두고 까닭을 보이며 다음 보내기에서 지운다', async (t) => {
  const s = await openInvite(t, { routes: { [SET_PASSWORD]: status(422, 'password-rejected', {}, { reason: 'BREACHED' }) } });
  await setPassword(s);
  await says(s, '유출된 적이 있는 비밀번호입니다');
  assert.equal(field(s, '새 비밀번호').value, PASSWORD);
  assert.match(s.described(field(s, '새 비밀번호')), /유출된 적이 있는/);
  s.server.routes[SET_PASSWORD] = ok({ next: 'TOTP' });
  await press(s, '비밀번호 만들기');
  await s.until(() => fields(s, TOTP).length === 1, '인증 앱 코드 칸');
  assert.equal(alertsShown(s), '');
});

test('SCR-020 ④ ④ 설정 키를 받지 못하면 다시 받고, 코드가 틀리면 같은 설정 키로 코드만 다시 받는다', async (t) => {
  const s = await openInvite(t, { routes: { [TOTP_BEGIN]: status(503) } });
  await setPassword(s);
  await s.until(() => buttons(s, '설정 키 다시 받기').length === 1, '다시 받기');
  assert.match(alertsShown(s), /서버가 응답하지 못했습니다/);
  s.server.routes[TOTP_BEGIN] = ok({ otpauthUri: `otpauth://totp/PEAKET:hana?secret=${KEY}&issuer=PEAKET` });
  await press(s, '설정 키 다시 받기');
  await s.until(() => fields(s, TOTP).length === 1, '인증 앱 코드 칸');
  s.server.routes[TOTP_CONFIRM] = status(422, 'reauth-code-invalid', {}, { remainingAttempts: 4 });
  await fill(s, TOTP, '111111');
  await press(s, '인증 앱 등록하기');
  await says(s, '4번 더 시도할 수 있습니다');
  assert.equal(await setupKey(s), KEY);
  assert.equal(field(s, TOTP).value, '');
  assert.equal(calls(s, TOTP_BEGIN).length, 2);
});

test('SCR-020 ④ ⑤ 단계가 끝나면 비밀 값을 버리고 같은 링크로 처음부터 다시 하며, 링크가 죽었으면 다시 할 길이 없다', async (t) => {
  const s = await openInvite(t);
  await toTotp(s);
  s.server.routes[TOTP_CONFIRM] = status(410, 'invitation-step-invalid');
  await fill(s, TOTP, '123456');
  await press(s, '인증 앱 등록하기');
  await says(s, '처음부터 다시 진행해 주세요');
  assert.equal(focusedText(s), '파트너 초대 수락');
  forgets(s, [STEP, KEY, PASSWORD]);
  s.server.routes[START] = done(201, invited({ acceptanceStep: OTHER_STEP }));
  await press(s, '처음부터 다시 하기');
  await setPassword(s);
  assert.equal((await bodyOf(calls(s, SET_PASSWORD).at(-1), 'AdminInvitationPasswordCreate')).acceptanceStep, OTHER_STEP);
  assert.deepEqual(await Promise.all(calls(s, START).map(async (c) => (await bodyOf(c, 'AdminInvitationAcceptanceCreate')).invitationToken)), [TOKEN, TOKEN]);
  s.server.routes[TOTP_CONFIRM] = status(410, 'invitation-invalid');
  await s.until(() => fields(s, TOTP).length === 1, '인증 앱 코드 칸');
  await fill(s, TOTP, '123456');
  await press(s, '인증 앱 등록하기');
  await says(s, '초대가 만료되었습니다');
  assert.equal(buttons(s, '처음부터 다시 하기').length, 0);
  forgets(s, [TOKEN, OTHER_STEP]);
});

test('SCR-020 ④ ⑥ 처음 시작의 답을 받지 못하면 까닭과 [다시 시도]가 보이고 같은 토큰으로 다시 시작한다', async (t) => {
  const s = await openInvite(t, { routes: { [START]: offline } });
  await says(s, '서버에 연결하지 못했습니다');
  s.server.routes[START] = done(201, invited());
  await press(s, '다시 시도');
  await s.until(() => fields(s, '새 비밀번호').length === 1, '비밀번호 단계');
  assert.equal(calls(s, START).length, 2);
});

test('SCR-020 ④ ⑦ 보내는 중에 다른 초대 링크를 열면 앞 초대의 늦은 답을 버리고 새 초대로 시작한다', async (t) => {
  const s = await openInvite(t);
  const late = held(ok({ next: 'TOTP' }));
  s.server.routes[SET_PASSWORD] = late;
  await setPassword(s);
  s.server.routes[START] = done(201, invited({ acceptanceStep: OTHER_STEP, emailMasked: 'mi***@haeoreum.example' }));
  await s.pasteHash(`#token=${OTHER}`);
  await says(s, 'mi***@haeoreum.example');
  assert.ok(!s.window.location.href.includes(OTHER));
  late.release();
  await s.settle();
  field(s, '새 비밀번호');
  assert.equal(calls(s, TOTP_BEGIN).length, 0, '앞 초대의 답으로 다음 단계를 시작했다');
  forgets(s, [TOKEN, STEP]);
  s.server.routes[SET_PASSWORD] = ok({ next: 'TOTP' });
  await toTotp(s);
  assert.equal((await bodyOf(calls(s, TOTP_BEGIN)[0], 'AdminInvitationStepBody')).acceptanceStep, OTHER_STEP);
});

for (const [what, hash] of [['없으면', ''], ['잘렸으면', '#token=short']]) {
  test(`SCR-020 ④ ⑧ 링크의 토큰이 ${what} 서버를 부르지 않고 링크를 다시 열라고 한다`, async (t) => {
    const s = await openInvite(t, { hash });
    await says(s, '초대 링크를 다시 열어 주세요');
    assert.deepEqual(s.server.calls, []);
    assert.equal(s.window.location.hash, '');
  });
}

test('SCR-020 ④ ⑧ token= 아닌 조각이 붙으면 하던 일을 그대로 둔다', async (t) => {
  const s = await openInvite(t);
  await fill(s, '새 비밀번호', PASSWORD);
  await s.pasteHash('#main');
  assert.equal(field(s, '새 비밀번호').value, PASSWORD);
  assert.equal(calls(s, START).length, 1);
});

test('SCR-020 ④ ⑨ 실무자는 패스키 창을 닫은 뒤에도 [나중에 등록]으로 넘어가고 앞 오류를 끌고 가지 않는다', async (t) => {
  const passkeys = passkeyWindow(t);
  passkeys.create = windowError('NotAllowedError');
  const s = await openInvite(t, { routes: { [START]: done(201, invited({ role: 'partner_member', passkeyRequired: false })) } });
  await toPasskey(s);
  await press(s, '패스키 등록');
  await says(s, '패스키 등록을 마치지 못했습니다');
  await press(s, '나중에 등록');
  await says(s, CODES[0]);
  assert.equal(alertsShown(s), '');
  assert.equal(calls(s, PASSKEY_FINISH).length, 0);
});

test('SCR-020 ④ ⑩ 활성화하려는데 서버에 패스키가 없으면(409) 패스키 단계로 돌아가 복구 코드를 잃지 않는다', async (t) => {
  passkeyWindow(t);
  const s = await openInvite(t, { routes: { [COMPLETE]: status(409, 'passkey-not-registered') } });
  await toCodes(s);
  await saveCodes(s);
  await press(s, ACTIVATE);
  await says(s, '패스키를 등록해야 계정을 활성화할 수 있습니다');
  await press(s, '패스키 등록');
  await says(s, CODES[1]);
});

test('SCR-020 ④ ⑪ 활성화의 답을 잃은 뒤 단계가 사라졌으면 이미 활성화됐을 수 있다고 알린다', async (t) => {
  passkeyWindow(t);
  const s = await openInvite(t, { routes: { [COMPLETE]: offline } });
  await toCodes(s);
  await saveCodes(s);
  await press(s, ACTIVATE);
  await says(s, '서버에 연결하지 못했습니다');
  s.server.routes[COMPLETE] = status(410, 'invitation-step-invalid');
  await press(s, ACTIVATE);
  await says(s, '계정이 이미 활성화되었을 수 있습니다');
  forgets(s, [STEP, ...CODES]);
  button(s, '처음부터 다시 하기');
});
