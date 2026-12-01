// SCR-064 읽기 경로 시험: 목록·상세(ETag)·권한 이력·파트너사 목록을 계약대로 부르고 화면 값으로 바꾸는지.
// 정본: docs/api/openapi.yaml listOpsAdminAccounts(group 필수, cursor·limit)·getOpsAdminAccount(ETag)·
// listOpsAdminAccountPermissionChanges, docs/api/guidelines.md §3(커서 페이징).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACC1, ACC2, PROMOTER, account, accountDetail, fakeRest, json, permissionChange, problem } from './accounts.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const api = await import('./accounts-api.ts');

test('SCR064_ 목록은 group·status·cursor·limit만 보내고 다음 커서를 화면에 넘긴다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', '/v1/ops/admin-accounts', () =>
    json(200, {
      items: [account(), account({ adminAccountId: ACC2, emailMasked: '', displayName: null, role: 'partner_admin', group: 'PARTNER', status: 'INVITED' })],
      nextCursor: 'c2',
    }),
  );
  rest.install();
  t.after(() => rest.restore());

  const out = await api.loadAccounts({ group: 'OPS', status: 'ACTIVE', cursor: 'c1', limit: 25 });
  assert.equal(out.kind, 'done');
  assert.equal(out.value.items.length, 2);
  assert.equal(out.value.items[0].role, 'operator');
  assert.equal(out.value.nextCursor, 'c2');
  assert.deepEqual(rest.sent('GET', '/v1/ops/admin-accounts')[0].query, { group: 'OPS', status: 'ACTIVE', cursor: 'c1', limit: '25' });
});

test('SCR064_ 상세는 응답 ETag를 If-Match 판으로 넘기고 세션을 붙인다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => json(200, accountDetail(), { etag: '"9"' }));
  rest.install();
  t.after(() => rest.restore());

  const out = await api.loadAccountDetail(ACC1);
  assert.equal(out.kind, 'done');
  assert.equal(out.value.detail.displayName, '민호');
  assert.equal(out.value.detail.sessions.length, 2);
  assert.equal(out.value.etag, '"9"');
});

test('SCR064_ 상세 응답에 ETag가 없으면 상세의 version으로 판을 만든다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => json(200, accountDetail({ version: 4 })));
  rest.install();
  t.after(() => rest.restore());

  const out = await api.loadAccountDetail(ACC1);
  assert.equal(out.kind, 'done');
  assert.equal(out.value.etag, '"4"');
});

test('SCR064_ 권한 이력은 계정 경로·커서·limit으로 부르고 매핑한다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}/permission-changes`, () =>
    json(200, { items: [permissionChange(), permissionChange({ action: 'REMOVED' })], nextCursor: 'h2' }),
  );
  rest.install();
  t.after(() => rest.restore());

  const out = await api.loadPermissionChanges(ACC1, 'h1', 10);
  assert.equal(out.kind, 'done');
  assert.equal(out.value.items.length, 2);
  assert.equal(out.value.items[0].action, 'ROLE_CHANGED');
  assert.equal(out.value.nextCursor, 'h2');
  assert.deepEqual(rest.sent('GET', `/v1/ops/admin-accounts/${ACC1}/permission-changes`)[0].query, { cursor: 'h1', limit: '10' });
});

test('SCR064_ 파트너사 목록은 초대 선택지로 바꾸고, 서버 오류는 우리 글로 돌려준다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', '/v1/ops/promoters', () => json(200, { items: [{ promoterId: PROMOTER, legalName: '(주)스텔라' }, { legalName: 'ID 없음' }] }));
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => problem(403, 'admin-role-not-allowed'));
  rest.install();
  t.after(() => rest.restore());

  const promoters = await api.loadPromoterOptions();
  assert.deepEqual(promoters.kind === 'done' ? promoters.value : null, [{ promoterId: PROMOTER, legalName: '(주)스텔라' }]);
  assert.deepEqual(rest.sent('GET', '/v1/ops/promoters')[0].query, { limit: '100' });

  const detail = await api.loadAccountDetail(ACC1);
  assert.equal(detail.kind, 'problem');
  assert.equal(detail.status, 403);
  assert.equal(detail.type, 'admin-role-not-allowed');
  assert.match(detail.message, /역할의 계정/);
});
