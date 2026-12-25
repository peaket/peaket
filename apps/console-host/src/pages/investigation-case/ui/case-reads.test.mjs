// SCR-071 사건 작업대의 읽기(FE-T50, LCH-310, UI-03, ADR-0600). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const ONE = '/v1/ops/fraud-cases/case-1';
const BUNDLES = '/v1/ops/evidence-bundles';
const fraudCase = (over = {}) => ({ caseId: 'case-1', eventId: 'event-1', status: 'INVESTIGATING', reasonCategory: 'MACRO_BOT', version: 3, members: [], events: [], investigatorOpinion: '첫 의견', cancelDeadlineAt: '2027-01-01T00:00:00.000Z', ...over });

async function openCase(t, routes = {}) {
  const server = serverOf({
    [`GET ${ONE}`]: ok(fraudCase()),
    [`GET ${ONE}/graph`]: ok({ nodes: [{ nodeId: 'ip-1', kind: 'IP', label: '203.0.113.x' }], edges: [], truncated: false }),
    [`GET ${BUNDLES}`]: ok({ items: [], nextCursor: null }),
    ...routes,
  });
  let client;
  const s = await open(t, {
    pathname: '/investigations/case-1',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      client = await freshQueryClient();
      const router = createMemoryRouter([{ path: '/investigations/:caseId', element: createElement(ConnectedPage) }], { initialEntries: ['/investigations/case-1'] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중입니다'), '읽기');
  return Object.assign(s, { client });
}

test('FE-T50 사건을 열면 사건·그래프·증거 묶음을 1번씩 묻고, 창으로 돌아와도 다시 묻지 않아 쓰던 의견이 남는다', async (t) => {
  const s = await openCase(t);
  const opinion = () => s.all((n) => n.getAttribute('aria-label') === '조사관 의견')[0];
  assert.equal(opinion().value, '첫 의견');
  await s.change(opinion(), '쓰던 의견');
  await leaveAndReturn(s);
  assert.equal(opinion().value, '쓰던 의견');
  assert.deepEqual([ONE, `${ONE}/graph`, BUNDLES].map((path) => s.server.count('GET', path)), [1, 1, 1]);
});

test('LCH-310 그래프만 읽지 못하면 그 자리에 까닭을 두고 나머지를 그린다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}/graph`]: status(403) });
  assert.ok(s.text().includes('사건 작업대'));
  assert.ok(s.text().includes('그래프 없음'));
});

test('UI-03 사유를 남기고 연 IP 원문은 캐시에 들어가지 않는다', async (t) => {
  const s = await openCase(t, { [`POST ${ONE}/ip-reveals`]: ok({ items: [{ nodeId: 'ip-1', ip: '203.0.113.77' }] }) });
  await s.check(s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')[0]);
  await s.change(s.all((n) => n.getAttribute('aria-label') === 'IP 원문 사유')[0], '분쟁 조사 때문에 확인합니다');
  await s.click(s.button('IP 원문 열기'));
  await s.until(() => s.text().includes('203.0.113.77'), '원문');
  assert.ok(!JSON.stringify(s.client.getQueryCache().getAll().map((q) => q.state.data)).includes('203.0.113.77'));
  assert.ok(!JSON.stringify(s.client.getMutationCache().getAll().map((m) => m.state.data ?? null)).includes('203.0.113.77'));
});
