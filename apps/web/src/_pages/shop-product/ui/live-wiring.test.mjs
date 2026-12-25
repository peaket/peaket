// WEB-SHOP ④⑤⑥: 굿즈 상세가 실제 API로 이어졌는지, 404·5xx 화면과 ?state= 미리보기가 남았는지 소스로 확인한다.
// 정본: openapi getShopProduct, docs/frontend.md §2.5 '/shop/[productId]' 행, §4.1 '오류 모양', d5 §5.15.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./ShopProductPage.tsx');
const live = read('./ShopProductLive.tsx');
const preview = read('./ShopProductPreview.tsx');
const loadError = read('./ProductLoadError.tsx');
const loader = read('../api/load-product.ts');
const stock = read('./LiveStock.tsx');
const form = read('./PurchaseForm.tsx');
const actions = read('./ProductActions.tsx');
const purchase = read('./ProductPurchase.tsx');

test('WEB-SHOP ① 실제 상세는 서버가 getShopProduct로 읽고, 화면은 목업 상수를 쓰지 않는다', () => {
  assert.match(loader, /getShopProduct/);
  assert.match(loader, /cacheLife\(\{\s*revalidate:\s*300\s*\}\)/);
  assert.match(loader, /cacheTag\(`product:\$\{id\}`\)/);
  assert.match(page, /loadShopProduct\(productId\)/);
  assert.match(page, /<ShopProductLive product=\{loaded\.product\}/);
  for (const [name, source] of [
    ['ShopProductLive', live],
    ['api/load-product', loader],
    ['ShopProductPage', page],
  ]) {
    assert.doesNotMatch(source, /\bPRODUCTS\b|\bgetProduct\b|\bDEMO_PRODUCT_ID\b|\bTICKET_PICKUP_SLOT\b/, `${name}에 목업 상수가 남았다`);
  }
  // 제목·가격·옵션·수령 방식·수령 시간대·판매 기간·1인 한도·반품 배송비·판매자·이미지를 서버 값으로 그린다
  for (const needle of ['p.title', 'displayPrice(p)', 'PurchaseForm', 'pickupOptionsOf(p, ownsEvent)', 'salePeriodTextOf(p)', 'p.returnShippingFee', 'p.seller', 'p.imageUrl']) {
    assert.ok(live.includes(needle), `${needle}가 상세 화면에 없다`);
  }
  assert.match(live, /ProductPurchaseProvider/);
  assert.match(form, /options\.map/);
  assert.match(form, /perAccountLimit/);
  assert.match(form, /useProductPurchase/);
  assert.match(form, /RadioGroup/);
});

