// SCR-020 '정산 계좌' 바꾸기(J-T42 ①, ADR-0370 결정 5·9, d5 §6.1 ⑥). 콘솔 레이아웃 아래에 실제 화면을 열어 재인증부터 계좌 내기까지 누른다.
// 대역은 서버의 답과 브라우저의 패스키 창뿐이다. 오류마다의 글은 model/payout-live.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, isOff, offline, ok, optionsOf, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, buttons, contractOf, dialog, dialogs, field, fill, forgets, leavesNoTrace, press, says } from '../../shared/lib/render.test.auth.mjs';
import { consoleServer, MEMBER, openConsole, SESSION } from '../../shared/lib/render.test.console.mjs';
import { passkeyWindow, windowError } from '../../shared/lib/render.test.passkey.mjs';

const ACCOUNT = 'GET /v1/partner/payout-account';
const CHANGE = 'PUT /v1/partner/payout-account';
const REAUTH = 'POST /v1/partner/auth/reauthentications';
const PASSWORD = '재인증-비밀번호 lantern';
const CODE = '481516';
const NUMBER = '98765432101234';
const HOLDER = '해오름컴퍼니';
const REAUTH_TITLE = '다시 인증합니다';
const CONFIRM = '다시 인증하고 패스키로 확인';
const SEND = '계좌를 바꾸고 3영업일 지급을 보류합니다';
const CLOSE = '바꾸지 않고 닫기';

const account = (over = {}) => ({ bankCode: '020', payoutAccountLast4: '5678', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 7, ...over });
const CHANGED = account({ bankCode: '088', payoutAccountLast4: '1234', holdUntil: '2026-12-30T01:00:00.000Z', version: 8 });

async function openPayout(t, routes = {}) {
  const passkeys = passkeyWindow(t);
  let n = 0;
  const server = consoleServer({
    [ACCOUNT]: ok(account()),
    [REAUTH]: (req) =>
      'reauthStep' in JSON.parse(req.body)
        ? ok({ next: 'DONE', reauthToken: `reauth-token-${++n}`, factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 })()
        : ok({ next: 'PASSKEY', reauthStep: 'S'.repeat(43), publicKey: { challenge: 'CQgH', rpId: 'partner.peaket.example', userVerification: 'required', allowCredentials: [{ id: 'BQ', type: 'public-key' }] }, expiresInSeconds: 300 })(),
    [CHANGE]: ok(CHANGED),
    ...routes,
  });
  const s = await openConsole(t, { server, pathname: '/settings/payout', module: '_pages/partner-settings/ui/PayoutPage.tsx' });
  await says(s, '정산금 지급 계좌');
  return { s, passkeys };
}
const calls = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
const bank = (s) => s.shown((n) => n.tag === 'select' && dialog(s).contains(n))[0];
async function reauthenticate(s) {
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await fill(s, '인증 앱의 6자리 코드', CODE, dialog(s));
  await press(s, CONFIRM, dialog(s));
}
async function toChange(s) {
  await press(s, '계좌 바꾸기');
  await reauthenticate(s);
  await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
}
async function fillAccount(s, { bankLabel = /신한/, number = NUMBER, holder = ` ${HOLDER} ` } = {}) {
  await s.change(bank(s), optionsOf(bank(s)).find((o) => bankLabel.test(o.text)).value);
  await fill(s, '계좌번호', number, dialog(s));
  await fill(s, '예금주', holder, dialog(s));
}

test('J-T42 ① 준비: 대역이 돌려주는 답이 계약과 같다', async () => {
  const contract = await contractOf('PartnerPayoutAccount');
  for (const body of [account(), CHANGED]) contract.parse(body);
});

test('J-T42 ① 재인증·패스키 뒤 읽은 판과 새 토큰으로 한 번 내고, 받은 계좌와 보류 날짜를 다시 읽지 않고 그리며, 비밀 값을 모두 버린다 [ASVS v5.0.0-14.3.3]', async (t) => {
  const { s, passkeys } = await openPayout(t);
  await press(s, '계좌 바꾸기');
  assert.match(s.shownText(), new RegExp(REAUTH_TITLE));
  await reauthenticate(s);
  await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
  assert.deepEqual(passkeys.opened, ['get']);
  forgets(s, [PASSWORD, CODE]);
  const reauth = await bodyOf(calls(s, REAUTH)[0], 'PartnerReauthPasswordStep');
  assert.deepEqual([reauth.act, reauth.password, reauth.code, reauth.withPasskey], ['PAYOUT_ACCOUNT', PASSWORD, CODE, true]);
  await fillAccount(s);
  const chosen = bank(s).value;
  await press(s, SEND);
  await says(s, '변경했습니다. 12/30까지 지급이 보류됩니다');
  assert.equal(dialogs(s).length, 0);
  const [put] = calls(s, CHANGE);
  assert.deepEqual([put.headers['if-match'], put.headers['x-reauth-token']], ['"7"', 'reauth-token-1']);
  assert.deepEqual(await bodyOf(put, 'PayoutAccountChange'), { bankCode: chosen, accountNumber: NUMBER, holderName: HOLDER });
  assert.equal(calls(s, CHANGE).length, 1);
  assert.equal(calls(s, ACCOUNT).length, 1);
  assert.match(s.shownText(), /1234/);
  forgets(s, [NUMBER, 'reauth-token-1', PASSWORD, CODE]);
  leavesNoTrace(s, [NUMBER, 'reauth-token-1', PASSWORD, CODE]);
  // 이어서 다시 바꾸면 완료 글을 치우고 새 판으로 낸다
  await toChange(s);
  assert.ok(!s.shownText().includes('변경했습니다'));
  await fillAccount(s);
  await press(s, SEND);
  assert.deepEqual([calls(s, CHANGE)[1].headers['if-match'], calls(s, CHANGE)[1].headers['x-reauth-token']], ['"8"', 'reauth-token-2']);
});

