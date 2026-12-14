// F-07-9 LCH-130 파트너 콘솔 실기 레이아웃 검사(FE-T31). d5 §3.9의 휴대폰(md 미만)·태블릿(md) 배치를
// 실제 운영 빌드에서 본다. 360px에서 문서 전체 가로 스크롤이 없고, 큰 화면 전용 일은 안내 카드로 바뀌며,
// 휴대폰에서 하는 일(목록·상태·카드)은 남아 있는지 확인한다.
//
// TR-01: playwright.reflow.config.mjs가 프로젝트마다 제목 grep(`/ 320: /`·`/ 640…: /`)으로 시험을 고른다.
//   그래서 모든 시험 제목에 ' 320: ' 또는 ' 640: '을 넣고, describe에서 뷰포트를 360·768로 맞춘다.
// TR-02: SCR-024는 UUID 분기(+partner-api 대역)를 열어 실제 LiveSalePolicy를 보고,
//   SCR-023 주문은 listPartnerMerchOrderStats 대역으로 실제 카드를 본다.
import { expect, test } from '@playwright/test';
import { BASE, openReflowPage } from './open.mjs';

const PARTNER_API = 'https://partner-api.peaket.example';
const PARTNER_ORIGIN = new URL(BASE.partner).origin;
const POLICY_PRODUCTION = '0190f3a1-7c2e-7a00-8000-000000000301';
const LIVE_PRODUCTION = '0190f3a1-7c2e-7a00-8000-000000000401';

const LIVE_EVENT = {
  eventId: '0190f3a1-7c2e-7a00-8000-000000000402',
  version: 1,
  pending: false,
  openAt: '2026-10-14T11:00:00.000Z',
  lobbyMinutes: 10,
  entryOpensAt: '2026-10-25T07:30:00.000Z',
  startsAt: '2026-10-25T09:00:00.000Z',
  endsAt: '2026-10-25T11:00:00.000Z',
  reentryAllowed: false,
  lobbyShuffle: true,
  openBatch: true,
  seatAssignment: 'PICK',
  perPersonLimit: 4,
  status: 'SCHEDULED',
  saleStatus: 'ON_SALE',
  soldPercent: 50,
  entryClosedAt: null,
};

const liveDetail = (events) => ({
  productionId: LIVE_PRODUCTION,
  version: 1,
  title: 'LUMEN 라이브 공연',
  genre: '콘서트',
  ageRating: null,
  runningMinutes: null,
  place: null,
  requestedPlace: null,
  artists: [],
  aliases: [],
  saleReview: 'APPROVED',
  hasApprovalHistory: true,
  saleApprovedAt: '2026-10-08T05:00:00.000Z',
  rejectionReason: null,
  suspensionReasonCode: null,
  hasPendingRevision: false,
  pendingRevisionFields: [],
  progressStage: 'SALE',
  images: [],
  events,
});

const LIVE_SELLER = {
  seller: {
    legalName: '(주)피켓공연',
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
  },
  verifiedAt: '2026-10-01T00:00:00.000Z',
  pendingChange: null,
};

/** F-07-9 SCR-020 판매자 정보 대역. 계좌는 은행·끝 4자리만 싣는다(openapi PartnerSellerProfile·PartnerPayoutAccount). */
const PAYOUT_ACCOUNT = {
  bankCode: '20',
  payoutAccountLast4: '1234',
  holderVerified: true,
  holdUntil: null,
  agencySyncPending: false,
  version: 1,
};

const sellerRoutes = (profile = LIVE_SELLER, payout = PAYOUT_ACCOUNT) => ({
  '/v1/partner/seller-profile': profile,
  '/v1/partner/payout-account': payout,
});

const sellerChangeState = (over = {}) => ({
  requestId: '0190f3a1-7c2e-7a00-8000-000000000901',
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  ...over,
});

/** F-07-9-partner-result: 가장 최근 요청의 결과(openapi SellerChangeOutcome, d5 §6.1 '변경 요청 반려') */
const rejectedDecision = {
  requestId: '0190f3a1-7c2e-7a00-8000-000000000900',
  status: 'REJECTED',
  // 일곱 항목 모두: 360에서 가장 긴 항목 줄
  fields: ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'],
  requestedAt: '2026-10-14T01:00:00.000Z',
  decidedAt: '2026-10-16T05:20:00.000Z',
  reasonCategory: 'REGISTRY_MISMATCH',
};

