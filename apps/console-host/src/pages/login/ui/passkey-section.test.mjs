// 내 계정(/me) 패스키 줄(SCR-028, POL-020, D25-30). 진짜 api-client와 재인증 창을 그리고, 요청은 서버 대역이, 패스키 창은 navigator.credentials 대역이 받는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { freshQueryClient, isOff, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/auth/passkeys';
const BEGIN = '/v1/ops/auth/passkey-registrations';
const REAUTH = '/v1/ops/auth/reauthentications';
const LAPTOP = { passkeyId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000c1', name: '사무실 노트북', createdAt: '2026-10-02T03:00:00Z', lastUsedAt: null };
const PHONE = { passkeyId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000c2', name: '업무용 휴대폰', createdAt: '2026-10-14T03:00:00Z', lastUsedAt: '2026-12-20T03:00:00Z' };
const buffer = Uint8Array.from([1, 2, 3]).buffer;
const OPTIONS = { rp: { id: 'console.peaket.example', name: 'PEAKET' }, user: { id: 'AQID', name: 'a', displayName: 'a' }, challenge: 'AQID', pubKeyCredParams: [{ type: 'public-key', alg: -7 }] };
const created = { id: 'AQID', rawId: buffer, response: { clientDataJSON: buffer, attestationObject: buffer } };
const reauthDone = (factors) => ok({ next: 'DONE', reauthToken: `tok-${factors.length}`, factors, expiresInSeconds: 300 });
const PLAIN = ['password', 'totp'];

/** 패스키 창 대역. create를 주지 않으면 이 기기는 패스키를 모른다 */
function useCredentials(t, credentials) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'credentials');
  Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
  t.after(() => (before ? Object.defineProperty(navigator, 'credentials', before) : delete navigator.credentials));
}
const windowThrows = (name) => ({ create: async () => { throw new DOMException('x', name); } });

async function openMe(t, { items = [], role = 'cs_lead', routes = {}, wide = true, hash = '' }) {
  const server = serverOf({
    [`GET ${LIST}`]: ok({ items }),
    [`POST ${REAUTH}`]: reauthDone(items.length > 0 ? [...PLAIN, 'passkey'] : PLAIN),
    [`POST ${BEGIN}`]: ok({ registrationId: 'r'.repeat(43), publicKey: OPTIONS, expiresInSeconds: 300 }),
    [`POST ${LIST}`]: ok(LAPTOP),
    // 같은 카드의 다른 줄이 읽는 것(그 줄은 account-security.test.mjs가 본다)
    'GET /v1/ops/auth/security-settings': ok({ totpRegistered: true, recoveryCodesRemaining: 10, passkeyCount: items.length, sessionLimit: 2 }),
    'GET /v1/ops/auth/sessions': ok({ items: [] }),
    ...routes,
  });
  const s = await open(t, {
    pathname: '/me',
    server,
    wide,
    screen: async () => {
      const { ConnectedSecurity } = await import('./ConnectedSecurity.tsx');
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(MemoryRouter, { initialEntries: [`/me${hash}`] }, createElement(ConnectedSecurity, { padding: 'pad', role })));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '패스키 목록');
  return s;
}
const input = (s, type) => s.all((n) => n.tag === 'input' && (type === 'password' ? n.props.type === 'password' : n.props.autoComplete === 'one-time-code'))[0];
async function reauth(s) {
  await s.change(input(s, 'password'), '비밀번호입니다');
  await s.change(input(s, 'code'), '123456');
  await s.click(s.button('확인하고 계속'));
}
const sent = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path);
const bodyOf = (call) => JSON.parse(call.body);

