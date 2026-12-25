// 예매가 확정되면 받아 둔 주문과 티켓 목록이 낡은 것이 되는지 본다(FE-T50 웹 ㉟, SCR-012, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

test('FE-T50 웹 ㉟ 예매·취소 뒤에는 30초가 지나지 않은 주문·티켓 목록도 다시 받는다', async (t) => {
  const lists = { 'GET /v1/orders': ok({ items: [] }), 'GET /v1/shop/orders': ok({ items: [] }), 'GET /v1/tickets': ok({ items: [] }) };
  const s = await open(t, {
    pathname: '/my/orders',
    server: fanServer(lists),
    screen: async () => {
      const { useMyOrders } = await import('../../../entities/order/browser.ts');
      const { lateHeldEventIds } = await import('../../../entities/ticket/browser.ts');
      const { useLateQuery } = await import('@peaket/api-client/query/late');
      const { WebQueryProvider } = await import('../../../shared/api/query-client.tsx');
      const loadHeld = async () => lateHeldEventIds();
      function Lists() {
        useMyOrders();
        useLateQuery('', loadHeld);
        return null;
      }
      return createElement(WebQueryProvider, null, createElement(Lists));
    },
  });
  const counts = () => Object.keys(lists).map((key) => s.server.count(...key.split(' ')));
  await s.until(() => counts().join() === '1,1,1', '첫 읽기');
  const { bookingsChanged } = await import('../../../shared/api/bookings-changed.ts');
  await bookingsChanged();
  await s.settle();
  assert.deepEqual(counts(), [2, 2, 2]);
});
