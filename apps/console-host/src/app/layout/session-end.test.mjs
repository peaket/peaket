// 셸의 유휴 경고·만료, 쉬는 갱신, 로그아웃 실패(FE-T23, SCR-028, POL-019, ADR-0079 결정 11·12, ADR-0505 결정 4, ADR-0508 결정 4).
// 진짜 셸을 열고 시계와 서버의 답만 바꾼다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../shared/lib/test-render.mjs';

const ME = '/v1/ops/auth/sessions/me';
const TOKENS = '/v1/ops/auth/access-tokens';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** 갱신한 때는 모듈이 기억하므로 시험마다 하루씩 뒤에서 시작한다 */
let now = Date.now();
const SESSION = { adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', role: 'commander', displayName: '민호', emailMasked: 'mi***@ops.peaket.example', designations: [] };

globalThis.EventSource ??= class extends EventTarget {
  close() {}
};
globalThis.document ??= { visibilityState: 'visible', title: '', addEventListener() {} };

/** 방금 로그인한 셸을 연다. 시계는 pass로만 간다 */
async function openShell(t, routes = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: (now += DAY) });
  const server = serverOf({ [`GET ${ME}`]: ok(SESSION), [`POST ${TOKENS}`]: status(204), [`DELETE ${ME}`]: status(204), ...routes });
  let router;
  const s = await open(t, {
    pathname: '/audit',
    search: '?event=e1',
    server,
    wide: true,
    screen: async () => {
      document.body.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
      window.scrollTo = () => {};
      const { ConsoleLayout } = await import('./ConsoleLayout.tsx');
      const { forgetSessionTouched, markHumanInput, markSessionTouched } = await import('../../shared/lib/session-clock.ts');
      forgetSessionTouched();
      markSessionTouched();
      markHumanInput();
      router = createMemoryRouter(
        [{ path: '/login', element: createElement('p', null, '로그인 화면') }, { element: createElement(ConsoleLayout), children: [{ path: '/audit', element: createElement('h1', null, '감사 화면') }] }],
        { initialEntries: ['/audit?event=e1'] },
      );
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => s.text().includes('감사 화면'), '셸');
  return Object.assign(s, {
    where: () => `${router.state.location.pathname}${router.state.location.search}`,
    refreshes: () => server.count('POST', TOKENS),
    async pass(ms) {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  });
}
const BACK = encodeURIComponent('/audit?event=e1');

test('FE-T23 ④ 58분이 지나면 경고하고, [계속 사용]은 한 번 갱신해 처음부터 다시 센다', async (t) => {
  const s = await openShell(t);
  await s.pass(57 * MIN);
  assert.ok(!s.text().includes('2분 뒤 자동으로 잠깁니다'));
  await s.pass(MIN);
  assert.ok(s.text().includes('2분 뒤 자동으로 잠깁니다'));
  assert.equal(s.refreshes(), 0, '사람 입력 없이 갱신했다');
  await s.click(s.button('계속 사용'));
  assert.equal(s.refreshes(), 1);
  assert.ok(!s.text().includes('2분 뒤 자동으로 잠깁니다'));
  await s.pass(57 * MIN);
  assert.ok(s.text().includes('감사 화면'));
});

test('FE-T23 ⑤ 60분이 지나면 까닭과 보던 화면을 싣고 로그인 화면으로 보낸다', async (t) => {
  const s = await openShell(t);
  await s.pass(60 * MIN);
  await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
  assert.equal(s.where(), `/login?notice=expired&next=${BACK}`);
});

test('FE-T23 ⑥ 갱신한 지 5분이 지난 뒤 누르면 미리 갱신한다', async (t) => {
  const s = await openShell(t);
  await s.pass(4 * MIN);
  await s.key('a');
  assert.equal(s.refreshes(), 0);
  await s.pass(MIN);
  await s.key('a');
  assert.equal(s.refreshes(), 1);
});

test('FE-T23 ⑦ 사람 입력이 없으면 401을 받아도 갱신하지 않고 쉬는 중이라 알리며, 누르면 이어 받는다', async (t) => {
  const s = await openShell(t);
  // 이 탭이 한 번 갱신한 뒤로는 입력이 없다
  await s.pass(5 * MIN);
  await s.key('a');
  const before = s.refreshes();
  await s.pass(16 * MIN);
  const { refreshIfActive } = await import('../../shared/api/refresh.ts');
  assert.equal(await refreshIfActive(), 'failed');
  await s.settle();
  assert.equal(s.refreshes(), before);
  assert.ok(s.text().includes('실시간 갱신을 쉬고 있습니다'));
  await s.click(s.button('다시 받기'));
  assert.equal(s.refreshes(), before + 1);
  assert.ok(!s.text().includes('실시간 갱신을 쉬고 있습니다'));
});

test('SCR-028 쓰던 중에 서버가 세션을 끝냈으면 한 번 갱신해 보고, 유휴라고 하지 않은 채 로그인 화면으로 보낸다', async (t) => {
  const s = await openShell(t);
  Object.assign(s.server.routes, { [`POST ${TOKENS}`]: status(401, 'refresh-token-invalid'), 'GET /v1/ops/alerts': status(401) });
  const { reloadAlerts } = await import('../../shared/api/live/connection.ts');
  reloadAlerts();
  await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
  assert.equal(s.refreshes(), 1);
  assert.equal(s.where(), `/login?notice=ended&next=${BACK}`);
});

const logout = async (s) => {
  if (s.buttons('로그아웃').length === 0) await s.click(s.buttons(/계정|민호/)[0]);
  await s.click(s.button('로그아웃'));
};

for (const [what, answer] of [['503', status(503)], ['403', status(403, 'forbidden')]]) {
  test(`SCR-028 로그아웃이 ${what}이면 화면에 남아 알리고, [다시 시도]가 되면 보던 화면을 잊고 로그인 화면으로 간다`, async (t) => {
    const s = await openShell(t, { [`DELETE ${ME}`]: answer });
    await logout(s);
    await s.until(() => s.alerts().includes('로그아웃하지 못했습니다'), '실패 글');
    assert.equal(s.where(), '/audit?event=e1');
    s.server.routes[`DELETE ${ME}`] = status(204);
    await s.click(s.button('다시 시도'));
    await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
    assert.equal(s.where(), '/login');
  });
}

test('SCR-028 접근 토큰만 끝난 채 로그아웃하면 갱신해 서버 세션을 끝내고, 이미 끝난 세션이면 그대로 로그인 화면으로 간다', async (t) => {
  await t.test('접근 토큰만 끝났다', async (t1) => {
    let fresh = false;
    const s = await openShell(t1, { [`POST ${TOKENS}`]: () => ((fresh = true), status(204)()), [`DELETE ${ME}`]: () => status(fresh ? 204 : 401)() });
    await logout(s);
    await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
    assert.equal(s.server.count('DELETE', ME), 2);
  });
  await t.test('이미 끝났다', async (t2) => {
    const s = await openShell(t2, { [`POST ${TOKENS}`]: status(401), [`DELETE ${ME}`]: status(401) });
    await logout(s);
    await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
    assert.equal(s.where(), '/login');
    assert.equal(s.server.count('DELETE', ME), 1);
  });
});
