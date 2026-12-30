// SCR-049 정산 지급의 읽기(FE-T50, J-T32, ADR-0600, docs/frontend.md §3.1.1). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const DATE = '2026-12-28';
const batch = (id, over = {}) => ({ batchId: id, pg: 'TOSS', pgStore: 'STANDARD', payoutDate: DATE, status: 'PENDING_APPROVAL', statementCount: 1, totalAmount: 1000, approvalDueAt: '2026-12-25T06:00:00.000Z', approvalId: `approval-${id}`, ...over });
const detail = (id) => ({ ...batch(id), batch: batch(id), statements: [], payouts: [], holds: [], kycNotices: [] });
const receivable = (n, over = {}) => ({ receivableId: `r-${n}`, promoterId: `p-${n}`, promoterName: `파트너 ${n}`, pg: 'TOSS', cause: 'REFUND', amount: 5000, remaining: 5000, status: 'OPEN', createdAt: '2026-12-01T00:00:00.000Z', ...over });
const page = (items, nextCursor = null) => ok({ items, nextCursor });

const payoutServer = (routes = {}) =>
  serverOf({
    'GET /v1/ops/payout-batches': page([batch('b-1'), batch('b-2', { pg: 'PORTONE' })]),
    'GET /v1/ops/payout-batches/b-1': ok(detail('b-1')),
    'GET /v1/ops/payout-batches/b-2': ok(detail('b-2')),
    'GET /v1/ops/approval-requests': page([]),
    'GET /v1/ops/settlements': page([]),
    'GET /v1/ops/receivables': page([receivable(1)]),
    ...routes,
  });
const openPayouts = async (t, server) => {
  const s = await openConsolePage(t, { server, module: 'pages/settlements/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/settlements?date=${DATE}` });
  await s.until(() => !s.text().includes('불러오는 중'), '정산 읽기');
  return s;
};
/** 셸이 확인한 역할을 둔다 */
async function signIn(t, role) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
}
const PATHS = ['/v1/ops/payout-batches', '/v1/ops/payout-batches/b-1', '/v1/ops/approval-requests', '/v1/ops/settlements', '/v1/ops/receivables'];
/** 묶음 목록은 고른 지급일과 '지급이 있는 날'을 한 번씩 읽어 두 번이다 */
const asked = (s) => PATHS.map((path) => s.server.count('GET', path));

test('FE-T50 정산 지급을 열면 자료마다 1번씩만 묻는다(전에는 첫 묶음을 고르며 모두 두 번 물었다)', async (t) => {
  const s = await openPayouts(t, payoutServer());
  assert.deepEqual(asked(s), [2, 1, 1, 1, 1]);
});

test('FE-T50 다른 묶음을 고르면 그 상세만, 미수금 필터를 바꾸면 미수금만 묻는다', async (t) => {
  const s = await openPayouts(t, payoutServer());
  await s.click(s.all((n) => n.tag === 'article')[1]);
  await s.until(() => s.server.count('GET', '/v1/ops/payout-batches/b-2') === 1, '둘째 묶음');
  await s.change(s.all((n) => n.id === 'receivable-filter')[0], 'PENDING');
  assert.deepEqual(asked(s), [2, 1, 1, 1, 2]);
  assert.match(s.server.calls.filter((c) => c.path === '/v1/ops/receivables')[1].query, /status=OPEN.*BILLED/);
});

test('J-T32 ① viewer의 승인 업무 403은 화면을 막지 않고 승인 상태를 볼 수 없음으로 그린다', async (t) => {
  const s = await openPayouts(t, payoutServer({ 'GET /v1/ops/approval-requests': status(403, 'role-not-allowed') }));
  assert.ok(s.text().includes('볼 수 없음'));
  assert.ok(s.text().includes('토스페이먼츠'));
  assert.equal(s.alerts(), '');
});

test('F07C ⑧ [더 보기]는 같은 조건에 커서만 더해 이어 붙이고, 같은 커서가 되돌아오면 알리고 멈춘다', async (t) => {
  const s = await openPayouts(t, payoutServer({
    'GET /v1/ops/receivables': (req) => (req.query.includes('cursor=c3') ? page([receivable(3)], 'c3') : req.query.includes('cursor=c2') ? page([receivable(1), receivable(2)], 'c3') : page([receivable(1)], 'c2'))(),
  }));
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('파트너 2'), '다음 쪽');
  assert.equal(s.text().split('파트너 1').length - 1, 1, '두 쪽에 겹쳐 온 줄이 두 번 보인다');
  await s.click(s.button('더 보기'));
  assert.ok(s.text().includes('미수금 목록을 더 읽지 못했습니다. 다시 불러와 주세요.'));
  assert.equal(s.buttons('더 보기').length, 0);
  assert.deepEqual(s.server.calls.filter((c) => c.path === '/v1/ops/receivables').map((c) => c.query), ['?limit=100', '?limit=100&cursor=c2', '?limit=100&cursor=c3']);
});

