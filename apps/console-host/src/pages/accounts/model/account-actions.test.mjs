// SCR-064 쓰기 경로 시험: 역할 변경(If-Match·재인증·2인 승인)·초대(멱등 키·재인증)·세션 강제 종료(재인증 없음).
// 정본: docs/api/openapi.yaml putOpsAdminAccountRole(If-Match·ReauthToken, commander는 202)·
// createOpsAdminAccount(Idempotency-Key·ReauthToken)·deleteOpsAdminAccountSessions, guidelines §4·§7·§12,
// docs/security/authz-matrix.md §6.1. 가짜는 REST 경계만 바꾸고 검사·오류 글은 진짜 모듈을 쓴다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACC1, ACC2, APPROVAL, PROMOTER, SESSION1, account, fakeRest, json, problem } from './accounts.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createAccountActions } = await import('./account-actions.ts');
const { mapAccount } = await import('./accounts.ts');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const target = (over = {}) => mapAccount(account({ adminAccountId: ACC2, role: 'operator', version: 3, ...over }));

function actions({ role = 'commander', accountId = 'me', ask = async () => 'tok-1' } = {}) {
  const acts = [];
  const a = createAccountActions({
    role,
    accountId,
    askReauth: async (act) => {
      acts.push(act);
      return ask(act);
    },
  });
  return { a, acts };
}

test('SCR064_ 역할 변경은 PERMISSION_CHANGE로 재인증하고 If-Match·X-Reauth-Token을 싣는다(계약에 멱등 키 없음)', async (t) => {
  const api = fakeRest();
  api.on('PUT', `/v1/ops/admin-accounts/${ACC2}/role`, () => json(200, account({ adminAccountId: ACC2, role: 'viewer', version: 4 }), { etag: '"4"' }));
  api.install();
  t.after(() => api.restore());

  const { a, acts } = actions();
  const out = await a.changeRole(target(), 'viewer', '  권한 축소  ');
  assert.equal(out.kind, 'done');
  assert.equal(out.value.role, 'viewer');
  assert.deepEqual(acts, ['PERMISSION_CHANGE']);
  const puts = api.sent('PUT', `/v1/ops/admin-accounts/${ACC2}/role`);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].headers['if-match'], '"3"');
  assert.equal(puts[0].headers['x-reauth-token'], 'tok-1');
  assert.equal(puts[0].headers['idempotency-key'], undefined, '역할 변경 계약에는 Idempotency-Key 파라미터가 없다');
  assert.deepEqual(puts[0].body, { role: 'viewer', reason: '권한 축소' });
});

test('SCR064_ 상세 응답의 ETag를 If-Match로 그대로 보낸다', async (t) => {
  const api = fakeRest();
  api.on('PUT', `/v1/ops/admin-accounts/${ACC2}/role`, () => json(200, account({ adminAccountId: ACC2, role: 'viewer', version: 4 })));
  api.install();
  t.after(() => api.restore());

  const { a } = actions();
  const out = await a.changeRole(target(), 'viewer', '권한 축소', 'W/"3"');
  assert.equal(out.kind, 'done');
  assert.equal(api.sent('PUT', `/v1/ops/admin-accounts/${ACC2}/role`)[0].headers['if-match'], 'W/"3"');
});

test('SCR064_ commander 역할 변경은 202 승인 업무로 돌려주고 바로 바꾸지 않는다', async (t) => {
  const api = fakeRest();
  api.on('PUT', `/v1/ops/admin-accounts/${ACC2}/role`, () =>
    json(202, { approvalId: APPROVAL, kind: 'COMMANDER_ROLE_CHANGE', targetRef: ACC2, status: 'REQUESTED', requestedRole: 'commander' }),
  );
  api.install();
  t.after(() => api.restore());

  const { a } = actions();
  const out = await a.changeRole(target(), 'commander', '승진');
  assert.equal(out.kind, 'approval');
  assert.equal(out.approvalId, APPROVAL);
  assert.equal(api.sent('PUT', `/v1/ops/admin-accounts/${ACC2}/role`)[0].body.role, 'commander');
});

test('SCR064_ 재인증이 만료됐으면(403 reauth-required) 새 토큰으로 한 번만 다시 보내고 본문은 같다', async (t) => {
  const api = fakeRest();
  let attempt = 0;
  api.on('PUT', `/v1/ops/admin-accounts/${ACC2}/role`, () => {
    attempt += 1;
    return attempt === 1 ? problem(403, 'reauth-required') : json(200, account({ adminAccountId: ACC2, role: 'viewer', version: 4 }));
  });
  api.install();
  t.after(() => api.restore());

  const tokens = ['tok-1', 'tok-2'];
  const { a, acts } = actions({ ask: async () => tokens.shift() });
  const out = await a.changeRole(target(), 'viewer', '권한 축소');
  assert.equal(out.kind, 'done');
  assert.deepEqual(acts, ['PERMISSION_CHANGE', 'PERMISSION_CHANGE']);
  const puts = api.sent('PUT', `/v1/ops/admin-accounts/${ACC2}/role`);
  assert.equal(puts.length, 2);
  assert.deepEqual(puts.map((p) => p.headers['x-reauth-token']), ['tok-1', 'tok-2']);
  assert.deepEqual(puts[0].body, puts[1].body);
});

test('SCR064_ 412는 다시 보내지 않고 새로 읽으라는 글로 돌려준다', async (t) => {
  const api = fakeRest();
  api.on('PUT', `/v1/ops/admin-accounts/${ACC2}/role`, () => problem(412, 'precondition-failed'));
  api.install();
  t.after(() => api.restore());

  const { a, acts } = actions();
  const out = await a.changeRole(target(), 'viewer', '권한 축소');
  assert.equal(out.kind, 'problem');
  assert.equal(out.status, 412);
  assert.match(out.message, /다시 읽은 뒤/);
  assert.deepEqual(acts, ['PERMISSION_CHANGE']);
  assert.equal(api.sent('PUT', `/v1/ops/admin-accounts/${ACC2}/role`).length, 1);
});