test('J-T42 ① 재인증 칸이 모자라면 보내지 않고, 재인증이 실패하면 비밀번호와 코드를 지우고 그 자리에서 다시 한다', async (t) => {
  const { s, passkeys } = await openPayout(t);
  await press(s, '계좌 바꾸기');
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await press(s, CONFIRM);
  assert.match(alertsShown(s), /비밀번호와 인증 앱의 6자리 코드를 적어 주세요/);
  assert.equal(calls(s, REAUTH).length, 0);
  assert.equal(field(s, '비밀번호', dialog(s)).value, PASSWORD);
  passkeys.get = windowError('NotAllowedError');
  await reauthenticate(s);
  await s.until(() => /패스키로 확인하지 못했습니다/.test(alertsShown(s)), '패스키 실패의 글');
  assert.deepEqual(['비밀번호', '인증 앱의 6자리 코드'].map((name) => field(s, name, dialog(s)).value), ['', '']);
  forgets(s, [PASSWORD]);
  passkeys.get = null;
  await reauthenticate(s);
  await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
  assert.equal(alertsShown(s), '');
});

test('J-T42 ① 계좌 칸이 모자라면 내지 않고 재인증 토큰을 아끼며, 기다리는 동안에는 버튼이 꺼진다', async (t) => {
  const { s } = await openPayout(t);
  await toChange(s);
  await fillAccount(s, { number: '12-345' });
  assert.equal(field(s, '계좌번호', dialog(s)).value, '12345');
  await press(s, SEND);
  assert.match(alertsShown(s), /은행, 계좌번호/);
  assert.equal(calls(s, CHANGE).length, 0);
  await fill(s, '계좌번호', NUMBER, dialog(s));
  const answer = held(ok(CHANGED));
  s.server.routes[CHANGE] = answer;
  await press(s, SEND);
  assert.equal(button(s, SEND).props.disabled, true);
  await press(s, SEND);
  assert.equal(calls(s, CHANGE).length, 1);
  assert.equal(calls(s, CHANGE)[0].headers['x-reauth-token'], 'reauth-token-1');
  answer.release();
  await says(s, '변경했습니다');
});

for (const [what, answer, words, reads] of [
  ['예금주 불일치(422)', status(422, 'payout-account-holder-mismatch'), /예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다/, 1],
  ['재인증 만료(403)', status(403, 'reauth-required'), /재인증이 끝났거나 이미 썼습니다/, 1],
  ['예금주 확인 불가(503)', status(503, 'payout-holder-lookup-unavailable'), /지금은 예금주를 확인할 수 없어.*파트너 지원에 문의/, 2],
]) {
  test(`J-T42 ① ${what}이면 계좌번호와 쓴 토큰을 버리고 까닭과 함께 재인증부터 다시 하며, 은행과 예금주는 남긴다`, async (t) => {
    const { s } = await openPayout(t, { [CHANGE]: answer });
    await toChange(s);
    await fillAccount(s);
    const chosen = bank(s).value;
    await press(s, SEND);
    await s.until(() => words.test(alertsShown(s)), `${what}의 글`);
    assert.match(s.shownText(), new RegExp(REAUTH_TITLE));
    assert.equal(calls(s, ACCOUNT).length, reads);
    forgets(s, [NUMBER, 'reauth-token-1']);
    s.server.routes[CHANGE] = ok(CHANGED);
    await reauthenticate(s);
    await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
    assert.equal(alertsShown(s), '');
    assert.deepEqual([bank(s).value, field(s, '계좌번호', dialog(s)).value, field(s, '예금주', dialog(s)).value], [chosen, '', ` ${HOLDER} `]);
    await fill(s, '계좌번호', NUMBER, dialog(s));
    await press(s, SEND);
    await says(s, '변경했습니다');
    assert.equal(calls(s, CHANGE)[1].headers['x-reauth-token'], 'reauth-token-2');
  });
}