/** 변경 요청 POST만 따로 받는다(나중에 건 route가 먼저 걸린다). 보낸 요청을 돌려주는 함수를 준다 */
async function stubSellerChange(page, fulfill) {
  let seen = null;
  await page.route(`${PARTNER_API}/v1/partner/seller-profile/change-requests`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(req) });
    seen = { method: req.method(), headers: req.headers(), body: req.postDataJSON() };
    return fulfill(route, req);
  });
  return () => seen;
}

const problem = (req, status, type, title) => ({
  status,
  headers: { ...cors(req), 'content-type': 'application/problem+json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify({ type, title, status }),
});

const liveRoutes = (events) => ({
  [`/v1/partner/productions/${LIVE_PRODUCTION}`]: liveDetail(events),
  '/v1/partner/seller-profile': LIVE_SELLER,
});

// F-07-12 SCR-062 라이브 홈(TR-13): 공연 목록·할 일 카드를 partner-api 대역으로 열어 360/768 배치를 본다.
const HOME_PAGE = {
  items: [
    {
      productionId: LIVE_PRODUCTION,
      title: 'LUMEN 라이브 공연',
      eventCount: 1,
      saleReview: 'APPROVED',
      hasApprovalHistory: true,
      rejectionReason: null,
      suspensionReasonCode: null,
      firstOpenAt: '2026-10-14T11:00:00.000Z',
      saleStatus: 'ON_SALE',
      pgPrimary: null,
      payoutHoldReason: null,
    },
    {
      productionId: '0190f3a1-7c2e-7a00-8000-000000000403',
      title: '가을 뮤지컬 — 이름이 길어도 휴대폰 카드에서 잘리지 않는지 보는 값',
      eventCount: 12,
      saleReview: 'REJECTED',
      hasApprovalHistory: false,
      rejectionReason: '통신판매업 신고번호 누락',
      suspensionReasonCode: null,
      firstOpenAt: '2026-11-02T11:00:00.000Z',
      saleStatus: null,
      pgPrimary: null,
      payoutHoldReason: null,
    },
  ],
  nextCursor: null,
};

const HOME_TODO = {
  asOf: '2026-12-02T00:00:00.000Z',
  rejectedSaleReviewCount: 1,
  settlementDisputeDueCount: 0,
  settlementDisputeEarliestDueAt: null,
  openGateFlagCount: null,
  pendingStaffInvitationCount: 3,
};

const homeRoutes = (page = HOME_PAGE, todo = HOME_TODO) => ({
  '/v1/partner/productions': page,
  '/v1/partner/todo-summary': todo,
});

const POLICY = {
  version: 3,
  pending: false,
  rules: [
    { version: 1, name: '팬클럽 선예매', rounds: 'ALL', rule: { if: { fact: 'buyer.lists', has: 'fanclub' }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } },
    { version: 1, name: 'R등급 판매 중지', rounds: 'ALL', rule: { if: { fact: 'grade', eq: 'R' }, then: { deny: 'GRADE_NOT_ON_SALE' } } },
    { version: 1, name: '7~9일 전 취소 공제율', rounds: 'ALL', refundFee: [{ daysLeft: { gte: 7, lte: 9 }, rate: 10 }] },
  ],
};

const ORDERS = {
  totals: { orderCount: 3, quantity: 5, deliveryOrderCount: 2, pickupOrderCount: 1, cancelReturnCount: 1 },
  daily: [],
  items: [
    { productId: 'prd-lightstick', productName: 'LUMEN 공식 응원봉', orderCount: 2, quantity: 3, deliveryQuantity: 2, pickupQuantity: 1, cancelCount: 1, returnCount: 0 },
    { productId: 'prd-tshirt', productName: 'LUMEN 투어 티셔츠 (블랙) — 아주 긴 상품 이름이 카드에서 잘리지 않는지 보는 값', orderCount: 1, quantity: 2, deliveryQuantity: 0, pickupQuantity: 2, cancelCount: 0, returnCount: 1 },
  ],
  nextCursor: null,
};

const cors = (req) => ({
  'access-control-allow-origin': req.headers().origin ?? PARTNER_ORIGIN,
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? 'content-type,if-match,x-requested-with',
  vary: 'Origin',
});

/** partner-api 대역. 시험이 정한 경로만 답하고 나머지는 503으로 닫는다. */
async function stubPartnerApi(page, routes = {}) {
  await page.route(`${PARTNER_API}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(req) });
    const path = new URL(req.url()).pathname;
    const hit = routes[path];
    if (hit === undefined) {
      return route.fulfill({
        status: 503,
        headers: { ...cors(req), 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
        body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }),
      });
    }
    return route.fulfill({
      status: 200,
      headers: { ...cors(req), 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify(typeof hit === 'function' ? hit(req) : hit),
    });
  });
}

const policyRoutes = {
  [`/v1/partner/productions/${POLICY_PRODUCTION}/sale-policy`]: POLICY,
  [`/v1/partner/productions/${POLICY_PRODUCTION}/sale-eligibility-lists`]: { items: [] },
  '/v1/partner/productions': { items: [] },
};

const orderRoutes = (stats) => ({ '/v1/partner/merch-order-stats': stats });

const PARTNER = [
  '/events',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401',
  '/events/new',
  '/events/evt-lumen-2026',
  '/events/evt-lumen-2026/edit',
  '/events/evt-lumen-2026/sale-review',
  '/events/evt-lumen-2026/seatmap',
  '/events/evt-lumen-2026/policy',
  '/events/evt-lumen-2026/live',
  '/events/evt-lumen-2026/staff',
  '/events/evt-lumen-2026/settlement',
  '/events/evt-lumen-2026/cancellation',
  '/products',
  '/products/new',
  '/products/orders',
  '/products/prd-lightstick',
  '/settings/account',
  '/settings/seller',
  '/settings/payout',
  '/settings/team',
  '/settings/webhooks',
];

const SIZES = [
  { token: ' 320: ', name: '휴대폰 360', width: 360, height: 640 },
  { token: ' 640: ', name: '태블릿 768', width: 768, height: 1024 },
];

const overflow = (page) =>
  page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

for (const size of SIZES) {
  test.describe(`FE-T31 파트너 전 화면${size.token}${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const path of PARTNER) {
      test(`${path} 문서 가로 스크롤 0`, async ({ page }) => {
        // SCR-062 라이브 홈은 대역을 열어 성공 화면(카드/표)의 배치까지 본다(F-07-12 FE-T31).
        if (path === '/events') await stubPartnerApi(page, homeRoutes());
        await openReflowPage(page, { app: 'partner', path });
        await expect(page.locator('h1').first()).toBeVisible();
        const m = await overflow(page);
        expect(m.scrollWidth, `${path} 가로 스크롤 ${m.scrollWidth} > ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth + 1);
        if (path === '/events') {
          // d5 §3.9·AC-05: 휴대폰은 카드, 태블릿·데스크톱은 표다. 둘을 함께 그려 가로 스크롤로 덮지 않는다.
          const cards = page.getByRole('list', { name: '공연 목록 2건' });
          const table = page.getByRole('region', { name: '공연 목록 표' });
          if (size.width < 768) {
            await expect(cards).toBeVisible();
            await expect(cards.getByText('LUMEN 라이브 공연')).toBeVisible();
            await expect(cards.getByText(/이름이 길어도 휴대폰 카드에서 잘리지 않는지/)).toBeVisible();
            await expect(table).toBeHidden();
          } else {
            await expect(table).toBeVisible();
            await expect(table.getByText('LUMEN 라이브 공연')).toBeVisible();
            await expect(cards).toBeHidden();
          }
        }
      });
    }
  });
}

test.describe('FE-T31 파트너 320: 휴대폰에서 큰 화면 전용 일은 안내 카드로 바뀐다', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('SCR-024 판매 정책: 실제 LiveSalePolicy의 규칙 카드·안내 카드가 보이고 편집·저장·시뮬레이션은 숨는다', async ({ page }) => {
    await stubPartnerApi(page, policyRoutes);
    await openReflowPage(page, { app: 'partner', path: `/events/${POLICY_PRODUCTION}/policy` });

    // UUID 분기(실제 API)를 열었는지: 목업 RulesCards가 아니라 LiveSalePolicy의 h2와 카드가 보인다.
    await expect(page.getByRole('heading', { name: '등록 규칙' })).toBeVisible();
    await expect(page.getByText('규칙 편집과 시뮬레이션은 태블릿이나 데스크톱에서 합니다')).toBeVisible();
    const cards = page.getByRole('list', { name: '등록 규칙 목록' });
    await expect(cards).toBeVisible();
    await expect(cards.getByText('팬클럽 선예매')).toBeVisible();
    await expect(cards.getByText('1인 2매')).toBeVisible();
    await expect(cards.getByText('초안').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '새 규칙' })).toBeHidden();
    await expect(page.getByRole('button', { name: '판매 정책 저장' })).toBeHidden();
    await expect(page.getByRole('heading', { name: '시뮬레이션' })).toBeHidden();
  });

  test('SCR-023 상품 만들기: 실제 LiveProductForm에서 안내 카드·목록 링크만 보이고 폼은 숨는다', async ({ page }) => {
    await stubPartnerApi(page, { '/v1/partner/productions': { items: [] } });
    await openReflowPage(page, { app: 'partner', path: '/products/new' });
    await expect(page.getByText('상품 만들기·게시는 태블릿이나 데스크톱에서 합니다')).toBeVisible();
    await expect(page.getByRole('link', { name: '상품 목록 보기' })).toBeVisible();
    await expect(page.locator('form').first()).toBeHidden();
  });

  test('SCR-023 굿즈 주문 현황: 실제 API 카드가 상품 이름과 여섯 값을 보이고 표는 숨는다', async ({ page }) => {
    await stubPartnerApi(page, orderRoutes(ORDERS));
    await openReflowPage(page, { app: 'partner', path: '/products/orders' });
    const cards = page.getByRole('list', { name: /상품별 주문/ });
    await expect(cards).toBeVisible();
    await expect(cards.getByText('LUMEN 공식 응원봉')).toBeVisible();
    await expect(cards.getByText(/주문 2건/)).toBeVisible();
    await expect(cards.getByText(/수량 3개/)).toBeVisible();
    await expect(cards.getByText(/택배 2/)).toBeVisible();
    await expect(cards.getByText(/현장 수령 1/)).toBeVisible();
    await expect(cards.getByText(/취소 1/)).toBeVisible();
    await expect(cards.getByText(/반품 0/)).toBeVisible();
    await expect(page.locator('.table-wrap').first()).toBeHidden();
  });

  test('SCR-023 굿즈 주문 현황: 주문 0건이면 빈 안내가 보이고 카드 목록은 없다', async ({ page }) => {
    await stubPartnerApi(page, orderRoutes({ totals: { orderCount: 0, quantity: 0, deliveryOrderCount: 0, pickupOrderCount: 0, cancelReturnCount: 0 }, daily: [], items: [], nextCursor: null }));
    await openReflowPage(page, { app: 'partner', path: '/products/orders' });
    await expect(page.getByText('아직 주문이 없습니다')).toBeVisible();
    await expect(page.getByRole('list', { name: /상품별 주문/ })).toHaveCount(0);
  });

  test('SCR-023 굿즈 주문 현황: 상품이 셋이면 카드도 셋이고 긴 이름이 보인다', async ({ page }) => {
    const stats = {
      totals: { orderCount: 6, quantity: 8, deliveryOrderCount: 4, pickupOrderCount: 2, cancelReturnCount: 0 },
      daily: [],
      items: [
        ORDERS.items[0],
        ORDERS.items[1],
        { productId: 'prd-hoodie', productName: 'LUMEN 후드', orderCount: 3, quantity: 3, deliveryQuantity: 2, pickupQuantity: 1, cancelCount: 0, returnCount: 0 },
      ],
      nextCursor: null,
    };
    await stubPartnerApi(page, orderRoutes(stats));
    await openReflowPage(page, { app: 'partner', path: '/products/orders' });
    const cards = page.getByRole('list', { name: /상품별 주문/ });
    await expect(cards.getByRole('listitem')).toHaveCount(3);
    await expect(cards.getByText(/아주 긴 상품 이름이 카드에서 잘리지 않는지/)).toBeVisible();
  });

  test('SCR-020 판매자 정보: 실제 API 고지·정산 주체가 보이고 변경 요청은 숨는다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await expect(page.getByRole('heading', { name: '판매자 정보' })).toBeVisible();
    await expect(page.getByText('(주)피켓공연').first()).toBeVisible();
    await expect(page.getByText(/PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다/)).toBeVisible();
    await expect(page.getByText('중개자 지위와 정산')).toBeVisible();
    await expect(page.getByText('중개수수료율', { exact: true })).toBeVisible();
    await expect(page.getByText('정산 계좌: 우리은행 ****1234 · 예금주 확인 완료')).toBeVisible();
    await expect(page.getByRole('button', { name: '변경 요청' })).toBeHidden();
    await expect(page.getByText('판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다')).toBeVisible();
    const m = await overflow(page);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
  });

  test('SCR-020 판매자 정보: 검토 중 요청은 요청일·바꿀 항목·POL-039를 보이고 변경 요청은 숨는다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes({ ...LIVE_SELLER, pendingChange: sellerChangeState({ fields: ['legalName', 'representative'] }) }));
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await expect(page.getByText('검토 중 · 10/15 요청').first()).toBeVisible();
    await expect(page.getByText(/바꿀 항목: 상호 · 대표자/)).toBeVisible();
    await expect(page.getByText(/POL-039/)).toBeVisible();
    await expect(page.getByRole('button', { name: '변경 요청' })).toBeHidden();
  });

  test('J-T45 ⑦ SCR-020 판매자 정보: 360에서 반려 배너의 시각·항목·범주의 글이 보이고 가로로 넘치지 않는다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes({ ...LIVE_SELLER, lastDecision: rejectedDecision }));
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    const banner = page.getByRole('status').filter({ hasText: '변경 요청이 반려되었습니다 · 10/16(금) 14:20 KST' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('바꾸려던 항목: 상호 · 대표자 · 주소 · 전화 · 전자우편 · 사업자등록번호 · 통신판매업 신고번호');
    await expect(banner).toContainText('바꿀 값이 사업자등록이나 통신판매업 신고 내용과 다릅니다. 등록된 내용을 확인해 다시 요청해 주세요');
    await expect(page.getByText('반려 · 10/16 결정')).toBeVisible();
    // 이 폭에는 [변경 요청]이 없으므로 다시 요청 안내도 큰 화면을 가리키는 글만 보인다(d5 §6.1)
    await expect(banner.getByText('내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다.')).toBeVisible();
    await expect(banner.getByText('내용을 고쳐 다시 요청할 수 있습니다.')).toBeHidden();
    await expect(page.getByRole('button', { name: '변경 요청' })).toBeHidden();
    const m = await overflow(page);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
  });

  test('SCR-020 판매자 정보: 360에서는 정보 카드와 정산 주체 카드가 1열로 쌓인다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    const info = page.locator('section[aria-labelledby="h-seller"]');
    const disclosure = page.locator('section[aria-labelledby="h-disclosure"]');
    const a = await info.boundingBox();
    const b = await disclosure.boundingBox();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1);
    expect(b.y).toBeGreaterThan(a.y + a.height - 1);
  });
});

test.describe('FE-T31 파트너 640: 태블릿 768 경계', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('SCR-020 판매자 정보: 768에서는 변경 요청이 보이고 안내 카드는 숨는다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await expect(page.getByRole('button', { name: '변경 요청' })).toBeVisible();
    await expect(page.getByText('판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다')).toBeHidden();
    const m = await overflow(page);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
  });

  test('SCR-020 판매자 정보: 768에서는 정보 카드와 정산 주체 카드가 2열이다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    const info = await page.locator('section[aria-labelledby="h-seller"]').boundingBox();
    const disclosure = await page.locator('section[aria-labelledby="h-disclosure"]').boundingBox();
    expect(info).not.toBeNull();
    expect(disclosure).not.toBeNull();
    expect(Math.abs(info.y - disclosure.y)).toBeLessThanOrEqual(2);
    expect(disclosure.x).toBeGreaterThan(info.x + info.width - 1);
  });

  test('SCR-020 판매자 정보: 관리자가 바꿀 항목·새 값·근거 서류를 보내면 202를 받고 검토 중으로 바뀐다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    const seen = await stubSellerChange(page, (route, req) =>
      route.fulfill({ status: 202, headers: { ...cors(req), 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(sellerChangeState()) }),
    );
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await page.getByRole('button', { name: '변경 요청' }).click();
    await expect(page.getByRole('dialog', { name: '판매자 정보 변경 요청' })).toBeVisible();
    await page.getByRole('checkbox', { name: '대표자' }).check();
    await page.getByLabel('대표자 새 값 (필수)').fill('새 대표자');
    await page.getByLabel('근거 서류 참조').fill('등기부 123');
    await page.getByRole('button', { name: '변경을 요청합니다' }).click();

    await expect(page.getByText(/변경 요청을 접수했습니다/)).toBeVisible();
    await expect(page.getByText('검토 중 · 10/15 요청').first()).toBeVisible();
    const req = seen();
    expect(req).not.toBeNull();
    expect(req.method).toBe('POST');
    expect(req.headers['idempotency-key']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(req.body).toEqual({ changes: [{ field: 'representative', newValue: '새 대표자' }], evidenceRef: '등기부 123' });
  });

  test('J-T45 ⑦ SCR-020 판매자 정보: 768에서 반려 뒤 다시 요청하면 반려가 사라지고 검토 중이 보인다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes({ ...LIVE_SELLER, lastDecision: rejectedDecision }));
    await stubSellerChange(page, (route, req) =>
      route.fulfill({ status: 202, headers: { ...cors(req), 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(sellerChangeState()) }),
    );
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await expect(page.getByText('반려 · 10/16 결정')).toBeVisible();
    await expect(page.getByText('내용을 고쳐 다시 요청할 수 있습니다.')).toBeVisible();
    await expect(page.getByText('내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다.')).toBeHidden();
    const request = page.getByRole('button', { name: '변경 요청' });
    await expect(request).toHaveCount(1);
    await request.click();
    await page.getByRole('checkbox', { name: '대표자' }).check();
    await page.getByLabel('대표자 새 값 (필수)').fill('새 대표자');
    await page.getByRole('button', { name: '변경을 요청합니다' }).click();
    await expect(page.getByText('검토 중 · 10/15 요청').first()).toBeVisible();
    await expect(page.getByText(/반려/)).toHaveCount(0);
  });

  test('SCR-020 판매자 정보: 409 검토 중·422 형식 오류는 각자의 안내 글을 보이고 모달을 닫는다', async ({ page }) => {
    await stubPartnerApi(page, sellerRoutes());
    await stubSellerChange(page, (route, req) => route.fulfill(problem(req, 409, 'seller-change-pending', '이미 검토 중인 변경 요청이 있습니다')));
    await openReflowPage(page, { app: 'partner', path: '/settings/seller' });
    await page.getByRole('button', { name: '변경 요청' }).click();
    await page.getByRole('checkbox', { name: '대표자' }).check();
    await page.getByLabel('대표자 새 값 (필수)').fill('새 대표자');
    await page.getByRole('button', { name: '변경을 요청합니다' }).click();
    await expect(page.getByText('이미 검토 중인 변경 요청이 있습니다. 확인이 끝난 뒤 다시 요청해 주세요')).toBeVisible();
    await expect(page.getByRole('dialog', { name: '판매자 정보 변경 요청' })).toBeHidden();

    await page.unroute(`${PARTNER_API}/v1/partner/seller-profile/change-requests`);
    await stubSellerChange(page, (route, req) => route.fulfill(problem(req, 422, 'seller-change-invalid', '판매자 정보 변경 요청을 확인해 주세요')));
    await page.getByRole('button', { name: '변경 요청' }).click();
    await page.getByRole('checkbox', { name: '대표자' }).check();
    await page.getByLabel('대표자 새 값 (필수)').fill('새 대표자');
    await page.getByRole('button', { name: '변경을 요청합니다' }).click();
    await expect(page.getByText('바꿀 항목과 새 값의 형식을 확인해 주세요')).toBeVisible();
    await expect(page.getByRole('dialog', { name: '판매자 정보 변경 요청' })).toBeVisible();
  });

  test('SCR-024 판매 정책: 768에서는 편집·저장·시뮬레이션이 보인다', async ({ page }) => {
    await stubPartnerApi(page, policyRoutes);
    await openReflowPage(page, { app: 'partner', path: `/events/${POLICY_PRODUCTION}/policy` });
    await expect(page.getByRole('button', { name: '새 규칙' })).toBeVisible();
    await expect(page.getByRole('button', { name: '판매 정책 저장' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '시뮬레이션' })).toBeVisible();
    await expect(page.getByText('규칙 편집과 시뮬레이션은 태블릿이나 데스크톱에서 합니다')).toBeHidden();
  });
});

// F-07-12(HOT-260, TR-13): SCR-063 라이브 개요의 성공·0건·오류 상태를 partner-api 대역으로 연다.
// 브라우저 실행은 웨이브 끝으로 미루더라도 경로·대역·상태를 목록에 남긴다. 이 블록은 UTF-8로 저장한다.
for (const size of SIZES) {
  test.describe(`FE-T31 파트너 라이브 개요${size.token}${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('라이브 개요 성공: 회차 표/카드가 보이고 가로 스크롤이 없다', async ({ page }) => {
      await stubPartnerApi(page, liveRoutes([LIVE_EVENT]));
      await openReflowPage(page, { app: 'partner', path: `/events/${LIVE_PRODUCTION}` });
      await expect(page.getByRole('heading', { name: 'LUMEN 라이브 공연' })).toBeVisible();
      await expect(page.getByText('10/25(일) 18:00 KST')).toBeVisible();

      // d5 §3.9: 진행 단계 일곱은 휴대폰에서 세로, 태블릿에서 7칸 한 줄이다. 넘칠 때는 공용 .stepper가 줄을 바꾼다.
      const nav = page.getByRole('navigation', { name: '공연 진행 단계' });
      await expect(nav).toBeVisible();
      const steps = nav.locator('.step');
      await expect(steps).toHaveCount(7);
      const boxes = await steps.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), h: Math.round(r.height) };
        }),
      );
      if (size.width < 768) {
        expect(new Set(boxes.map((b) => b.x)).size, '휴대폰은 단계를 한 열로 쌓는다').toBe(1);
        for (let i = 1; i < boxes.length; i += 1) expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].h - 1);
      } else {
        expect(new Set(boxes.map((b) => b.y)).size, '태블릿은 단계를 한 줄 7칸으로 둔다').toBe(1);
        for (let i = 1; i < boxes.length; i += 1) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
      }
      const navSize = await nav.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(navSize.scrollWidth).toBeLessThanOrEqual(navSize.clientWidth + 1);

      const m = await overflow(page);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
    });

    test('라이브 개요 0건: 빈 회차 안내가 보인다', async ({ page }) => {
      await stubPartnerApi(page, liveRoutes([]));
      await openReflowPage(page, { app: 'partner', path: `/events/${LIVE_PRODUCTION}` });
      await expect(page.getByText('등록된 회차가 없습니다')).toBeVisible();
      const m = await overflow(page);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
    });

    test('라이브 개요 오류: 오류 카드와 다시 시도가 보인다', async ({ page }) => {
      await stubPartnerApi(page, {});
      await openReflowPage(page, { app: 'partner', path: `/events/${LIVE_PRODUCTION}` });
      await expect(page.getByText('공연 개요를 불러오지 못했습니다')).toBeVisible();
      await expect(page.getByText('다시 시도')).toBeVisible();
      const m = await overflow(page);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
    });
  });
}
