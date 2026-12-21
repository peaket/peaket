// WEB-SHOP ①⑤⑥: 굿즈 스토어 목록이 실제 API로 이어졌는지 소스로 확인한다(화면을 그리지 않고 배선만 본다).
// 정본: openapi listShopProducts, docs/frontend.md §2.5 '/shop' 행, d5 §5.15, ADR-0079.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./ShopPage.tsx');
const catalog = read('./ShopCatalog.tsx');
const preview = read('./ShopPreview.tsx');
const drawer = read('./ShopCartDrawer.tsx');
const sheet = read('./OptionSheet.tsx');
const loader = read('../api/load-shop.ts');
const client = read('../api/client.ts');
const grid = read('../../../entities/product/ui/ProductGrid.tsx');

test('WEB-SHOP ① 첫 쪽은 서버가 listShopProducts로 읽고, 카탈로그는 목업 상수를 쓰지 않는다', () => {
  assert.match(loader, /listShopProducts/);
  assert.match(loader, /cacheLife\(\{\s*revalidate:\s*300\s*\}\)/);
  assert.match(loader, /ensureServerApi\(\)/);
  assert.match(loader, /cacheTag\('shop'\)/);
  assert.match(page, /loadShopProducts/);
  assert.match(page, /<ShopCatalogLive initial=\{loaded\.page\}/);
  // 실제 경로의 카탈로그·호출 모듈에는 목업 상수가 없다
  for (const [name, source] of [
    ['ShopCatalog', catalog],
    ['api/client', client],
    ['ShopPage', page],
  ]) {
    assert.doesNotMatch(source, /\bPRODUCTS\b|\bgetProduct\b|\bDEMO_PRODUCT_ID\b|\bCART_GROUPS\b/, `${name}에 목업 상수가 남았다`);
  }
  // 판매 상태 배지는 서버 값(saleStatus)을 카드가 그린다
  assert.match(grid, /saleStatusBadge/);
});

test('WEB-SHOP ① 유형 칩과 [더 보기]는 계약의 type·cursor로 실제 API를 부른다', () => {
  assert.match(catalog, /fetchShopPage/);
  assert.match(catalog, /type:\s*key/);
  assert.match(catalog, /cursor:\s*page\.nextCursor/);
  assert.match(client, /limit:\s*SHOP_PAGE_LIMIT/);
  assert.match(client, /listShopProducts\(/);
  assert.match(client, /\.\.\.\(q\.type \? \{ type: q\.type \} : \{\}\)/);
  assert.match(client, /\.\.\.\(q\.cursor \? \{ cursor: q\.cursor \} : \{\}\)/);
  assert.ok(catalog.includes('더 보기'));
  assert.match(catalog, /aria-pressed=\{c\.key === filter\}/);
});

test('WEB-SHOP ② 빈 목록은 "판매 중인 상품이 없습니다"다', () => {
  assert.ok(catalog.includes('판매 중인 상품이 없습니다'));
  assert.match(catalog, /shown\.length === 0 \? <EmptyShop \/>/);
});

test('WEB-SHOP ⑤ 목록의 5xx·오프라인은 문의 번호와 [다시 시도]를 보인다', () => {
  assert.ok(catalog.includes('상품을 불러오지 못했습니다'));
  assert.ok(catalog.includes('인터넷 연결이 없습니다'));
  assert.ok(catalog.includes('문의 번호'));
  assert.ok(catalog.includes('다시 시도'));
  assert.match(catalog, /navigator\.onLine === false/);
  // 서버가 첫 쪽을 못 읽어도 같은 오류 화면이다(오류 결과 → ShopLoadError)
  assert.match(page, /loaded\.kind === 'error'/);
  assert.match(page, /<ShopLoadError traceId=\{loaded\.traceId\}/);
  // 오류 결과는 공유 캐시에 넣지 않는다
  assert.match(loader, /web-transient/);
});

test('WEB-SHOP ① 목록 담기·카운트·데스크톱 드로어는 공용 로컬 장바구니를 쓴다', () => {
  assert.match(catalog, /useShopCart\(\)/);
  assert.match(catalog, /shopCartGroups\(realCart\)/);
  assert.match(catalog, /shopCartQuantities\(realCart\)/);
  assert.match(catalog, /addToShopCart\(shopCartInputOf\(/);
  assert.match(catalog, /pickupOptionsForCart\(full, ownsEventOf\(full\)\)/);
  assert.match(catalog, /<ShopCartDrawer /);
  assert.match(drawer, /useShopCart\(\)/);
  assert.match(drawer, /shopCartGroups\(lines\)/);
  assert.match(drawer, /setShopCartQuantity\(/);
  assert.match(drawer, /removeFromShopCart\(/);
  // 장바구니의 사진과 이름은 상품 상세로 가는 링크다
  assert.match(drawer, /productHref\(l\.productId\)/);
  assert.match(drawer, /상세 보기/);
  // 옵션 시트는 옵션·수량·수령 방식을 함께 담는다
  assert.match(sheet, /RadioGroup/);
  assert.match(sheet, /pickupOptions/);
  assert.match(sheet, /onAdd\(p, chosen, qty/);
  // 한도·품절 안내
  assert.match(catalog, /showToast\('limit'/);
  assert.match(catalog, /showToast\('soldout'/);
});

test('WEB-SHOP ⑥ ?state= 미리보기 보드는 목업으로 그대로 남는다', () => {
  assert.match(page, /previewStateOf\(sp, SCR015_SHOP_STATES\)/);
  assert.match(page, /<ShopPreview /);
  assert.match(preview, /PRODUCTS/);
  assert.match(preview, /PRODUCT_CATEGORIES/);
  assert.match(preview, /CART_GROUPS/);
  assert.match(preview, /previewGroups=\{CART_GROUPS\}/);
  assert.match(preview, /PreviewSwitcher/);
  assert.match(preview, /initialSheetProductId: 'gds-lumen-tee'/);
  assert.match(preview, /initialToast: \{ kind: 'limit', limit: 2 \}/);
  assert.match(page, /resolvePreviewTheme\(sp\)/);
});
