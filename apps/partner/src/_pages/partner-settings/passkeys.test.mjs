// 내 계정의 패스키 목록·등록·지우기(d5 §6.1 ⑦, SCR-020, FR-021, POL-020, ADR-0206).
// 계획 FEAT-partner-account-security-2026-12-23 AS-12~AS-14·AS-17. 콘솔의 '내 계정'을 실제로 열어 누른다.
// 서버 대역은 admin-passkey.controller.ts와 manage-passkeys.ts의 규칙을 지킨다: 재인증 토큰은 맞든 틀리든 한 번만 받고, 패스키가 이미 있으면 factors에 passkey가 있어야 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, isOff, nameOf, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, MEMBER, openConsole, SESSION } from '../../shared/lib/render.test.console.mjs';
import { alertsShown, bodyOf, button, buttons, contractOf, dialog, dialogs, field, fields, fill, forgets, goOn, leavesNoTrace, press, says, squash, UNAVAILABLE } from '../../shared/lib/render.test.auth.mjs';
import { passkeyWindow, windowError } from '../../shared/lib/render.test.passkey.mjs';

process.env.TZ = 'America/New_York';

const LIST = 'GET /v1/partner/auth/passkeys';
const REAUTH = 'POST /v1/partner/auth/reauthentications';
const BEGIN = 'POST /v1/partner/auth/passkey-registrations';
const FINISH = 'POST /v1/partner/auth/passkeys';
const idOf = (n) => `0190f3a1-7c2e-7a00-8000-0000000000${String(n).padStart(2, '0')}`;
const removeOf = (n) => `DELETE /v1/partner/auth/passkeys/${idOf(n)}`;
const PASSWORD = '재인증-비밀번호 lantern';
const CODE = '481516';
const LAST = '파트너 관리자는 패스키가 하나 이상 있어야 합니다. 다른 패스키를 먼저 등록하세요';
// 10/1 15:30Z는 한국에서 10/2다
const passkey = (n, name, over = {}) => ({ passkeyId: idOf(n), name, createdAt: '2026-10-01T15:30:00.000Z', lastUsedAt: null, backedUp: true, deviceType: 'multiDevice', transports: ['internal'], ...over });
const LAPTOP = passkey(1, '사무실 노트북', { lastUsedAt: '2026-12-19T16:00:00.000Z' });
const PHONE = passkey(2, '휴대폰', { createdAt: '2026-11-05T03:00:00.000Z' });
const CREATION = {
  rp: { id: 'partner.peaket.example', name: 'PEAKET' },
  user: { id: 'AQID', name: 'hana@haeoreum.example', displayName: '한하늘' },
  challenge: 'CQgH',
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  timeout: 300_000,
  excludeCredentials: [],
  authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  attestation: 'none',
};

