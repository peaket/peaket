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

for (const [what, answer, words] of [
  ['예금주 불일치(422)', status(422, 'payout-account-holder-mismatch'), /예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다/],
  ['재인증 만료(403)', status(403, 'reauth-required'), /재인증이 끝났거나 이미 썼습니다/],
  ['연결 실패', offline, /서버에 연결하지 못했습니다/],
]) {
  test(`J-T42 ① ${what}이면 계좌번호와 쓴 토큰을 버리고 까닭과 함께 재인증부터 다시 하며, 은행과 예금주는 남긴다`, async (t) => {
    const { s } = await openPayout(t, { [CHANGE]: answer });
    await toChange(s);
    await fillAccount(s);
    const chosen = bank(s).value;
    await press(s, SEND);
    await s.until(() => words.test(alertsShown(s)), `${what}의 글`);
    assert.match(s.shownText(), new RegExp(REAUTH_TITLE));
    assert.equal(calls(s, ACCOUNT).length, 1);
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
