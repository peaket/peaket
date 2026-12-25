// 관제 셸과 화면이 내 세션을 한 캐시로 읽는지 본다(FE-T50 ㉚~㊱, docs/frontend.md §3.1.1, ADR-0600, SCR-028).
// 실제 셸(ConsoleLayout) 아래에 실제 화면을 열고, 요청은 서버 대역이 받은 것을 센다. 관제 흐름(EventSource)만 답이 오지 않는 대역이다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { afterEach, test } from 'node:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../shared/lib/test-render.mjs';

const ME = '/v1/ops/auth/sessions/me';
const sessionOf = (over = {}) => ({ adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', role: 'commander', displayName: '민호', designations: [], ...over });

globalThis.EventSource ??= class extends EventTarget {
  close() {}
};

// 탭 제목은 호스트 저장소가 바뀔 때마다 문서를 본다(shared/lib/title.ts). 시험이 끝나 실행부의 문서가 걷힌 뒤에도 볼 것이 있게 둔다
globalThis.document ??= { visibilityState: 'visible', title: '', addEventListener() {} };

const PAGES = [
  { path: '/me', module: 'pages/login/ui/ConnectedMe.tsx' },
  { path: '/accounts', module: 'pages/accounts/ui/ConnectedPage.tsx' },
  { path: '/notices', module: 'pages/notices/ui/ConnectedPage.tsx' },
];

async function openShell(t, server, path) {
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      // 셸은 테마를 몸체 class로 바꾼다. 실행부의 몸체에는 classList가 없다
      document.body.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
      window.scrollTo = () => {};
      const { ConsoleLayout } = await import('./ConsoleLayout.tsx');
      const children = await Promise.all(
        PAGES.map(async ({ path: at, module }) => {
          const m = await import(new URL(`../../${module}`, import.meta.url).href);
          return { path: at, element: createElement(m.ConnectedMe ?? m.ConnectedPage) };
        }),
      );
      router = createMemoryRouter([{ path: '/login', element: createElement('p', null, '로그인 화면') }, { element: createElement(ConsoleLayout), children }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  return Object.assign(s, { goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}
const asked = (s) => s.server.count('GET', ME);

afterEach(async () => {
  const { endSessionInEveryTab } = await import('@peaket/api-client/query/session');
  endSessionInEveryTab();
});

test('FE-T50 ㉚ 셸과 내 계정 화면이 함께 읽어도 세션 요청은 1번이다(전에는 2번)', async (t) => {
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: ok(sessionOf()) }), '/me');
  await s.until(() => s.text().includes('화면 테마'), '내 계정');
  assert.ok(s.text().includes('민호'));
  assert.equal(asked(s), 1);
});

test('FE-T50 ㉛ 셸과 관리 계정 화면이 함께 읽어도 세션 요청은 1번이고, 권한 밖 역할이면 계정 목록을 부르지 않는다', async (t) => {
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: ok(sessionOf({ role: 'viewer' })) }), '/accounts');
  await s.until(() => s.text().includes('민호'), '셸');
  await s.settle();
  assert.equal(asked(s), 1);
  assert.deepEqual(s.server.calls.filter((c) => c.path.startsWith('/v1/ops/admin-accounts')), []);
});

test('FE-T50 ㉜ 처음부터 세션이 없으면(401) 셸을 그리지 않고 로그인 화면으로 보낸다', async (t) => {
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: status(401) }), '/me');
  await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
  assert.equal(asked(s), 1);
});

test('FE-T50 ㉝ 화면을 옮기면 세션을 다시 읽어 바뀐 역할을 알고, 그때의 401 하나로는 로그인 화면에 보내지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T00:00:00Z') });
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: ok(sessionOf()) }), '/me');
  await s.until(() => s.text().includes('commander'), '처음 역할');

  t.mock.timers.setTime(Date.parse('2026-12-25T00:01:00Z'));
  s.server.routes[`GET ${ME}`] = ok(sessionOf({ role: 'viewer' }));
  await s.goTo('/notices');
  await s.until(() => asked(s) >= 2, '다시 읽기');
  await s.goTo('/me');
  await s.until(() => s.text().includes('viewer'), '바뀐 역할');

  t.mock.timers.setTime(Date.parse('2026-12-25T00:02:00Z'));
  s.server.routes[`GET ${ME}`] = status(401);
  const before = asked(s);
  await s.goTo('/accounts');
  await s.until(() => asked(s) > before, '다시 읽기');
  await s.settle();
  assert.ok(s.text().includes('민호'));
  assert.ok(!s.text().includes('로그인 화면'));
});

test('FE-T50 ㉞ 다른 탭에서 다른 사람이 로그인하면 이 탭의 셸도 새 세션을 물어 그 사람을 그린다', async (t) => {
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: ok(sessionOf()) }), '/me');
  await s.until(() => s.text().includes('민호'), '앞 사람');
  s.server.routes[`GET ${ME}`] = ok(sessionOf({ adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a2', displayName: '하늘' }));
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => s.text().includes('하늘'), '새 사람');
  assert.ok(!s.text().includes('민호'));
});

test('FE-T50 ㉟ 로그아웃하면 끝낸 세션을 다시 묻지 않고 로그인 화면으로 간다', async (t) => {
  const s = await openShell(t, serverOf({ [`GET ${ME}`]: ok(sessionOf()), [`DELETE ${ME}`]: status(204) }), '/me');
  await s.until(() => s.text().includes('민호'), '셸');
  if (s.buttons('로그아웃').length === 0) await s.click(s.buttons(/계정|민호/)[0]);
  await s.click(s.button('로그아웃'));
  await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
  assert.equal(s.server.count('DELETE', ME), 1);
  assert.equal(asked(s), 1);
});
