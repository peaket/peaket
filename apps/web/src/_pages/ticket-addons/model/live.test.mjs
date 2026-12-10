// SCR-013 ③ / SCR-015 티켓 연동 부가 상품: 목록 매핑·선택/합계·주문 본문·오류 문구·미리보기 값을 확인한다.
// 정본: openapi getTicket·listShopProducts(linkedEventId)·listTicketAddons·createTicketAddon, docs/design/d5 §5.15.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const {
  ADDON_TERMS,
  MAX_ADDON_QUANTITY,
  addonLoadFailureOf,
  addonOrderBlockedReason,
  addonOrderBodyOf,
  addonOrderFingerprint,
  addonPreviewStateOf,
  addonProblemOf,
  addonProductOf,
  addonTotalOf,
  canOrderAddon,
  clampQuantity,
  defaultOptionsOf,
  isTicketId,
  maxQuantityOf,
  orderFailureText,
  orderOptionsOf,
  paymentAmountOf,
  purchasedAddonOf,
  ticketViewOf,
} = await import('./live.ts');
const { toProductView } = await import('../../../entities/product/model.ts');

const EVENT_ID = '0190f3a1-7c2e-7a00-8000-000000000201';
const TICKET_ID = '0190f3a1-7c2e-7a00-8000-000000000101';
const PRODUCT_ID = '0190f3a1-7c2e-7a00-8000-000000000301';

const summary = (over = {}) => ({
  productId: PRODUCT_ID,
  type: 'PARKING',
  name: 'LUMEN 콘서트 주차권',
  imageUrl: null,
  imageAlt: null,
  price: 20000,
  shippingFee: null,
  fulfillments: ['WALLET'],
  sellerName: '(주)스텔라엔터테인먼트',
  saleStatus: 'ON_SALE',
  limitedQuantity: null,
  remainingQuantity: null,
  perAccountLimit: 1,
  linkedEventId: EVENT_ID,
  linkedEventStartsAt: '2026-10-25T09:00:00Z',
  ticketHoldersOnly: true,
  queueRequired: false,
  ...over,
});

/** 계약 응답 → entities/product의 목록 값 → 이 화면의 부가 상품 값 */
const addonView = (over = {}) => {
  const s = summary(over);
  return addonProductOf(toProductView(s), s.fulfillments);
};

test('SCR-013 ③ ① 티켓·상품 목록은 계약 응답에서 화면 값으로 바뀐다', () => {
  const ticket = ticketViewOf(
    {
      ticketId: TICKET_ID,
      eventId: EVENT_ID,
      eventTitle: 'LUMEN 콘서트 2026 서울',
      eventStartsAt: '2026-10-25T09:00:00Z',
      seatLabel: 'R석 · R구역 12열 7번',
      status: 'ACTIVE',
    },
    'fallback',
  );
  assert.equal(ticket?.ticketId, TICKET_ID);
  assert.equal(ticket?.eventId, EVENT_ID);
  assert.equal(ticket?.title, 'LUMEN 콘서트 2026 서울');
  assert.equal(ticket?.whenText, '10/25(일) 18:00');
  assert.equal(ticket?.seatLabel, 'R석 · R구역 12열 7번');
  // 상품 목록을 읽으려면 eventId가 꼭 필요하다
  assert.equal(ticketViewOf({ ticketId: TICKET_ID }, 'fallback'), undefined);

  const p = addonView();
  assert.equal(p?.id, PRODUCT_ID);
  assert.equal(p?.title, 'LUMEN 콘서트 주차권');
  assert.equal(p?.price, 20000);
  assert.equal(p?.delivery, 'pass');
  assert.equal(p?.perAccountLimit, 1);
  assert.equal(p?.roundText, '10/25(일) 18:00 회차');
  assert.equal(p?.sellerName, '(주)스텔라엔터테인먼트');
  assert.equal(p?.ticketOnly, true);
  assert.deepEqual(p?.fulfillments, ['WALLET']);
  assert.equal(p?.saleStatus, 'ON_SALE');
  assert.equal(p && canOrderAddon(p), true);

  // 필수 칸이 없으면 그리지 않는다
  assert.equal(addonView({ name: '' }), undefined);
  assert.equal(addonView({ price: undefined }), undefined);

  // 월렛 발급이 아니거나 품절·판매 전이면 이 화면에서 살 수 없다
  assert.equal(addonView({ fulfillments: ['PICKUP'] }) && canOrderAddon(addonView({ fulfillments: ['PICKUP'] })), false);
  assert.equal(addonView({ saleStatus: 'SOLD_OUT' }) && canOrderAddon(addonView({ saleStatus: 'SOLD_OUT' })), false);
  assert.equal(addonView({ remainingQuantity: 0 }) && canOrderAddon(addonView({ remainingQuantity: 0 })), false);

  // 이미 산 이용권(READY 사용 가능·LOCKED 입장 시작)
  const ready = purchasedAddonOf({ itemId: 'item-1', productId: PRODUCT_ID, name: 'LUMEN 콘서트 주차권', quantity: 1, status: 'READY' });
  assert.equal(ready?.statusLabel, '사용 가능');
  assert.equal(ready?.tone, 'success');
  const locked = purchasedAddonOf({ itemId: 'item-2', productId: PRODUCT_ID, name: 'VIP 라운지 이용권', quantity: 1, status: 'LOCKED' });
  assert.equal(locked?.statusLabel, '입장 시작, 취소 불가');
  assert.equal(purchasedAddonOf({ itemId: '', productId: PRODUCT_ID, name: 'x', quantity: 1, status: 'READY' }), undefined);
});

