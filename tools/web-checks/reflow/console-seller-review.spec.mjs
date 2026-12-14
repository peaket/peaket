// SCR-065 파트너사·계약: 판매자 정보 변경 검토를 실제로 눌러, 고른 사유 범주가 서버로 가는 본문에 실리는지 본다
// (J-T45 ⑧, F-07-9-partner-result 시험 리뷰 RV-01, d5 §7.13, settlement §6). 여기서 고른 값이 파트너에게 보이는 사유가 된다.
// 오류가 틀린 칸에 이어지는지(IR-01)와 먼저 저장된 결정을 알리는지(IR-02, 계획 §3.6)도 여기서 본다.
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
const NEW_SELLER = { ...SELLER, representative: '새 대표자' };
const PENDING = {
  requestId: REQUEST_ID,
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  changes: [{ field: 'representative', newValue: '새 대표자' }],
  evidenceRef: '등기부 123',
};

/** 200 결정 응답. over로 저장된 값이 보낸 것과 다른 경우를 만든다 */
const decided = (body, over = {}) => ({
  status: 200,
  body: {
    promoterId: PROMOTER_ID,
    requestId: REQUEST_ID,
    status: body.decision,
    decidedAt: '2026-10-16T05:20:00.000Z',
    reason: body.reason,
    reasonCategory: body.reasonCategory ?? null,
    fields: body.decision === 'APPLIED' ? ['representative'] : [],
    seller: body.decision === 'APPLIED' ? NEW_SELLER : SELLER,
    ...over,
  },
});
/** 문제 응답. Retry-After는 싣지 않는다 */
const problem = (status, type, extensions = {}) => ({ status, body: { type: `https://peaket.example/problems/${type}`, title: '서버 원문', status, ...extensions } });

/**
 * 관제 API 대역. 결정 POST의 본문을 모아 돌려준다. 그 밖의 관제 API는 503이다
 * @param {object} [o]
 * @param {(body: object) => { status: number, body: object }} [o.decide] 결정 POST의 응답. 없으면 보낸 그대로 저장한다
 * @param {object | null} [o.after] 결정 POST 뒤의 상세에서 달라지는 칸. null이면 상세가 503이다. 없으면 검토 중 요청만 없어진다
 */
async function stubOps(page, { decide = decided, after = { pendingSellerChange: null } } = {}) {
  const decisions = [];
  let closed = false;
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
      const answer = decide(body);
      // 200과 409는 요청이 이미 결정됐다는 뜻이다. 그 밖의 오류 뒤에는 검토 중 그대로다
      closed ||= answer.status === 200 || answer.status === 409;
      if (answer.status === 200) return json(answer.body);
      return route.fulfill({ status: answer.status, contentType: 'application/problem+json', headers: cors(req), body: JSON.stringify(answer.body) });
    }
    if (req.method() === 'GET') {
      if (p === '/v1/ops/auth/sessions/me') return json({ adminAccountId: '0190f3a1-7c2e-7a00-8000-000000000653', role: 'operator', designations: [] });
      if (p === '/v1/ops/promoters') return json({ items: [{ promoterId: PROMOTER_ID, legalName: SELLER.legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false }], nextCursor: null });
      if (p === `${DETAIL_PATH}/contract-terms`) return json({ items: [CONTRACT], nextCursor: null });
      if (p === DETAIL_PATH && !(closed && after === null))
        return json({
          promoterId: PROMOTER_ID,
          legalName: SELLER.legalName,
          contract: CONTRACT,
          pendingContractApprovalId: null,
          seller: SELLER,
          pendingSellerChange: PENDING,
          verifiedAt: '2026-10-01T00:00:00.000Z',
          payoutAccount: null,
          pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
          ...(closed ? after : {}),
        });
    }
    return route.fulfill({ status: 503, contentType: 'application/problem+json', headers: cors(req), body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) });
  });
  return decisions;
}

/** SCR-065의 판매자 정보 탭을 열어 검토 중인 요청이 보이는 데까지 간다 */
async function openReview(page, o) {
  const decisions = await stubOps(page, o);
  await openReflowPage(page, { app: 'console', path: '/partners' });
  await page.getByRole('tab', { name: '판매자 정보' }).click();
  await expect(page.getByText('검토 중인 변경 요청', { exact: true })).toBeVisible();
  return decisions;
}