/** 패스키와 재인증 토큰을 기억하는 서버 */
function passkeyServer(items, routes = {}) {
  const tokens = new Map();
  let n = 0;
  const issue = (factors) => {
    const reauthToken = `reauth-token-${++n}`;
    tokens.set(reauthToken, factors);
    return ok({ next: 'DONE', reauthToken, factors, expiresInSeconds: 300 })();
  };
  /** 토큰 하나를 쓴다. 없거나 이미 썼거나 요소가 모자라면 403 답 */
  const spend = (req) => {
    const factors = tokens.get(req.headers['x-reauth-token']);
    tokens.delete(req.headers['x-reauth-token']);
    return factors && (items.length === 0 || factors.includes('passkey')) ? null : status(403, 'reauth-required')();
  };
  const registrations = new Set();
  const server = consoleServer({
    'GET /v1/partner/auth/security-settings': () => ok({ totpRegistered: true, recoveryCodesRemaining: 9, passkeyCount: items.length, sessionLimit: 2 })(),
    [LIST]: () => ok({ items: [...items] })(),
    [REAUTH]: (req) => {
      const body = JSON.parse(req.body);
      if ('reauthStep' in body) return issue(['password', 'totp', 'passkey']);
      if (!body.withPasskey) return issue(['password', 'totp']);
      if (items.length === 0) return status(409, 'passkey-not-registered')();
      return ok({ next: 'PASSKEY', reauthStep: 'S'.repeat(43), publicKey: { challenge: 'CQgH', rpId: 'partner.peaket.example', userVerification: 'required', allowCredentials: [{ id: 'BQ', type: 'public-key' }] }, expiresInSeconds: 300 })();
    },
    [BEGIN]: (req) => {
      const refused = spend(req);
      if (refused) return refused;
      const registrationId = String(registrations.size).padStart(43, 'R');
      registrations.add(registrationId);
      return done(201, { registrationId, publicKey: CREATION, expiresInSeconds: 300 })();
    },
    [FINISH]: (req) => {
      const { name = '패스키' } = JSON.parse(req.body);
      const made = passkey(items.length + 10, name, { createdAt: '2026-12-23T03:00:00.000Z' });
      items.push(made);
      return done(201, made)();
    },
    ...Object.fromEntries(
      items.map((x) => [
        `DELETE /v1/partner/auth/passkeys/${x.passkeyId}`,
        (req) => spend(req) ?? (items.splice(items.indexOf(x), 1), status(204)()),
      ]),
    ),
    ...routes,
  });
  return server;
}
const calls = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
async function openAccount(t, items, { routes, session, ...o } = {}) {
  const passkeys = passkeyWindow(t, o);
  const s = await openConsole(t, { server: passkeyServer(items, { ...(session ? { [SESSION]: session } : {}), ...routes }) });
  await says(s, '남은 코드 9개');
  await s.settle();
  return { s, passkeys };
}
/** 이름이 name인 패스키의 [지우기]. 여러 줄이 있어 버튼 이름에 패스키 이름이 든다(시안과 같다) */
const removeButton = (s, name) => button(s, new RegExp(`^${name}.*지우기$`));
/** 그 패스키 한 줄의 글: 지우기 버튼에서 위로 올라가며 다른 패스키의 버튼이 들기 전까지 */
function rowText(s, name) {
  let row = removeButton(s, name);
  const count = (n) => buttons(s, /지우기$/, n).length;
  while (row.parent && row.parent.tag !== 'section' && count(row.parent) === 1) row = row.parent;
  return squash(textOf(row));
}
async function reauthenticate(s) {
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await fill(s, '인증 앱의 6자리 코드', CODE, dialog(s));
  await press(s, '다시 인증', dialog(s));
}
const NAME = /이름/;
/** [패스키 등록] → 재인증 → 이름 → 브라우저 창. 등록 시작이 이름보다 먼저면 이름을 묻기 전에 실패할 수 있다 */
async function register(s, name) {
  await press(s, '패스키 등록');
  await reauthenticate(s);
  await s.until(() => fields(s, NAME).length === 1 || alertsShown(s) !== '', '이름 칸이나 실패 글');
  if (alertsShown(s) !== '') return;
  if (name !== undefined) await fill(s, NAME, name);
  await goOn(s);
}
const typesPassword = (s) => dialogs(s).length === 1 && fields(s, '비밀번호', dialog(s)).length === 1;
/** 실패한 뒤 다시 하는 길: 대화상자의 [다시 …]든, 닫고 [패스키 등록]을 다시 누르든 재인증부터다 */
async function againFromReauth(s, start) {
  if (!typesPassword(s)) {
    const [open] = dialogs(s);
    const again = open && buttons(s, /다시/, open)[0];
    if (again) await s.click(again);
    else if (open) await press(s, /^(닫기|취소)$/, open);
  }
  if (dialogs(s).length === 0) await start();
  await s.until(() => typesPassword(s), '재인증부터 다시');
  assert.equal(field(s, '비밀번호', dialog(s)).value, '');
}

test('AS 준비: 대역이 돌려주는 답이 계약과 같다', async () => {
  (await contractOf('AdminPasskeyList')).parse({ items: [LAPTOP, PHONE] });
  (await contractOf('AdminPasskeyRegistration')).parse({ registrationId: 'R'.repeat(43), publicKey: CREATION, expiresInSeconds: 300 });
  (await contractOf('AdminReauthDone')).parse({ next: 'DONE', reauthToken: 'x', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 });
});

/* ---------- AS-12 목록과 등록 ---------- */

