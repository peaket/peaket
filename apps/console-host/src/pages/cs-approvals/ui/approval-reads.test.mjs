// SCR-046 승인 업무의 조회 횟수와 쓰기 뒤의 화면(FE-T50, ADR-0600). 부정 예매 조치의 상세는 읽을 때마다 요약 열람이 기록된다(forensic-replay §6.7.5).
// 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const LIST = '/v1/ops/approval-requests';
const approval = (over = {}) => ({
  approvalId: 'ap-1',
  kind: 'TRANSFER_RECLAIM',
  targetRef: 'ticket-1',
  amount: null,
  reasonText: '양도 회수',
  requiredApprovals: 1,
  approvals: [],
  status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'admin-9', displayName: '수진', role: 'cs_agent' },
  requestedAt: '2026-12-25T00:00:00.000Z',
  canApprove: true,
  version: 3,
  ...over,
});
const approvalServer = (one, role = 'cs_lead', routes = {}) =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${LIST}`]: ok({ items: [approval()], nextCursor: null }),
    [`GET ${LIST}/ap-1`]: ok(one),
    ...routes,
  });

async function openApproval(t, server, path = '/cs/approvals/ap-1') {
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: '/cs/approvals', element }, { path: '/cs/approvals/:approvalId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return s;
}

test('FE-T50 부정 예매 조치를 열면 상세를 1번만 읽는다(전에는 두 화면이 따로 읽어 요약 열람이 2번 남았다)', async (t) => {
  const fraud = approval({ kind: 'FRAUD_ACTION', requiredApprovals: 2, summaryViewedAt: '2026-12-25T01:00:00.000Z', fraudCaseSummary: { caseId: 'case-1', accountCount: 1, ticketCount: 1 } });
  const s = await openApproval(t, approvalServer(fraud, 'commander'));
  await s.until(() => s.text().includes('사건 요약 · 읽기 전용'), '요약');
  await s.settle();
  assert.equal(s.server.count('GET', `${LIST}/ap-1`), 1);
  await leaveAndReturn(s);
  assert.equal(s.server.count('GET', `${LIST}/ap-1`), 1, '창으로 돌아온 것만으로 열람이 하나 더 남았다');
});

test('FE-T50 승인 업무 하나를 열면 목록은 읽지 않고, 목록을 열면 상세는 읽지 않는다', async (t) => {
  await t.test('하나', async (t1) => {
    const s = await openApproval(t1, approvalServer(approval()));
    assert.deepEqual([s.server.count('GET', `${LIST}/ap-1`), s.server.count('GET', LIST)], [1, 0]);
  });
  await t.test('목록', async (t2) => {
    const s = await openApproval(t2, approvalServer(approval()), '/cs/approvals');
    assert.deepEqual([s.server.count('GET', `${LIST}/ap-1`), s.server.count('GET', LIST)], [0, 1]);
  });
});

test('FE-T50 철회의 답을 화면에 바로 넣어 상세를 다시 묻지 않는다', async (t) => {
  const mine = approval({ requestedBy: { adminAccountId: 'admin-1', displayName: '민호', role: 'cs_lead' }, canApprove: false });
  const s = await openApproval(t, approvalServer(mine, 'cs_lead', { [`POST ${LIST}/ap-1/withdrawals`]: ok({ ...mine, status: 'WITHDRAWN', version: 4 }) }));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '잘못 올렸습니다');
  await s.click(s.button(/철회/));
  await s.until(() => s.text().includes('철회했습니다'), '알림');
  assert.equal(s.server.count('GET', `${LIST}/ap-1`), 1);
  assert.equal(s.button(/철회/).props.disabled, true);
});

test('FE-T50 반려의 답에는 본문이 없어 상세를 1번 다시 읽고 단추를 잠근다', async (t) => {
  const s = await openApproval(t, approvalServer(approval(), 'cs_lead', { [`POST ${LIST}/ap-1/rejections`]: ok(null) }));
  s.server.routes[`GET ${LIST}/ap-1`] = ok(approval({ status: 'REJECTED', canApprove: false, version: 4 }));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '근거가 모자랍니다');
  await s.click(s.button(/반려/));
  await s.until(() => s.text().includes('반려했습니다'), '알림');
  assert.equal(s.server.count('GET', `${LIST}/ap-1`), 2);
  assert.equal(s.button(/반려/).props.disabled, true);
});

test('FE-T50 반려의 답을 듣지 못하면 처리됐는지 모른다고 알리고 상세를 다시 읽는다', async (t) => {
  const s = await openApproval(t, approvalServer(approval(), 'cs_lead', { [`POST ${LIST}/ap-1/rejections`]: offline }));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '근거가 모자랍니다');
  await s.click(s.button(/반려/));
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.equal(s.server.count('GET', `${LIST}/ap-1`), 2);
});