test('FE-T50 묶음 상태를 다시 읽지 못했으면 받아 둔 값은 보이되 승인·반려를 막는다', async (t) => {
  const approval = { approvalId: 'approval-b-1', kind: 'PAYOUT_BATCH', targetRef: 'b-1', amount: 1000, status: 'PENDING_APPROVAL', requestedAt: '2026-12-25T00:00:00.000Z', dueAt: null, canApprove: true };
  await signIn(t, 'commander');
  const s = await openPayouts(t, payoutServer({ 'GET /v1/ops/approval-requests': page([approval]) }));
  assert.notEqual(s.button('지급 묶음 승인하기').props.disabled, true, '처음에는 승인할 수 있어야 한다');
  s.server.routes['GET /v1/ops/payout-batches/b-1'] = status(404, 'not-found');
  await s.click(s.button(/새로 고침/));
  await s.until(() => s.server.count('GET', '/v1/ops/payout-batches/b-1') === 2, '다시 읽기');
  assert.ok(s.text().includes('정산서 1건'), '받아 둔 상세가 사라졌다');
  assert.equal(s.button('지급 묶음 승인하기').props.disabled, true);
});

test("BX-T11 ⑫ 매표소 단말기 상점의 지급 묶음과 정산서는 '현장 단말기'로 보인다(일반으로 읽지 않는다)", async (t) => {
  const s = await openPayouts(t, payoutServer({
    'GET /v1/ops/payout-batches': page([batch('b-1', { pgStore: 'ONSITE' })]),
    'GET /v1/ops/settlements': page([{ statementId: 's-1', kind: 'EVENT', eventId: 'e-1', pg: 'TOSS', pgStore: 'ONSITE', grossAmount: 1000, refundAmount: 0, commissionAmount: 0, commissionVat: 0, offsetAmount: 0, payoutAmount: 1000, status: 'HELD', holdReason: 'KYC', payoutDate: DATE }]),
  }));
  assert.ok(s.text().includes('토스페이먼츠 현장 단말기 상점'));
  assert.ok(s.text().includes('토스 현장 단말기'));
});

test("BX-T11 ⑭ 화면이 모르는 결제 상점은 '일반'이 아니라 알 수 없는 상점으로 보인다", async (t) => {
  const s = await openPayouts(t, payoutServer({
    'GET /v1/ops/payout-batches': page([batch('b-1', { pgStore: 'NEW_STORE' })]),
    'GET /v1/ops/settlements': page([{ statementId: 's-1', kind: 'EVENT', eventId: 'e-1', pg: 'TOSS', pgStore: 'NEW_STORE', grossAmount: 1000, refundAmount: 0, commissionAmount: 0, commissionVat: 0, offsetAmount: 0, payoutAmount: 1000, status: 'HELD', holdReason: 'KYC', payoutDate: DATE }]),
  }));
  assert.ok(s.text().includes('토스페이먼츠 알 수 없는 상점'));
  assert.ok(s.text().includes('토스 알 수 없는 상점'));
  assert.doesNotMatch(s.text(), /토스페이먼츠 일반 상점|토스 일반|NEW_STORE/);
});

const COUNTS = '/v1/ops/settlement-case-counts';
const counts = ok({ items: [{ kind: 'PAYOUT_FAILED', openCount: 2 }, { kind: 'PAYOUT_ERROR', openCount: 0 }, { kind: 'SELLER_KYC_REQUIRED', openCount: 1 }] });
const caseLinks = (s) => s.all((n) => n.tag === 'a' && (n.getAttribute('href') ?? '').startsWith('/cs/inbox')).map((n) => n.getAttribute('href'));

test('SCR-049 정산 건 수 ① 건이 있는 종류만 수를 보이고, 운영자에게는 그 종류로 거른 처리함 링크를 준다', async (t) => {
  await signIn(t, 'operator');
  const s = await openPayouts(t, payoutServer({ [`GET ${COUNTS}`]: counts }));
  assert.ok(s.text().includes('지급 요청 실패 2건'));
  assert.ok(!s.text().includes('지급 요청 오류 0건'));
  assert.deepEqual(caseLinks(s), ['/cs/inbox?kind=PAYOUT_FAILED', '/cs/inbox?kind=SELLER_KYC_REQUIRED']);
});

test('SCR-049 정산 건 수 ② 처리함을 못 여는 열람자에게는 링크 없이 수만 보인다', async (t) => {
  await signIn(t, 'viewer');
  const s = await openPayouts(t, payoutServer({ [`GET ${COUNTS}`]: counts }));
  assert.ok(s.text().includes('지급 요청 실패 2건'));
  assert.deepEqual(caseLinks(s), []);
});

test('SCR-049 정산 건 수 ③ 읽지 못하면 없다고 적지 않는다', async (t) => {
  const s = await openPayouts(t, payoutServer({ [`GET ${COUNTS}`]: status(503, 'dependency-unavailable') }));
  assert.ok(s.text().includes('정산 건 수를 읽지 못했습니다'));
  assert.ok(!s.text().includes('사람이 볼 정산 건이 없습니다'));
});