test('SCR-013 ③ ② 상품 선택·수량·합계가 계약 값으로 계산된다', () => {
  assert.equal(MAX_ADDON_QUANTITY, 10);
  assert.equal(maxQuantityOf({ perAccountLimit: 2, remainingQuantity: 5 }), 2);
  assert.equal(maxQuantityOf({ perAccountLimit: null, remainingQuantity: 3 }), 3);
  assert.equal(maxQuantityOf({ perAccountLimit: null, remainingQuantity: null }), MAX_ADDON_QUANTITY);
  assert.equal(maxQuantityOf({ perAccountLimit: 0, remainingQuantity: 5 }), 0);
  assert.equal(maxQuantityOf({ perAccountLimit: 2, remainingQuantity: 0 }), 0);

  assert.equal(clampQuantity(5, 2), 2);
  assert.equal(clampQuantity(0, 2), 1);
  assert.equal(clampQuantity(1, 0), 0);
  assert.equal(addonTotalOf(20000, 2), 40000);
  assert.equal(addonTotalOf(20000, 0), 0);
  assert.equal(addonTotalOf(-1, 2), 0);

  // 수령 방식·수령 시간대·동의는 계약이 받지 않아 안내 값이다
  assert.deepEqual(
    ADDON_TERMS.map((t) => [t.label, t.value]),
    [
      ['수령 방식', '월렛 이용권'],
      ['수령 시간대', '없음'],
      ['동의', '없음'],
    ],
  );

  const base = { routeAvailable: true, offline: false, selected: true, orderable: true, detail: 'ready', quantity: 1, maxQuantity: 2, active: false };
  assert.equal(addonOrderBlockedReason({ ...base, selected: false }), '살 상품을 골라 주세요');
  assert.equal(addonOrderBlockedReason({ ...base, quantity: 3 }), '계정당 2개까지 살 수 있습니다');
  assert.equal(addonOrderBlockedReason(base), undefined);
});

test('SCR-013 ③ ③ 주문 본문은 계약 그대로이고, 서버 경로가 없으면 버튼을 막는다', () => {
  const body = addonOrderBodyOf(PRODUCT_ID, 2);
  assert.deepEqual(body, { productId: PRODUCT_ID, quantity: 2 });
  // 계약에 없는 수령 시간대·동의·금액을 임의로 싣지 않는다
  assert.equal('pickupSlotId' in body, false);
  assert.equal('consent' in body, false);
  assert.equal('amount' in body, false);
  assert.equal('fulfillment' in body, false);

  assert.deepEqual(addonOrderBodyOf(PRODUCT_ID, 1, { 사이즈: 'L' }), { productId: PRODUCT_ID, quantity: 1, options: { 사이즈: 'L' } });
  assert.deepEqual(addonOrderBodyOf(PRODUCT_ID, 1, { 사이즈: '' }), { productId: PRODUCT_ID, quantity: 1 });
  assert.equal(addonOrderBodyOf(PRODUCT_ID, 0).quantity, 1);

  assert.equal(addonOrderFingerprint(TICKET_ID, body), addonOrderFingerprint(TICKET_ID, { ...body }));
  assert.notEqual(addonOrderFingerprint(TICKET_ID, body), addonOrderFingerprint(TICKET_ID, { ...body, quantity: 3 }));

  const base = { routeAvailable: true, offline: false, selected: true, orderable: true, detail: 'ready', quantity: 1, maxQuantity: 2, active: false };
  assert.match(addonOrderBlockedReason({ ...base, routeAvailable: false }) ?? '', /서버 주문 경로/);
  assert.match(addonOrderBlockedReason({ ...base, active: true }) ?? '', /진행 중인 결제/);
  assert.match(addonOrderBlockedReason({ ...base, detail: 'loading' }) ?? '', /확인하고 있습니다/);
  assert.match(addonOrderBlockedReason({ ...base, detail: 'error' }) ?? '', /불러오지 못했습니다/);

  // 상세 옵션 기본값과 주문에 실리는 옵션 이름·값
  const options = [{ label: '사이즈', values: ['S', 'L'], defaultValue: 'L' }];
  assert.deepEqual(defaultOptionsOf(options), { 사이즈: 'L' });
  assert.deepEqual(defaultOptionsOf(undefined), {});
  assert.deepEqual(orderOptionsOf({ options }, {}), { 사이즈: 'L' });
  assert.deepEqual(orderOptionsOf({ options }, { 사이즈: 'S' }), { 사이즈: 'S' });
  assert.deepEqual(orderOptionsOf(undefined, { 사이즈: 'S' }), {});
});