test('J-T42 ① 결제사 반영에 실패하면(502) 서버가 이미 올린 판을 다시 읽어 수정 대기를 보이고, 다시 낼 때 그 판으로 낸다', async (t) => {
  const { s } = await openPayout(t);
  await toChange(s);
  await fillAccount(s);
  s.server.routes[CHANGE] = status(502, 'payout-agency-update-failed', {}, { failedAgencies: ['PORTONE'] });
  s.server.routes[ACCOUNT] = ok(account({ payoutAccountLast4: '1234', agencySyncPending: true, version: 8 }));
  await press(s, SEND);
  await s.until(() => /포트원에 새 계좌를 반영하지 못했습니다/.test(alertsShown(s)), '502의 글');
  await says(s, '계좌를 다시 내면 반영하지 못한 결제사에만 다시 보냅니다');
  assert.equal(calls(s, ACCOUNT).length, 2);
  s.server.routes[CHANGE] = ok(CHANGED);
  await reauthenticate(s);
  await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
  await fill(s, '계좌번호', NUMBER, dialog(s));
  await press(s, SEND);
  await says(s, '변경했습니다');
  assert.equal(calls(s, CHANGE)[1].headers['if-match'], '"8"');
});

for (const [what, answer] of [['연결이 끊겨', offline], ['까닭 모를 500으로', status(500)]]) {
  test(`J-T42 ① ${what} 답을 잃으면 창을 닫고 이미 바뀌었을 수 있다고 알리며, 계좌를 다시 읽어 그 판으로 다시 낸다`, async (t) => {
    const { s } = await openPayout(t);
    await toChange(s);
    await fillAccount(s);
    s.server.routes[CHANGE] = answer;
    s.server.routes[ACCOUNT] = ok(account({ payoutAccountLast4: '1234', version: 8 }));
    await press(s, SEND);
    await s.until(() => /이미 바뀌었을 수 있으니 아래 계좌를 확인/.test(alertsShown(s)), '답을 잃은 글');
    await says(s, '1234');
    assert.equal(dialogs(s).length, 0);
    assert.deepEqual([calls(s, CHANGE).length, calls(s, ACCOUNT).length], [1, 2]);
    forgets(s, [NUMBER, 'reauth-token-1']);
    s.server.routes[CHANGE] = ok(CHANGED);
    await toChange(s);
    await fillAccount(s);
    await press(s, SEND);
    await says(s, '변경했습니다');
    assert.deepEqual([calls(s, CHANGE)[1].headers['if-match'], calls(s, CHANGE)[1].headers['x-reauth-token']], ['"8"', 'reauth-token-2']);
  });
}

test('J-T42 ① 계좌를 내는 동안에는 닫기 버튼·Esc·바깥 누르기로 닫히지 않는다', async (t) => {
  const answer = held(ok(CHANGED));
  const { s } = await openPayout(t, { [CHANGE]: answer });
  await toChange(s);
  await fillAccount(s);
  await press(s, SEND);
  assert.ok(isOff(button(s, CLOSE)), '닫기가 켜져 있다');
  await press(s, CLOSE);
  field(s, '예금주', dialog(s)).focus();
  await s.key('Escape');
  await s.click(dialog(s).parent);
  assert.equal(dialogs(s).length, 1);
  answer.release();
  await says(s, '변경했습니다');
  assert.equal(dialogs(s).length, 0);
});

for (const [what, late] of [['성공', ok({ next: 'DONE', reauthToken: 'late-token', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 })], ['실패', status(503)]]) {
  test(`J-T42 ① 재인증을 기다리다 닫으면 늦게 온 ${what} 답을 버리고 창도 오류도 보이지 않는다`, async (t) => {
    const answer = held(late);
    const { s } = await openPayout(t, { [REAUTH]: answer });
    await press(s, '계좌 바꾸기');
    await reauthenticate(s);
    await press(s, CLOSE);
    assert.equal(dialogs(s).length, 0);
    answer.release();
    await s.settle();
    assert.equal(dialogs(s).length, 0, '닫은 창이 다시 열렸다');
    assert.equal(alertsShown(s), '');
    forgets(s, ['late-token', PASSWORD]);
  });

  test(`J-T42 ① 닫고 다시 연 재인증에 앞 시도의 늦은 ${what} 답이 섞이지 않는다`, async (t) => {
    const answer = held(late);
    const { s } = await openPayout(t);
    const fresh = s.server.routes[REAUTH];
    s.server.routes[REAUTH] = answer;
    await press(s, '계좌 바꾸기');
    await reauthenticate(s);
    await press(s, CLOSE);
    s.server.routes[REAUTH] = fresh;
    await press(s, '계좌 바꾸기');
    await fill(s, '비밀번호', PASSWORD, dialog(s));
    assert.ok(!isOff(button(s, CONFIRM)), '앞 시도 때문에 새 재인증이 꺼져 있다');
    answer.release();
    await s.settle();
    assert.equal(field(s, '비밀번호', dialog(s)).value, PASSWORD, '앞 답이 새로 넣은 값을 지웠다');
    assert.equal(alertsShown(s), '');
    await reauthenticate(s);
    await s.until(() => buttons(s, SEND).length === 1, '새 계좌 칸');
    await fillAccount(s);
    await press(s, SEND);
    assert.equal(calls(s, CHANGE)[0].headers['x-reauth-token'], 'reauth-token-1');
  });
}

