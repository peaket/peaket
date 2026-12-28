// Lighthouse 대표 주소 가드(CIFIX-WB ④, docs/frontend.md §5.8 'Lighthouse CI', BUILD_ORDER F-07-12).
// 파트너는 라이브 `/events`를 그대로 잰다(소유자 결정 H-4). `?state=목록`으로 되돌리면 라이브 화면이 아니라 퍼블리싱 보드를 재게 된다.
// API 대역은 budgets/lighthouse.spec.mjs가 검사 브라우저에 붙인다(pages.mjs 주소는 바꾸지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APPS } from '../seed-css/apps.mjs';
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

test('ADR-0651 관제 Lighthouse 대상은 회차를 고른 판매 중 화면이다', () => {
  const url = new URL(pages.find((p) => p.row === '관제 콘솔').url);
  assert.equal(url.pathname, '/dashboard');
  assert.equal(url.searchParams.get('tab'), 'live');
  assert.match(url.searchParams.get('event') ?? '', /^[0-9a-f-]{36}$/);
});

test('CIFIX-WB ④ F-07-12 대표 주소에는 state 쿼리를 붙이지 않는다', () => {
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const url = new URL(page.url);
    assert.equal(url.searchParams.has('state'), false, `${page.name}: ${page.url}`);
  }
});

// WEBCHECK-budgets-2026-12-16(소유자 결정 D16-5, docs/frontend.md §5.8 '언어 주소의 첫 JS', NFR-024)
test('NFR-024 BAS-220 §5.8 언어 주소 ① 첫 JS 검사 목록에 영어 홈·내 티켓·공연 상세가 한국어 주소와 같은 행으로 하나씩 있다', () => {
  const web = APPS.find((a) => a.name === 'web').pages;
  const event = '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
  for (const [path, row] of [['/', '홈·공연 상세·굿즈(ISR)'], ['/my/tickets', '월렛'], [event, '홈·공연 상세·굿즈(ISR)']]) {
    const en = path === '/' ? '/en' : `/en${path}`;
    for (const p of [path, en]) assert.deepEqual(web.filter((x) => x.path === p).map((x) => x.row), [row], `${p}는 '${row}' 행으로 한 번 있다`);
  }
});

test('NFR-024 BAS-220 §5.8 언어 주소 ② js.spec.mjs는 목록의 모든 주소를 거르지 않고 잰다', () => {
  const spec = readFileSync(new URL('./js.spec.mjs', import.meta.url), 'utf8');
  assert.match(spec, /for \(const app of APPS\) \{\n[^\n]*\n {2}for \(const page of app\.pages\) \{\n {4}const key = `\$\{app\.name\} \$\{page\.path\}`;\n {4}test\(`§5\.8 첫 JS /);
});
