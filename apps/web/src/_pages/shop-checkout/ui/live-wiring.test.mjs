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
  assert.match(live, /shopCartGroups\(activeLines\)/);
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
  // 토스 키가 위젯(gck)이면 위젯을, 결제창(ck) 키면 화면의 결제수단 고르기와 결제창을 쓴다
  assert.match(live, /tossWidgetAttempt/);
  assert.match(live, /isTossWidgetKey/);
  assert.match(live, /initialMethodsOf\(g\.kind\)/);
  assert.match(live, /method: selectedMethod/);
  assert.match(live, /autoPayRef\.current = true/);
  assert.match(live, /void payActive\(group\)/);
  assert.match(live, /role="radiogroup" aria-label="결제수단"/);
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

test('SCR-015 주문·결제 결제 버튼은 배송지 입력·동의·수령 시간대가 맞기 전에는 비활성이고, 배송 정보 제공 동의 문구는 버튼 아래에 띄우지 않는다', () => {
  assert.match(live, /shopPayBlockReason\(g\.kind,/);
  assert.match(live, /deliveryError: g\.kind === 'ship' \? deliveryError : null,/);
  assert.match(live, /disabledReason=\{consentOnlyReason \? undefined : \(reason \?\? undefined\)\}/);
  assert.match(live, /disabledReasonId=\{consentOnlyReason \? `shop-ship-\$\{domIndex\}-agree` : undefined\}/);
  assert.doesNotMatch(live, /판매자에게 배송 정보 제공에 동의하면 결제할 수 있습니다/);
});

test('ADR-0494 ④·ADR-0499 주문서의 [주소 찾기]는 카카오 로더를 부르고, 우편번호·주소 칸은 검색을 못 불러올 때만 직접 입력이 열리며, 고르고 창이 닫히면 상세 주소로 초점을 옮긴다', () => {
  const live = read('./ShopCheckoutLive.tsx');
  assert.match(live, /kakaoPostcode\(\)\.open\(/);
  assert.match(live, /onClick=\{\(\) => void searchAddress\(\)\}/);
  assert.match(live, /aria-busy=\{postcodeLoading \|\| undefined\}/);
  // 우편번호·주소: 검색 실패(postcodeFailed) 전에는 읽기 전용이고 누르면 검색을 연다
  for (const id of ['shop-ad-zip', 'shop-ad-street']) {
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,400}readOnly=\\{!postcodeFailed\\}`), `${id} 읽기 전용`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,500}onClick=\\{postcodeFailed \\? undefined : \\(\\) => void searchAddress\\(\\)\\}`), `${id} 누르면 검색`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,800}tabIndex=\\{postcodeFailed \\? undefined : -1\\}`), `${id} 탭 차례에서 뺀다`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,900}onMouseDown=\\{postcodeFailed \\? undefined : \\(e\\) => e\\.preventDefault\\(\\)\\}`), `${id} 눌러도 초점이 가지 않는다`);
  }
  // 상세 주소 초점은 팝업이 닫힌 뒤(onPicked)에 창을 앞으로 가져와 옮긴다
  assert.match(live, /window\.focus\(\);[\s\S]{0,80}detailRef\.current\?\.focus\(\)/);
});
