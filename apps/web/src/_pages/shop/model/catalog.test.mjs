// WEB-SHOP ①②③: 굿즈 스토어 목록이 계약 응답(listShopProducts)으로 그려지는지, 빈 목록과 판매 상태 배지가 맞는지.
// 정본: openapi ShopProductPage·ShopProductSummary, docs/frontend.md §2.5 '/shop' 행, d5 §5.15.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { previewStateOf } = await import('./catalog.ts');
const { EMPTY_SHOP_PAGE, SHOP_TYPE_FILTERS, filterKeyOf, saleStatusBadge, toShopPage } = await import('../../../entities/product/model.ts');

const PRODUCT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4d01';

const summary = (over = {}) => ({
  productId: PRODUCT_ID,
  type: 'MERCH',
  name: 'LUMEN 공식 응원봉',
  imageUrl: 'https://img.peaket.example/products/lightstick',
  imageAlt: 'LUMEN 공식 응원봉 사진',
  price: 35000,
  shippingFee: 3000,
  fulfillments: ['DELIVERY', 'PICKUP'],
  sellerName: '(주)스텔라엔터테인먼트',
  saleStatus: 'ON_SALE',
  limitedQuantity: 120,
  remainingQuantity: 119,
  perAccountLimit: 2,
  linkedEventId: null,
  linkedEventStartsAt: null,
  ...over,
});

test('WEB-SHOP ① 목록은 API 응답의 이름·가격·배송·판매자·사진·판매 상태로 그린다', () => {
  const page = toShopPage({ items: [summary()], nextCursor: 'cursor-2' });
  assert.equal(page.nextCursor, 'cursor-2');
  assert.equal(page.products.length, 1);
  const p = page.products[0];
  assert.equal(p.id, PRODUCT_ID);
  assert.equal(p.title, 'LUMEN 공식 응원봉');
  assert.equal(p.price, 35000);
  assert.equal(p.shippingFee, 3000);
  assert.equal(p.delivery, 'ship-or-site');
  assert.equal(p.perAccountLimit, 2);
  assert.equal(p.sellerName, '(주)스텔라엔터테인먼트');
  assert.equal(p.imageUrl, 'https://img.peaket.example/products/lightstick');
  assert.equal(p.imageAlt, 'LUMEN 공식 응원봉 사진');
  assert.equal(p.saleStatus, 'ON_SALE');
  assert.equal(p.stockText, '한정 119개 남음');
  assert.equal(p.soldOut, undefined);
  // 칩은 계약 type(product_type.code)으로 거른다
  assert.deepEqual(p.type, 'MERCH');
  assert.equal(filterKeyOf(p), 'MERCH');
  assert.deepEqual(
    SHOP_TYPE_FILTERS.map((f) => f.label),
    ['전체', '굿즈', '주차권', 'VIP 패키지'],
  );
});

test('WEB-SHOP ① 연동 부가 상품은 연결 회차 줄과 티켓 보유자 전용, 수령 방식 없음을 그린다', () => {
  const page = toShopPage({
    items: [
      summary({
        type: 'PARKING',
        name: 'LUMEN 콘서트 주차권',
        fulfillments: ['WALLET'],
        ticketHoldersOnly: true,
        linkedEventId: EVENT_ID,
        linkedEventStartsAt: '2026-10-25T09:00:00.000Z', // 10/25(일) 18:00 KST
        limitedQuantity: null,
        remainingQuantity: null,
        shippingFee: null,
      }),
    ],
  });
  const p = page.products[0];
  assert.equal(p.delivery, 'pass');
  assert.equal(p.ticketOnly, true);
  assert.equal(p.performanceId, EVENT_ID);
  assert.equal(p.roundText, '10/25(일) 18:00 회차');
  assert.equal(p.stockText, undefined);
  assert.equal(p.shippingFee, undefined);
});

test('WEB-SHOP ① 꼴에 맞지 않는 줄(필수 칸 없음)은 빼고, 남은 줄이 없으면 빈 목록이다', () => {
  const page = toShopPage({
    items: [summary({ productId: '' }), summary({ name: '' }), summary({ price: -1 }), summary({ productId: 'ok-2', name: '티셔츠' })],
    nextCursor: null,
  });
  assert.deepEqual(
    page.products.map((p) => p.id),
    ['ok-2'],
  );
  assert.equal(page.nextCursor, null);
});

test('WEB-SHOP ② 빈 목록은 빈 값이고 원본에 닿지 못했을 때의 기본값도 빈 목록이다', () => {
  assert.deepEqual(toShopPage({}), { products: [], nextCursor: null });
  assert.deepEqual(toShopPage({ items: [], nextCursor: null }), { products: [], nextCursor: null });
  assert.deepEqual(EMPTY_SHOP_PAGE, { products: [], nextCursor: null });
});

test('WEB-SHOP ③ 판매 상태 네 가지는 판매 예정·판매 중·품절·판매 종료 배지다', () => {
  assert.deepEqual(saleStatusBadge('UPCOMING'), { text: '판매 예정', cls: 'badge badge-primary' });
  assert.deepEqual(saleStatusBadge('ON_SALE'), { text: '판매 중', cls: 'badge badge-success' });
  assert.deepEqual(saleStatusBadge('SOLD_OUT'), { text: '품절', cls: 'badge badge-danger' });
  assert.deepEqual(saleStatusBadge('ENDED'), { text: '판매 종료', cls: 'badge' });
  // 응답의 상태가 배지로 이어지고, 품절은 카드의 장바구니 버튼을 막는 값으로도 선다
  for (const status of ['UPCOMING', 'ON_SALE', 'SOLD_OUT', 'ENDED']) {
    const p = toShopPage({ items: [summary({ saleStatus: status })] }).products[0];
    assert.equal(p.saleStatus, status);
    assert.equal(p.soldOut, status === 'SOLD_OUT' ? true : undefined, status);
  }
});

test('WEB-SHOP ⑥ ?state=가 알려진 보드 상태일 때만 미리보기다', () => {
  const states = ['카탈로그', '빈 화면', '로딩'];
  assert.equal(previewStateOf({ state: '빈 화면' }, states), '빈 화면');
  assert.equal(previewStateOf({ state: ['로딩'] }, states), '로딩');
  assert.equal(previewStateOf({}, states), undefined);
  assert.equal(previewStateOf({ state: '없는 상태' }, states), undefined);
  // 미리보기 목업은 상품 종류(category)로 칩을 거른다
  assert.equal(filterKeyOf({ id: 'gds-1', title: '응원봉', icon: 'box', price: 1, delivery: 'pass', perAccountLimit: 1, sellerName: 's', category: 'lightstick' }), 'lightstick');
});
