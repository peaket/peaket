// SCR-020 ④ 초대 수락 일곱 요청의 주소·본문(openapi createPartnerAuthInvitation*). 실제 생성 클라이언트를 지나고 네트워크(fetch)만 바꿔 끼운다.
import { register, registerHooks, stripTypeScriptTypes } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

register('../lib/test-ts-resolve.mjs', import.meta.url);
// api-client 원본은 생성자 인자 속성을 써서 Node의 타입 지우기만으로는 읽지 못한다. 그 패키지만 바꿔 읽는다
registerHooks({
  load(url, ctx, next) {
    if (!/\/packages\/[^/]+\/src\/.*\.ts$/.test(url)) return next(url, ctx);
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' }) };
  },
});

const api = await import('./partner-live.ts');
const ORIGIN = 'https://partner-api.peaket.example';
const TOKEN = 'T'.repeat(43);
const STEP = 'S'.repeat(43);
const REGISTRATION = 'R'.repeat(43);
const CREDENTIAL = { id: 'BQ', rawId: 'BQ', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'AQ', attestationObject: 'Ag' } };

const realFetch = globalThis.fetch;
let sent = [];
let answer;
beforeEach(() => {
  sent = [];
  answer = () => new Response('{"next":"TOTP"}', { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), method: init.method, credentials: init.credentials, body: JSON.parse(init.body), headers: Object.fromEntries(new Headers(init.headers)) });
    return answer();
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('SCR-020 ④ 일곱 요청은 계약의 POST 경로로 가고 토큰은 본문에만 있으며 쿠키를 싣지 않는다', async () => {
  const cases = [
    [() => api.startPartnerInvitation(TOKEN), 'invitation-acceptances', { invitationToken: TOKEN }],
    [() => api.setPartnerInvitationPassword(STEP, 'correct horse battery'), 'invitation-passwords', { acceptanceStep: STEP, password: 'correct horse battery' }],
    [() => api.beginPartnerInvitationTotp(STEP), 'invitation-totp-enrollments', { acceptanceStep: STEP }],
    [() => api.confirmPartnerInvitationTotp(STEP, '123456'), 'invitation-totp-confirmations', { acceptanceStep: STEP, code: '123456' }],
    [() => api.beginPartnerInvitationPasskey(STEP), 'invitation-passkey-registrations', { acceptanceStep: STEP }],
    [() => api.finishPartnerInvitationPasskey(STEP, REGISTRATION, CREDENTIAL), 'invitation-passkeys', { acceptanceStep: STEP, registrationId: REGISTRATION, credential: CREDENTIAL }],
    [() => api.completePartnerInvitation(STEP), 'invitation-completions', { acceptanceStep: STEP, recoveryCodesSaved: true }],
  ];
  for (const [call, path, body] of cases) {
    sent = [];
    await call();
    assert.deepEqual(sent, [{ url: `${ORIGIN}/v1/partner/auth/${path}`, method: 'POST', credentials: 'omit', body, headers: { 'content-type': 'application/json' } }], path);
  }
});

test('SCR-020 ④ 활성화의 204는 값 없이 끝난다', async () => {
  answer = () => new Response(null, { status: 204 });
  assert.equal(await api.completePartnerInvitation(STEP), undefined);
});

test('SCR-020 ④ 503에 Retry-After가 있어도 스스로 다시 보내지 않고, 오류 이름과 확장 칸을 그대로 올린다', async () => {
  answer = () => Response.json({ type: 'https://peaket.example/problems/admin-login-unavailable', title: 'x', status: 503 }, { status: 503, headers: { 'retry-after': '0', 'content-type': 'application/problem+json' } });
  await assert.rejects(api.startPartnerInvitation(TOKEN), { status: 503, type: 'admin-login-unavailable' });
  assert.equal(sent.length, 1);

  answer = () => Response.json({ type: 'https://peaket.example/problems/reauth-code-invalid', title: 'x', status: 422, remainingAttempts: 3 }, { status: 422, headers: { 'content-type': 'application/problem+json' } });
  await assert.rejects(api.confirmPartnerInvitationTotp(STEP, '000000'), (e) => e.type === 'reauth-code-invalid' && e.extensions.remainingAttempts === 3);
});
