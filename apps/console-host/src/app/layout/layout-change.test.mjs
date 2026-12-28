// 창 폭이 배치의 경계(768·1280)를 넘어도 화면을 새로 만들지 않는지(SCR-029, d5 §3.9). 태블릿을 돌리면 적던 판정 사유가 사라지던 결함의 재발을 막는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf } from '../../shared/lib/test-render.mjs';

globalThis.EventSource ??= class extends EventTarget {
  close() {}
};
globalThis.document ??= { visibilityState: 'visible', title: '', addEventListener() {} };

function Draft() {
  const [text, setText] = useState('');
  return createElement('div', null, createElement('input', { id: 'draft', value: text, onChange: (e) => setText(e.target.value) }), createElement('output', null, `적은 글: ${text}`));
}

/** 폭을 바꿀 수 있는 창. min-width 조건만 안다 */
function resizableWindow(width) {
  const listeners = new Set();
  window.matchMedia = (query) => ({
    get matches() {
      return width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0);
    },
    addEventListener: (_type, cb) => listeners.add(cb),
    removeEventListener: (_type, cb) => listeners.delete(cb),
  });
  return async (next) => {
    width = next;
    await act(async () => [...listeners].forEach((cb) => cb()));
  };
}

test('SCR-029 창 폭이 데스크톱·태블릿·휴대폰 경계를 넘어도 적던 글이 남는다', async (t) => {
  let resizeTo;
  const s = await open(t, {
    pathname: '/draft',
    server: serverOf({ 'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', role: 'commander', displayName: '민호', designations: [] }) }),
    wide: true,
    screen: async () => {
      document.body.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
      window.scrollTo = () => {};
      // 휴대폰 아래 탭 막대가 제 높이를 재어 문서 여백으로 넘긴다(useStickyInset)
      document.documentElement.style = { setProperty() {}, removeProperty() {} };
      globalThis.getComputedStyle ??= () => ({ bottom: '0px' });
      resizeTo = resizableWindow(1440);
      const { ConsoleLayout } = await import('./ConsoleLayout.tsx');
      const { forgetSessionTouched, markHumanInput } = await import('../../shared/lib/session-clock.ts');
      forgetSessionTouched();
      markHumanInput();
      const router = createMemoryRouter([{ path: '/login', element: createElement('p', null, '로그인 화면') }, { element: createElement(ConsoleLayout), children: [{ path: '/draft', element: createElement(Draft) }] }], { initialEntries: ['/draft'] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => s.text().includes('민호'), '셸');
  await s.change(s.all((n) => n.id === 'draft')[0], '기상 악화로 옮깁니다');
  const isDesktop = () => s.all((n) => n.tag === 'nav' && n.props?.['aria-label'] === '관제 메뉴').length === 1;
  const isPhone = () => s.all((n) => n.tag === 'nav' && n.props?.['aria-label'] === '관제 주요 메뉴').length === 1;
  assert.ok(isDesktop());
  for (const [width, desktop, phone] of [[1024, false, false], [600, false, true], [1440, true, false]]) {
    await resizeTo(width);
    assert.deepEqual([isDesktop(), isPhone()], [desktop, phone], `${width}px 배치`);
    assert.match(s.text(), /적은 글: 기상 악화로 옮깁니다/, `${width}px에서도 적던 글이 남는다`);
  }
  // 셸이 연 실시간 연결의 재접속을 거둔다. 남기면 시험 과정이 끝나지 않는다
  const { stopLive } = await import('../../shared/api/live/connection.ts');
  stopLive();
});
