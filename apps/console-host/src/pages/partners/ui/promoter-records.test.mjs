// SCR-065 [공연정보 전송] 탭과 판매 승인 이력(FR-054, ADR-0679). 진짜 화면을 열고 서버 대역이 받은 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const ID = '0199a000-0000-7000-8000-000000000001';
const BASE = `/v1/ops/promoters/${ID}`;
const contract = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null };
const detail = { promoterId: ID, legalName: '가 파트너', contract, pendingContractApprovalId: null, seller: null, pendingSellerChange: null, verifiedAt: null, payoutAccount: null, pgRegistration: { tossSellers: [], portonePartnerRegistered: false } };
const report = (over) => ({ reportDate: '2026-12-30', eventId: 'e-1', title: '겨울 콘서트', startsAt: '2027-01-10T10:00:00.000Z', status: 'SENT', attempts: 1, sentAt: '2026-12-30T17:00:00.000Z', isLate: false, failureCode: null, payloadHash: 'ab'.repeat(32), ...over });

async function openPartner(t, routes) {
  const server = serverOf({
    'GET /v1/ops/promoters': ok({ items: [{ promoterId: ID, legalName: '가 파트너', commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false }], nextCursor: null }),
    [`GET ${BASE}`]: ok(detail),
    [`GET ${BASE}/contract-terms`]: ok({ items: [contract], nextCursor: null }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/partners' });
  await s.until(() => s.text().includes('지금 중개수수료율'), '계약');
  return s;
}
const calls = (s, path) => s.server.calls.filter((c) => c.path === path);

test('SCR065_FR-054 공연정보 전송 탭은 열 때 읽고, 늦게 보낸 날과 못 보낸 까닭을 구별한다', async (t) => {
  const s = await openPartner(t, {
    [`GET ${BASE}/kopis-reports`]: ok({ items: [report(), report({ reportDate: '2026-12-29', isLate: true }), report({ reportDate: '2026-12-28', status: 'FAILED', sentAt: null, attempts: 9, failureCode: 'NO_FACTS' })], nextCursor: null }),
  });
  assert.equal(calls(s, `${BASE}/kopis-reports`).length, 0);
  await s.click(s.button('공연정보 전송'));
  await s.until(() => s.text().includes('겨울 콘서트'), '기록');
  for (const text of ['전송됨', '늦게 전송됨', '하루 넘게 실패', '공연 정보에 꼭 필요한 항목이 없음', '아직 못 보냄', 'abababababab…']) assert.ok(s.text().includes(text), text);
});

test('SCR065_FR-054 전송 기록을 읽지 못하면 없다고 적지 않는다', async (t) => {
  const s = await openPartner(t, { [`GET ${BASE}/kopis-reports`]: status(503) });
  await s.click(s.button('공연정보 전송'));
  await s.until(() => s.text().includes('전송 기록을 읽지 못했습니다'), '실패');
  assert.ok(!s.text().includes('아직 전송한 기록이 없습니다'));
});

test('SCR065_판매 승인 이력은 이 파트너사만 물어 결과와 공연 화면으로 가는 길을 보인다', async (t) => {
  const review = { productionId: 'p-1', title: '봄 연극', promoterId: ID, promoterName: '가 파트너', status: 'REJECTED', reapproval: false, submittedAt: '2026-12-01T00:00:00.000Z', firstOpenAt: null, eventCount: 1, suspensionApprovalPending: false, gateZoneMissing: false };
  const s = await openPartner(t, { 'GET /v1/ops/sale-reviews': ok({ items: [review], nextCursor: null }) });
  await s.click(s.button('판매자 정보'));
  await s.until(() => s.text().includes('봄 연극'), '이력');
  assert.ok(s.text().includes('반려됨'));
  const asked = calls(s, '/v1/ops/sale-reviews').map((c) => new URLSearchParams(c.query));
  assert.deepEqual(asked.map((q) => [q.get('promoterId'), q.get('status')]), [[ID, 'SUBMITTED,APPROVED,REJECTED,SUSPENDED']]);
});
