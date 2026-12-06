// Lighthouse 대표 주소 가드(CIFIX-WB ④, docs/frontend.md §5.8 'Lighthouse CI', BUILD_ORDER F-07-12).
// 파트너는 라이브 `/events`를 그대로 잰다(소유자 결정 H-4). `?state=목록`으로 되돌리면 라이브 화면이 아니라 퍼블리싱 보드를 재게 된다.
// API 대역은 budgets/lighthouse.spec.mjs가 검사 브라우저에 붙인다(pages.mjs 주소는 바꾸지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lighthousePages } from './pages.mjs';

const pages = lighthousePages('127.0.0.1');
const partner = pages.find((p) => p.row === '파트너 콘솔');

test('CIFIX-WB ④ F-07-12 파트너 Lighthouse 대상은 라이브 /events이고 state 쿼리가 없다', () => {
  assert.ok(partner, '대표 주소에 파트너 콘솔 행이 없다');
  assert.equal(partner.name, '파트너 판매 현황 데모');
  const url = new URL(partner.url);
  assert.equal(url.pathname, '/events');
  assert.equal(url.search, '', `파트너 주소에 쿼리가 붙었다: ${partner.url}`);
  assert.equal(url.searchParams.has('state'), false, `파트너 주소가 퍼블리싱 보드로 돌아갔다: ${partner.url}`);
  assert.equal(url.hostname, '127.0.0.1');
});

test('CIFIX-WB ④ F-07-12 대표 주소에는 state 쿼리를 붙이지 않는다', () => {
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const url = new URL(page.url);
    assert.equal(url.searchParams.has('state'), false, `${page.name}: ${page.url}`);
  }
});
