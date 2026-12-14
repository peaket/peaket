// SCR-065 파트너사·계약: 판매자 정보 변경 검토를 실제로 눌러, 고른 사유 범주가 서버로 가는 본문에 실리는지 본다
// (J-T45 ⑧, F-07-9-partner-result 시험 리뷰 RV-01, d5 §7.13, settlement §6). 여기서 고른 값이 파트너에게 보이는 사유가 된다.
// 관제 운영 빌드(4103)를 열고 관제 API만 대역으로 둔다. 응답 모양은 생성 모델(packages/api-client gen/model)의 OpsPromoterDetail·SellerChangeSummary다.
// playwright.reflow.config.mjs가 제목의 폭 표시(' 기본 폭: ')로 프로젝트를 고른다.
import { expect, test } from '@playwright/test';
import { BASE, openReflowPage } from './open.mjs';

const PROMOTER_ID = '0190f3a1-7c2e-7a00-8000-000000000651';
const REQUEST_ID = '0190f3a1-7c2e-7a00-8000-000000000652';
const DETAIL_PATH = `/v1/ops/promoters/${PROMOTER_ID}`;
const DECISION_PATH = `${DETAIL_PATH}/seller-profile-change-decisions/${REQUEST_ID}`;

const CONTRACT = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null };
const SELLER = {
  legalName: '(주)피켓공연',
  representative: '대표자',
  address: '서울 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};
const PENDING = {
  requestId: REQUEST_ID,
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  changes: [{ field: 'representative', newValue: '새 대표자' }],
  evidenceRef: '등기부 123',
};

/** 관제 API 대역. 결정 POST의 본문을 모아 돌려주고, 결정 뒤의 상세에는 검토 중 요청이 없다. 그 밖의 관제 API는 503이다 */
async function stubOps(page) {
  const decisions = [];
  const cors = (req) => ({
    'access-control-allow-origin': BASE.console,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '',
  });
  await page.route('**/v1/ops/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(req) });
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { ...cors(req), 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    const p = new URL(req.url()).pathname;
    if (req.method() === 'POST' && p === DECISION_PATH) {
      const body = req.postDataJSON();
      decisions.push(body);
      return json({
        promoterId: PROMOTER_ID,
        requestId: REQUEST_ID,
        status: body.decision,
        decidedAt: '2026-10-16T05:20:00.000Z',
        reason: body.reason,
        reasonCategory: body.reasonCategory ?? null,
        fields: body.decision === 'APPLIED' ? ['representative'] : [],
        seller: body.decision === 'APPLIED' ? { ...SELLER, representative: '새 대표자' } : SELLER,
      });
    }
    if (req.method() === 'GET') {
      if (p === '/v1/ops/auth/sessions/me') return json({ adminAccountId: '0190f3a1-7c2e-7a00-8000-000000000653', role: 'operator', designations: [] });
      if (p === '/v1/ops/promoters') return json({ items: [{ promoterId: PROMOTER_ID, legalName: SELLER.legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false }], nextCursor: null });
      if (p === `${DETAIL_PATH}/contract-terms`) return json({ items: [CONTRACT], nextCursor: null });
      if (p === DETAIL_PATH)
        return json({
          promoterId: PROMOTER_ID,
          legalName: SELLER.legalName,
          contract: CONTRACT,
          pendingContractApprovalId: null,
          seller: SELLER,
          pendingSellerChange: decisions.length === 0 ? PENDING : null,
          verifiedAt: '2026-10-01T00:00:00.000Z',
          payoutAccount: null,
          pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
        });
    }
    return route.fulfill({ status: 503, contentType: 'application/problem+json', headers: cors(req), body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) });
  });
  return decisions;
}

/** SCR-065의 판매자 정보 탭을 열어 검토 중인 요청이 보이는 데까지 간다 */
async function openReview(page) {
  const decisions = await stubOps(page);
  await openReflowPage(page, { app: 'console', path: '/partners' });
  await page.getByRole('tab', { name: '판매자 정보' }).click();
  await expect(page.getByText('검토 중인 변경 요청', { exact: true })).toBeVisible();
  return decisions;
}

// 역할과 이름으로 찾으므로 선택 칸에 이름이 이어지지 않으면 찾지 못한다
const categoryOf = (page) => page.getByRole('combobox', { name: /^사유 범주\(파트너에게 보입니다\)/ });
const reasonOf = (page) => page.getByRole('textbox', { name: /^내부 사유\(파트너에게 보이지 않습니다\)/ });

test('J-T45 ⑧ [ASVS v5.0.0-2.2.1] SCR-065 기본 폭: 반려는 사유 범주를 고르기 전에는 보내지 않고, 고른 범주를 본문에 실어 보낸다', async ({ page }) => {
  const decisions = await openReview(page);
  await page.getByRole('button', { name: '반려', exact: true }).click();
  await expect(categoryOf(page)).toHaveValue('');
  await reasonOf(page).fill('등기부의 대표자와 다릅니다');

  await page.getByRole('button', { name: '반려하기' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '사유 범주' })).toBeVisible();
  expect(decisions, '범주를 고르지 않으면 보내지 않는다').toEqual([]);

  await categoryOf(page).selectOption({ label: '근거 서류와 다름' });
  await page.getByRole('button', { name: '반려하기' }).click();
  await expect(page.getByText('검토할 판매자 정보 변경 요청이 없습니다.')).toBeVisible();
  expect(decisions).toEqual([{ decision: 'REJECTED', reason: '등기부의 대표자와 다릅니다', reasonCategory: 'EVIDENCE_MISMATCH' }]);
});

test('J-T45 ⑧ [ASVS v5.0.0-2.2.1] SCR-065 기본 폭: 승인에는 사유 범주 칸이 없고, 반려에서 고른 범주도 본문에 남지 않는다', async ({ page }) => {
  const decisions = await openReview(page);
  await page.getByRole('button', { name: '반려', exact: true }).click();
  await expect(categoryOf(page)).toBeVisible();
  await categoryOf(page).selectOption({ label: '그 밖의 이유' });

  await page.getByRole('button', { name: '승인', exact: true }).click();
  await reasonOf(page).fill('등기부와 같습니다');
  await expect(categoryOf(page)).toHaveCount(0);
  await page.getByRole('button', { name: '승인하기' }).click();
  await expect(page.getByText('검토할 판매자 정보 변경 요청이 없습니다.')).toBeVisible();
  expect(decisions).toEqual([{ decision: 'APPLIED', reason: '등기부와 같습니다' }]);
});
