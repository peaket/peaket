// 셸과 대시보드가 회차 준비 상태를 한 질의로 나눠 쓰는지(FE-T50, ADR-0600, docs/frontend.md §3.1.1). 전에는 셸 60초, 입장 탭 30초, T-30분 점검이 따로 물었다.
// 진짜 훅과 부품을 한 화면에 함께 열고, 시계를 멈춘 채 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { freshQueryClient, ok, open, serverOf, status } from '../../shared/lib/test-render.mjs';
import { hideTab, showTab } from '../../shared/lib/test-focus.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const READINESS = `/v1/ops/events/${E}/readiness`;
const APPROVALS = '/v1/ops/approval-requests';
const ready = (over = {}) => ({ eventId: E, stage: 'entry', schedule: { opensAt: '2026-10-01T10:00:00Z', saleEndsAt: '2026-10-24T10:00:00Z', entryOpensAt: '2026-10-25T07:30:00Z' }, items: [], preview: { verdict: 'go', failedRequired: [], failedRecommended: [] }, ...over });

/** 셸의 훅과 (있으면) 대시보드 입장 탭을 함께 연다 */
async function openTogether(t, server, { entry = false, cs = false } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-10-25T08:00:00Z') });
  const { hostActions } = await import('../../shared/model/live-host.ts');
  hostActions.scope(E);
  const { useCsApprovals, useEventInfo } = await import('./live-shell.ts');
  const { EntryLive } = await import('../../pages/dashboard/ui/live/EntryLive.tsx');
  const seen = { approvals: undefined, path: '/a' };
  const Shell = () => {
    useEventInfo(true);
    seen.approvals = useCsApprovals(cs, seen.path);
    return null;
  };
  const s = await open(t, {
    pathname: '/dashboard',
    server,
    wide: true,
    screen: async () => createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement('div', null, createElement(Shell), entry ? createElement(EntryLive, { eventId: E }) : null)),
  });
  await s.settle();
  return Object.assign(s, {
    seen,
    asked: (path = READINESS) => server.count('GET', path),
    pass: async (ms) => {
      for (let left = ms; left > 0; left -= 1_000) t.mock.timers.tick(Math.min(1_000, left));
      await s.settle();
    },
  });
}
const alertsOk = { 'GET /v1/ops/alerts': ok({ seq: 1, items: [] }) };

test('FE-T50 셸만 열려 있으면 회차 준비 상태를 1분(±20%)마다 묻고, 입장 탭이 함께 열리면 30초(±20%)마다 한 번씩만 묻는다', async (t) => {
  await t.test('셸만', async (t1) => {
    const s = await openTogether(t1, serverOf({ [`GET ${READINESS}`]: ok(ready()) }));
    assert.equal(s.asked(), 1);
    await s.pass(47_000);
    assert.equal(s.asked(), 1, '48초가 되기 전에 다시 물었다');
    await s.pass(26_000);
    assert.equal(s.asked(), 2);
  });
  await t.test('입장 탭과 함께', async (t2) => {
    const s = await openTogether(t2, serverOf({ [`GET ${READINESS}`]: ok(ready()), ...alertsOk }), { entry: true });
    assert.equal(s.asked(), 1, '함께 열린 두 곳이 따로 물었다');
    assert.ok(s.text().includes('입장 중'));
    let last = s.asked();
    // 5분 동안 30초 주기면 8~13번이다. 셸의 1분 주기가 따로 더해지면 넘는다
    for (let i = 0; i < 300; i += 1) await s.pass(1_000);
    last = s.asked() - last;
    assert.ok(last >= 8 && last <= 13, `5분에 ${last}번 물었다`);
  });
});

test('FE-T50 회차 준비 상태를 읽지 못하면 셸은 앞 단계를 지금인 것처럼 남기지 않는다', async (t) => {
  const s = await openTogether(t, serverOf({ [`GET ${READINESS}`]: ok(ready()) }));
  const { hostStore } = await import('../../shared/model/live-host.ts');
  assert.equal(hostStore.getState().eventInfo?.stage, 'entry');
  s.server.routes[`GET ${READINESS}`] = status(404, 'not-found');
  await s.pass(73_000);
  assert.equal(hostStore.getState().eventInfo, null);
});

test('FE-T50 숨긴 탭에서는 회차 준비 상태를 묻지 않고, 다시 보이면 낡은 값을 한 번 묻는다', async (t) => {
  const s = await openTogether(t, serverOf({ [`GET ${READINESS}`]: ok(ready()), ...alertsOk }), { entry: true });
  await hideTab(s);
  await s.pass(180_000);
  assert.equal(s.asked(), 1);
  await showTab(s);
  assert.equal(s.asked(), 2);
});

test('FE-T50 셸의 내 승인 수는 승인 업무가 바뀌면 다시 읽고, 읽지 못하면 앞의 수를 보이지 않는다', async (t) => {
  let count = 2;
  const s = await openTogether(t, serverOf({ [`GET ${READINESS}`]: ok(ready()), [`GET ${APPROVALS}`]: () => ok({ items: Array.from({ length: count }, (_, i) => ({ approvalId: `a-${i}` })), nextCursor: null })() }), { cs: true });
  assert.equal(s.seen.approvals, 2);
  assert.equal(s.asked(APPROVALS), 1);
  count = 1;
  const { approvalsChanged } = await import('../../shared/api/approvals-query.ts');
  const { queryClient } = await import('../../shared/api/query-client.ts');
  await approvalsChanged(queryClient);
  await s.settle();
  assert.equal(s.seen.approvals, 1);
  s.server.routes[`GET ${APPROVALS}`] = status(403, 'role-not-allowed');
  await approvalsChanged(queryClient);
  await s.settle();
  assert.equal(s.seen.approvals, null);
});

test('SCR-048 메뉴 숫자 ① 판매 승인을 기다리는 공연 수를 메뉴에 달고, 0건이거나 읽지 못하면 달지 않는다', async (t) => {
  const { liveBadges, navFor } = await import('../../shared/config/nav.ts');
  const { useWaitingSaleReviews } = await import('./live-shell.ts');
  const REVIEWS = '/v1/ops/sale-reviews';
  const badgeWith = async (t1, answer) => {
    const seen = {};
    const Shell = () => {
      seen.waiting = useWaitingSaleReviews(true);
      return null;
    };
    const server = serverOf({ [`GET ${REVIEWS}`]: answer });
    const s = await open(t1, { pathname: '/dashboard', server, screen: async () => createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(Shell)) });
    await s.until(() => server.count('GET', REVIEWS) === 1, '목록');
    await s.settle();
    return navFor('operator', [], liveBadges(seen.waiting)).flatMap((g) => g.items).find((i) => i.key === 'sale-reviews').badge?.text;
  };
  await t.test('둘', async (t1) => assert.equal(await badgeWith(t1, ok({ items: [{}, {}], nextCursor: null })), '2'));
  await t.test('한 쪽을 넘음', async (t1) => assert.equal(await badgeWith(t1, ok({ items: [{}, {}], nextCursor: 'c' })), '2+'));
  await t.test('없음', async (t1) => assert.equal(await badgeWith(t1, ok({ items: [], nextCursor: null })), undefined));
  await t.test('실패', async (t1) => assert.equal(await badgeWith(t1, status(403, 'role-not-allowed')), undefined));
});