test('I-T53 ⑥ 첫 패스키는 비밀번호·인증 앱 코드를 확인한 토큰으로만 등록을 시작하고, 마치면 목록을 다시 읽는다', async (t) => {
  useCredentials(t, { create: async () => created });
  const s = await openMe(t, {});
  assert.ok(s.text().includes('등록된 패스키 없음'));
  await s.click(s.button('패스키 등록'));
  assert.deepEqual(s.server.writes(), [], '재인증하기 전에 등록을 시작했다');
  await reauth(s);
  assert.deepEqual(bodyOf(sent(s, 'POST', REAUTH)[0]), { act: 'ACCOUNT_SECURITY', password: '비밀번호입니다', code: '123456', withPasskey: false });
  assert.equal(sent(s, 'POST', BEGIN).length, 0, '이름을 정하기 전에 등록을 시작했다');
  await s.change(s.all((n) => n.tag === 'input')[0], ' 사무실 노트북 ');
  s.server.routes[`GET ${LIST}`] = ok({ items: [LAPTOP] });
  await s.click(s.button('다음'));
  await s.until(() => s.text().includes('등록된 패스키 1개'), '새 목록');
  assert.equal(sent(s, 'POST', BEGIN)[0].headers['x-reauth-token'], 'tok-2');
  const body = bodyOf(sent(s, 'POST', LIST)[0]);
  assert.deepEqual([body.registrationId, body.name, body.credential.rawId], ['r'.repeat(43), '사무실 노트북', 'AQID']);
  assert.ok(s.text().includes('패스키를 등록했습니다'));
  assert.ok(s.text().includes('사무실 노트북 · 10/2(금) 등록 · 사용한 적 없음'));
  assert.ok(!s.remembers('비밀번호입니다') && !s.remembers('tok-2'), '비밀번호나 토큰이 화면에 남았다');
});

test('I-T53 ⑦ 패스키가 이미 있으면 재인증에 패스키까지 요구하고, 그 확인이 빠진 토큰으로는 등록하지 않는다', async (t) => {
  useCredentials(t, { create: async () => created });
  const s = await openMe(t, { items: [LAPTOP], routes: { [`POST ${REAUTH}`]: reauthDone(PLAIN) } });
  await s.click(s.button('패스키 등록'));
  await reauth(s);
  assert.equal(bodyOf(sent(s, 'POST', REAUTH)[0]).withPasskey, true);
  assert.match(s.alerts(), /패스키 확인 없이/);
  assert.equal(sent(s, 'POST', BEGIN).length, 0);
});

test('SCR-028 패스키 창을 닫음·시간 초과, 이미 등록한 기기, 지원하지 않는 기기, 다른 주소를 갈라 알리고 목록은 그대로다', async (t) => {
  for (const [name, text] of [
    ['NotAllowedError', /창을 닫았거나 시간이 지났습니다/],
    ['InvalidStateError', /이 기기의 패스키는 이미 등록되어 있습니다/],
    ['NotSupportedError', /패스키를 지원하지 않습니다/],
    ['SecurityError', /정식 주소로 열어 주세요/],
  ]) {
    await t.test(name, async (tt) => {
      useCredentials(tt, windowThrows(name));
      const s = await openMe(tt, {});
      await s.click(s.button('패스키 등록'));
      await reauth(s);
      await s.click(s.button('다음'));
      await s.until(() => s.alerts() !== '', '까닭');
      assert.match(s.alerts(), text);
      assert.equal(sent(s, 'POST', LIST).length, 0);
      assert.ok(s.button('패스키 등록'), '다시 시도할 수 없다');
    });
  }
});

test('SCR-028 패스키를 모르는 브라우저에서는 비밀번호를 묻기 전에 알린다', async (t) => {
  useCredentials(t, undefined);
  const s = await openMe(t, {});
  await s.click(s.button('패스키 등록'));
  assert.match(s.alerts(), /패스키를 지원하지 않습니다/);
  assert.equal(input(s, 'password'), undefined);
});

