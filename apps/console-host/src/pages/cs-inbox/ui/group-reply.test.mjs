// SCR-045 몰린 문의 묶어 답하기(R-T57, ADR-0709). 진짜 화면을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/unanswered-inquiries';
const SEND = '/v1/ops/inquiry-group-replies';
const inquiry = (n) => ({ caseId: `0194f065-0000-7000-8000-00000000000${n}`, number: `Q-2612-000${n}`, category: 'ENTRY', title: `입장 문의 ${n}`, createdAt: '2026-12-31T00:00:00.000Z', isFollowUp: false });
const WAITING = [inquiry(1), inquiry(2), inquiry(3)];

const openInbox = (t, { role = 'cs_agent', routes = {}, wide = true } = {}) =>
  open(t, {
    pathname: '/cs/inbox',
    wide,
    server: serverOf({
      'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '준', designations: [] }),
      'GET /v1/ops/cases': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/approval-requests': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/admin-accounts': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/events': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/notification-deliveries': ok({ items: [], nextCursor: null }),
      [`GET ${LIST}`]: ok({ items: WAITING, hasMore: false }),
      ...routes,
    }),
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const router = createMemoryRouter([{ path: '/cs/inbox', element: createElement(ConnectedPage) }], { initialEntries: ['/cs/inbox'] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
const fieldOf = (s, label) => s.all((n) => n.tag === 'label' && textOf(n).startsWith(label)).flatMap((l) => s.all((n) => ['input', 'select', 'textarea'].includes(n.tag) && l.contains(n)))[0];
const boxOf = (s, label) => s.all((n) => n.tag === 'input' && n.getAttribute('aria-label') === label)[0];
const sent = (s) => s.server.calls.filter((c) => c.method === 'POST' && c.path === SEND);

async function findEntry(s) {
  await s.until(() => s.text().includes('몰린 문의 묶어 답하기'), '묶어 답하기 칸');
  await s.change(fieldOf(s, '문의 유형'), 'ENTRY');
  await s.until(() => s.text().includes('입장 문의 1'), '문의 목록');
}

test('R-T57 ⑩ 고른 문의에만, 몇 건에 가는지 확인한 뒤에 보낸다', async (t) => {
  const s = await openInbox(t, { routes: { [`POST ${SEND}`]: ok({ results: [0, 2].map((i) => ({ caseId: WAITING[i].caseId, result: i === 0 ? 'SENT' : 'ALREADY_ANSWERED' })) }) } });
  await findEntry(s);
  await s.click(s.button('고른 0건에 답변하기'));
  assert.match(s.alerts(), /답할 문의를 골라 주세요/);
  await s.check(boxOf(s, '입장 문의 1 고르기'));
  await s.check(boxOf(s, '입장 문의 3 고르기'));
  await s.click(s.button('인사말 넣기'));
  await s.click(s.button('고른 2건에 답변하기'));
  assert.match(s.alerts(), /인사말 사이에 답을 적어 주세요/);
  await s.change(fieldOf(s, '고른 분들께 보낼 답변'), '입장은 90분 전부터입니다');
  await s.click(s.button('고른 2건에 답변하기'));
  assert.match(s.text(), /2건에 보냅니다/);
  assert.equal(sent(s).length, 0, '확인하기 전에는 보내지 않는다');
  await s.click(s.button('보내기'));
  await s.until(() => s.text().includes('1건에 답변을 보냈습니다. 1건은 이미 답했거나 닫힌 문의라 보내지 않았습니다'), '결과');
  assert.deepEqual(JSON.parse(sent(s)[0].body), { caseIds: [WAITING[0].caseId, WAITING[2].caseId], body: '입장은 90분 전부터입니다' });
});

test('R-T57 ⑪ 못 보낸 건이 있으면 같은 요청을 같은 키로 다시 보내고, 글은 고칠 수 없다', async (t) => {
  let isDown = true;
  const answer = (request) => ok({ results: WAITING.map(({ caseId }, i) => ({ caseId, result: isDown && i === 1 ? 'FAILED' : 'SENT' })) })(request);
  const s = await openInbox(t, { routes: { [`POST ${SEND}`]: answer } });
  await findEntry(s);
  await s.check(boxOf(s, '보이는 문의 모두 고르기'));
  await s.change(fieldOf(s, '고른 분들께 보낼 답변'), '확인했습니다');
  await s.click(s.button('고른 3건에 답변하기'));
  await s.click(s.button('보내기'));
  await s.until(() => s.alerts().includes('1건은 보내지 못했습니다'), '일부 실패');
  assert.equal(fieldOf(s, '고른 분들께 보낼 답변').props.disabled, true);
  isDown = false;
  await s.click(s.button('못 보낸 1건 다시 보내기'));
  await s.until(() => s.text().includes('3건에 답변을 보냈습니다'), '모두 보냄');
  const [first, second] = sent(s);
  assert.equal(second.body, first.body);
  assert.equal(second.headers['idempotency-key'], first.headers['idempotency-key']);
});

for (const [who, options] of [['CS 책임자', { role: 'cs_lead' }], ['휴대폰', { wide: false }]]) {
  test(`R-T57 ⑫ ${who}에는 묶어 답하는 칸이 없다`, async (t) => {
    const s = await openInbox(t, options);
    await s.until(() => s.text().includes('알림 미도달 건'), '화면');
    assert.ok(!s.text().includes('몰린 문의 묶어 답하기'));
  });
}
