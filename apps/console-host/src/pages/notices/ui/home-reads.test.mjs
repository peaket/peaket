// SCR-068 홈 구성·공지 템플릿 탭의 읽기(FE-T50, ADR-0600). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const HOME = '/v1/ops/home-layout';
const SALES = '/v1/ops/sale-reviews';
const TEMPLATES = '/v1/ops/notice-templates';
const noticesServer = () =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '민호', designations: [] }),
    [`GET ${HOME}`]: ok({ version: 3, banners: [], themes: [] }),
    [`GET ${SALES}`]: ok({ items: [], nextCursor: null }),
    [`GET ${TEMPLATES}`]: ok({ items: [], nextCursor: null }),
  });
const openTab = (t, server, tab) => openConsolePage(t, { server, module: 'pages/notices/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/notices?tab=${tab}` });
const tabButton = (s, name) => s.all((n) => n.getAttribute('role') === 'tab').find((n) => JSON.stringify(n.children.filter((c) => typeof c === 'string')).includes(name));

test('FE-T50 홈 구성은 열 때 1번 읽고, 창으로 돌아와도 다시 묻지 않는다(고치던 구성을 덮지 않는다)', async (t) => {
  const s = await openTab(t, noticesServer(), 'home');
  await s.until(() => s.server.count('GET', SALES) === 1, '승인 목록');
  await leaveAndReturn(s);
  assert.deepEqual([s.server.count('GET', HOME), s.server.count('GET', SALES), s.server.count('GET', TEMPLATES)], [1, 1, 0]);
  assert.match(s.server.calls.find((c) => c.path === SALES).query, /APPROVED/);
});

test('FE-T50 템플릿 탭을 떠났다 바로 돌아오면 다시 묻지 않는다', async (t) => {
  const s = await openTab(t, noticesServer(), 'templates');
  await s.until(() => s.server.count('GET', TEMPLATES) === 1, '템플릿');
  await s.click(tabButton(s, '팬 첫 화면 꾸미기'));
  await s.click(tabButton(s, '대기실 공지'));
  assert.equal(s.server.count('GET', TEMPLATES), 1);
});
