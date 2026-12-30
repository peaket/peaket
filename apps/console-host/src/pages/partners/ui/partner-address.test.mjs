// SCR-065 파트너사 주소(/partners/{promoterId}), 이어 받는 목록, 결제사 등록 탭, 읽기 실패(d5 §7.13·§3.9). 진짜 연결 화면을 열고 서버 대역의 답만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const PATH = '/v1/ops/promoters';
const CONTRACT = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: 'approval-77' };
const OFF = { tossEnabled: false, portoneEnabled: false, tossSellers: [], portonePartnerRegistered: false, readFailed: false };
const detail = (id, legalName, over = {}) => ({ promoterId: id, legalName, contract: CONTRACT, pendingContractApprovalId: null, seller: null, pendingSellerChange: null, verifiedAt: null, payoutAccount: null, pgRegistration: OFF, ...over });
const row = (promoterId, legalName) => ({ promoterId, legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false });

async function openPartners(t, { url = '/partners', routes = {}, role = 'operator', wide = true } = {}) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const terms = ok({ items: [CONTRACT], nextCursor: null });
  const server = serverOf({
    [`GET ${PATH}`]: ok({ items: [row('p-a', '가 파트너'), row('p-b', '나 파트너')], nextCursor: null }),
    ...Object.fromEntries([['p-a', '가 파트너'], ['p-b', '나 파트너'], ['p-z', '먼 파트너']].flatMap(([id, name]) => [[`GET ${PATH}/${id}`, ok(detail(id, name))], [`GET ${PATH}/${id}/contract-terms`, terms]])),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url, wide });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.settle();
  return s;
}
const count = (s, id) => s.server.count('GET', `${PATH}/${id}`);

test('SCR-065 ① 파트너 주소로 열면 목록의 첫 쪽에 없는 파트너도 그 상세를 열고, 첫 파트너는 읽지 않는다', async (t) => {
  const s = await openPartners(t, { url: '/partners/p-z' });
  assert.ok(s.text().includes('먼 파트너'));
  assert.deepEqual([count(s, 'p-z'), count(s, 'p-a')], [1, 0]);
});

test('SCR-065 ① 판매 승인 화면의 변경 내용 보기는 판매자 정보 탭으로 바로 연다', async (t) => {
  const s = await openPartners(t, { url: '/partners/p-z?tab=seller' });
  assert.equal(s.button('판매자 정보').props['aria-selected'], true);
});

test('SCR-065 ② 목록이 100곳을 넘으면 커서로 이어 받는다', async (t) => {
  const s = await openPartners(t, {
    routes: { [`GET ${PATH}`]: (req) => ok(req.query.includes('cursor=c2') ? { items: [row('p-z', '먼 파트너')], nextCursor: null } : { items: [row('p-a', '가 파트너')], nextCursor: 'c2' })() },
  });
  assert.ok(s.text().includes('파트너 1곳 이상'));
  await s.click(s.button('더 보기'));
  await s.until(() => s.buttons('먼 파트너').length === 1, '다음 쪽');
  assert.ok(s.text().includes('파트너 2곳'));
  assert.equal(s.buttons('더 보기').length, 0);
});

test('SCR-065 ③ 결제사 등록 탭은 상점마다의 셀러 상태와 은행 이름·끝 4자리를 보이고, KYC가 필요하면 상점관리자 링크를 준다', async (t) => {
  const registered = detail('p-a', '가 파트너', {
    payoutAccount: { bankCode: '88', last4: '4321', holdUntil: '2026-12-30T01:00:00.000Z', holderVerified: true },
    pgRegistration: { ...OFF, tossEnabled: true, portoneEnabled: true, portonePartnerRegistered: true, tossSellers: [{ pgStore: 'STANDARD', status: 'KYC_REQUIRED' }, { pgStore: 'ESCROW', status: 'SOMETHING_NEW' }, { pgStore: 'NEW_STORE', status: 'APPROVED' }] },
  });
  const s = await openPartners(t, { routes: { [`GET ${PATH}/p-a`]: ok(registered) } });
  await s.click(s.button('결제사 등록'));
  const text = s.text().replace(/\s+/g, ' ');
  for (const part of ['일반 상점', 'KYC 필요', '에스크로 상점', '확인 필요', '알 수 없는 상점', '등록됨', '신한은행 ****4321', '12/30(수) 10:00 KST까지', '2영업일 안에 끝납니다']) assert.ok(text.includes(part), `${part}이 없다: ${text}`);
  assert.doesNotMatch(text, /KYC_REQUIRED|SOMETHING_NEW|NEW_STORE|확인 안 됨/);
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === 'https://app.tosspayments.com').length === 1);
});

test('SCR-065 ④ 등록을 읽지 못했으면 등록 전이나 연동 전이라고 적지 않고 다시 시도하게 한다', async (t) => {
  const s = await openPartners(t, { routes: { [`GET ${PATH}/p-a`]: ok(detail('p-a', '가 파트너', { pgRegistration: { ...OFF, readFailed: true } })) } });
  await s.click(s.button('결제사 등록'));
  assert.ok(s.text().includes('결제사 등록 상태를 확인하지 못했습니다'));
  assert.doesNotMatch(s.text(), /연동 전|등록 전/);
  s.server.routes[`GET ${PATH}/p-a`] = ok(detail('p-a', '가 파트너'));
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('연동 전'), '다시 읽기');
});

test('SCR-065 ⑤ CS에게 정산 계좌가 오지 않으면 등록 전이 아니라 보이지 않는다고 적는다', async (t) => {
  const s = await openPartners(t, { role: 'cs_agent' });
  await s.click(s.button('결제사 등록'));
  assert.ok(s.text().includes('CS 역할에게는 보이지 않습니다'));
});

test('SCR-065 ⑥ 상세를 읽지 못하면 끝없이 불러오는 중이 아니라 패널 안에 까닭과 다시 시도를 둔다', async (t) => {
  const s = await openPartners(t, { routes: { [`GET ${PATH}/p-a`]: status(404, 'not-found') } });
  await s.click(s.button('판매자 정보'));
  assert.ok(s.alerts().includes('파트너사를 찾을 수 없습니다'));
  s.server.routes[`GET ${PATH}/p-a`] = ok(detail('p-a', '가 파트너'));
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('사업자 정보 없이 등록된 파트너사입니다'), '다시 읽기');
});

test('SCR-065 ⑦ 계약의 승인 업무는 ID 대신 승인 업무 화면으로 가는 링크로 보인다', async (t) => {
  const s = await openPartners(t);
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/cs/approvals/approval-77').length >= 1);
  assert.doesNotMatch(s.text(), /approval-77/);
});

test('SCR-065 ⑧ 휴대폰은 목록과 상세를 하나씩 보이고, 등록·변경 요청 단추 대신 큰 화면 안내를 둔다', async (t) => {
  const s = await openPartners(t, { wide: false });
  assert.equal(count(s, 'p-a'), 0, '고르기 전에 상세를 읽었다');
  assert.ok(s.text().includes('이 작업은 태블릿이나 데스크톱에서 합니다'));
  await s.click(s.button('가 파트너'));
  await s.until(() => s.text().includes('지금 중개수수료율'), '상세');
  assert.equal(s.buttons('나 파트너').length, 0);
  assert.equal(s.buttons(/등록$|변경 요청/).filter((b) => b.getAttribute('role') !== 'tab').length, 0);
});
