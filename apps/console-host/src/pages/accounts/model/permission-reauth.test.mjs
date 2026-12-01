// SCR-064 권한 변경 재인증 시험: act PERMISSION_CHANGE와 패스키까지 확인한 토큰만 받는다.
// 정본: docs/api/openapi.yaml POST /v1/ops/auth/reauthentications(OpsReauthPasswordStep act), authz-matrix §6,
// docs/features/identity.md §6. 2단계 패스키 창은 브라우저가 필요해 1단계·요소 검사만 대역으로 본다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeRest, json, problem } from './accounts.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { requestPermissionReauth } = await import('./permission-reauth.ts');

test('SCR064_ 재인증 1단계는 act PERMISSION_CHANGE·withPasskey로 보내고 패스키 요소가 든 토큰만 돌려준다', async (t) => {
  const api = fakeRest();
  api.on('POST', '/v1/ops/auth/reauthentications', () =>
    json(200, { next: 'DONE', reauthToken: 'reauth.token', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
  );
  api.install();
  t.after(() => api.restore());

  assert.equal(await requestPermissionReauth({ password: 'correct horse battery', code: ' 123456 ' }), 'reauth.token');
  const post = api.sent('POST', '/v1/ops/auth/reauthentications')[0];
  assert.deepEqual(post.body, { act: 'PERMISSION_CHANGE', password: 'correct horse battery', code: '123456', withPasskey: true });
});

test('SCR064_ 패스키 요소가 없는 토큰은 200이어도 쓰지 않는다', async (t) => {
  const api = fakeRest();
  api.on('POST', '/v1/ops/auth/reauthentications', () =>
    json(200, { next: 'DONE', reauthToken: 'reauth.token', factors: ['password', 'totp'], expiresInSeconds: 300 }),
  );
  api.install();
  t.after(() => api.restore());

  await assert.rejects(() => requestPermissionReauth({ password: 'pw', code: '123456' }), /패스키 확인 없이/);
});

test('SCR064_ 인증 앱 코드가 틀리면 서버 422를 그대로 올리고 토큰을 만들지 않는다', async (t) => {
  const api = fakeRest();
  api.on('POST', '/v1/ops/auth/reauthentications', () => problem(422, 'reauth-code-invalid'));
  api.install();
  t.after(() => api.restore());

  await assert.rejects(() => requestPermissionReauth({ password: 'pw', code: '000000' }), (e) => e.status === 422 && e.type === 'reauth-code-invalid');
});

test('SCR064_ 패스키 단계에서 브라우저가 없으면 토큰 없이 멈춘다', async (t) => {
  const api = fakeRest();
  api.on('POST', '/v1/ops/auth/reauthentications', () =>
    json(200, { next: 'PASSKEY', reauthStep: 'x'.repeat(43), publicKey: { challenge: 'c'.repeat(43) }, expiresInSeconds: 300 }),
  );
  api.install();
  t.after(() => api.restore());

  await assert.rejects(() => requestPermissionReauth({ password: 'pw', code: '123456' }), /패스키를 쓸 수 없습니다/);
});
