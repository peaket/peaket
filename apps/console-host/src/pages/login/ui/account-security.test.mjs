// 내 계정(/me)의 비밀번호·인증 앱·복구 코드·로그인한 기기(SCR-028, FR-028, POL-020, ADR-0602). 진짜 api-client와 재인증 창을 그리고, 요청은 서버 대역이 받는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { freshQueryClient, isOff, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const SETTINGS = '/v1/ops/auth/security-settings';
const DEVICES = '/v1/ops/auth/sessions';
const PASSKEYS = '/v1/ops/auth/passkeys';
const REAUTH = '/v1/ops/auth/reauthentications';
const ENROLL = '/v1/ops/auth/totp-enrollments';
const CONFIRM = '/v1/ops/auth/totp-confirmations';
const CODES = '/v1/ops/auth/recovery-codes';
const PASSWORD = '/v1/ops/auth/password-changes';
const HERE = { sessionId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000d1', deviceName: 'Chrome · Windows', lastActiveAt: '2026-12-26T01:00:00Z', current: true, otherSessions: 0 };
const TABLET = { sessionId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000d2', deviceName: 'Safari · iPad', lastActiveAt: '2026-12-25T15:05:00Z', current: false, otherSessions: 0 };
const URI = 'otpauth://totp/PEAKET:minho%40peaket.example?secret=JBSWY3DPEHPK3PXP&issuer=PEAKET&algorithm=SHA1&digits=6&period=30';
const NEW_CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EFGH-JKMN-PQR${i}`);
const TYPED_PW = '비밀번호입니다';
const settingsOf = (over = {}) => ok({ totpRegistered: true, recoveryCodesRemaining: 3, passkeyCount: 0, sessionLimit: 2, ...over });

async function openMe(t, routes = {}) {
  const server = serverOf({
    [`GET ${SETTINGS}`]: settingsOf(),
    [`GET ${DEVICES}`]: ok({ items: [HERE, TABLET] }),
    [`GET ${PASSKEYS}`]: ok({ items: [] }),
    [`POST ${REAUTH}`]: ok({ next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp'], expiresInSeconds: 300 }),
    [`POST ${ENROLL}`]: ok({ otpauthUri: URI }),
    [`POST ${CONFIRM}`]: ok({ recoveryCodes: NEW_CODES }),
    [`POST ${CODES}`]: ok({ recoveryCodes: NEW_CODES }),
    [`POST ${PASSWORD}`]: status(204),
    [`DELETE ${DEVICES}/${TABLET.sessionId}`]: status(204),
    ...routes,
  });
  const client = await freshQueryClient();
  const s = await open(t, {
    pathname: '/me',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedSecurity } = await import('./ConnectedSecurity.tsx');
      return createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: ['/me'] }, createElement(ConnectedSecurity, { padding: 'pad', role: 'viewer' })));
    },
  });
  await s.until(() => s.text().includes('비밀번호 바꾸기') && !s.text().includes('불러오는 중'), '보안 설정');
  return Object.assign(s, { client });
}
/** 설정 키를 펼치는 단추. 아이콘이 함께 들어 있어 이름으로 찾지 못한다 */
const keyToggle = (s) => s.all((n) => n.tag === 'button' && n.children.includes('QR을 찍을 수 없나요?'))[0];
const hasButton = (s, name) => s.all((n) => n.tag === 'button' && (n.getAttribute('aria-label') ?? '') === name).length > 0 || s.all((n) => n.tag === 'button').some((n) => n.children.join('').trim() === name);
const inputs = (s) => s.all((n) => n.tag === 'input');
const codeInput = (s) => inputs(s).find((n) => n.props.autoComplete === 'one-time-code');
const sent = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path);
const bodyOf = (call) => JSON.parse(call.body);
async function reauth(s) {
  await s.change(inputs(s).find((n) => n.props.type === 'password'), TYPED_PW);
  await s.change(codeInput(s), '123456');
  await s.click(s.button('확인하고 계속'));
}
/** 서버 값 캐시·저장소·주소 어디에도 비밀이 남지 않는다 */
function assertLeavesNoTrace(s, secrets) {
  const cached = JSON.stringify([s.client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), s.client.getMutationCache().getAll().map((m) => m.state)]);
  const stored = JSON.stringify([Object.entries(globalThis.localStorage ?? {}), Object.entries(globalThis.sessionStorage ?? {}), String(globalThis.window?.location?.href ?? '')]);
  for (const secret of secrets) {
    assert.equal(cached.includes(secret), false, '비밀 값이 서버 값 캐시에 남았다');
    assert.equal(stored.includes(secret), false, '비밀 값이 저장소나 주소에 남았다');
    assert.equal(s.text().includes(secret), false, '창을 닫은 뒤에도 비밀 값이 보인다');
  }
}

test('SCR-028 ① 남은 복구 코드 수, 인증 앱 등록 여부, 로그인한 기기를 서버 값으로 보인다', async (t) => {
  const s = await openMe(t);
  assert.ok(s.text().includes('남은 복구 코드 3개'));
  assert.ok(s.text().includes('Chrome · Windows · 지금 이 기기'));
  assert.ok(s.text().includes('Safari · iPad · 마지막 활동 12/26 00:05 KST'));
  assert.ok(s.button('Safari · iPad 로그인 끊기'));
  assert.equal(hasButton(s, '이 기기의 다른 로그인 끊기'), false, '지금 로그인만 있는 기기에 끊기 단추가 있다');
});

test('SCR-028 ② [ASVS v5.0.0-7.5.1] 인증 앱은 재인증한 토큰으로만 다시 등록하고, 새 복구 코드는 한 번만 보이며 어디에도 남지 않는다', async (t) => {
  const s = await openMe(t);
  await s.click(s.button('인증 앱 다시 등록'));
  assert.deepEqual(s.server.writes(), [], '재인증하기 전에 등록을 시작했다');
  await reauth(s);
  assert.deepEqual(bodyOf(sent(s, 'POST', REAUTH)[0]), { act: 'ACCOUNT_SECURITY', password: TYPED_PW, code: '123456', withPasskey: false });
  await s.until(() => keyToggle(s) !== undefined, '등록 창');
  assert.equal(s.text().includes('JBSW'), false, '묻기 전에 설정 키를 보였다');
  assert.match(s.all((n) => n.tag === 'img').map((n) => n.props.src).join(), /^data:image\/png/);
  await s.click(keyToggle(s));
  assert.ok(s.text().includes('JBSW Y3DP EHPK 3PXP'));
  assert.equal(sent(s, 'POST', ENROLL)[0].headers['x-reauth-token'], 'tok-1');
  assert.equal(s.text().includes(URI), false, '등록 주소를 글로 보였다');
  await s.change(codeInput(s), '654 321');
  s.server.routes[`GET ${SETTINGS}`] = settingsOf({ recoveryCodesRemaining: 10 });
  await s.click(s.button('등록 마치기'));
  await s.until(() => s.text().includes(NEW_CODES[9]), '새 복구 코드');
  assert.deepEqual(bodyOf(sent(s, 'POST', CONFIRM)[0]), { code: '654321' });
  assert.ok(isOff(s.button('닫기')), '보관했다고 답하기 전에 닫을 수 있다');
  await s.change(inputs(s).find((n) => n.props.type === 'checkbox'), true);
  await s.click(s.button('닫기'));
  await s.until(() => s.text().includes('남은 복구 코드 10개'), '새 개수');
  assertLeavesNoTrace(s, [...NEW_CODES, 'JBSWY3DPEHPK3PXP', 'JBSW Y3DP', 'tok-1', TYPED_PW]);
});

test('SCR-028 ③ 새 앱의 코드가 틀리면 남은 횟수를 알리고 이어 가며, 다 틀리면 창을 닫고 까닭을 남긴다', async (t) => {
  const s = await openMe(t, { [`POST ${CONFIRM}`]: status(422, 'reauth-code-invalid', {}, { remainingAttempts: 4 }) });
  await s.click(s.button('인증 앱 다시 등록'));
  await reauth(s);
  await s.until(() => codeInput(s) !== undefined && keyToggle(s) !== undefined, '등록 창');
  await s.click(s.button('등록 마치기'));
  assert.match(s.alerts(), /숫자 6자리/);
  assert.equal(sent(s, 'POST', CONFIRM).length, 0, '빈 코드를 보냈다');
  await s.change(codeInput(s), '111111');
  await s.click(s.button('등록 마치기'));
  await s.until(() => /4번 더/.test(s.alerts()), '남은 횟수');
  assert.equal(codeInput(s).value, '');
  s.server.routes[`POST ${CONFIRM}`] = status(410, 'totp-enrollment-invalid');
  await s.change(codeInput(s), '111111');
  await s.click(s.button('등록 마치기'));
  await s.until(() => codeInput(s) === undefined, '창 닫힘');
  assert.match(s.alerts(), /여러 번 틀렸거나 등록이 이미 끝났습니다/);
  assert.equal(s.text().includes('JBSW'), false);
});

test('SCR-028 ④ 등록을 그만두면 지금 인증 앱을 그대로 쓴다고 알린다', async (t) => {
  const s = await openMe(t);
  await s.click(s.button('인증 앱 다시 등록'));
  await reauth(s);
  await s.until(() => keyToggle(s) !== undefined, '등록 창');
  await s.click(s.button('그만두기'));
  assert.ok(s.text().includes('지금 인증 앱을 그대로 쓰세요'));
  assert.equal(sent(s, 'POST', CONFIRM).length, 0);
  assertLeavesNoTrace(s, ['JBSWY3DPEHPK3PXP', 'JBSW Y3DP']);
});

test('SCR-028 ⑤ [ASVS v5.0.0-6.4.4] 복구 코드는 재인증 뒤 다시 만들고, 답을 받지 못하면 옛 코드를 믿지 말라고 알린다', async (t) => {
  const s = await openMe(t, { [`POST ${CODES}`]: offline });
  await s.click(s.button('복구 코드 다시 만들기'));
  await reauth(s);
  await s.until(() => s.alerts() !== '', '까닭');
  assert.match(s.alerts(), /옛 코드는 이미 쓸 수 없을지 모르니 다시 만들어 주세요/);
  s.server.routes[`POST ${CODES}`] = ok({ recoveryCodes: NEW_CODES });
  await s.click(s.button('복구 코드 다시 만들기'));
  assert.equal(s.alerts(), '');
  await reauth(s);
  await s.until(() => s.text().includes(NEW_CODES[0]), '새 복구 코드');
  assert.equal(sent(s, 'POST', CODES).at(-1).headers['x-reauth-token'], 'tok-1');
});

test('SCR-028 ⑥ [ASVS v5.0.0-7.5.2] 다른 기기는 재인증 뒤 끊고 목록을 다시 읽는다. 이미 끝난 로그인이어도 끊은 것으로 본다', async (t) => {
  for (const [code, answer] of [[204, status(204)], [404, status(404, 'session-not-found')]]) {
    await t.test(String(code), async (tt) => {
      const s = await openMe(tt, { [`DELETE ${DEVICES}/${TABLET.sessionId}`]: answer });
      await s.click(s.button('Safari · iPad 로그인 끊기'));
      assert.deepEqual(s.server.writes(), []);
      s.server.routes[`GET ${DEVICES}`] = ok({ items: [HERE] });
      await reauth(s);
      await s.until(() => s.text().includes("'Safari · iPad' 로그인을 끊었습니다") && !hasButton(s, 'Safari · iPad 로그인 끊기'), '끊음');
      assert.equal(sent(s, 'DELETE', `${DEVICES}/${TABLET.sessionId}`)[0].headers['x-reauth-token'], 'tok-1');
      assert.ok(s.text().includes('지금 이 기기'));
    });
  }
});

test('SCR-028 ⑦ 같은 기기에 다른 로그인이 있을 때만 지금 기기 줄에 끊기 단추가 있다', async (t) => {
  const s = await openMe(t, { [`GET ${DEVICES}`]: ok({ items: [{ ...HERE, otherSessions: 1 }] }), [`DELETE ${DEVICES}/${HERE.sessionId}`]: status(204) });
  assert.ok(s.text().includes('다른 로그인 1개'));
  await s.click(s.button('이 기기의 다른 로그인 끊기'));
  await reauth(s);
  await s.until(() => s.text().includes('이 기기의 다른 로그인을 끊었습니다'), '끊음');
});

test('SCR-028 ⑧ 비밀번호는 지금 비밀번호와 함께 보내고, 바꾸면 기기 목록을 다시 읽는다', async (t) => {
  const s = await openMe(t);
  await s.click(s.button('비밀번호 바꾸기'));
  const [current, next, again] = inputs(s);
  assert.deepEqual([current, next, again].map((n) => [n.props.type, n.props.autoComplete]), [['password', 'current-password'], ['password', 'new-password'], ['password', 'new-password']]);
  await s.change(current, TYPED_PW);
  await s.change(next, '짧은비밀번호');
  await s.change(again, '짧은비밀번호');
  await s.click(s.button('바꾸기'));
  assert.match(s.alerts(), /15자 이상/);
  await s.change(next, '늦가을강가를걷던세사람의그림자');
  await s.click(s.button('바꾸기'));
  assert.match(s.alerts(), /서로 다릅니다/);
  assert.deepEqual(s.server.writes(), [], '화면이 아는 잘못을 서버로 보냈다');
  await s.change(again, '늦가을강가를걷던세사람의그림자');
  await s.click(s.button('바꾸기'));
  await s.until(() => s.text().includes('비밀번호를 바꿨습니다'), '바꿈');
  assert.deepEqual(bodyOf(sent(s, 'POST', PASSWORD)[0]), { currentPassword: TYPED_PW, newPassword: '늦가을강가를걷던세사람의그림자' });
  assert.equal(s.server.count('GET', DEVICES), 2);
  assertLeavesNoTrace(s, [TYPED_PW, '늦가을강가를걷던세사람의그림자']);
});

test('SCR-028 ⑨ 서버가 비밀번호를 거절한 까닭을 그 칸에 알리고 창을 열어 둔다', async (t) => {
  for (const [answer, id, text] of [
    [status(422, 'current-password-invalid'), 'me-pw-current', /지금 비밀번호가 맞지 않습니다/],
    [status(422, 'password-rejected', {}, { reason: 'BREACHED' }), 'me-pw-next', /유출된 적이 있는 비밀번호입니다/],
    [status(422, 'password-rejected', {}, { reason: 'SAME_AS_CURRENT' }), 'me-pw-next', /지금 비밀번호와 다른/],
    [status(423, 'admin-account-locked', {}, { lock: 'PROTECT' }), null, /재초대를 요청하세요/],
    [status(503, 'admin-login-unavailable'), null, /잠시 뒤 다시/],
    [offline, null, /바뀌었는지 알 수 없습니다/],
  ]) {
    await t.test(String(text), async (tt) => {
      const s = await openMe(tt, { [`POST ${PASSWORD}`]: answer });
      await s.click(s.button('비밀번호 바꾸기'));
      for (const [i, v] of [TYPED_PW, '늦가을강가를걷던세사람의그림자', '늦가을강가를걷던세사람의그림자'].entries()) await s.change(inputs(s)[i], v);
      await s.click(s.button('바꾸기'));
      await s.until(() => s.alerts() !== '', '까닭');
      assert.match(s.alerts(), text);
      const wrong = inputs(s).filter((n) => n.getAttribute('aria-invalid') === 'true');
      assert.deepEqual(wrong.map((n) => n.id), id ? [id] : []);
      if (id) assert.match(s.described(wrong[0]), text);
      assert.ok(s.button('바꾸기'));
    });
  }
});

test('SCR-028 ⑩ 패스키가 있으면 재인증에 패스키까지 요구하고, 그 확인이 빠진 토큰은 쓰지 않는다', async (t) => {
  const passkey = { passkeyId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000c1', name: '노트북', createdAt: '2026-10-02T03:00:00Z', lastUsedAt: null };
  const s = await openMe(t, { [`GET ${PASSKEYS}`]: ok({ items: [passkey] }) });
  await s.click(s.button('복구 코드 다시 만들기'));
  await reauth(s);
  assert.equal(bodyOf(sent(s, 'POST', REAUTH)[0]).withPasskey, true);
  assert.match(s.alerts(), /패스키 확인 없이/);
  assert.equal(sent(s, 'POST', CODES).length, 0);
});

test('SCR-028 ⑪ 패스키가 있는지 읽지 못하면 재인증이 필요한 일을 막고, 비밀번호 바꾸기는 그대로 된다', async (t) => {
  const s = await openMe(t, { [`GET ${PASSKEYS}`]: status(403) });
  await s.until(() => s.alerts() !== '', '패스키 실패');
  for (const name of ['인증 앱 다시 등록', '복구 코드 다시 만들기', 'Safari · iPad 로그인 끊기']) assert.ok(isOff(s.button(name)), name);
  assert.ok(!isOff(s.button('비밀번호 바꾸기')));
});

test('SCR-028 ⑫ 보안 설정이나 기기를 읽지 못하면 그 줄만 다시 읽을 수 있다', async (t) => {
  const s = await openMe(t, { [`GET ${SETTINGS}`]: status(403), [`GET ${DEVICES}`]: status(403) });
  await s.until(() => s.alerts().includes('로그인한 기기') && s.alerts().includes('보안 설정'), '실패');
  s.server.routes[`GET ${DEVICES}`] = ok({ items: [HERE] });
  await s.click(s.button('로그인한 기기 다시 불러오기'));
  await s.until(() => s.text().includes('Chrome · Windows'), '기기');
  assert.match(s.alerts(), /보안 설정 정보를 불러오지 못했습니다/);
});