test('AS-12 ① 등록한 패스키마다 이름·등록일·마지막 사용일(KST)이 보이고, 쓴 적 없으면 "사용한 적 없음"이다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP, PHONE]);
  assert.match(rowText(s, '사무실 노트북'), /10\/2/);
  assert.match(rowText(s, '사무실 노트북'), /12\/20/);
  assert.match(rowText(s, '휴대폰'), /11\/5/);
  assert.ok(rowText(s, '휴대폰').includes('사용한 적 없음'), rowText(s, '휴대폰'));
  assert.ok(!rowText(s, '사무실 노트북').includes('사용한 적 없음'));
  assert.doesNotMatch(rowText(s, '휴대폰'), /10\/2|12\/20|1\/1|1970|NaN|Invalid|null|undefined/);
  assert.match(s.shownText(), /2개/);
  assert.doesNotMatch(s.shownText(), /다음 기능에서 다룹니다|싱글|multiDevice/);
  assert.match(s.shownText(), /패스키는 인증 앱을 대신하지 않습니다/);
});

test('AS-12 ② 패스키가 없으면 없다고 보이고, 비밀번호·인증 앱 코드 → 이름 → 브라우저 창 차례로 등록하면 목록과 개수가 바뀐다', async (t) => {
  const { s, passkeys } = await openAccount(t, [], { session: ok(MEMBER) });
  assert.match(s.shownText(), /패스키 없음|패스키가 없습니다/);
  await press(s, '패스키 등록');
  assert.deepEqual(s.server.writes(), [], '재인증 전에 서버를 불렀다');
  await reauthenticate(s);
  await s.until(() => fields(s, NAME).length === 1, '이름 칸');
  assert.deepEqual(passkeys.opened, [], '이름을 정하기 전에 브라우저 창을 띄웠다');
  await fill(s, NAME, '사무실 데스크톱');
  await goOn(s);
  await s.until(() => dialogs(s).length === 0 && buttons(s, /^사무실 데스크톱.*지우기$/).length === 1, '목록의 새 패스키');
  assert.match(s.shownText(), /1개/);
  assert.deepEqual(passkeys.opened, ['create']);
  assert.deepEqual(s.server.writes(), [REAUTH, BEGIN, FINISH]);
  const reauth = await bodyOf(calls(s, REAUTH)[0], 'PartnerReauthPasswordStep');
  assert.deepEqual([reauth.act, reauth.password, reauth.code, reauth.withPasskey ?? false], ['ACCOUNT_SECURITY', PASSWORD, CODE, false]);
  assert.equal(calls(s, BEGIN)[0].headers['x-reauth-token'], 'reauth-token-1');
  assert.equal((await bodyOf(calls(s, FINISH)[0], 'AdminPasskeyCreate')).name, '사무실 데스크톱');
});

test('AS-12 ③ 패스키가 이미 있으면 재인증에서 패스키까지 확인한다', async (t) => {
  const { s, passkeys } = await openAccount(t, [LAPTOP]);
  await register(s, '집 노트북');
  await s.until(() => buttons(s, /^집 노트북.*지우기$/).length === 1, '목록의 새 패스키');
  assert.deepEqual(passkeys.opened, ['get', 'create']);
  assert.deepEqual(s.server.writes(), [REAUTH, REAUTH, BEGIN, FINISH]);
  assert.equal((await bodyOf(calls(s, REAUTH)[0], 'PartnerReauthPasswordStep')).withPasskey, true);
  assert.match(s.shownText(), /2개/);
});

for (const [n, what, name] of [['④', '비워 두면', undefined], ['⑤', '빈칸만 적으면', '   ']]) {
  test(`AS-12 ${n} 이름을 ${what} 이름 없이 등록한다`, async (t) => {
    const { s } = await openAccount(t, []);
    await register(s, name);
    await s.until(() => calls(s, FINISH).length === 1, '등록 마치기');
    assert.equal((await bodyOf(calls(s, FINISH)[0], 'AdminPasskeyCreate')).name, undefined);
  });
}

test('AS-12 ⑥ 이름은 30자까지다: 30자는 그대로 보내고, 31자는 서버에 보내지 않는다', async (t) => {
  const { s, passkeys } = await openAccount(t, []);
  const long = '가나다라마바사아자차'.repeat(3);
  await register(s, `${long}카`);
  if (calls(s, FINISH).length === 0) {
    assert.match(alertsShown(s), /30자/);
    assert.deepEqual(passkeys.opened, [], '이름이 틀린데 브라우저 창을 띄웠다');
    await fill(s, NAME, long);
    await goOn(s);
  }
  await s.until(() => calls(s, FINISH).length === 1, '등록 마치기');
  assert.equal((await bodyOf(calls(s, FINISH)[0], 'AdminPasskeyCreate')).name, long);
});

