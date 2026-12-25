// SCR-064 관리 계정의 읽기와 쓰기 뒤의 화면(FE-T50, ADR-0600). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { ACC1, ACC2, PROMOTER, account, accountDetail } from '../model/accounts.test.fakes.mjs';

const LIST = '/v1/ops/admin-accounts';
const page = (items, nextCursor = null) => ok({ items, nextCursor });
const accountServer = (routes = {}) =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '하늘', designations: [] }),
    [`GET ${LIST}`]: page([account(), account({ adminAccountId: ACC2, displayName: '수진' })]),
    'GET /v1/ops/promoters': page([{ promoterId: PROMOTER, legalName: '(주)스텔라' }]),
    ...Object.fromEntries(
      [[ACC1, '민호'], [ACC2, '수진']].flatMap(([id, displayName]) => [
        [`GET ${LIST}/${id}`, ok(accountDetail({ adminAccountId: id, displayName }))],
        [`GET ${LIST}/${id}/permission-changes`, page([])],
      ]),
    ),
    ...routes,
  });
const openAccounts = async (t, server) => {
  const s = await openConsolePage(t, { server, module: 'pages/accounts/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/accounts' });
  await s.until(() => s.text().includes('권한 이력') && !s.text().includes('불러오는 중'), '계정');
  return s;
};

test('FE-T50 계정 화면을 열면 목록·파트너사·첫 계정의 상세와 이력을 1번씩만 묻고, 다른 계정을 골라도 목록은 그대로다', async (t) => {
  const s = await openAccounts(t, accountServer());
  await s.click(s.button('수진'));
  await s.until(() => s.server.count('GET', `${LIST}/${ACC2}`) === 1, '둘째 계정');
  assert.deepEqual([LIST, '/v1/ops/promoters', `${LIST}/${ACC1}`, `${LIST}/${ACC1}/permission-changes`].map((path) => s.server.count('GET', path)), [1, 1, 1, 1]);
});

test('FE-T50 목록을 이어 받다 실패하면 받은 줄을 두고 알린다', async (t) => {
  const s = await openAccounts(t, accountServer({ [`GET ${LIST}`]: (req) => (req.query.includes('cursor=') ? status(403) : page([account()], 'c2'))() }));
  await s.click(s.button('더 불러오기'));
  await s.until(() => s.text().includes('이 작업을 할 권한이 없습니다'), '알림');
  assert.ok(s.buttons('민호').length === 1, '받은 줄이 사라졌다');
});

test('FE-T50 파트너사 목록을 읽지 못해도(403) 계정 화면은 그대로이고 알리지 않는다', async (t) => {
  const s = await openAccounts(t, accountServer({ 'GET /v1/ops/promoters': status(403) }));
  assert.ok(!s.text().includes('파트너사 목록을 불러오지 못했습니다'));
});
