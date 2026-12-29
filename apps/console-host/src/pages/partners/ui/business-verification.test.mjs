// SCR-065 사업자 확인(ADR-0665, J-T54 ⑥). 진짜 연결 화면을 열고 서버 대역의 답만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const PATH = '/v1/ops/promoters';
const VERIFY = `POST ${PATH}/p-a/business-verification`;
const CONTRACT = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null };
const SELLER = { legalName: '가 파트너', businessRegNo: '000-00-00000', representative: '김대표', address: '서울', phone: '02-0000-0000', email: 'a@example.test', mailOrderReportNo: '2026-서울-1' };
const PENDING = { requestId: 'r-1', status: 'IN_REVIEW', fields: ['businessRegNo'], requestedAt: '2026-12-29T01:00:00.000Z', identityReviewRequired: true, changes: [{ field: 'businessRegNo', newValue: '111-22-33333' }] };
const detail = (over = {}) => ({
  promoterId: 'p-a',
  legalName: '가 파트너',
  contract: CONTRACT,
  pendingContractApprovalId: null,
  seller: SELLER,
  pendingSellerChange: null,
  verifiedAt: null,
  verifiedBy: null,
  payoutAccount: null,
  pgRegistration: { tossEnabled: false, portoneEnabled: false, tossSellers: [], portonePartnerRegistered: false, readFailed: false },
  ...over,
});
const VERIFIED = { verifiedAt: '2026-12-30T01:00:00.000Z', verifiedBy: '00000000-0000-4000-8000-00000abc1234' };

async function openSeller(t, { over = {}, routes = {}, role = 'operator' } = {}) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const server = serverOf({
    [`GET ${PATH}`]: ok({ items: [{ promoterId: 'p-a', legalName: '가 파트너', commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false }], nextCursor: null }),
    [`GET ${PATH}/p-a`]: ok(detail(over)),
    [`GET ${PATH}/p-a/contract-terms`]: ok({ items: [CONTRACT], nextCursor: null }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/partners', wide: true });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.click(s.button('판매자 정보'));
  return s;
}
const flat = (s) => s.text().replace(/\s+/g, ' ');

test('J-T54 ⑥ 확인을 누르면 화면에서 본 세 값을 보내고, 다시 읽은 확인 시각과 확인한 사람을 보인다', async (t) => {
  const s = await openSeller(t, { routes: { [VERIFY]: ok({ promoterId: 'p-a', ...VERIFIED }) } });
  assert.match(flat(s), /사업자 확인 ?확인 전/);
  s.server.routes[`GET ${PATH}/p-a`] = ok(detail(VERIFIED));
  await s.click(s.button('확인했습니다'));
  await s.until(() => s.text().includes('사업자 확인을 남겼습니다'), '확인');
  await s.until(() => s.buttons('확인했습니다').length === 0, '다시 읽기');
  assert.deepEqual(s.server.calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body)), [{ businessRegNo: '000-00-00000', legalName: '가 파트너', representative: '김대표' }]);
  assert.match(flat(s), /사업자 확인 ?2026\.12\.30\. 10:00 KST/);
  assert.match(flat(s), /계정 …bc1234/);
});

test('J-T54 ⑥ 그 사이 정보가 바뀌었으면 까닭을 알리고 새 정보를 다시 읽으며 확인 전으로 둔다', async (t) => {
  const s = await openSeller(t, { routes: { [VERIFY]: status(409, 'business-info-changed') } });
  s.server.routes[`GET ${PATH}/p-a`] = ok(detail({ seller: { ...SELLER, representative: '박대표' } }));
  await s.click(s.button('확인했습니다'));
  await s.until(() => s.text().includes('박대표'), '다시 읽기');
  assert.ok(s.text().includes('그 사이 사업자 정보가 바뀌었습니다'));
  assert.equal(s.buttons('확인했습니다').length, 1);
});

test('J-T54 ⑥ CS와 이미 확인한 파트너사에는 단추가 없고, 정보가 비어 있으면 까닭을 적는다', async (t) => {
  const cs = await openSeller(t, { role: 'cs_agent' });
  assert.equal(cs.buttons('확인했습니다').length, 0);
  const verified = await openSeller(t, { over: VERIFIED });
  assert.equal(verified.buttons('확인했습니다').length, 0);
  const empty = await openSeller(t, { over: { seller: { ...SELLER, businessRegNo: null } } });
  assert.equal(empty.buttons('확인했습니다').length, 0);
  assert.ok(empty.text().includes('사업자등록번호와 대표자가 채워지면 확인할 수 있습니다'));
});

test('J-T54 ⑥ 확인한 파트너사의 번호 변경을 검토할 때는 승인하면 확인이 풀린다고 미리 알린다', async (t) => {
  const verified = await openSeller(t, { over: { ...VERIFIED, pendingSellerChange: PENDING } });
  assert.ok(verified.text().includes('승인하면 사업자 확인이 풀립니다'));
  const unverified = await openSeller(t, { over: { pendingSellerChange: PENDING } });
  assert.ok(!unverified.text().includes('승인하면 사업자 확인이 풀립니다'));
});
