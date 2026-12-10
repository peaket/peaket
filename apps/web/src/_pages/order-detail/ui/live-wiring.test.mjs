// SCR-055 실제 주문 상세의 배선 시험(F-07-2 남은 몫, openapi GET /v1/orders/{orderId}·GET /v1/shop/orders/{orderId}, d5 §5.29).
// 화면을 그리지 않고 소스로 확인한다: 두 실제 경로 호출·404/401/5xx 갈래·미리보기 보드 유지·첫 묶음에서 늦게 싣기.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./OrderDetailPage.tsx');
const loader = read('./LiveOrderDetailLoader.tsx');
const live = read('./LiveOrderDetail.tsx');

test('WEB-ORD ⑪ 실제 주문 ID는 두 실제 경로를 모두 시도하고, 목록과 같은 /my/orders/{orderId} 링크를 쓴다', () => {
  for (const name of ['getOrder', 'getShopOrder']) assert.match(live, new RegExp(`OPERATIONS\\.${name}\\b`), `${name} 호출이 없다`);
  assert.match(live, /params: \{ orderId \}/);
  assert.match(live, /Promise\.allSettled/);
  assert.match(live, /withFanRefresh/);
  assert.match(live, /browserApiClient\(\)/);
  assert.match(live, /fanApiAvailable\(\)/);
  assert.match(live, /\/my\/orders\/\$\{encodeURIComponent\(orderId\)\}/);
  // 목록(SCR-055)의 링크와 같은 ID 체계인지: 목록은 orderId로 /my/orders/{id}를 만든다
  const list = read('../../orders/model/live.ts');
  assert.match(list, /const orderHref = \(id: string\): string => `\/my\/orders\/\$\{id\}`/);
});

test('WEB-ORD ⑫ 없는 주문은 기존 404 화면, 401은 로그인, 403은 권한 없음, 서버 오류는 문의 번호와 다시 시도다', () => {
  assert.match(live, /if \(load\.kind === 'notfound'\) notFound\(\)/);
  assert.match(live, /from 'next\/navigation'/);
  assert.match(live, /loginHrefAfterRefresh/);
  assert.match(live, /kind === 'forbidden'/);
  assert.match(live, /이 주문을 볼 권한이 없습니다/);
  assert.match(live, /다시 시도/);
  assert.match(live, /traceId/);
  // 서버 Problem의 title·detail 원문은 화면 문구로 옮기지 않는다(frontend §4.1 '오류 모양')
  assert.doesNotMatch(live, /\b(?:e|problem)\.(?:title|detail)\b/);
});

test('WEB-ORD ⑬ 미리보기(?state=·목업 주문)는 지금 보드를 그대로 둔다', () => {
  assert.match(page, /getOrderHistory\(orderId\)/);
  assert.match(page, /orderDetailModeOf\(Boolean\(entry\)\)/);
  assert.match(page, /resolvePreviewState\(sp, SCR055_DETAIL_STATES/);
  assert.match(page, /<PreviewSwitcher/);
  assert.match(page, /<LiveOrderDetailLoader orderId=\{orderId\} \/>/);
  // 실제 화면은 목업 자료를 가져오지 않는다
  assert.doesNotMatch(live, /getOrderHistory|ORDER_HISTORY|ORDER_HISTORY_DEMO/);
});

test('WEB-ORD ⑭ 실제 상세는 첫 묶음에서 빼고 브라우저에서만 싣는다', () => {
  assert.match(loader, /dynamic\(\(\) => import\('\.\/LiveOrderDetail'\)\.then\(\(m\) => m\.LiveOrderDetail\)/);
  assert.match(loader, /ssr: false/);
  assert.match(loader, /주문을 불러오는 중/);
});