test('SCR-013 ③ ④ 401·403·404·409·422·5xx·오프라인을 화면 문구로 바꾼다', () => {
  assert.deepEqual(addonLoadFailureOf({ status: 401 }), { kind: 'login' });
  assert.deepEqual(addonLoadFailureOf({ status: 403 }), { kind: 'forbidden' });
  assert.deepEqual(addonLoadFailureOf({ status: 404 }), { kind: 'missing' });
  assert.deepEqual(addonLoadFailureOf(undefined, true), { kind: 'offline' });
  const loadError = addonLoadFailureOf({ status: 500, traceId: 'trace-1' });
  assert.equal(loadError.kind, 'error');
  assert.equal(loadError.kind === 'error' && loadError.traceId, 'trace-1');
  assert.doesNotMatch(loadError.kind === 'error' ? loadError.text : '', /서버|detail|title/);

  assert.equal(orderFailureText(addonProblemOf({ status: 401 })).login, true);
  assert.match(orderFailureText(addonProblemOf({ status: 403 })).text, /티켓을 가진 분만/);
  assert.match(orderFailureText(addonProblemOf({ status: 404 })).text, /찾을 수 없습니다/);
  assert.match(orderFailureText(addonProblemOf({ status: 409, type: 'merch-sold-out' })).text, /품절/);
  assert.match(orderFailureText(addonProblemOf({ status: 409, type: 'merch-order-in-progress' })).text, /결제 준비 중인 주문/);
  assert.match(orderFailureText(addonProblemOf({ status: 409, type: 'order-expired' })).text, /결제 시간이 끝나/);
  assert.match(orderFailureText(addonProblemOf({ status: 409, type: 'payment-already-accepted' })).text, /이미 결제가 접수/);
  assert.match(orderFailureText(addonProblemOf({ status: 422, type: 'merch-quantity-limit-exceeded' }), 2).text, /계정당 2개/);
  assert.match(orderFailureText(addonProblemOf({ status: 422, type: 'merch-options-invalid' })).text, /옵션/);
  assert.match(orderFailureText(addonProblemOf({ status: 422, type: 'merch-product-unavailable' })).text, /살 수 없는 상품/);
  assert.match(orderFailureText(addonProblemOf({ status: 503 })).text, /잠시 뒤/);
  const five = orderFailureText(addonProblemOf({ status: 500, type: 'http-500', traceId: 'trace-2' }));
  assert.equal(five.traceId, 'trace-2');
  assert.match(five.text, /주문을 마치지 못했습니다/);
  assert.equal(orderFailureText({ offline: true }).tone, 'warning');
  assert.match(orderFailureText({ offline: true }).text, /오프라인/);
  assert.match(orderFailureText(addonProblemOf(undefined)).text, /연결/);

  // type은 Problem type URI의 마지막 조각으로 정규화한다
  assert.equal(addonProblemOf({ status: 409, type: 'https://api.peaket.example/problems/merch-sold-out' }).type, 'merch-sold-out');
  assert.equal(addonProblemOf({ retryAfter: '7' }).retryAfterSeconds, 7);

  assert.equal(paymentAmountOf({ checkout: { amount: 20000 } }), 20000);
  assert.equal(paymentAmountOf({ checkout: { totalAmount: 35000 } }), 35000);
  assert.equal(paymentAmountOf(null), undefined);
});

test('SCR-013 ③ ⑤ ?state= 미리보기 보드의 상태만 목업 화면으로 가른다', () => {
  const states = ['기본', '장바구니에 담음', '빈 화면'];
  assert.equal(addonPreviewStateOf({ state: '기본' }, states), '기본');
  assert.equal(addonPreviewStateOf({ state: ['빈 화면', '기본'] }, states), '빈 화면');
  assert.equal(addonPreviewStateOf({}, states), undefined);
  assert.equal(addonPreviewStateOf({ state: '모름' }, states), undefined);
  // 실제 티켓은 UUID이고, 목업 tkt-…는 미리보기 보드로 간다
  assert.equal(isTicketId(TICKET_ID), true);
  assert.equal(isTicketId('tkt-lumen-r1-0312'), false);
  assert.equal(isTicketId('not-a-ticket'), false);
});
