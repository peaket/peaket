// SCR-047 회차 취소의 읽기와 쓰기 뒤의 화면(FE-T50, ADR-0600, docs/frontend.md §3.1.1). 진짜 연결 화면을 라우터 아래에 열어 누른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/event-cancellations';
const ONE = `${LIST}/req-1`;
const request = (over = {}) => ({ requestId: 'req-1', title: '가짜 공연', status: 'REQUESTED', requestedAt: '2026-12-20T00:00:00.000Z', ...over });

async function openCancellation(t, server, path = '/cancellations/req-1') {
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/cancellations', element }, { path: '/cancellations/:requestId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return s;
}
async function reject(s) {
  await s.change(s.all((n) => n.tag === 'input' && n.closest('label')?.children[0]?.children[0] === '반려 사유 (반려할 때)')[0], '근거가 모자랍니다');
  await s.click(s.button('반려'));
}

test('FE-T50 요청을 열면 그 요청만 1번 읽고 목록은 읽지 않는다', async (t) => {
  const s = await openCancellation(t, serverOf({ [`GET ${ONE}`]: ok(request()) }));
  assert.ok(s.text().includes('가짜 공연'));
  assert.deepEqual([s.server.count('GET', ONE), s.server.count('GET', LIST)], [1, 0]);
});

test('SCR047 없는 요청이면 까닭과 함께 목록에서 고르게 한다', async (t) => {
  const s = await openCancellation(t, serverOf({ [`GET ${LIST}`]: ok({ items: [request()], nextCursor: null }) }));
  await s.until(() => s.text().includes('요청을 찾을 수 없습니다. 목록에서 골라 주세요'), '고르기');
  assert.ok(s.text().includes('가짜 공연'));
});

test('FE-T50 반려한 뒤 상태를 다시 읽지 못하면 반려한 사실과 함께 알리고, 모르는 상태로 다시 정하지 못하게 막는다', async (t) => {
  const s = await openCancellation(t, serverOf({ [`GET ${ONE}`]: ok(request()), [`POST ${ONE}/rejections`]: status(204) }));
  s.server.routes[`GET ${ONE}`] = status(403, 'role-not-allowed');
  await reject(s);
  await s.until(() => s.text().includes('바뀐 상태를 다시 읽지 못했습니다'), '알림');
  assert.ok(s.text().includes('반려했습니다'));
  assert.ok(s.text().includes('가짜 공연'), '받아 둔 상세가 사라졌다');
  assert.equal(s.button('반려').props.disabled, true);
});

test('FE-T50 반려의 답을 듣지 못하면 하지 못했다고 적지 않고, 지금 상태를 다시 읽는다', async (t) => {
  const s = await openCancellation(t, serverOf({ [`GET ${ONE}`]: ok(request()), [`POST ${ONE}/rejections`]: offline }));
  s.server.routes[`GET ${ONE}`] = ok(request({ status: 'REJECTED' }));
  await reject(s);
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.ok(!s.text().includes('처리하지 못했습니다'));
  assert.equal(s.server.count('GET', ONE), 2);
  assert.equal(s.server.count('POST', `${ONE}/rejections`), 1);
});
