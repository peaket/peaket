// 상품 목록의 찾기(SCR-023, d5 §6.6, openapi listPartnerProducts). 이어 읽기·늦은 답·사진은 product-reads.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, field, listed, openMerch, PHONE, PRODUCTS, productOf, queries, range, ready, textOf } from '../../shared/lib/render.test.merch.mjs';
import { inMain, select } from '../../shared/lib/render.test.event.mjs';

test('MS-08 ⑩ 상품: 이름은 [찾기]를 눌러야 묻고, 유형·상태는 고르는 대로 앞의 이름과 함께 묻는다', async (t) => {
  const s = await openMerch(t, 'list', { products: range(3, productOf) });
  await ready(s);
  await s.change(field(s, '상품 이름'), '  기념품 2 ');
  await s.settle();
  assert.equal(queries(s, PRODUCTS).length, 1, '적는 동안 물었다');
  await s.click(button(s, '찾기'));
  await s.settle();
  assert.equal(queries(s, PRODUCTS).at(-1).q, '기념품 2');
  await s.change(select(s, '상태'), 'ON_SALE');
  const chip = () => inMain(s, (n) => n.tag === 'button' && n.closest('[role="group"]') !== null && textOf(n).trim() === '굿즈')[0];
  await s.click(chip());
  await s.settle();
  const last = queries(s, PRODUCTS).at(-1);
  assert.deepEqual([last.q, last.status, last.ticketLinked], ['기념품 2', 'ON_SALE', 'false']);
  assert.equal(chip().getAttribute('aria-pressed'), 'true');
});

test('MS-08 ⑪ 상품: 휴대폰에서는 카드로 보이고, 카드마다 그 상품을 고치는 링크가 있다', async (t) => {
  const s = await openMerch(t, 'list', { products: range(2, productOf) }, PHONE);
  await ready(s);
  assert.deepEqual(listed(s), [1, 2]);
  const cards = inMain(s, (n) => n.tag === 'article');
  assert.deepEqual(cards.map((c) => /₩13,00\d/.exec(textOf(c))?.[0]), ['₩13,001', '₩13,002']);
  const links = inMain(s, (n) => n.tag === 'a' && textOf(n).trim() === '고치기').map((n) => n.getAttribute('href'));
  assert.deepEqual(links, range(2, (n) => `/products/${productOf(n).productId}`));
});
