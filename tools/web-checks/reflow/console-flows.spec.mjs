// 관제 화면 사이를 오가는 흐름: 고른 회차 이어 보기(ADR-0650), 승인 업무 목록과 상세(SCR-046, d5 §7.7), 로그인 뒤 보던 화면으로 돌아가기(SCR-028, d5 §7.1).
// 관제 운영 빌드(4103)를 열고 관제 API만 대역으로 둔다. 서버 규칙(회차 목록 권한·승인 자격·로그인)은 서비스 시험이 보고, 여기서는 화면을 옮겨도 남는 것만 본다.
// playwright.reflow.config.mjs가 제목의 폭 표시(' 기본 폭: '·' 320: ')로 프로젝트를 고른다.
import { expect, test } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { answers, EMPTY_PAGE, mockOpsApi, opsProblem, opsSession, signedInAs } from '../mocks/ops-api.mjs';
import { BASE } from './open.mjs';

const EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const OTHER_EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
const eventOf = (eventId, title, startsAt) => ({
  eventId,
  productionId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e10',
  title,
  promoterName: '(주)피켓공연',
  placeName: '피켓 아레나',
  openAt: '2099-10-01T11:00:00.000Z',
  saleEndsAt: '2099-10-24T09:00:00.000Z',
  startsAt,
  status: 'SCHEDULED',
  scale: 'MEDIUM',
});
const EVENTS = [eventOf(EVENT_ID, 'LUMEN 콘서트 2099 서울', '2099-10-25T09:00:00.000Z'), eventOf(OTHER_EVENT_ID, '피켓 재즈 페스티벌', '2099-11-08T09:00:00.000Z')];
const EVENT_LABEL = 'LUMEN 콘서트 2099 서울 · 10/25(일) 18:00 KST';

/** 회차 고르기 목록. 이름이나 회차 ID로 거른다(openapi listOpsEvents) */
const opsEvents = http.get('*/v1/ops/events', ({ request }) => {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  return HttpResponse.json({ items: EVENTS.filter((e) => q === '' || e.eventId === q || e.title.includes(q)), hasMore: false });
});

