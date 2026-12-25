// SCR-048 판매 승인의 읽기와 쓰기 뒤의 화면(FE-T50, S-T41, ADR-0600, docs/frontend.md §3.1.1). 진짜 연결 화면을 라우터 아래에 열어 누른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, offline, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/sale-reviews';
const item = (n, over = {}) => ({ productionId: `prod-${n}`, title: `가짜 공연 ${n}`, status: 'SUBMITTED', submittedAt: '2026-12-20T00:00:00.000Z', promoterId: 'p-1', ...over });
const detail = (n, over = {}) => ({ ...item(n), events: [{ eventId: `event-${n}`, startsAt: '2027-02-01T10:00:00.000Z', scale: null }], artists: [], ...over });
const forecast = (n) => `/v1/ops/events/event-${n}/demand-forecast`;

const reviewServer = (routes = {}) =>
  serverOf({
    [`GET ${LIST}`]: ok({ items: [item(1), item(2)], nextCursor: null }),
    [`GET ${LIST}/prod-1`]: ok(detail(1)),
    [`GET ${LIST}/prod-2`]: ok(detail(2)),
    [`GET ${forecast(1)}`]: status(404, 'not-found'),
    [`GET ${forecast(2)}`]: status(404, 'not-found'),
    ...routes,
  });

async function openReviews(t, server, path = '/sale-reviews/prod-1') {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role: 'operator', designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/sale-reviews', element }, { path: '/sale-reviews/:productionId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return Object.assign(s, { goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}

test('FE-T50 다른 공연을 골라도 목록을 다시 묻지 않고 그 공연만 읽는다(전에는 목록까지 다시 물었다)', async (t) => {
  const s = await openReviews(t, reviewServer());
  await s.goTo('/sale-reviews/prod-2');
  await s.until(() => s.server.count('GET', `${LIST}/prod-2`) === 1, '둘째 공연');
  assert.deepEqual([s.server.count('GET', LIST), s.server.count('GET', `${LIST}/prod-1`), s.server.count('GET', forecast(2))], [1, 1, 1]);
});

test('S-T41 ⑫ 고른 공연을 읽지 못해도 목록은 남고 그 까닭을 확인 패널에 보인다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}/prod-1`]: status(404, 'not-found') }));
  assert.ok(s.text().includes('가짜 공연 2'));
  assert.notEqual(s.alerts(), '');
});

test('FE-T50 반려하면 목록과 상세를 1번씩 다시 읽는다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`POST ${LIST}/prod-1/rejections`]: status(204) }));
  await reject(s);
  await s.until(() => s.text().includes('판매 승인을 반려했습니다'), '알림');
  assert.deepEqual([s.server.count('GET', LIST), s.server.count('GET', `${LIST}/prod-1`)], [2, 2]);
});

test('FE-T50 반려의 답을 듣지 못하면 처리됐는지 모른다고 알리고 다시 읽는다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`POST ${LIST}/prod-1/rejections`]: offline }));
  await reject(s);
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.equal(s.server.count('GET', `${LIST}/prod-1`), 2);
  assert.equal(s.server.count('POST', `${LIST}/prod-1/rejections`), 1);
});

async function reject(s) {
  // 앞의 것은 상태 탭 [반려]다
  await s.click(s.buttons('반려').at(-1));
  await s.change(s.all((n) => n.id === 'sr-reject-reason')[0], '서류가 모자랍니다');
  await s.click(s.buttons('반려').find((b) => b.closest('[role="alertdialog"]')));
}
