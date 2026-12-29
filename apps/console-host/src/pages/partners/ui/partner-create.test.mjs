// SCR-065 파트너사 등록과 계약 탭의 사업자 요약을 실제로 누르며 본다(ADR-0656).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const PATH = '/v1/ops/promoters';
const CONTRACT = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null };
const SELLER = { legalName: '가 파트너', representative: '박대표', businessRegNo: '124-81-00998' };
const detail = (over = {}) => ({
  promoterId: 'promoter-a',
  legalName: '가 파트너',
  contract: CONTRACT,
  pendingContractApprovalId: null,
  seller: SELLER,
  pendingSellerChange: null,
  verifiedAt: null,
  payoutAccount: null,
  pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
  ...over,
});

async function openPartners(t, routes = {}) {
  const terms = ok({ items: [CONTRACT], nextCursor: null });
  const server = serverOf({
    [`GET ${PATH}`]: ok({ items: [{ promoterId: 'promoter-a', legalName: '가 파트너', commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false }], nextCursor: null }),
    [`GET ${PATH}/promoter-a`]: ok(detail()),
    [`GET ${PATH}/promoter-a/contract-terms`]: terms,
    [`GET ${PATH}/promoter-new`]: ok(detail({ promoterId: 'promoter-new', legalName: '(주)새파트너' })),
    [`GET ${PATH}/promoter-new/contract-terms`]: terms,
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/partners' });
  await s.until(() => s.text().includes('지금 중개수수료율'), '계약');
  const byId = (id) => s.all((n) => n.id === id)[0];
  return Object.assign(s, {
    byId,
    press: (label) => s.click(s.button(label)),
    fill: (field, value) => s.change(byId(`promoter-create-${field}`), value),
    errorOf: (field) => (byId(`promoter-create-${field}-error`) ? textOf(byId(`promoter-create-${field}-error`)) : null),
    posts: () => server.calls.filter((c) => c.method === 'POST' && c.path === PATH),
  });
}

const fillAll = async (s) => {
  for (const [field, value] of [
    ['legalName', '(주)새파트너'],
    ['businessRegNo', '1234567891'],
    ['representative', '김대표'],
    ['address', '서울시 중구 1'],
    ['phone', '02-0000-0001'],
    ['email', 'seller@example.test'],
  ]) await s.fill(field, value);
};

test('SCR065 ADR-0656 ⑧ 빈 칸으로는 보내지 않고 칸마다 알리며, 번호는 적는 대로 끊는다', async (t) => {
  const s = await openPartners(t);
  await s.press('파트너사 등록');
  await s.press('등록');
  assert.equal(s.posts().length, 0);
  for (const field of ['legalName', 'businessRegNo', 'representative', 'address', 'phone', 'email']) assert.ok(s.errorOf(field), `${field} 오류가 없다`);
  assert.equal(s.focused().id, 'promoter-create-legalName', '첫 오류 칸으로 초점이 가지 않는다');
  await s.fill('businessRegNo', '1234567890');
  assert.equal(s.byId('promoter-create-businessRegNo').value, '123-45-67890');
  assert.equal(s.errorOf('businessRegNo'), null);
  assert.ok(s.errorOf('phone'), '고치지 않은 칸의 오류가 사라졌다');
});

test('SCR065 ADR-0656 ⑨ 사업자 정보와 계약 조건을 멱등 키와 함께 한 번에 보낸다', async (t) => {
  const s = await openPartners(t, { [`POST ${PATH}`]: done(201, { promoterId: 'promoter-new' }) });
  await s.press('파트너사 등록');
  await fillAll(s);
  await s.press('등록');
  const [post, ...more] = s.posts();
  assert.equal(more.length, 0);
  assert.deepEqual(JSON.parse(post.body), {
    legalName: '(주)새파트너',
    business: { businessRegNo: '123-45-67891', representative: '김대표', address: '서울시 중구 1', phone: '02-0000-0001', email: 'seller@example.test', isVerified: false },
    commissionRateBp: 1000,
    guaranteeRateBp: 1000,
    guaranteeKind: 'DEPOSIT',
  });
  assert.match(post.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  assert.ok(s.text().includes('파트너사와 첫 계약을 등록했습니다.'));
});

test('SCR065 ADR-0656 ⑩ 서버가 거절하면 알리고 쓰던 값을 남긴다', async (t) => {
  const s = await openPartners(t, { [`POST ${PATH}`]: status(422, 'contract-terms-invalid') });
  await s.press('파트너사 등록');
  await fillAll(s);
  await s.press('등록');
  assert.equal(s.posts().length, 1);
  assert.match(s.text(), /입력한 값을 서버가 받지 않았습니다/);
  assert.equal(s.byId('promoter-create-representative').value, '김대표');
});

test('SCR065 ADR-0656 ⑪ 확인 칸은 켜지 않으면 확인 전으로 남는다고 알리고, 홈택스는 새 창으로 연다', async (t) => {
  const s = await openPartners(t);
  await s.press('파트너사 등록');
  assert.match(s.text(), /사업자등록증을 받아 국세청 사업자 상태와 대조했습니다/);
  assert.match(textOf(s.byId('promoter-create-verified-hint')), /'확인 전'으로 남고/);
  const link = s.all((n) => n.tag === 'a' && n.getAttribute('href') === 'https://www.hometax.go.kr')[0];
  assert.deepEqual([link.getAttribute('target'), link.getAttribute('rel')], ['_blank', 'noopener']);
});

test('SCR065 ADR-0656 ⑫ 계약 탭은 계약한 사업자를 보이고, 비어 있을 때만 경고한다', async (t) => {
  const filled = await openPartners(t);
  assert.match(filled.text(), /이 계약의 사업자/);
  assert.match(filled.text(), /124-81-00998/);
  assert.match(filled.text(), /박대표/);
  assert.match(filled.text(), /확인 전/);
  assert.doesNotMatch(filled.text(), /사업자 정보가 비어 있습니다/);
});

test('SCR065 ADR-0656 ⑫ 사업자 정보 없이 등록된 파트너는 경고 띠로 알린다', async (t) => {
  const empty = await openPartners(t, { [`GET ${PATH}/promoter-a`]: ok(detail({ seller: null })) });
  assert.match(empty.text(), /사업자 정보가 비어 있습니다/);
  await empty.press('판매자 정보');
  assert.match(empty.text(), /사업자 정보 없이 등록된 파트너사입니다/);
});