test('WEB-SHOP ④ 없는 상품(404)은 기존 not-found로 보낸다', () => {
  assert.match(loader, /loadFailureOf\(e\)/);
  assert.match(page, /if \(loaded\.kind === 'missing'\) notFound\(\);/);
  // 꼴 밖 ID(목업이 아닌 값)는 캐시 함수를 부르지 않고 not-found다(키 수 막기)
  assert.match(page, /if \(!isShopProductId\(productId\)\) \{/);
  assert.match(page, /if \(!mock\) notFound\(\);/);
});

test('WEB-SHOP ⑤ 5xx는 문의 번호와 [다시 시도]를 보인다', () => {
  assert.match(page, /if \(loaded\.kind === 'error'\) return <ProductLoadError traceId=\{loaded\.traceId\}/);
  assert.ok(loadError.includes('상품을 불러오지 못했습니다'));
  assert.ok(loadError.includes('문의 번호'));
  assert.ok(loadError.includes('다시 시도'));
  assert.match(loadError, /traceId/);
  // 서버 title·detail은 화면에 쓰지 않는다
  assert.doesNotMatch(loadError, /\.(?:title|detail)/);
  // 오류 결과는 공유 캐시에 넣지 않는다
  assert.match(loader, /web-transient/);
});

test('WEB-SHOP ④ 상세 응답의 Cache-Control(s-maxage=5)은 브라우저가 다시 읽어 한정 수량을 얹는다', () => {
  const query = read('../api/stock-query.ts');
  assert.match(query, /getShopProduct\(productId/);
  assert.match(query, /ensureBrowserApi\(\)/);
  assert.match(stock, /lateProduct\(productId\)/);
  assert.match(stock, /limitedQuantity/);
  assert.match(stock, /remainingQuantity/);
  assert.match(live, /<LiveStock/);
});

test('WEB-SHOP ③ 상세의 [장바구니 담기]·[바로 구매]는 같은 고르기 값으로 공용 장바구니에 담는다', () => {
  assert.match(purchase, /addToShopCart\(shopCartInputOf\(/);
  assert.match(purchase, /productToCartProduct\(product\)/);
  assert.match(purchase, /useShopCart\(\)/);
  assert.match(purchase, /productId === product\.id/);
  assert.match(actions, /useProductPurchase\(\)/);
  assert.match(actions, /const r = add\(\)/);
  assert.match(actions, /router\.push\(checkoutHref\)/);
  assert.match(actions, /showToast\('limit'/);
  assert.match(actions, /showToast\('soldout'/);
  assert.match(actions, /'separate'/);
  // 미리보기는 실제 장바구니를 건드리지 않고 기존 바로 구매 링크를 유지한다
  assert.match(purchase, /if \(preview\) return \{ kind: product\.soldOut \? 'soldout' : 'added' \}/);
  assert.match(actions, /preview \? \(/);
  assert.match(actions, /<Link className="btn btn-primary btn-lg grow" href=\{checkoutHref\}>/);
});

test('WEB-SHOP ⑥ ?state= 미리보기 보드는 목업 상품으로 그대로 남는다', () => {
  assert.match(page, /previewProductOf\(productId\)/);
  assert.match(page, /resolvePreviewState\(sp, SCR015_PRODUCT_STATES, '상품 상세'\)/);
  assert.match(page, /<ShopProductPreview product=\{mock\} state=\{state\} dark=\{dark\} \/>/);
  assert.match(preview, /getProduct\(productId\)/);
  assert.match(preview, /PreviewSwitcher/);
  assert.match(preview, /SCR015_PRODUCT_STATES/);
  assert.match(preview, /TICKET_PICKUP_SLOT/);
  assert.match(preview, /soldOut = Boolean\(p\.soldOut\) \|\| state === '품절'/);
  assert.match(preview, /<ProductPurchaseProvider product=\{p\} pickupOptions=\{pickupChoices\} preview>/);
  assert.match(preview, /<PurchaseForm \/>/);
});

test('WEB-SHOP ⑦ 비로그인 바로 구매는 로그인으로 돌려보내고 장바구니 담기는 그대로다', () => {
  assert.match(actions, /useFanSession/);
  assert.match(actions, /refreshFanSession/);
  assert.match(actions, /loginHrefAfterRefresh/);
  assert.match(actions, /current\.status !== 'member'/);
  assert.match(actions, /router\.push\(loginHrefAfterRefresh\(/);
  assert.match(actions, /encodeURIComponent\(product\.id\)/);
});

test('WEB-SHOP ⑧ 상세의 현장 수령 안내는 서버가 읽은 공연 정보로 장소·일시·시간대를 게시한다', () => {
  assert.match(loader, /getEvent/);
  assert.match(loader, /pickupEvents/);
  assert.match(live, /pickupGuideOf\(p\)/);
  assert.match(live, /PickupGuide/);
  assert.ok(live.includes('현장 수령 안내'));
  assert.ok(live.includes('공연장'));
  assert.ok(live.includes('공연 일시'));
  assert.ok(live.includes('수령 시간대'));
});

test('WEB-SHOP ⑧ 취소·반품과 판매자 정보는 데스크톱에서도 위아래로 쌓는다', () => {
  assert.doesNotMatch(live, /lg:col-span-6/);
  assert.match(live, /className="col gap-5 md:gap-6 lg:gap-8"[\s\S]*?<RefundSection p=\{p\} \/>[\s\S]*?<SellerSection seller=\{p\.seller\}/);
  assert.doesNotMatch(preview, /lg:col-span-6/);
});
