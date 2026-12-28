// 부모가 상태로 여는 확인 창(Modal)은 Esc나 바깥 누름으로 닫은 뒤에도 다시 열린다(SA-06, 계획 FEAT-partner-wizard-input-2026-12-22 §6).
// 창이 혼자 닫히고 부모가 그것을 모르면, 버튼을 다시 눌러도 열리지 않았다. 같은 고침을 받은 다섯 창을 실제 화면에서 눌러 본다.
// 판매 승인 화면의 두 창은 _pages/event-wizard/ui/sale-review-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, ok, textOf } from '../lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../lib/render.test.console.mjs';

const [A, B, C] = [1, 2, 3].map((n) => `0190f3a1-7c2e-7a00-8000-00000000d00${n}`);
const ROUND = 'perf-lumen-1025'; // 목업 공연의 회차 ID
const PRODUCTS = { pathname: '/products', module: '_pages/product-builder/index.ts', pick: (m) => m.ProductsPage };
const RETURNING = {
  itemId: A, orderId: B, version: 1, status: 'RETURN_REQUESTED', fulfillment: 'DELIVERY', productId: C, productName: '응원봉', ticketLinked: false, optionSummary: null, quantity: 1, orderedAt: '2026-12-01T00:00:00Z', escrow: false,
  recipient: { nameMasked: '한*늘', phoneMasked: '010-****-0000' }, trackingCarrier: 'CJ', trackingNo: '123456789012', deliveredAt: '2026-12-05T00:00:00Z', pickedUpAt: null, returnReason: 'CHANGE_OF_MIND', returnTrackingNo: null, returnReceivedAt: null, returnRejectable: true, returnRefund: null,
};
const STATEMENT = {
  statementId: A, kind: 'PRODUCT', pg: 'TOSS', pgStore: 'STANDARD', periodStart: '2026-12-07', periodEnd: '2026-12-13', grossAmount: 100_000, refundAmount: 0, commissionAmount: 5_000, commissionVat: 500, offsetAmount: 0, payoutAmount: 94_500, revision: 1,
  status: 'NOTIFIED', disputeDueAt: '2099-12-30T00:00:00Z', payoutDate: '2099-12-31', kycNotice: false,
};
const HOOK = { endpointId: A, url: 'https://hooks.haeoreum.example/peaket', eventTypes: ['order.confirmed'], status: 'ACTIVE', disabledReason: null, secretIssuedAt: '2026-12-01T00:00:00Z', previousSecretValidUntil: null, version: 3 };

const WINDOWS = [
  { n: '①', name: '상품 정산서 이의 제기', button: '이의 제기', at: { ...PRODUCTS, search: '?tab=settle' }, routes: { 'GET /v1/partner/product-settlements': ok({ items: [STATEMENT], nextCursor: null, awaitingSettlementAmount: 0 }) } },
  { n: '②', name: '배송 명단 내려받기', button: '배송 명단 내려받기', at: { ...PRODUCTS, search: '?tab=ship' }, routes: { 'GET /v1/partner/merch-order-items': ok({ items: [], nextCursor: null }) } },
  { n: '③', name: '반품 거절', button: '거절', at: { ...PRODUCTS, search: '?tab=ship' }, routes: { 'GET /v1/partner/merch-order-items': ok({ items: [RETURNING], nextCursor: null }) } },
  {
    n: '④',
    name: '예매자 명단 내려받기',
    button: '명단 내려받기',
    tab: '예매자 명단',
    at: { pathname: '/events/evt-lumen-2026/settlement', params: { id: 'evt-lumen-2026' }, module: '_pages/settlement/ui/SettlementPage.tsx' },
    routes: { [`GET /v1/partner/events/${ROUND}/settlements`]: ok([]), [`GET /v1/partner/events/${ROUND}/attendees`]: ok({ items: [], nextCursor: null, bookingCount: 0, ticketCount: 0, asOf: '2026-12-22T00:00:00Z' }) },
  },
  {
    n: '⑤',
    name: '서명 비밀을 새로 만듭니다',
    button: '서명 비밀 재발급',
    at: { pathname: '/settings/webhooks', module: '_pages/webhooks/ui/WebhooksPage.tsx' },
    routes: { 'GET /v1/partner/webhooks': ok({ items: [HOOK] }), [`GET /v1/partner/webhooks/${A}/deliveries`]: ok({ items: [], nextCursor: null }) },
  },
];
const dialogs = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true');

for (const w of WINDOWS) {
  test(`SA-06 16-${w.n} '${w.name}' 창은 Esc와 바깥 누름으로 닫은 뒤에도 다시 열린다`, async (t) => {
    const s = await openConsole(t, { ...w.at, server: consoleServer(w.routes) });
    if (w.tab) await s.click(s.all((n) => n.getAttribute('role') === 'tab' && nameOf(n).startsWith(w.tab))[0]);
    const opener = () => s.buttons(w.button).find((b) => !b.closest('[aria-modal]'));
    await s.until(() => opener() && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, `[${w.button}] 버튼과 내 세션`);
    await s.settle();
    for (const [how, close] of [['Esc', () => s.key('Escape')], ['바깥 누름', () => s.click(dialogs(s)[0].parent)], ['다시 Esc', () => s.key('Escape')]]) {
      await s.click(opener());
      assert.equal(dialogs(s).length, 1, `${how}(으)로 닫기 전에 창이 열리지 않았다`);
      assert.ok(textOf(dialogs(s)[0]).includes(w.name), textOf(dialogs(s)[0]));
      await close();
      assert.equal(dialogs(s).length, 0, `${how}(으)로 닫히지 않는다`);
    }
    await s.click(opener());
    assert.equal(dialogs(s).length, 1, '닫은 뒤 다시 열리지 않는다');
    assert.deepEqual(s.server.writes(), []);
  });
}
