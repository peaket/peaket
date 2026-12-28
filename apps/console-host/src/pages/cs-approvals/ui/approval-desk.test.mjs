// SCR-046 승인 업무 화면의 목록·거르기·상세 자리와 역할마다의 탭(d5 §7.7). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const approval = (n, over = {}) => ({
  approvalId: `ap-${n}`, kind: 'SYSTEM_FAULT_REFUND', targetRef: `order-${n}`, amount: 10_000 * n, reasonCode: 'DUPLICATE_PAYMENT', reasonText: `근거 ${n}`, requiredApprovals: 2, approvals: [], status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'admin-9', displayName: '다은', role: 'cs_agent' }, requestedAt: `2026-12-2${n}T00:00:00.000Z`, canApprove: true, dueAt: '2026-12-31T01:00:00.000Z', version: 3, ...over,
});

async function openDesk(t, path = '/cs/approvals', { role = 'cs_lead', wide = true, ...routes } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '준', designations: [] }),
    'GET /v1/ops/admin-accounts': ok({ items: [{ adminAccountId: 'admin-5', displayName: '도윤', role: 'commander', status: 'ACTIVE' }], nextCursor: null }),
    [`GET ${LIST}`]: ok({ items: [approval(2), approval(1)], nextCursor: null }),
    [`GET ${LIST}/ap-1`]: ok(approval(1)),
    ...routes,
  });
  let router;
  const s = await open(t, {
    pathname: path.split('?')[0],
    server,
    wide,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/cs/approvals', element }, { path: '/cs/approvals/:approvalId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  const select = (label) => s.all((n) => n.tag === 'label').find((n) => n.querySelector('span')?.children.join('') === label).querySelectorAll('select')[0];
  return Object.assign(s, {
    at: () => router.state.location.pathname + router.state.location.search,
    select,
    rows: () => s.all((n) => n.tag === 'a' && /^\/cs\/approvals\/ap-/.test(n.getAttribute('href') ?? '')).map((n) => n.getAttribute('href')),
    lastQuery: () => new URLSearchParams(s.server.calls.filter((c) => c.path === LIST).at(-1).query),
  });
}

test('SCR-046 ⑩ 줄은 종류·상태·금액·요청자를 이름으로 보이고 승인 ID를 글로 보이지 않으며, 상세 주소에서도 목록이 남는다', async (t) => {
  const s = await openDesk(t, '/cs/approvals/ap-1');
  assert.deepEqual(s.rows(), ['/cs/approvals/ap-2', '/cs/approvals/ap-1']);
  const selected = s.all((n) => n.tag === 'a' && n.getAttribute('aria-current') === 'page');
  assert.deepEqual(selected.map((n) => n.getAttribute('href')), ['/cs/approvals/ap-1']);
  for (const text of ['시스템 잘못 환불', '승인 대기', '10,000원', '다은(cs_agent)', '중복 결제', '12/31(목) 10:00 KST']) assert.ok(s.text().includes(text), text);
  assert.doesNotMatch(s.text(), /ap-1|DUPLICATE_PAYMENT|2026-12-31T/);
  assert.equal(s.all((n) => n.tag === 'main').length, 0, '셸의 main 안에 main을 또 두지 않는다');
});

test('SCR-046 ⑩ 처음에는 실행 실패까지 진행 중인 업무를 묻고, 거르기를 바꾸면 주소와 서버 질의가 함께 바뀐다', async (t) => {
  const s = await openDesk(t);
  assert.deepEqual(s.lastQuery().get('status').split(','), ['REQUESTED', 'PENDING_APPROVAL', 'ESCALATED', 'APPROVED', 'EXECUTING', 'FAILED']);
  await s.click(s.button('내 승인 대기'));
  await s.settle();
  assert.deepEqual([s.at(), s.lastQuery().get('awaitingMyApproval'), s.lastQuery().get('status')], ['/cs/approvals?scope=awaiting', 'true', null]);
  await s.click(s.button('내가 요청'));
  await s.change(s.select('종류'), 'DISCRETIONARY_WAIVER');
  await s.change(s.select('상태'), 'closed');
  await s.settle();
  assert.equal(s.at(), '/cs/approvals?scope=requested&kind=DISCRETIONARY_WAIVER&status=closed');
  assert.deepEqual(['requestedByMe', 'kind', 'status'].map((k) => s.lastQuery().get(k)), ['true', 'DISCRETIONARY_WAIVER', 'DONE,REJECTED,WITHDRAWN,EXPIRED']);
  // 상세로 가는 링크가 거르기를 지킨다
  assert.ok(s.rows().every((href) => href.endsWith('?scope=requested&kind=DISCRETIONARY_WAIVER&status=closed')));
});

test('SCR-046 ⑩ [더 보기]는 커서로 다음 쪽을 이어 붙인다', async (t) => {
  const s = await openDesk(t, '/cs/approvals', { [`GET ${LIST}`]: (req) => ok(req.query.includes('cursor=c1') ? { items: [approval(1)], nextCursor: null } : { items: [approval(3), approval(2)], nextCursor: 'c1' })() });
  await s.click(s.button('더 보기'));
  await s.until(() => s.rows().length === 3, '다음 쪽');
  assert.deepEqual(s.rows(), ['/cs/approvals/ap-3', '/cs/approvals/ap-2', '/cs/approvals/ap-1']);
  assert.equal(s.buttons('더 보기').length, 0);
});

test('SCR-046 ⑩ 목록이 비었거나 읽지 못했으면 그렇다고 알리고 다음 할 일을 준다', async (t) => {
  await t.test('빈 목록', async (t1) => {
    const s = await openDesk(t1, '/cs/approvals', { [`GET ${LIST}`]: ok({ items: [], nextCursor: null }) });
    assert.ok(s.text().includes('조건에 맞는 승인 업무가 없습니다'));
    await s.click(s.button('끝난 업무까지 보기'));
    await s.settle();
    assert.equal(s.lastQuery().get('status'), null);
  });
  await t.test('읽지 못함', async (t1) => {
    const s = await openDesk(t1, '/cs/approvals', { [`GET ${LIST}`]: status(400) });
    assert.ok(s.alerts().includes('승인 업무 목록을 불러오지 못했습니다'));
    assert.doesNotMatch(s.text(), /승인 업무가 없습니다/);
    s.server.routes[`GET ${LIST}`] = ok({ items: [approval(1)], nextCursor: null });
    await s.click(s.button('목록 다시 불러오기'));
    await s.until(() => s.rows().length === 1, '다시 읽음');
  });
});

test('SCR-046 ⑪ 없거나 볼 수 없는 업무(404)는 열 수 없다고 알리고 목록으로 보내며, 장애는 다시 시도하게 한다', async (t) => {
  await t.test('404', async (t1) => {
    const s = await openDesk(t1, '/cs/approvals/ap-1?scope=awaiting', { [`GET ${LIST}/ap-1`]: status(404, 'not-found') });
    assert.ok(s.alerts().includes('이 승인 요청은 열 수 없습니다'));
    assert.equal(s.buttons('다시 시도').length, 0);
    assert.ok(s.all((n) => n.tag === 'a' && n.children.includes('요청 목록으로')).some((n) => n.getAttribute('href') === '/cs/approvals?scope=awaiting'));
  });
  await t.test('장애', async (t1) => {
    const s = await openDesk(t1, '/cs/approvals/ap-1', { [`GET ${LIST}/ap-1`]: status(400) });
    assert.ok(s.alerts().includes('승인 업무를 불러오지 못했습니다'));
    s.server.routes[`GET ${LIST}/ap-1`] = ok(approval(1));
    await s.click(s.button('다시 시도'));
    await s.until(() => s.text().includes('근거 1'), '상세');
  });
});

test('SCR-046 ⑪ 휴대폰은 목록과 상세를 하나씩 보이고, 상세에서 거르기를 지킨 목록으로 돌아간다', async (t) => {
  const s = await openDesk(t, '/cs/approvals/ap-1?scope=awaiting', { wide: false });
  assert.deepEqual([s.rows(), s.server.count('GET', LIST)], [[], 0]);
  const back = s.all((n) => n.tag === 'a' && n.children.includes('요청 목록으로'))[0];
  await s.click(back);
  await s.until(() => s.rows().length === 2, '목록');
  assert.deepEqual([s.at(), s.lastQuery().get('awaitingMyApproval'), s.text().includes('근거 1')], ['/cs/approvals?scope=awaiting', 'true', false]);
});

/** 요청 만들기는 그 요청을 할 수 있는 역할에게만 있다(settlement §9, ADR-0477 결정 6). 주소로 직접 열어도 같다 */
const TABS = [
  ['cs_agent', null],
  ['cs_lead', 'adjustment'],
  ['operator', 'tools'],
  ['commander', 'tools'],
];
for (const [role, own] of TABS) {
  test(`F-06-3 S3 ⑪ R-T55 ③ ${role}에게 열리는 요청 탭은 ${own ?? '없음'}이고, 다른 탭의 주소로 열면 목록이 보인다`, async (t) => {
    for (const tab of ['adjustment', 'tools']) {
      await t.test(tab, async (t1) => {
        const s = await openDesk(t1, `/cs/approvals?tab=${tab}`, { role });
        const forms = { adjustment: s.buttons('조정 요청').length > 0, tools: s.buttons('환불 재전송 요청').length > 0 };
        assert.deepEqual(forms, { adjustment: tab === 'adjustment' && own === 'adjustment', tools: tab === 'tools' && own === 'tools' });
        assert.equal(s.rows().length, tab === own ? 0 : 2);
      });
    }
  });
}

test('SCR-046 ⑫ commander 역할 변경은 누구를 어떤 역할로 바꾸는지 보이고, 요청자에게 없는 철회 단추를 두지 않는다', async (t) => {
  const change = { kind: 'COMMANDER_ROLE_CHANGE', targetRef: 'admin-5', requestedRole: 'operator', amount: 0, reasonCode: 'COMMANDER_ROLE_CHANGE' };
  await t.test('승인자', async (t1) => {
    const s = await openDesk(t1, '/cs/approvals/ap-1', { role: 'commander', [`GET ${LIST}/ap-1`]: ok(approval(1, change)) });
    await s.until(() => s.text().includes('도윤'), '대상 이름');
    assert.ok(s.text().includes('commander 권한을 거두고 operator로 바꿉니다'));
    assert.equal(s.button('승인').props.disabled, false);
  });
  await t.test('요청자', async (t1) => {
    const mine = approval(1, { ...change, requestedRole: 'commander', canApprove: false, requestedBy: { adminAccountId: 'admin-1', displayName: '수진', role: 'commander' } });
    const s = await openDesk(t1, '/cs/approvals/ap-1', { role: 'commander', [`GET ${LIST}/ap-1`]: ok(mine) });
    assert.ok(s.text().includes('commander 권한을 줍니다'));
    assert.deepEqual([s.button('승인').props.disabled, s.buttons(/철회|^반려/).length], [true, 0]);
    assert.match(s.described(s.button('승인')), /이 종류는 요청을 거둘 수 없으니/);
  });
});