test('J-T42 ① 다른 사람이 먼저 바꿨으면(412) 닫고 까닭을 화면에 보이며, 새 판을 읽어 다음에는 그 판으로 낸다', async (t) => {
  const { s } = await openPayout(t, { [CHANGE]: status(412, 'precondition-failed') });
  await toChange(s);
  await fillAccount(s);
  s.server.routes[ACCOUNT] = ok(account({ payoutAccountLast4: '9999', version: 11 }));
  await press(s, SEND);
  await says(s, '9999');
  assert.equal(dialogs(s).length, 0);
  assert.match(alertsShown(s), /그 사이 다른 사람이 정산 계좌를 바꿨습니다/);
  s.server.routes[CHANGE] = ok(CHANGED);
  await toChange(s);
  assert.equal(alertsShown(s), '');
  assert.deepEqual([bank(s).value, field(s, '예금주', dialog(s)).value], ['', '']);
  await fillAccount(s);
  await press(s, SEND);
  assert.equal(calls(s, CHANGE)[1].headers['if-match'], '"11"');
});

test('J-T42 ① 서버가 역할로 거절하면(403) 닫고 [계좌 바꾸기]를 끈다', async (t) => {
  const { s } = await openPayout(t, { [CHANGE]: status(403, 'partner-admin-required') });
  await toChange(s);
  await fillAccount(s);
  await press(s, SEND);
  await s.until(() => isOff(button(s, '계좌 바꾸기')), '버튼이 꺼짐');
  assert.equal(dialogs(s).length, 0);
  assert.match(alertsShown(s), /파트너 관리자만/);
});

test('J-T42 ① 실무자의 [계좌 바꾸기]는 꺼져 있고 까닭을 가리키며, 눌러도 아무 일이 없다', async (t) => {
  const { s } = await openPayout(t, { [SESSION]: ok(MEMBER) });
  assert.ok(isOff(button(s, '계좌 바꾸기')));
  assert.match(s.described(button(s, '계좌 바꾸기')), /파트너 관리자만/);
  await press(s, '계좌 바꾸기');
  assert.equal(dialogs(s).length, 0);
});

test('J-T42 ① 어느 단계에서 닫아도 넣은 값과 재인증 토큰을 버리고, 다시 열면 재인증부터 빈 칸이다', async (t) => {
  const { s } = await openPayout(t);
  await press(s, '계좌 바꾸기');
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await press(s, CLOSE);
  forgets(s, [PASSWORD]);
  await toChange(s);
  await fillAccount(s);
  await press(s, CLOSE);
  assert.equal(dialogs(s).length, 0);
  forgets(s, [NUMBER, 'reauth-token-1']);
  await press(s, '계좌 바꾸기');
  assert.equal(field(s, '비밀번호', dialog(s)).value, '');
  assert.equal(calls(s, CHANGE).length, 0);
});

test('J-T42 ADR-0674 등록한 계좌가 없으면 같은 재인증을 거쳐 첫 계좌를 내고, 지급 보류를 말하지 않는다', async (t) => {
  const none = { bankCode: null, payoutAccountLast4: null, holderVerified: false, holdUntil: null, agencySyncPending: false, version: 0 };
  const { s } = await openPayout(t, { [ACCOUNT]: ok(none), [CHANGE]: ok(account({ version: 1, holdUntil: '2026-12-01T01:00:00.000Z' })) });
  await press(s, '계좌 등록하기');
  await reauthenticate(s);
  await s.until(() => buttons(s, '계좌를 등록합니다').length === 1, '첫 계좌 칸');
  assert.doesNotMatch(s.shownText(), /3영업일 동안 지급이 보류됩니다\. 계좌번호는/);
  await fillAccount(s);
  await press(s, '계좌를 등록합니다');
  await says(s, '정산 계좌를 등록했습니다');
  assert.equal(calls(s, CHANGE)[0].headers['if-match'], '"0"');
  assert.doesNotMatch(s.shownText(), /까지 지급이 보류됩니다/);
});