test('SCR-028 서버의 거절(시간 지남·이미 등록·10개·토큰)을 우리 글로 알린다', async (t) => {
  for (const [route, answer, text] of [
    [LIST, status(410, 'passkey-registration-invalid'), /등록 시간이 지났습니다/],
    [LIST, status(409, 'passkey-exists'), /이미 등록한 패스키입니다/],
    [BEGIN, status(409, 'passkey-limit'), /10개까지/],
    [BEGIN, status(403, 'reauth-required'), /처음부터 다시/],
  ]) {
    await t.test(String(text), async (tt) => {
      useCredentials(tt, { create: async () => created });
      const s = await openMe(tt, { routes: { [`POST ${route}`]: answer } });
      await s.click(s.button('패스키 등록'));
      await reauth(s);
      await s.click(s.button('다음'));
      await s.until(() => s.alerts() !== '', '까닭');
      assert.match(s.alerts(), text);
    });
  }
});

test('SCR-028 마지막 패스키는 operator·commander·cs_lead가 지우지 못하고 까닭을 보인다. 의무가 없는 역할은 지울 수 있다', async (t) => {
  for (const role of ['operator', 'commander', 'cs_lead', 'viewer', 'cs_agent']) {
    await t.test(role, async (tt) => {
      const s = await openMe(tt, { items: [LAPTOP], role });
      const button = s.button('사무실 노트북 패스키 지우기');
      const required = !['viewer', 'cs_agent'].includes(role);
      assert.equal(isOff(button), required);
      if (required) assert.match(s.described(button), /하나 이상 있어야 합니다/);
      await s.click(button);
      assert.equal(input(s, 'password') === undefined, required);
    });
  }
});

test('SCR-028 둘 가운데 하나를 재인증한 뒤 지우고, 다른 창에서 먼저 지웠어도 지운 것으로 본다', async (t) => {
  for (const [code, answer] of [[204, status(204)], [404, status(404, 'not-found')]]) {
    await t.test(String(code), async (tt) => {
      const s = await openMe(tt, { items: [LAPTOP, PHONE], routes: { [`DELETE ${LIST}/${PHONE.passkeyId}`]: answer } });
      assert.ok(!isOff(s.button('업무용 휴대폰 패스키 지우기')));
      await s.click(s.button('업무용 휴대폰 패스키 지우기'));
      await reauth(s);
      await s.until(() => s.text().includes("'업무용 휴대폰' 패스키를 지웠습니다"), '지움');
      assert.equal(sent(s, 'DELETE', `${LIST}/${PHONE.passkeyId}`)[0].headers['x-reauth-token'], 'tok-3');
      assert.equal(s.server.count('GET', LIST), 2, '목록을 다시 읽지 않았다');
    });
  }
});

test('SCR-028 목록을 읽지 못하면 등록을 막고(패스키가 있는지 모른다) 다시 시도할 수 있다', async (t) => {
  const s = await openMe(t, { routes: { [`GET ${LIST}`]: status(403) } });
  await s.until(() => s.alerts() !== '', '실패');
  assert.ok(isOff(s.button('패스키 등록')));
  s.server.routes[`GET ${LIST}`] = ok({ items: [] });
  await s.click(s.button('다시 시도'));
  await s.until(() => !isOff(s.button('패스키 등록')), '다시 읽기');
});

test('SCR-028 승인 재인증 창은 새 탭으로 내 계정의 패스키 줄에 잇고, 그 주소로 오면 패스키 제목에 초점이 간다', async (t) => {
  const s = await openMe(t, { hash: '#passkeys' });
  assert.equal(s.focused()?.id, 'passkeys');
  const { renderToString } = await import('react-dom/server');
  const { ReauthDialog } = await import('../../../features/admin-reauth/ReauthDialog.tsx');
  const html = (act) => renderToString(createElement(ReauthDialog, { open: true, act, onDone: () => undefined, onClose: () => undefined }));
  assert.match(html('APPROVAL'), /<a href="\/me#passkeys" target="_blank" rel="noopener"/);
  assert.doesNotMatch(html('ACCOUNT_SECURITY'), /me#passkeys/);
});
