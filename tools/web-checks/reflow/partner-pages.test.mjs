// F-07-9 LCH-130 파트너 콘솔 전 화면이 reflow(FE-T31) 목록에 있는지 본다. 화면이 늘었는데 목록에
// 빠지면 '전 화면' 약속이 조용히 깨지므로 경로를 고정한다. 브라우저 실행은 partner-mobile.spec.mjs가 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIVE_PRODUCT, LIVE_PRODUCTION, partnerRoutes, PARTNER_SHOWS } from './partner-api.mjs';
import { REFLOW_PAGES } from './rules.mjs';

const PARTNER = [
  '/events',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401',
  '/events/new',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/edit',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/sale-review',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/seatmap',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/policy',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/reserved-seats',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/live',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/staff',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/settlement',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/cancellation',
  '/products',
  '/products?tab=ship',
  '/products?tab=settle',
  '/products/new',
  '/products/orders',
  '/products/0190f3a1-7c2e-7a00-8000-000000000a01',
  '/settings/account',
  '/settings/seller',
  '/settings/payout',
  '/settings/team',
  '/settings/webhooks',
];

test('FE-T31 파트너 콘솔 전 화면 21개와 상품의 배송·정산 탭이 reflow 목록에 있다', () => {
  const paths = REFLOW_PAGES.filter((p) => p.app === 'partner').map((p) => p.path);
  assert.deepEqual([...paths].sort(), [...PARTNER].sort());
});

test('FE-T31 파트너 목록은 ko이고 ?state= 미리보기를 쓰지 않는다', () => {
  for (const p of REFLOW_PAGES.filter((x) => x.app === 'partner')) {
    assert.equal(p.locale, 'ko', p.path);
    assert.doesNotMatch(p.path, /[?&]state=/, p.path);
  }
});

test('FE-T31 파트너 스물한 화면과 두 탭은 시안 ID가 아니라 실제 ID로 열고, 화면마다 떴는지 볼 글이 있다(ET-19, MS-19)', () => {
  const paths = REFLOW_PAGES.filter((p) => p.app === 'partner').map((p) => p.path);
  for (const path of paths) assert.doesNotMatch(path, /\/(evt|prd)-/, path);
  assert.deepEqual(Object.keys(PARTNER_SHOWS).toSorted(), paths.toSorted());
  for (const [path, shows] of Object.entries(PARTNER_SHOWS)) {
    const text = shows instanceof RegExp ? shows.source : shows;
    assert.ok(text.trim().length > 1, `${path}의 볼 글이 비었다`);
    // 실패·읽는 중에도 있는 글이면 떴는지 알 수 없다
    assert.doesNotMatch(text, /불러오|못했|다시|undefined/, path);
  }
  assert.equal(partnerRoutes[`/v1/partner/productions/${LIVE_PRODUCTION}`].productionId, LIVE_PRODUCTION);
  assert.equal(partnerRoutes[`/v1/partner/products/${LIVE_PRODUCT}`].productId, LIVE_PRODUCT);
  assert.ok(partnerRoutes['/v1/partner/webhooks'].items.length >= 2, '웹훅이 하나면 주소를 고르는 칸이 없어 그 칸이 화면을 미는 것을 보지 못한다');
});

/* ---------- 대역의 답과 계약(MS-19, RV-28) ---------- */

/** 계약 경로 틀 → packages/contracts의 응답 스키마 이름 */
const SCHEMAS = {
  '/v1/partner/auth/sessions/me': 'GetMyPartnerAuthSessionResponse',
  '/v1/partner/notification-unread-count': 'GetPartnerNotificationUnreadCountResponse',
  '/v1/partner/seller-profile': 'GetPartnerSellerProfileResponse',
  '/v1/partner/productions': 'ListPartnerProductionsResponse',
  '/v1/partner/productions/{id}': 'GetPartnerProductionResponse',
  '/v1/partner/productions/{id}/sale-review': 'GetPartnerProductionSaleReviewResponse',
  '/v1/partner/productions/{id}/seatmap': 'GetPartnerProductionSeatmapResponse',
  '/v1/partner/productions/{id}/sale-policy': 'GetPartnerSalePolicyResponse',
  '/v1/partner/productions/{id}/sale-eligibility-lists': 'ListPartnerSaleEligibilityListsResponse',
  '/v1/partner/events/{id}/reserved-seats': 'GetPartnerEventReservedSeatsResponse',
  '/v1/partner/events/{id}/extra-opens': 'ListPartnerEventExtraOpensResponse',
  '/v1/partner/events/{id}/daily-sales': 'GetPartnerEventDailySalesResponse',
  '/v1/partner/events/{id}/live-snapshot': 'GetPartnerEventLiveSnapshotResponse',
  '/v1/partner/events/{id}/staff': 'ListPartnerEventStaffResponse',
  '/v1/partner/events/{id}/gate-status': 'GetPartnerEventGateStatusResponse',
  '/v1/partner/events/{id}/flags': 'ListPartnerEventFlagsResponse',
  '/v1/partner/events/{id}/box-office': 'GetPartnerEventBoxOfficeResponse',
  '/v1/partner/events/{id}/settlements': 'GetPartnerEventSettlementsResponse',
  '/v1/partner/events/{id}/settlement-compensation': 'GetPartnerEventCompensationSummaryResponse',
  '/v1/partner/events/{id}/cancellation': 'GetPartnerEventCancellationResponse',
  '/v1/partner/drafts': 'ListPartnerDraftsResponse',
  '/v1/partner/todo-summary': 'GetPartnerTodoSummaryResponse',
  '/v1/partner/products': 'ListPartnerProductsResponse',
  '/v1/partner/products/{id}': 'GetPartnerProductResponse',
  '/v1/partner/merch-order-stats': 'ListPartnerMerchOrderStatsResponse',
  '/v1/partner/merch-order-items': 'ListPartnerMerchOrderItemsResponse',
  '/v1/partner/product-settlements': 'ListPartnerProductSettlementsResponse',
  '/v1/partner/auth/security-settings': 'GetPartnerAuthSecuritySettingsResponse',
  '/v1/partner/auth/sessions': 'GetPartnerAuthSessionsResponse',
  '/v1/partner/auth/passkeys': 'GetPartnerAuthPasskeysResponse',
  '/v1/partner/payout-account': 'GetPartnerPayoutAccountResponse',
  '/v1/partner/team-accounts': 'ListPartnerTeamAccountsResponse',
  '/v1/partner/webhooks': 'ListPartnerWebhooksResponse',
  '/v1/partner/webhooks/{id}/deliveries': 'ListPartnerWebhookDeliveriesResponse',
};
const templateOf = (path) => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '{id}');

test('MS-19 대역의 답은 모두 계약 스키마로 읽히고, 계약에 없는 칸이 없다', async () => {
  const contracts = await import('../../../packages/contracts/src/gen/openapi/partner.ts');
  assert.deepEqual(Object.keys(partnerRoutes).map(templateOf).toSorted(), Object.keys(SCHEMAS).toSorted());
  for (const [path, answer] of Object.entries(partnerRoutes)) {
    const schema = contracts[SCHEMAS[templateOf(path)]];
    assert.ok(schema, `${path}의 스키마가 없다`);
    const body = typeof answer === 'function' ? answer() : answer;
    const read = schema.safeParse(body);
    assert.ok(read.success, `${path}: ${read.success ? '' : read.error.message}`);
    // 스키마는 모르는 칸을 버린다. 버린 것이 있으면 대역이 계약에 없는 칸을 지어냈다
    assert.deepEqual(read.data, body, path);
  }
});