// 역할과 이름으로 찾으므로 선택 칸에 이름이 이어지지 않으면 찾지 못한다
const categoryOf = (page) => page.getByRole('combobox', { name: /^사유 범주\(파트너에게 보입니다\)/ });
const reasonOf = (page) => page.getByRole('textbox', { name: /^내부 사유\(파트너에게 보이지 않습니다\)/ });
const CATEGORY_ERROR = /사유 범주를 골라 주세요/;
const REASON_ERROR = /승인하거나 반려한 사유를 적어 주세요/;
const button = (page, name) => page.getByRole('button', { name, exact: true });

/** 칸의 테두리(선택 칸은 바깥 상자)가 위험 색인가. 부품마다 오류 모양을 주는 방법이 달라 보이는 색으로 본다 */
const dangerBorder = (field) =>
  field.evaluate((el) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--danger)';
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return getComputedStyle(el.closest('.input-group') ?? el).borderTopColor === danger;
  });
/** 칸이 틀렸다고 표시되고 오류 글이 그 칸의 설명으로 이어져 있다 */
async function expectInvalid(field, text) {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(text);
  await expect.poll(() => dangerBorder(field)).toBe(true);
}
async function expectValid(field, text) {
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field).not.toHaveAccessibleDescription(text);
  await expect.poll(() => dangerBorder(field)).toBe(false);
}

