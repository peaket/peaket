// 주문 내역과 문의하기가 같은 주문 목록을 나눠 쓰는지 본다(FE-T50 웹 ⑰~⑳, SCR-055·056, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const TICKET = { orderId: 'o-1', bookingNumber: '2026101400123', eventTitle: '바다의 노래', eventStartsAt: '2026-10-25T09:00:00Z', tiers: [{ tierName: 'R석', quantity: 2 }], amount: 308000, status: 'CONFIRMED', createdAt: '2026-10-14T03:00:00Z' };
const GOODS = { orderId: 'o-2', orderNumber: 'M0192F0AA1234', fulfillment: 'DELIVERY', status: 'PAID', totalAmount: 42000, items: [{ name: '응원봉', quantity: 1 }], createdAt: '2026-10-15T03:00:00Z' };
const ROUTES = { 'GET /v1/orders': ok({ items: [TICKET], nextCursor: null }), 'GET /v1/shop/orders': ok({ items: [GOODS], nextCursor: null }) };

/** 주문 내역과 문의하기를 오가는 화면 */
const openOrders = (t, routes = {}) =>
  open(t, {
    pathname: '/my/orders',
    server: fanServer({ ...ROUTES, ...routes }),
    screen: async () => {
      const { OrderList } = await import('./OrderList.tsx');
      const { InquiryFormLive } = await import('../../inquiry-new/ui/InquiryFormLive.tsx');
      function Page() {
        const [isForm, setIsForm] = useState(false);
        return createElement('div', null, createElement('button', { type: 'button', onClick: () => setIsForm(!isForm) }, '화면 옮기기'), createElement(isForm ? InquiryFormLive : OrderList));
      }
      return createElement(Page);
    },
  });
const reads = (s) => [s.server.count('GET', '/v1/orders'), s.server.count('GET', '/v1/shop/orders')];

test('FE-T50 웹 ⑰ 주문 내역을 본 뒤 문의하기를 열면 주문을 다시 묻지 않고 관련 주문을 바로 고를 수 있다', async (t) => {
  const s = await openOrders(t);
  await s.until(() => s.text().includes('바다의 노래') && s.text().includes('응원봉'), '두 목록');
  await s.click(s.button('화면 옮기기'));
  assert.ok(!s.text().includes('관련 주문을 불러오는 중입니다'));
  assert.deepEqual(reads(s), [1, 1]);
});

test('FE-T50 웹 ⑱ 토큰이 끝났으면 한 번 갱신하고 주문을 다시 묻는다', async (t) => {
  let isRefreshed = false;
  const s = await openOrders(t, {
    'GET /v1/orders': () => (isRefreshed ? ROUTES['GET /v1/orders'] : status(401, 'unauthorized'))(),
    'GET /v1/shop/orders': () => (isRefreshed ? ROUTES['GET /v1/shop/orders'] : status(401, 'unauthorized'))(),
    'POST /v1/identity/access-tokens': () => ((isRefreshed = true), status(204)()),
  });
  await s.until(() => s.text().includes('바다의 노래') && s.text().includes('응원봉'), '갱신한 뒤의 두 목록');
  assert.equal(s.server.count('POST', '/v1/identity/access-tokens'), 1);
});

test('FE-T50 웹 ⑲ 한쪽만 못 받으면 다른 쪽을 보이고, 둘 다 못 받으면 [다시 시도]로 둘을 다시 받는다', async (t) => {
  const s = await openOrders(t, { 'GET /v1/shop/orders': status(400, 'invalid-query') });
  await s.until(() => s.text().includes('바다의 노래'), '티켓 주문');
  const { partialFailureNotice } = await import('../model/live.ts');
  assert.ok(s.text().includes(partialFailureNotice(true, false)));

  s.server.routes['GET /v1/orders'] = status(400, 'invalid-query');
  const { webQueryClient } = await import('../../../shared/api/query-client.tsx');
  await webQueryClient().resetQueries();
  await s.until(() => s.text().includes('주문 내역을 불러오지 못했습니다'), '둘 다 실패');
  Object.assign(s.server.routes, ROUTES);
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('바다의 노래') && s.text().includes('응원봉'), '다시 받은 두 목록');
});

test('FE-T50 웹 ⑳ 다른 탭에서 계정이 바뀌면 앞 사람의 주문이 새 답을 기다리지 않고 사라진다', async (t) => {
  const s = await openOrders(t);
  await s.until(() => s.text().includes('바다의 노래'), '앞 사람의 주문');
  const [ticket, goods] = [held(ok({ items: [], nextCursor: null })), held(ok({ items: [], nextCursor: null }))];
  Object.assign(s.server.routes, { 'GET /v1/orders': ticket, 'GET /v1/shop/orders': goods });
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => reads(s).join() === '2,2', '새로 묻기');
  assert.ok(!/바다의 노래|응원봉/.test(s.text()));
  ticket.release();
  goods.release();
  await s.settle();
  assert.ok(!/바다의 노래|응원봉/.test(s.text()));
});
