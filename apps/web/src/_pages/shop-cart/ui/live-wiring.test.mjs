// SCR-015 장바구니 ⑥: 실제 화면은 로컬 장바구니로, ?state= 목업 보드는 미리보기 모듈로 남았는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { cartPreviewStateOf } = await import('../model/preview.ts');

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./ShopCartPage.tsx');
const live = read('./ShopCartLive.tsx');
const preview = read('./ShopCartPreview.tsx');
const api = read('../api/product.ts');

test('SCR-015 장바구니 ⑥ ?state= 미리보기 보드는 목업으로 그대로 남는다', () => {
  assert.match(page, /cartPreviewStateOf\(sp, SCR015_CART_STATES\)/);
  assert.match(page, /<ShopCartPreview state=\{preview\} dark=\{dark\} \/>/);
  assert.match(preview, /CART_GROUPS/);
  assert.match(preview, /CartEmpty/);
  assert.match(preview, /CartGroups/);
  assert.match(preview, /PreviewSwitcher/);
  assert.match(preview, /SCR015_CART_STATES/);
  // 실제 화면(page·live)에는 목업 상수가 없다
  for (const [name, source] of [
    ['ShopCartPage', page],
    ['ShopCartLive', live],
  ]) {
    assert.doesNotMatch(source, /\bCART_GROUPS\b|\bPRODUCTS\b/, `${name}에 목업 상수가 남았다`);
  }
});

test('SCR-015 장바구니 ① 실제 화면은 한 곳의 로컬 장바구니와 서버 가격 다시 읽기를 쓴다', () => {
  assert.match(page, /<ShopCartLive \/>/);
  assert.match(live, /useShopCart\(\)/);
  assert.match(live, /shopCartGroups\(lines\)/);
  assert.match(live, /refreshShopCartLines\(lines, fetchCartProduct\)/);
  assert.match(live, /updateShopCartLines\(r\.lines\)/);
  assert.match(live, /removeFromShopCart/);
  assert.match(live, /setShopCartQuantity/);
  assert.match(api, /getShopProduct/);
  assert.match(api, /toProductDetail/);
});

test('SCR-015 장바구니의 상품 사진과 이름은 상품 상세 링크다', () => {
  assert.match(live, /productHref\(l\.productId\)/);
  assert.match(live, /상세 보기/);
  const groups = readFileSync(new URL('../../../entities/cart/ui/CartGroups.tsx', import.meta.url), 'utf8');
  assert.match(groups, /\/shop\/\$\{encodeURIComponent\(l\.productId\)\}/);
  assert.match(groups, /상세 보기/);
});

test('SCR-015 장바구니 ⑥ ?state=가 없거나 모르는 값이면 실제 화면이다', () => {
  assert.equal(cartPreviewStateOf({}, ['기본', '빈 화면']), undefined);
  assert.equal(cartPreviewStateOf({ state: '기본' }, ['기본', '빈 화면']), '기본');
  assert.equal(cartPreviewStateOf({ state: '빈 화면' }, ['기본', '빈 화면']), '빈 화면');
  assert.equal(cartPreviewStateOf({ state: '모름' }, ['기본', '빈 화면']), undefined);
  assert.equal(cartPreviewStateOf({ state: ['빈 화면'] }, ['기본', '빈 화면']), '빈 화면');
});