test('J-T45 ⑧ [ASVS v5.0.0-2.2.1] SCR-065 기본 폭: 반려는 사유 범주를 고르기 전에는 보내지 않고, 고른 범주를 본문에 실어 보낸다', async ({ page }) => {
  const decisions = await openReview(page);
  await page.getByRole('button', { name: '반려', exact: true }).click();
  await expect(categoryOf(page)).toHaveValue('');
  await reasonOf(page).fill('등기부의 대표자와 다릅니다');

  await page.getByRole('button', { name: '반려하기' }).click();
  await expect(categoryOf(page)).toHaveAccessibleDescription(CATEGORY_ERROR);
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

test('J-T45 ⑧ SCR-065 기본 폭: 틀린 칸에 오류가 이어지고 첫 오류 칸으로 초점이 간다', async ({ page }) => {
  const decisions = await openReview(page);
  await button(page, '반려').click();
  await button(page, '반려하기').click();
  await expect(categoryOf(page)).toBeFocused();
  await expectInvalid(categoryOf(page), CATEGORY_ERROR);
  await expectInvalid(reasonOf(page), REASON_ERROR);
  // 칸의 오류는 초점이 옮겨 가며 읽힌다. 따로 한 번 더 알리지 않는다
  await expect(page.getByRole('alert')).toHaveCount(0);

  // 한 칸을 고치면 그 칸의 오류만 사라진다
  await categoryOf(page).selectOption({ label: '근거 서류와 다름' });
  await expectValid(categoryOf(page), CATEGORY_ERROR);
  await expectInvalid(reasonOf(page), REASON_ERROR);
  await button(page, '반려하기').click();
  await expect(reasonOf(page)).toBeFocused();
  await reasonOf(page).fill('등기부와 다릅니다');
  await expectValid(reasonOf(page), REASON_ERROR);

  await button(page, '승인').click();
  await button(page, '승인하기').click();
  await expect(reasonOf(page)).toBeFocused();
  await expectInvalid(reasonOf(page), REASON_ERROR);
  expect(decisions, '틀린 칸이 있으면 보내지 않는다').toEqual([]);
});

test('J-T45 ⑧ SCR-065 기본 폭: 서버의 범주 422는 범주 칸의 오류이고, 503은 칸에 잇지 않고 한 번만 알린다', async ({ page }) => {
  const answers = [problem(422, 'seller-change-category-invalid'), problem(503, 'dependency-unavailable')];
  const decisions = await openReview(page, { decide: () => answers[decisions.length - 1] });
  await button(page, '반려').click();
  await categoryOf(page).selectOption({ label: '그 밖의 이유' });
  await reasonOf(page).fill('등기부와 다릅니다');
  await button(page, '반려하기').click();
  await expect(categoryOf(page)).toBeFocused();
  await expectInvalid(categoryOf(page), /사유 범주를 확인해 주세요/);
  await expectValid(reasonOf(page), REASON_ERROR);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await categoryOf(page).selectOption({ label: '근거 서류와 다름' });
  await button(page, '반려하기').click();
  await expect(page.getByRole('alert')).toHaveText(/잠시 뒤 다시 시도해 주세요/);
  await expect(page.locator('.error-msg')).toHaveText([/잠시 뒤 다시 시도해 주세요/]);
  await expectValid(categoryOf(page), /사유 범주를 확인해 주세요/);
  await expectValid(reasonOf(page), REASON_ERROR);
  expect(decisions).toHaveLength(2);
});

// 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다(d5 §7.13 '먼저 저장된 결정 알림')
const LOST = '이번에 보낸 내용은 저장되지 않았습니다.';
const APPLIED_FIRST = `이미 승인된 요청입니다. ${LOST}`;
const REASON = '등기부와 대조했습니다';
const noticeOf = (page, text) => page.getByRole('status').filter({ hasText: text });
async function reject(page, label) {
  await button(page, '반려').click();
  await categoryOf(page).selectOption({ label });
  await reasonOf(page).fill(REASON);
  await button(page, '반려하기').click();
}
async function approve(page) {
  await button(page, '승인').click();
  await reasonOf(page).fill(REASON);
  await button(page, '승인하기').click();
}
/** 검토 칸이 닫히고 다시 읽은 상세에 검토 중 요청이 없으며, '반려했습니다'·'승인했습니다'라는 성공 글이 없다 */
async function expectReloaded(page) {
  await expect(page.getByText('검토할 판매자 정보 변경 요청이 없습니다.')).toBeVisible();
  await expect(reasonOf(page)).toHaveCount(0);
  await expect(page.getByText(/(승인|반려)했습니다\./)).toHaveCount(0);
}

test('J-T45 ⑧ SCR-065 기본 폭: 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다 ㉠ 같은 반려인데 저장된 범주가 다름', async ({ page }) => {
  await openReview(page, { decide: (body) => decided(body, { reasonCategory: 'EVIDENCE_MISMATCH' }) });
  await reject(page, '그 밖의 이유');
  await expect(noticeOf(page, `이미 반려된 요청입니다. 파트너에게 보이는 사유 범주: 근거 서류와 다름. ${LOST}`)).toHaveClass(/banner-warning/);
  await expectReloaded(page);
});

test('J-T45 ⑧ SCR-065 기본 폭: 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다 ㉡ 반려를 보냈는데 이미 승인됨', async ({ page }) => {
  await openReview(page, { decide: () => problem(409, 'seller-change-decided', { decidedStatus: 'APPLIED', decidedReasonCategory: null }), after: { pendingSellerChange: null, seller: NEW_SELLER } });
  await expect(page.getByRole('definition').filter({ hasText: '새 대표자' })).toHaveCount(0);
  await reject(page, '그 밖의 이유');
  await expect(noticeOf(page, APPLIED_FIRST)).toHaveClass(/banner-warning/);
  await expectReloaded(page);
  await expect(page.getByRole('definition').filter({ hasText: '새 대표자' })).toBeVisible();
});

test('J-T45 ⑧ SCR-065 기본 폭: 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다 ㉢ 승인을 보냈는데 이미 반려됨, 다시 읽기가 실패해도 알림은 남음', async ({ page }) => {
  const notice = `이미 반려된 요청입니다. 파트너에게 보이는 사유 범주: 등록 정보와 다름. ${LOST}`;
  const stored = { decidedStatus: 'REJECTED', decidedReasonCategory: 'REGISTRY_MISMATCH' };
  await openReview(page, { decide: () => problem(409, 'seller-change-decided', stored), after: null });
  const refused = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === DETAIL_PATH && r.status() === 503, { timeout: 15_000 });
  await approve(page);
  await expect(noticeOf(page, notice)).toHaveClass(/banner-warning/);
  await expect(reasonOf(page)).toHaveCount(0);
  await refused;
  await expect(noticeOf(page, notice)).toBeVisible();
});

test('J-T45 ⑧ SCR-065 기본 폭: 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다 ㉣ 저장된 결정을 알려 주지 않는 이전 판 서버의 409', async ({ page }) => {
  await openReview(page, { decide: () => problem(409, 'seller-change-decided') });
  await approve(page);
  await expect(noticeOf(page, `이미 반려된 요청입니다. ${LOST}`)).toHaveClass(/banner-warning/);
  await expectReloaded(page);
});

test('J-T45 ⑧ SCR-065 기본 폭: 저장된 결정이 보낸 것과 같으면 평소의 성공 글이다 ㉤', async ({ page }) => {
  await openReview(page);
  await reject(page, '근거 서류와 다름');
  await expect(noticeOf(page, '판매자 정보 변경 요청을 반려했습니다.')).toHaveClass(/banner-info/);
  await expect(page.getByText(LOST)).toHaveCount(0);
});