test('ADR-0650 SCR-029·030·031 기본 폭: 대시보드에서 고른 회차를 메뉴를 옮겨도 이어 보고, 화면마다 주소에 남는다', async ({ page }) => {
  await mockOpsApi(page, [signedInAs({ role: 'commander' }), opsEvents, answers('/v1/ops/commands', EMPTY_PAGE)]);
  await page.goto(`${BASE.console}/dashboard`);
  await page.getByRole('list', { name: '회차' }).getByRole('button', { name: /LUMEN 콘서트 2099 서울/ }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/dashboard' && url.searchParams.get('event') === EVENT_ID);
  await expect(page.getByRole('tablist').getByRole('tab', { name: /판매 중/ })).toBeVisible();

  // 메뉴 주소에는 회차가 없다. 이어 쓴 회차가 화면의 값과 주소에 들어온다
  const menu = page.getByRole('navigation', { name: '관제 메뉴' });
  await menu.getByRole('link', { name: '운영 명령' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/commands' && url.searchParams.get('event') === EVENT_ID);
  await page.getByRole('region', { name: '명령 내기' }).getByRole('button', { name: /대기열 들여보내기 멈춤/ }).click();
  await expect(page.getByRole('button', { name: `회차 ${EVENT_LABEL}` })).toBeVisible();

  await menu.getByRole('link', { name: '감사·리플레이' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/audit' && url.searchParams.get('event') === EVENT_ID);
  await expect(page.getByRole('combobox', { name: '회차' })).toHaveValue('event');
  await expect(page.getByRole('combobox', { name: '회차' }).getByRole('option', { name: EVENT_LABEL })).toHaveCount(1);
});

const REFUND_ID = '7c1e2a40-5b6d-4e8f-9a01-2b3c4d5e6f01';
const WAIVER_ID = '7c1e2a40-5b6d-4e8f-9a01-2b3c4d5e6f02';
const REFUND_REASON = '결제 직후 좌석 배정 오류';
const approvalOf = (approvalId, kind, reasonText) => ({
  approvalId,
  kind,
  targetRef: 'ord-2026-12-0001',
  requestedRole: null,
  amount: 132000,
  reasonCode: null,
  reasonText,
  evidenceChecked: 'PHONE_VERIFICATION',
  requiredApprovals: 2,
  approvals: [],
  status: 'PENDING_APPROVAL',
  dueAt: '2099-12-10T09:00:00.000Z',
  fraudAction: null,
  summaryViewedAt: null,
  fraudCaseSummary: null,
  requestedBy: { adminAccountId: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b01', displayName: '김상담', role: 'cs_agent' },
  requestedAt: '2026-12-07T01:00:00.000Z',
  closeReason: null,
  canApprove: false,
  payeeDigest: null,
  contractTerms: null,
});
const APPROVALS = [approvalOf(REFUND_ID, 'SYSTEM_FAULT_REFUND', REFUND_REASON), approvalOf(WAIVER_ID, 'DISCRETIONARY_WAIVER', '공연장 안내 착오로 수수료 면제')];

const mockApprovals = (page) =>
  mockOpsApi(page, [
    signedInAs({ role: 'cs_agent', displayName: '이상담' }),
    http.get('*/v1/ops/approval-requests', ({ request }) => {
      const kinds = new URL(request.url).searchParams.getAll('kind');
      return HttpResponse.json({ items: APPROVALS.filter((a) => kinds.length === 0 || kinds.includes(a.kind)), nextCursor: null });
    }),
    http.get('*/v1/ops/approval-requests/:approvalId', ({ params }) => {
      const found = APPROVALS.find((a) => a.approvalId === params.approvalId);
      return found ? HttpResponse.json(found) : opsProblem(404, 'not-found');
    }),
  ]);
const rowOf = (page, approvalId) => page.locator(`a[href^="/cs/approvals/${approvalId}"]`);
const isListAt = (url) => url.pathname === '/cs/approvals' && url.search === '?kind=SYSTEM_FAULT_REFUND';
const isRefundAt = (url) => url.pathname === `/cs/approvals/${REFUND_ID}` && url.search === '?kind=SYSTEM_FAULT_REFUND';

/** 종류를 골라 거른 목록에서 환불 업무의 상세를 연다 */
async function openRefund(page) {
  await page.goto(`${BASE.console}/cs/approvals`);
  await expect(rowOf(page, WAIVER_ID)).toBeVisible();
  await page.getByRole('combobox', { name: '종류' }).selectOption('SYSTEM_FAULT_REFUND');
  await expect(rowOf(page, WAIVER_ID)).toHaveCount(0);
  await rowOf(page, REFUND_ID).click();
  await expect(page).toHaveURL(isRefundAt);
  await expect(page.getByRole('region', { name: '승인 업무 상세' })).toContainText(REFUND_REASON);
}

test('SCR-046 기본 폭: 거른 목록에서 상세를 열면 목록이 옆에 남고, 뒤로 가면 거르기를 지킨 목록으로 돌아온다', async ({ page }) => {
  await mockApprovals(page);
  await openRefund(page);
  await expect(rowOf(page, REFUND_ID)).toHaveAttribute('aria-current', 'page');

  await page.goBack();
  await expect(page).toHaveURL(isListAt);
  await expect(rowOf(page, REFUND_ID)).not.toHaveAttribute('aria-current');
  await expect(rowOf(page, WAIVER_ID)).toHaveCount(0);
  await expect(page.getByRole('region', { name: '승인 업무 상세' })).toHaveText('왼쪽에서 승인 업무를 고르세요.');
});

test('SCR-046 320: 휴대폰은 상세만 보이고, [요청 목록으로]가 거르기를 지킨 목록으로 돌려보낸다', async ({ page }) => {
  await mockApprovals(page);
  await openRefund(page);
  await expect(rowOf(page, REFUND_ID)).toHaveCount(0);

  await page.getByRole('link', { name: '요청 목록으로' }).click();
  await expect(page).toHaveURL(isListAt);
  await expect(rowOf(page, REFUND_ID)).toBeVisible();
  await expect(rowOf(page, WAIVER_ID)).toHaveCount(0);
});

test('SCR-028 기본 폭: 쓰던 중에 세션이 끝나면 까닭을 알리고, 다시 로그인하면 보던 화면과 회차로 돌아간다', async ({ page }) => {
  let isSignedIn = true;
  const logins = [];
  const unauthorized = () => opsProblem(401, 'unauthorized');
  await mockOpsApi(page, [
    http.get('*/v1/ops/auth/sessions/me', () => (isSignedIn ? HttpResponse.json(opsSession({ role: 'operator' })) : unauthorized())),
    http.post('*/v1/ops/auth/access-tokens', unauthorized),
    http.post('*/v1/ops/auth/sessions', async ({ request }) => {
      const body = await request.json();
      logins.push(Object.keys(body).filter((key) => key !== 'deviceId').sort());
      if (!('loginStep' in body)) return HttpResponse.json({ next: 'TOTP', loginStep: 'a'.repeat(43), expiresInSeconds: 300 });
      isSignedIn = true;
      return HttpResponse.json({ next: 'DONE' });
    }),
    http.get('*/v1/ops/commands', () => (isSignedIn ? HttpResponse.json(EMPTY_PAGE) : unauthorized())),
    opsEvents,
  ]);
  await page.goto(`${BASE.console}/commands?event=${EVENT_ID}`);
  await expect(page.getByRole('region', { name: /^명령 기록/ })).toContainText('조건에 맞는 명령이 없습니다.');

  isSignedIn = false;
  await page.getByRole('button', { name: '새로 고침' }).click();
  await expect(page.getByRole('status').filter({ hasText: '로그인이 끝났습니다. 비밀번호와 인증 앱 코드로 다시 로그인해 주세요' })).toBeVisible();
  await expect(page.getByText('다시 로그인하면 보던 화면으로 돌아갑니다.')).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === '/login' && url.searchParams.get('next') === `/commands?event=${EVENT_ID}`);

  await page.getByLabel('업무용 이메일').fill('operator@peaket.test');
  await page.getByLabel('비밀번호').fill('web-checks-password-1');
  await page.getByRole('button', { name: '다음: 인증 앱 코드 입력' }).click();
  await page.getByLabel('인증 앱의 6자리 코드').fill('123456');
  await page.getByRole('button', { name: '관제 콘솔에 로그인' }).click();
  await expect(page).toHaveURL(`${BASE.console}/commands?event=${EVENT_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: '운영 명령' })).toBeVisible();
  expect(logins).toEqual([['email', 'password'], ['code', 'loginStep']]);
});
