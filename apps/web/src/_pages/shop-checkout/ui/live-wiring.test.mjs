// SCR-015 주문·결제 ⑥: 실제 화면은 장바구니·주문 API·공통 결제창으로, ?state= 목업 보드는 미리보기 모듈로 남았는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { checkoutPreviewStateOf, groupParamOf } = await import('../model/preview.ts');

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./ShopCheckoutPage.tsx');
const live = read('./ShopCheckoutLive.tsx');
const preview = read('./ShopCheckoutPreview.tsx');
const ret = read('./ShopCheckoutReturnLive.tsx');
const result = read('./ShopResultLive.tsx');
const api = read('../api/orders.ts');

test('SCR-015 주문·결제 ⑥ ?state= 미리보기 보드는 목업으로 그대로 남는다', () => {
  assert.match(page, /checkoutPreviewStateOf\(sp, SCR015_CHECKOUT_STATES\)/);
  assert.match(page, /<ShopCheckoutPreview state=\{preview\} dark=\{dark\} \/>/);
  assert.match(preview, /CART_GROUPS/);
  assert.match(preview, /ME\.name/);
  assert.match(preview, /CheckoutGroups/);
  assert.match(preview, /PreviewSwitcher/);
  assert.match(preview, /SCR015_CHECKOUT_STATES/);
  assert.match(preview, /initialToast=\{state === '주문 완료' \? \{ kind: 'ordered' \} : null\}/);
  // 실제 화면(page·live)에는 목업 상수가 없다
  for (const [name, source] of [
    ['ShopCheckoutPage', page],
    ['ShopCheckoutLive', live],
  ]) {
    assert.doesNotMatch(source, /\bCART_GROUPS\b|\bPRODUCTS\b/, `${name}에 목업 상수가 남았다`);
  }
});

test('SCR-015 주문·결제 ② 실제 주문서는 장바구니 묶음을 계약 본문으로 보내고 주문 ID를 받는다', () => {
  assert.match(page, /<ShopCheckoutLive /);
  assert.match(live, /useShopCart\(\)/);
  assert.match(live, /shopCartGroups\(lines\)/);
  assert.match(live, /toShopOrderBody\(group,/);
  assert.match(live, /createShopOrder\(body, rec\.key\)/);
  assert.match(live, /createdShopOrderOf\(response, group\.kind\)/);
  assert.match(live, /shopOrderIdempotencyKey/);
  assert.match(api, /OPERATIONS\.createShopOrder/);
  assert.match(api, /r\.headers\.get\('location'\)/);
});

test('SCR-015 주문·결제 ③ 409·422·503은 화면 문구로 바뀐다', () => {
  assert.match(live, /shopOrderOutcome\(p\)/);
  assert.match(live, /shopOrderProblemText\(out, fulfillment\)/);
  assert.match(live, /shopPaymentStartOutcome/);
  assert.match(live, /shopPaymentStartText/);
});

test('SCR-015 주문·결제 ④ 공통 결제창으로 결제하고 복귀 주소에서 접수·폴링한다', () => {
  assert.match(live, /loadPaymentWindow\(attempt\)/);
  assert.match(live, /win\.mount\(/);
  assert.match(live, /win\.pay\(/);
  assert.doesNotMatch(live, /from '@tosspayments\/tosspayments-sdk'/, '굿즈 화면이 결제사 SDK를 직접 가져오지 않는다');
  assert.match(ret, /parseShopReturn\(window\.location\.search\)/);
  assert.match(ret, /acceptShopPayment\(orderId, acceptBodyOf\(body, attemptId\), rec\.key\)/);
  assert.match(ret, /ShopResultLive orderId=\{orderId\}/);
  assert.match(result, /getShopPaymentStatus\(orderId\)/);
  assert.match(result, /nextShopPollMs/);
  assert.match(result, /shopResultPhaseOf/);
  assert.match(result, /shopPaymentFailureText/);
});

test('SCR-015 결과 ⑤ 주문 번호·상품·수령 안내·교환권·상세 링크를 보인다', () => {
  assert.match(result, /view\?\.orderNumber/);
  assert.match(result, /Items view=\{view\}/);
  assert.match(result, /Fulfillment view=\{view\}/);
  assert.match(result, /pickupVoucherCode/);
  assert.match(result, /`\/my\/orders\/\$\{encodeURIComponent\(orderId\)\}`/);
  assert.match(result, /가상계좌|account/);
  assert.match(result, /unknownLong/);
});

test('SCR-015 주문·결제 ⑥ ?state=가 없거나 모르는 값이면 실제 화면이고, group만 주소에서 읽는다', () => {
  assert.equal(checkoutPreviewStateOf({}, ['주문서']), undefined);
  assert.equal(checkoutPreviewStateOf({ state: '주문서' }, ['주문서']), '주문서');
  assert.equal(checkoutPreviewStateOf({ state: '모름' }, ['주문서']), undefined);
  assert.equal(groupParamOf({ group: 'g-1' }), 'g-1');
  assert.equal(groupParamOf({ group: '' }), undefined);
  assert.equal(groupParamOf({}), undefined);
});
