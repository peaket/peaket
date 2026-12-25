// SCR-064 읽기 경로 시험: 목록·상세(ETag)·권한 이력·파트너사 목록을 계약대로 부르고 화면 값으로 바꾸는지.
// 정본: docs/api/openapi.yaml listOpsAdminAccounts(group 필수, cursor·limit)·getOpsAdminAccount(ETag)·
// listOpsAdminAccountPermissionChanges, docs/api/guidelines.md §3(커서 페이징).
import { register } from 'node:module';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { ACC1, ACC2, PROMOTER, account, accountDetail, fakeRest, json, permissionChange, problem } from './accounts.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const api = await import('./accounts-api.ts');
const { promotersQuery } = await import('../../../shared/api/promoters-query.ts');
const { mapPromoterOptions } = await import('./accounts.ts');
const { queryClient } = await import('../../../shared/api/query-client.ts');
afterEach(() => queryClient.clear());
/** 화면이 받는 값: 캐시를 거쳐 읽고 select를 지난 것 */
const readPages = async (query, pages = 1) => {
  const data = await queryClient.fetchInfiniteQuery({ ...query, pages });
  return { items: query.select(data), nextCursor: query.getNextPageParam(data.pages.at(-1), data.pages, data.pageParams.at(-1)) };
};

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

  const out = await readPages(api.accountListQuery({ group: 'OPS', status: 'ACTIVE' }));
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0].role, 'operator');
  assert.equal(out.nextCursor, 'c2');
  queryClient.clear();
  // 다음 쪽은 받은 커서로 묻는다. 두 쪽에 겹쳐 온 계정은 한 번만 보이고, 보낸 커서가 되돌아오면 더 묻지 않는다
  const two = await readPages(api.accountListQuery({ group: 'OPS', status: 'ACTIVE' }), 2);
  assert.equal(two.items.length, 2);
  assert.equal(two.nextCursor, null);
  assert.deepEqual(rest.sent('GET', '/v1/ops/admin-accounts').map((c) => c.query), [
    { group: 'OPS', status: 'ACTIVE', limit: '50' },
    { group: 'OPS', status: 'ACTIVE', limit: '50' },
    { group: 'OPS', status: 'ACTIVE', cursor: 'c2', limit: '50' },
  ]);
});

test('SCR064_ 상세는 응답 ETag를 If-Match 판으로 넘기고 세션을 붙인다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => json(200, accountDetail(), { etag: '"9"' }));
  rest.install();
  t.after(() => rest.restore());

  const out = await queryClient.fetchQuery(api.accountDetailQuery(ACC1));
  assert.equal(out.detail.displayName, '민호');
  assert.equal(out.detail.sessions.length, 2);
  assert.equal(out.etag, '"9"');
});

test('SCR064_ 상세 응답에 ETag가 없으면 상세의 version으로 판을 만든다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => json(200, accountDetail({ version: 4 })));
  rest.install();
  t.after(() => rest.restore());

  const out = await queryClient.fetchQuery(api.accountDetailQuery(ACC1));
  assert.equal(out.etag, '"4"');
});

test('SCR064_ 권한 이력은 계정 경로·커서·limit으로 부르고 매핑한다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}/permission-changes`, () =>
    json(200, { items: [permissionChange(), permissionChange({ action: 'REMOVED' })], nextCursor: 'h2' }),
  );
  rest.install();
  t.after(() => rest.restore());

  const out = await readPages(api.permissionChangesQuery(ACC1));
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0].action, 'ROLE_CHANGED');
  assert.equal(out.nextCursor, 'h2');
  queryClient.clear();
  await readPages(api.permissionChangesQuery(ACC1), 2);
  assert.deepEqual(rest.sent('GET', `/v1/ops/admin-accounts/${ACC1}/permission-changes`).map((c) => c.query), [{ limit: '20' }, { limit: '20' }, { cursor: 'h2', limit: '20' }]);
});

test('SCR064_ 파트너사 목록은 초대 선택지로 바꾸고, 서버 오류는 우리 글로 돌려준다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', '/v1/ops/promoters', () => json(200, { items: [{ promoterId: PROMOTER, legalName: '(주)스텔라' }, { legalName: 'ID 없음' }] }));
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => problem(403, 'admin-role-not-allowed'));
  rest.install();
  t.after(() => rest.restore());

  const promoters = await queryClient.fetchQuery(promotersQuery());
  assert.deepEqual(mapPromoterOptions(promoters), [{ promoterId: PROMOTER, legalName: '(주)스텔라' }]);
  assert.deepEqual(rest.sent('GET', '/v1/ops/promoters')[0].query, { limit: '100' });

  await assert.rejects(queryClient.fetchQuery(api.accountDetailQuery(ACC1)), (e) => {
    assert.equal(e.status, 403);
    assert.equal(e.type, 'admin-role-not-allowed');
    assert.match(api.accountProblemText(e), /역할의 계정/);
    return true;
  });
});

test('SCR064_ 상세 답에서 계정을 읽지 못하면 그 사실을 우리 글로 알린다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/admin-accounts/${ACC1}`, () => json(200, {}));
  rest.install();
  t.after(() => rest.restore());
  await assert.rejects(queryClient.fetchQuery(api.accountDetailQuery(ACC1)), (e) => {
    assert.match(api.accountProblemText(e), /계정을 읽지 못했습니다/);
    return true;
  });
});
