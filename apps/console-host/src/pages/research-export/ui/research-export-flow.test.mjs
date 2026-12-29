// 연구 리플레이 화면의 흐름(SCR-069, LCH-330). 진짜 화면을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf } from '../../../shared/lib/test-render.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const X = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e99';
const EXPORTS = '/v1/ops/research-exports';
const EVENT = { eventId: E, title: 'LUMEN 콘서트', startsAt: '2026-10-25T09:00:00.000Z', openAt: '2026-10-14T11:00:00.000Z', saleEndsAt: '2026-10-24T09:00:00.000Z', status: 'ON_SALE' };

async function openPage(t, { designations = ['PSEUDONYM_HANDLER'], routes = {}, url = `/research-exports?event=${E}` } = {}) {
  const server = serverOf({ 'GET /v1/ops/events': ok({ items: [EVENT], hasMore: false }), ...routes });
  let router;
  const s = await open(t, {
    pathname: '/research-exports',
    server,
    wide: true,
    screen: async () => {
      const { useHostStore } = await import('@/features/preview-host');
      useHostStore.getState().setSession({ name: '수진', initial: '수', email: 's@peaket.example', role: 'commander', designations });
      const { Page } = await import('./Page.tsx');
      const client = await freshQueryClient();
      router = createMemoryRouter([{ path: '/research-exports', element: createElement(Page) }], { initialEntries: [url] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  return Object.assign(s, { address: () => router.state.location.search });
}
const field = (s, label) => s.all((n) => n.tag === 'label').find((n) => n.children[0]?.children?.[0] === label)?.querySelector('textarea');
const posts = (s) => s.server.calls.filter((c) => c.method === 'POST');

test('SCR-069 답이 끊기면 실패라고 단정하지 않고, 같은 내용을 다시 보내면 같은 멱등 키를 써 하루 횟수를 두 번 쓰지 않는다', async (t) => {
  const s = await openPage(t, { routes: { [`POST ${EXPORTS}`]: offline } });
  await s.change(field(s, '사유(필수)'), '기준값 확인');
  await s.click(s.button('연구 내보내기 만들기'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름 안내');
  s.server.routes[`POST ${EXPORTS}`] = ok({ exportId: X });
  await s.click(s.button('연구 내보내기 만들기'));
  await s.until(() => s.text().includes('내보내기를 요청했습니다'), '만듦');
  const keys = posts(s).map((c) => c.headers['idempotency-key']);
  assert.equal(new Set(keys).size, 1);
  assert.deepEqual(JSON.parse(posts(s).at(-1).body), { eventId: E, fromMs: 0, toMs: 1_800_000, reason: '기준값 확인' });
  const link = s.all((n) => n.tag === 'a' && (n.getAttribute('href') ?? '').includes(X))[0];
  assert.equal(link.getAttribute('rel'), 'noopener');
  // 새로 고쳐도 여는 링크가 남게 주소에 둔다
  assert.match(s.address(), new RegExp(X));
});

test('SCR-069 주소에 남은 내보내기는 그 회차에서만 링크로 보인다', async (t) => {
  const s = await openPage(t, { url: `/research-exports?event=${E}&exportOf=${X}&export=${X}` });
  assert.match(s.text(), /LUMEN 콘서트/);
  assert.ok(!s.text().includes('내보내기를 요청했습니다'));
});

test('SCR-069 두 지정을 함께 가진 사람에게는 가명정보 취급자 지정이 없다고 하지 않고 진짜 까닭을 보인다', async (t) => {
  const s = await openPage(t, { designations: ['PSEUDONYM_HANDLER', 'FRAUD_INVESTIGATOR'] });
  assert.ok(s.alerts().includes('부정 거래 조사관 지정이 함께 있으면'));
  assert.equal(s.buttons('연구 내보내기 만들기').length, 0);
});

test('SCR-069 회차를 고르지 않았으면 양식 대신 회차 고르기만 보이고, 고르면 그 회차의 양식이 열린다', async (t) => {
  // 앞 시험이 고른 회차를 화면끼리 이어 쓰는 저장소가 기억한다
  const { setLiveEvent } = await import('../../../shared/api/live/index.ts');
  setLiveEvent(null);
  const s = await openPage(t, { url: '/research-exports' });
  await s.until(() => s.buttons(/^LUMEN 콘서트/).length === 1, '회차 목록');
  assert.equal(s.buttons('연구 내보내기 만들기').length, 0);
  assert.equal(s.all((n) => n.tag === 'textarea').length, 0);
  await s.click(s.button(/^LUMEN 콘서트/));
  await s.until(() => s.buttons('연구 내보내기 만들기').length === 1, '양식');
  assert.match(s.address(), new RegExp(E));
});