test('AS-12 ⑦ 단계마다 두 번 눌러도 재인증·등록 시작·브라우저 창·마치기는 한 번씩이다', async (t) => {
  const { s, passkeys } = await openAccount(t, []);
  await press(s, '패스키 등록');
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await fill(s, '인증 앱의 6자리 코드', CODE, dialog(s));
  const confirm = button(s, '다시 인증', dialog(s));
  await Promise.all([s.click(confirm), s.click(confirm)]);
  await s.until(() => fields(s, NAME).length === 1, '이름 칸');
  const finish = held(s.server.routes[FINISH]);
  s.server.routes[FINISH] = finish;
  await Promise.all([goOn(s), goOn(s)]);
  finish.release();
  await s.until(() => dialogs(s).length === 0, '등록이 끝남');
  assert.deepEqual(s.server.writes(), [REAUTH, BEGIN, FINISH]);
  assert.deepEqual(passkeys.opened, ['create']);
});

/* ---------- AS-13 지우기 ---------- */

test('AS-13 ① [ 지우기 ]는 이름을 보이고 재인증한 뒤 그 패스키만 지운다', async (t) => {
  const { s, passkeys } = await openAccount(t, [LAPTOP, PHONE]);
  await s.click(removeButton(s, '휴대폰'));
  assert.ok(textOf(dialog(s)).includes('휴대폰'), '무엇을 지우는지 보이지 않는다');
  assert.ok(!textOf(dialog(s)).includes('사무실 노트북'));
  assert.deepEqual(s.server.writes(), []);
  await reauthenticate(s);
  await s.until(() => dialogs(s).length === 0 && buttons(s, /^휴대폰.*지우기$/).length === 0, '목록에서 사라짐');
  assert.deepEqual(s.server.writes(), [REAUTH, REAUTH, removeOf(2)]);
  assert.equal(calls(s, removeOf(2))[0].headers['x-reauth-token'], 'reauth-token-1');
  assert.deepEqual(passkeys.opened, ['get']);
  removeButton(s, '사무실 노트북');
  assert.match(s.shownText(), /1개/);
});

test('AS-13 ② 파트너 관리자의 마지막 하나는 지우기가 꺼지고 까닭이 보이며, 눌러도 아무 일이 없다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP]);
  const last = removeButton(s, '사무실 노트북');
  assert.ok(isOff(last));
  assert.ok(s.described(last).includes(LAST), '버튼이 까닭을 가리키지 않는다');
  assert.ok(s.shownText().includes(LAST));
  await s.click(last);
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(s.server.writes(), []);
});

test('AS-13 ③ 둘이던 관리자가 하나를 지우면 남은 하나의 지우기가 꺼진다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP, PHONE]);
  assert.equal(isOff(removeButton(s, '사무실 노트북')), false);
  await s.click(removeButton(s, '휴대폰'));
  await reauthenticate(s);
  await s.until(() => buttons(s, /^휴대폰.*지우기$/).length === 0 && isOff(removeButton(s, '사무실 노트북')), '마지막 하나가 꺼짐');
  assert.ok(s.shownText().includes(LAST));
});

test('AS-13 ④ 실무자는 마지막 하나도 지울 수 있다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP], { session: ok(MEMBER) });
  assert.equal(isOff(removeButton(s, '사무실 노트북')), false);
  assert.ok(!s.shownText().includes(LAST));
  await s.click(removeButton(s, '사무실 노트북'));
  await reauthenticate(s);
  await says(s, /패스키 없음|패스키가 없습니다/, '패스키 없음');
  assert.deepEqual(s.server.writes(), [REAUTH, REAUTH, removeOf(1)]);
});

test('AS-13 ⑤ 역할을 모르면 서버에 맡기고, 서버의 409 last-passkey도 같은 글이다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP], { session: status(500), routes: { [removeOf(1)]: status(409, 'last-passkey') } });
  const last = removeButton(s, '사무실 노트북');
  assert.equal(isOff(last), false);
  await s.click(last);
  await reauthenticate(s);
  await says(s, LAST);
  removeButton(s, '사무실 노트북');
});

test('AS-13 ⑥ 다른 창에서 먼저 지운 패스키(404)면 목록을 다시 읽어 맞춘다', async (t) => {
  const items = [LAPTOP, PHONE];
  const { s } = await openAccount(t, items, { routes: { [removeOf(2)]: () => (items.splice(1, 1), status(404, 'not-found')()) } });
  await s.click(removeButton(s, '휴대폰'));
  await reauthenticate(s);
  await s.until(() => buttons(s, /^휴대폰.*지우기$/).length === 0, '다시 읽은 목록');
});

