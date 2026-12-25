// SCR-045 CS 처리함의 읽기와 쓰기 뒤의 화면(FE-T50, R-T51, ADR-0600). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const CASES = '/v1/ops/cases';
const ONE = `${CASES}/case-1`;
const APPROVALS = '/v1/ops/approval-requests';
const csCase = (over = {}) => ({ caseId: 'case-1', kind: 'DISPUTE', category: null, targetRef: 'order-1', status: 'OPEN', assignee: null, dueAt: null, dueState: 'NONE', createdAt: '2026-12-20T00:00:00.000Z', version: 7, ...over });
const inboxServer = (role = 'cs_lead', routes = {}) =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${CASES}`]: ok({ items: [csCase()], nextCursor: null }),
    [`GET ${ONE}`]: ok(csCase()),
    'GET /v1/ops/notification-deliveries': ok({ items: [], nextCursor: null }),
    ...routes,
  });

async function openInbox(t, server, path = '/cs/inbox/case-1') {
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/cs/inbox', element }, { path: '/cs/inbox/:caseId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return Object.assign(s, { goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}

test('FE-T50 건을 열고 목록으로 돌아가도 목록은 1번만 묻고, 창으로 돌아와도 건 상세를 다시 묻지 않는다', async (t) => {
  const s = await openInbox(t, inboxServer());
  await leaveAndReturn(s);
  await s.goTo('/cs/inbox');
  assert.deepEqual([s.server.count('GET', CASES), s.server.count('GET', ONE)], [1, 1]);
});

test('R-T51 ① viewer에게는 안내만 보이고 처리함을 묻지 않는다', async (t) => {
  const s = await openInbox(t, inboxServer('viewer'));
  assert.ok(s.text().includes('CS 처리함은 CS 담당자와 operator·commander가 씁니다'));
  assert.deepEqual(s.server.calls.filter((c) => c.path.startsWith(CASES)), []);
});

test('R-T51 ② 배정하면 답의 새 판을 받아 두어, 상세를 다시 묻지 않고 다음 갱신에 그 판을 싣는다', async (t) => {
  const answers = [csCase({ assignee: 'admin-1', version: 8 }), csCase({ assignee: 'admin-1', status: 'IN_PROGRESS', version: 9 })];
  const s = await openInbox(t, inboxServer('cs_lead', { [`PATCH ${ONE}`]: () => ok(answers.shift())() }));
  await s.click(s.button(/나에게 배정/));
  await s.click(s.button(/진행 중으로|진행 중/));
  assert.deepEqual(s.server.calls.filter((c) => c.method === 'PATCH').map((c) => c.headers['if-match']), ['"7"', '"8"']);
  assert.equal(s.server.count('GET', ONE), 1);
});

test('LOOKUP ① 이어진 승인을 못 읽으면 없음이 아니라 확인하지 못했다고 보이고, 다시 불러오면 찾는다', async (t) => {
  const abuse = csCase({ kind: 'ABUSE_FLAG', targetRef: 'account-1' });
  const s = await openInbox(t, inboxServer('cs_lead', { [`GET ${ONE}`]: ok(abuse), [`GET ${APPROVALS}`]: status(404, 'not-found') }));
  assert.ok(s.text().includes('이어진 승인 업무가 있는지 확인하지 못했습니다'));
  s.server.routes[`GET ${APPROVALS}`] = ok({ items: [], nextCursor: null });
  await s.click(s.button('다시 불러오기'));
  await s.until(() => !s.text().includes('이어진 승인 업무가 있는지 확인하지 못했습니다'), '다시 찾기');
});

test('FE-T50 배정의 답을 듣지 못하면 하지 못했다고 적지 않고 지금 상태를 다시 읽는다', async (t) => {
  const s = await openInbox(t, inboxServer('cs_lead', { [`PATCH ${ONE}`]: offline }));
  await s.click(s.button(/나에게 배정/));
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.ok(!s.text().includes('처리하지 못했습니다'));
  assert.equal(s.server.count('GET', ONE), 2);
});

// purchase-svc가 실제로 보내는 본문과 같은 표다(두 서비스의 계약 시험 P-T75 ①도 이 파일을 읽는다)
const SENT = JSON.parse(readFileSync(new URL('../../../../../../services/purchase-svc/test/fixtures/cs-case-bodies.json', import.meta.url), 'utf8')).cases;

test('R-T51 ⑦ 환불 대기 건을 열면 손으로 환급하지 말라는 안내가 상담사에게 보이고, 배정한 뒤에도 남는다', async (t) => {
  const { detail } = SENT.find((c) => c.body.kind === 'REFUND_ACCOUNT_PENDING').body;
  assert.match(detail, /손으로 환급하지 마세요/);
  const refund = csCase({ kind: 'REFUND_ACCOUNT_PENDING', category: 'REFUND', detail });
  const { detail: _onlyInDetail, ...listed } = { ...refund, assignee: 'admin-1', version: 8 };
  const s = await openInbox(t, inboxServer('cs_agent', { [`GET ${ONE}`]: ok(refund), [`PATCH ${ONE}`]: ok(listed) }));
  assert.ok(s.text().includes('처리 안내') && s.text().includes(detail));
  await s.click(s.button(/나에게 배정/));
  assert.ok(s.text().includes(detail), '갱신의 답에는 안내가 없지만 화면에서 사라지지 않는다');
});

test('R-T51 ⑦ 안내는 글로만 그리고 줄바꿈과 2,000자를 지킨다', async (t) => {
  const detail = `첫 줄 <img src=x onerror=alert(1)>\n둘째 줄 ${'가'.repeat(1_950)}끝`;
  const s = await openInbox(t, inboxServer('operator', { [`GET ${ONE}`]: ok(csCase({ kind: 'PORTONE_PAYOUT_EXECUTION', detail })) }));
  const [body] = s.all((n) => n.tag === 'p' && textOf(n) === detail);
  assert.ok(body, '안내 전체가 문단 하나에 그대로 있다');
  assert.deepEqual(body.children.filter((c) => typeof c !== 'string'), [], '글이 요소가 되지 않는다');
  assert.deepEqual([body.props.style.whiteSpace, body.props.style.overflowWrap], ['pre-wrap', 'anywhere']);
});

test('R-T51 ⑦ 안내가 없는 건에는 처리 안내 자리도 없다', async (t) => {
  const s = await openInbox(t, inboxServer());
  assert.ok(s.text().includes('건 상세') && !s.text().includes('처리 안내') && !s.text().includes('근거 금액은'));
});

const SUGGESTION = '순액 81000원(판매 대금 100000원 − 환급 10000원 − 수수료·부가세)을 수기 조정으로 제안합니다.';
const adjustment = (over = {}) => csCase({ kind: 'SETTLEMENT_ADJUSTMENT_SUGGESTED', targetRef: 'statement-1', ...over });
for (const role of ['cs_lead', 'operator', 'commander']) {
  test(`R-T51 ⑦ 정산 조정 제안의 근거 금액이 ${role}에게 보인다`, async (t) => {
    const s = await openInbox(t, inboxServer(role, { [`GET ${ONE}`]: ok(adjustment({ detail: SUGGESTION })) }));
    assert.ok(s.text().includes(SUGGESTION));
    assert.ok(!s.text().includes('근거 금액은 CS 책임자가'));
  });
}

test('R-T51 ⑦ cs_agent에게는 근거 금액 대신 볼 수 있는 사람만 알리고, 다른 건에는 그 글이 없다', async (t) => {
  // 서버는 cs_agent에게 detail 칸을 싣지 않는다(R-T49 ⑩)
  const s = await openInbox(t, inboxServer('cs_agent', { [`GET ${ONE}`]: ok(adjustment()) }));
  assert.ok(s.text().includes('근거 금액은 CS 책임자가 볼 수 있습니다.'));
  assert.ok(!s.text().includes('처리 안내'));
});
