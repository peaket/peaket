// SCR-046 계약 조건 변경 승인 카드의 쓰기(F-07-2, ADR-0060). 진짜 카드에서 누르고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const TERMS = { current: { commissionRateBp: 900, guaranteeRateBp: 0, guaranteeKind: 'NONE' }, requestedCommissionRateBp: 800 };
const contract = (over = {}) => ({
  approvalId: 'ap-1', kind: 'CONTRACT_TERMS_CHANGE', targetRef: 'promoter-1', contractTerms: TERMS, reasonText: '요청 사유', status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'admin-9', displayName: '수진', role: 'operator' }, requestedAt: '2026-12-25T00:00:00.000Z', canApprove: true, ...over,
});

async function openCard(t, item, routes) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '민호', designations: [] }),
    [`GET ${LIST}`]: ok({ items: [item], nextCursor: null }),
    'POST /v1/ops/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/cs-approvals/ui/ContractApprovalCard.tsx', name: 'ContractApprovalCard', url: '/cs/approvals' });
  await s.until(() => s.text().includes('계약 조건 변경 승인'), '카드');
  return s;
}
const sent = (s, what) => s.server.calls.filter((c) => c.method === 'POST' && c.path === `${LIST}/ap-1/${what}`);

test('F-07-2 AC-07 카드의 승인은 재인증 토큰과 판(If-Match)을 실어 한 번 나간다', async (t) => {
  const s = await openCard(t, contract(), { [`POST ${LIST}/ap-1/approvals`]: ok(contract({ status: 'DONE' })) });
  await s.click(s.button(/승인/));
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
  await s.change(s.all((n) => n.getAttribute('autoComplete') === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
  await s.until(() => s.text().includes('계약 조건 변경을 승인했습니다'), '승인 알림');
  const [call, ...more] = sent(s, 'approvals');
  assert.equal(more.length, 0);
  assert.deepEqual([call.headers['if-match'], call.headers['x-reauth-token']], ['"1"', 'tok-1']);
});

test('F-07-2 AC-08 카드의 반려는 사유와 서버가 준 판(If-Match)을 실어 한 번 나간다', async (t) => {
  const s = await openCard(t, contract({ version: 3 }), { [`POST ${LIST}/ap-1/rejections`]: ok({}) });
  await s.click(s.button(/반려/));
  await s.change(s.all((n) => n.tag === 'textarea' || (n.tag === 'input' && n.getAttribute('type') !== 'password')).at(-1), '조건이 다르다');
  await s.click(s.buttons(/반려/).at(-1));
  await s.until(() => s.text().includes('계약 조건 변경을 반려했습니다'), '반려 알림');
  const [call, ...more] = sent(s, 'rejections');
  assert.equal(more.length, 0);
  assert.deepEqual([call.headers['if-match'], JSON.parse(call.body)], ['"3"', { reason: '조건이 다르다' }]);
});
