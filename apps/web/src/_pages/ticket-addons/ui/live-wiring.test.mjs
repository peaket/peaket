// SCR-013 ③ / SCR-015 티켓 연동 부가 상품: 실제 화면이 계약 경로로 읽고 주문·결제하며, ?state= 목업 보드가 남았는지 소스로 확인한다.
// 정본: openapi getTicket·listShopProducts·listTicketAddons·createTicketAddon·createShopOrderPayment, docs/design/d5 §5.15.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./TicketAddonsPage.tsx');
const live = read('./TicketAddonsLive.tsx');
const preview = read('./TicketAddonsPreview.tsx');
const api = read('../api/client.ts');
const queries = read('../api/addon-queries.ts');
const model = read('../model/live.ts');

test('SCR-013 ③ ① 실제 화면은 티켓 ID로 티켓·이 회차 상품·이미 산 이용권을 읽고 목업 상수를 쓰지 않는다', () => {
  assert.match(page, /<TicketAddonsLiveLoader ticketId=\{ticketId\}/);
  assert.match(api, /OPERATIONS\.getTicket/);
  assert.match(api, /OPERATIONS\.listShopProducts/);
  assert.match(api, /linkedEventId/);
  assert.match(api, /toProductView/);
  assert.match(api, /addonProductOf/);
  assert.match(api, /OPERATIONS\.listTicketAddons/);
  assert.match(api, /params: \{ ticketId \}/);
  assert.match(live, /useQuery\(addonsQuery\(ticketId\)\)/);
  assert.match(queries, /loadAddonTicket\(ticketId\)/);
  assert.match(queries, /loadAddonProducts\(ticket\.eventId\)/);
  assert.match(queries, /loadPurchasedAddons\(ticketId\)/);
  for (const [name, source] of [
    ['TicketAddonsPage', page],
    ['TicketAddonsLive', live],
    ['api/client', api],
    ['api/addon-queries', queries],
    ['model/live', model],
  ]) {
    assert.doesNotMatch(
      source,
      /\bTICKETS\b|\bPRODUCTS\b|\blistAddonsForPerformance\b|\bCART_GROUPS\b|from '@\/entities\/ticket'|\bgetTicket\(/,
      `${name}에 목업 상수가 남았다`,
    );
  }
  // 수령 방식·수령 시간대·동의는 계약 값(고정 안내)으로 보인다
  assert.match(model, /ADDON_TERMS/);
  assert.match(model, /월렛 이용권/);
  assert.match(live, /ADDON_TERMS\.map/);
});

test('SCR-013 ③ ② 상품 선택·수량·합계가 실제 상품 값으로 계산된다', () => {
  assert.match(live, /canOrderAddon\(p\)/);
  assert.match(live, /maxQuantityOf\(selected\)/);
  assert.match(live, /clampQuantity/);
  assert.match(live, /addonTotalOf\(selected\.price, quantity\)/);
  assert.match(live, /detailProduct\?\.options\?\.length/);
  assert.match(live, /orderOptionsOf\(detailProduct, options\)/);
  assert.match(live, /계정당 최대/);
  assert.match(live, /상품 정보를 확인하고 있습니다/);
  assert.match(model, /export function maxQuantityOf/);
  assert.match(model, /export function addonTotalOf/);
  // 결제 직전 판매자·중개자 고지(POL-037)
  assert.match(live, /productBrokerNotice\(selected\.sellerName\)/);
});

test('SCR-013 ③ ③ 주문은 계약 본문 그대로 보내고, 주문 경로가 없으면 버튼을 비활성하고 안내한다', () => {
  assert.match(page, /ORDER_ROUTE_AVAILABLE/);
  assert.match(page, /OPERATIONS\.createTicketAddon/);
  assert.match(page, /OPERATIONS\.createShopOrderPayment/);
  assert.match(page, /orderRouteAvailable=\{ORDER_ROUTE_AVAILABLE\}/);
  assert.match(live, /routeAvailable: orderRouteAvailable/);
  assert.match(live, /addonOrderBodyOf\(selected\.id, quantity, chosen\)/);
  assert.match(live, /createAddonOrder\(ticketId, body, rec\.key\)/);
  assert.match(live, /addonOrderFingerprint/);
  assert.match(model, /서버 주문 경로가 아직 연결되지 않았습니다/);
  // 계약에 없는 칸을 임의로 싣지 않는다
  assert.match(model, /pickupSlotId·동의/);
  assert.doesNotMatch(model, /consent: true|pickupSlotId: /);
});

test('SCR-013 ③ ④ 주문·결제는 기존 결제창을 다시 쓰고, 오류를 화면 문구로 바꾼다', () => {
  assert.match(live, /createAddonOrder/);
  assert.match(live, /startAddonPayment\(orderId/);
  assert.match(live, /await import\('@\/entities\/payment\/browser'\)/);
  assert.match(live, /loadPaymentWindow\(activeAttempt\)/);
  assert.match(live, /win\.mount\(\{ methods: '#addon-payment-methods', agreement: '#addon-payment-agreement' \}\)/);
  assert.match(live, /win\.pay\(/);
  assert.doesNotMatch(live, /@tosspayments\/tosspayments-sdk/, '부가 상품 화면이 결제사 SDK를 직접 가져오지 않는다');
  // 이미 결제가 접수된 주문이면 같은 결과 화면으로 보낸다
  assert.match(live, /payment-already-accepted/);
  assert.match(live, /\/shop\/checkout\/return\?order=/);

  assert.match(live, /addonLoadFailureOf\(read\.error, offline\)/);
  assert.match(live, /orderFailureText\(addonProblemOf\(e\)/);
  assert.match(live, /navigator\.onLine/);
  assert.match(live, /const offline = useOffline\(\)/);
  assert.match(live, /오프라인입니다/);
  for (const status of ['401', '403', '404', '409', '422', '503']) {
    assert.match(model, new RegExp(`case ${status}`), `${status} 문구 갈래가 없다`);
  }
});

test('SCR-013 ③ ⑤ ?state= 미리보기 보드는 목업으로 그대로 남는다', () => {
  assert.match(page, /addonPreviewStateOf\(sp, SCR015_ADDON_STATES\)/);
  assert.match(page, /!isTicketId\(ticketId\)/);
  assert.match(page, /<TicketAddonsPreview ticketId=\{ticketId\} state=\{preview \?\? '기본'\}/);
  assert.match(preview, /getTicket\(ticketId\)/);
  assert.match(preview, /getPerformance\(ticket\.performanceId\)/);
  assert.match(preview, /getProduction\(ticket\.productionId\)/);
  assert.match(preview, /listAddonsForPerformance\(perf\.id\)/);
  assert.match(preview, /<AddonsGrid/);
  assert.match(preview, /<PreviewSwitcher/);
  assert.match(preview, /SCR015_ADDON_STATES/);
  assert.match(preview, /state === '빈 화면' \? \[\]/);
  assert.match(preview, /state === '장바구니에 담음'/);
});