test('SCR064_ 판(version)이 없으면 428로 막고 재인증도 요청도 하지 않는다', async () => {
  const { a, acts } = actions();
  const out = await a.changeRole({ ...target(), version: 0 }, 'viewer', '권한 축소');
  assert.equal(out.kind, 'problem');
  assert.equal(out.status, 428);
  assert.deepEqual(acts, []);
});

test('SCR064_ 자기 계정·operator의 관제 계정 변경은 화면에서 막고 요청이 0이다', async () => {
  const { a, acts } = actions({ role: 'operator', accountId: 'me' });
  const self = await a.changeRole({ ...target(), adminAccountId: 'me' }, 'partner_member', '권한 축소');
  assert.equal(self.kind, 'invalid');
  assert.match(self.message, /자기 계정/);
  const ops = await a.changeRole(target(), 'viewer', '권한 축소');
  assert.equal(ops.kind, 'invalid');
  assert.match(ops.message, /파트너 계정/);
  assert.deepEqual(acts, []);
});

test('SCR064_ 초대는 재인증·멱등 키를 싣고, operator는 파트너 계정만 초대한다', async (t) => {
  const api = fakeRest();
  api.on('POST', '/v1/ops/admin-accounts', () => json(201, account({ adminAccountId: ACC2, status: 'INVITED', role: 'viewer', displayName: '도윤' })));
  api.install();
  t.after(() => api.restore());

  const { a, acts } = actions();
  const out = await a.invite({ email: 'doyun@peaket.example', displayName: '도윤', role: 'viewer', promoterId: '' });
  assert.equal(out.kind, 'done');
  assert.equal(out.value.status, 'INVITED');
  assert.deepEqual(acts, ['PERMISSION_CHANGE']);
  const post = api.sent('POST', '/v1/ops/admin-accounts')[0];
  assert.equal(post.headers['x-reauth-token'], 'tok-1');
  assert.match(post.headers['idempotency-key'], UUID_V4);
  assert.deepEqual(post.body, { email: 'doyun@peaket.example', displayName: '도윤', role: 'viewer' });

  const op = actions({ role: 'operator' });
  const blocked = await op.a.invite({ email: 'doyun@peaket.example', displayName: '도윤', role: 'viewer', promoterId: '' });
  assert.equal(blocked.kind, 'invalid');
  assert.match(blocked.message, /파트너 계정만/);
  assert.deepEqual(op.acts, []);
  assert.equal(api.sent('POST', '/v1/ops/admin-accounts').length, 1);
});

test('SCR064_ 파트너 초대는 promoterId를 본문에 싣고, 409 admin-email-in-use를 우리 글로 바꾼다', async (t) => {
  const api = fakeRest();
  let attempt = 0;
  api.on('POST', '/v1/ops/admin-accounts', () => {
    attempt += 1;
    return attempt === 1 ? problem(409, 'admin-email-in-use') : json(201, account({ adminAccountId: ACC2, role: 'partner_admin', group: 'PARTNER', status: 'INVITED' }));
  });
  api.install();
  t.after(() => api.restore());

  const { a } = actions({ role: 'operator' });
  const bad = await a.invite({ email: 'admin@stella.example', displayName: '관리자', role: 'partner_admin', promoterId: PROMOTER });
  assert.equal(bad.kind, 'problem');
  assert.equal(bad.status, 409);
  assert.match(bad.message, /이미 있습니다/);
  const ok = await a.invite({ email: 'admin@stella.example', displayName: '관리자', role: 'partner_admin', promoterId: PROMOTER });
  assert.equal(ok.kind, 'done');
  assert.equal(api.sent('POST', '/v1/ops/admin-accounts')[1].body.promoterId, PROMOTER);
});

test('SCR064_ 세션 강제 종료는 재인증 없이 계정·세션 경로로 DELETE하고 204를 받는다', async (t) => {
  const api = fakeRest();
  api.on('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions`, () => json(204));
  api.on('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions/${SESSION1}`, () => json(204));
  api.install();
  t.after(() => api.restore());

  const { a, acts } = actions({ role: 'operator' });
  assert.equal((await a.terminateAll(target())).kind, 'done');
  assert.equal((await a.terminateSession(target(), SESSION1)).kind, 'done');
  assert.deepEqual(acts, []);
  assert.equal(api.sent('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions`).length, 1);
  assert.equal(api.sent('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions/${SESSION1}`).length, 1);
  assert.equal(api.requests.every((r) => r.headers['x-reauth-token'] === undefined), true);
});

test('SCR064_ 세션 종료 404는 새로 고치라는 글로, viewer는 요청 없이 권한 밖으로 돌려준다', async (t) => {
  const api = fakeRest();
  api.on('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions/${SESSION1}`, () => problem(404, 'not-found'));
  api.install();
  t.after(() => api.restore());

  const { a } = actions({ role: 'operator' });
  const out = await a.terminateSession(target(), SESSION1);
  assert.equal(out.kind, 'problem');
  assert.match(out.message, /찾을 수 없습니다/);

  const viewer = actions({ role: 'viewer' });
  const denied = await viewer.a.terminateAll(target());
  assert.equal(denied.kind, 'invalid');
  assert.match(denied.message, /operator·commander/);
  assert.equal(api.sent('DELETE', `/v1/ops/admin-accounts/${ACC2}/sessions`).length, 0);
});