test('AS-13 ⑦ 재인증 창을 닫으면 지우지 않고, 넣은 값도 버린다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP, PHONE]);
  await s.click(removeButton(s, '휴대폰'));
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await fill(s, '인증 앱의 6자리 코드', CODE, dialog(s));
  await press(s, /^(닫기|취소)$/, dialog(s));
  assert.deepEqual([dialogs(s).length, s.server.writes()], [0, []]);
  forgets(s, [PASSWORD, CODE]);
  removeButton(s, '휴대폰');
});

/* ---------- AS-14 실패 ---------- */

const refusedOnce = (route, answer) => (s) => {
  const real = s.server.routes[route];
  s.server.routes[route] = (req) => {
    s.server.routes[route] = real;
    return answer(req);
  };
};
/** 이름, 실패를 만드는 법, 글, 열린 브라우저 창 */
const REGISTER_FAILURES = [
  ['브라우저 창을 닫음', (s, w) => void (w.create = windowError('NotAllowedError')), /닫|취소|마치지/, ['create']],
  ['지원하지 않는 브라우저', (s, w) => void (w.create = windowError('NotSupportedError')), /지원하지 않|쓸 수 없/, ['create']],
  ['이미 이 기기에 있음(브라우저)', (s, w) => void (w.create = windowError('InvalidStateError')), /이미/, ['create']],
  ['이미 이 기기에 있음(서버)', refusedOnce(FINISH, status(409, 'passkey-exists')), /이미/, ['create']],
  ['10개 상한(시작)', refusedOnce(BEGIN, status(409, 'passkey-limit')), /10개/, []],
  ['10개 상한(마치기)', refusedOnce(FINISH, status(409, 'passkey-limit')), /10개/, ['create']],
  ['등록 시간 지남', refusedOnce(FINISH, status(410, 'passkey-registration-invalid')), /시간이 (지|끝)|만료/, ['create']],
  ['재인증 만료', refusedOnce(BEGIN, status(403, 'reauth-required')), /다시 인증|재인증/, []],
  ['서버가 자격을 받지 않음', refusedOnce(FINISH, status(422, 'passkey-attestation-invalid')), /등록하지 못했습니다/, ['create']],
  ['장애(503)', refusedOnce(FINISH, UNAVAILABLE), /잠시 뒤/, ['create']],
];
for (const [i, [what, breakIt, words, opened]] of REGISTER_FAILURES.entries()) {
  test(`AS-14 ${'①②③④⑤⑥⑦⑧⑨⑩'[i]} ${what}을 가려 알리고, 다시 하면 재인증부터라 쓴 토큰을 다시 보내지 않는다`, async (t) => {
    const { s, passkeys } = await openAccount(t, []);
    breakIt(s, passkeys);
    await register(s, '새 노트북');
    await s.until(() => words.test(alertsShown(s)), `${what}의 글`);
    assert.doesNotMatch(alertsShown(s), /undefined|null|passkey-|NotAllowed|InvalidState|NotSupported/);
    assert.deepEqual(passkeys.opened, opened);
    assert.equal(buttons(s, /지우기$/).length, 0, '등록하지 못했는데 목록에 보인다');
    forgets(s, [PASSWORD, CODE, 'reauth-token-1']);
    passkeys.create = null;
    await againFromReauth(s, () => press(s, '패스키 등록'));
    await reauthenticate(s);
    await s.until(() => fields(s, NAME).length === 1, '이름 칸');
    await fill(s, NAME, '새 노트북');
    await goOn(s);
    await s.until(() => buttons(s, /^새 노트북.*지우기$/).length === 1, '다시 해서 등록함');
    assert.deepEqual(calls(s, BEGIN).map((c) => c.headers['x-reauth-token']), ['reauth-token-1', 'reauth-token-2']);
    leavesNoTrace(s, [PASSWORD, CODE, 'reauth-token-1', 'reauth-token-2']);
  });
}

test('AS-14 ⑪ 패스키가 아예 없는 브라우저면 지원하지 않는다고 알리고 등록을 마치지 않는다', async (t) => {
  const { s } = await openAccount(t, [], { supported: false });
  await press(s, '패스키 등록');
  // 재인증 전에 알려도, 창을 띄울 때 알려도 된다
  if (typesPassword(s)) {
    await reauthenticate(s);
    if (fields(s, NAME).length === 1) await goOn(s);
  }
  await says(s, /지원하지 않|쓸 수 없/, '지원하지 않는다는 글');
  assert.deepEqual(calls(s, FINISH), []);
});

test('AS-14 ⑫ 재인증의 패스키 창을 닫으면 등록을 시작하지 않고, 다시 할 수 있다', async (t) => {
  const { s, passkeys } = await openAccount(t, [LAPTOP]);
  passkeys.get = windowError('NotAllowedError');
  await press(s, '패스키 등록');
  await reauthenticate(s);
  await s.until(() => /닫|취소|마치지/.test(alertsShown(s)), '창을 닫았다는 글');
  assert.deepEqual(calls(s, BEGIN), []);
  passkeys.get = null;
  await againFromReauth(s, () => press(s, '패스키 등록'));
  await reauthenticate(s);
  await s.until(() => fields(s, NAME).length === 1, '이름 칸');
});

test('AS-14 ⑬ 지우기의 재인증이 만료됐으면(403) 알리고, 다시 하면 새 토큰으로 지운다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP, PHONE]);
  refusedOnce(removeOf(2), status(403, 'reauth-required'))(s);
  await s.click(removeButton(s, '휴대폰'));
  await reauthenticate(s);
  await s.until(() => /다시 인증|재인증/.test(alertsShown(s)), '재인증 만료의 글');
  await againFromReauth(s, () => s.click(removeButton(s, '휴대폰')));
  await reauthenticate(s);
  await s.until(() => buttons(s, /^휴대폰.*지우기$/).length === 0, '지움');
  assert.deepEqual(calls(s, removeOf(2)).map((c) => c.headers['x-reauth-token']), ['reauth-token-1', 'reauth-token-2']);
});

test('AS-14 ⑭ 목록을 읽지 못하면 없음이 아니라 오류와 다시 읽기가 보이고, 보안의 다른 줄은 그대로다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP, PHONE], { routes: { [LIST]: status(500) } });
  await s.until(() => alertsShown(s) !== '', '오류');
  assert.doesNotMatch(s.shownText(), /패스키 없음|패스키가 없습니다/);
  assert.ok(s.shownText().includes('남은 코드 9개'));
  s.server.routes[LIST] = ok({ items: [LAPTOP, PHONE] });
  await press(s, /다시 (불러오기|읽기|시도)/);
  await s.until(() => buttons(s, /지우기$/).length === 2, '다시 읽은 목록');
  assert.equal(alertsShown(s), '');
});

test('AS-14 ⑮ 목록을 읽는 동안에는 없음도 오류도 보이지 않는다', async (t) => {
  const list = held(ok({ items: [LAPTOP, PHONE] }));
  const { s } = await openAccount(t, [LAPTOP, PHONE], { routes: { [LIST]: list } });
  assert.doesNotMatch(s.shownText(), /패스키 없음|패스키가 없습니다/);
  assert.equal(alertsShown(s), '');
  list.release();
  await s.until(() => buttons(s, /지우기$/).map(nameOf).length === 2, '목록');
});

test('AS-17 ② [ASVS v5.0.0-14.3.3] 등록을 마치면 비밀번호·코드·재인증 토큰이 화면의 메모리·저장소·주소·콘솔에 없다', async (t) => {
  const { s } = await openAccount(t, [LAPTOP]);
  await register(s, '집 노트북');
  await s.until(() => dialogs(s).length === 0 && buttons(s, /^집 노트북.*지우기$/).length === 1, '등록함');
  forgets(s, [PASSWORD, CODE, 'reauth-token-1']);
  leavesNoTrace(s, [PASSWORD, CODE, 'reauth-token-1']);
});

test('AS-17 ③ 재인증 뒤 이름을 정하다 닫아도 재인증 토큰을 버린다', async (t) => {
  const { s, passkeys } = await openAccount(t, []);
  await press(s, '패스키 등록');
  await reauthenticate(s);
  await s.until(() => fields(s, NAME).length === 1, '이름 칸');
  await press(s, /^(닫기|취소)$/, dialog(s));
  assert.equal(dialogs(s).length, 0);
  forgets(s, [PASSWORD, CODE, 'reauth-token-1']);
  assert.deepEqual(passkeys.opened, []);
  await press(s, '패스키 등록');
  assert.ok(typesPassword(s), '닫은 뒤 다시 열면 재인증부터다');
});
