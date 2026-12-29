// SCR-048 ⑧ 공연 그림의 읽기·열람·조치(FE-T50, IMG-43~48, ADR-0582 결정 6, ADR-0600). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const FIND = '/v1/ops/productions';
const LIST = `${FIND}/prod-1/images`;
const image = (over = {}) => ({ imageId: 'img-1', kind: 'POSTER', alt: '겨울 포스터', order: 0, takenDownAt: null, hidden: false, preview: 'https://img.test/production/img-1/320.webp', takedowns: [], ...over });
const record = (over = {}) => ({ takedownId: 't-1', basis: 'RIGHTS', reason: '사용 허락 없음', takenDownAt: '2026-12-25T01:00:00.000Z', takenDownBy: 'aaaaaaaa-0000', restoredAt: null, restoredBy: null, restoreReason: null, ...over });
const down = (over = {}) => image({ takenDownAt: '2026-12-25T01:00:00.000Z', hidden: true, preview: null, takedowns: [record()], ...over });
const page = (...images) => ok({ productionId: 'prod-1', title: '겨울 콘서트', images });
const server = (images, routes = {}) => serverOf({ [`GET ${LIST}`]: page(...images), ...routes });

async function openImages(t, srv, { role = 'cs_agent', path = '/production-images/prod-1', wide = true } = {}) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '다은', initial: '다', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const [pathname, search = ''] = path.split('?');
  const s = await open(t, {
    pathname,
    search: search && `?${search}`,
    server: srv,
    wide,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: '/production-images', element }, { path: '/production-images/:productionId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중') && !s.text().includes('찾는 중'), '읽기');
  return s;
}
const pictures = (s) => s.all((n) => n.tag === 'img').map((n) => n.props.src);
const fill = async (s, reason, basis) => {
  if (basis) await s.change(s.all((n) => n.tag === 'select')[0], basis);
  await s.change(s.all((n) => n.tag === 'textarea')[0], reason);
};

test('IMG-43 이름으로 찾아 고르고, 회차 ID를 달고 넘어오면 바로 찾는다', async (t) => {
  const s = await openImages(t, serverOf({ [`GET ${FIND}`]: ok({ items: [{ productionId: 'prod-1', title: '겨울 콘서트', promoterName: '(주)피켓', saleReview: 'APPROVED', takenDownCount: 1 }], hasMore: false }), [`GET ${LIST}`]: page(image()) }), { path: '/production-images?q=event-1' });
  assert.equal(s.server.count('GET', FIND), 1);
  assert.match(s.server.calls.find((c) => c.path === FIND).query, /q=event-1/);
  assert.match(s.text(), /겨울 콘서트.*\(주\)피켓 · 승인됨 · 내린 그림 1장/s);
  await s.click(s.all((n) => n.tag === 'a')[0]);
  await s.until(() => s.server.count('GET', LIST) === 1, '그림 목록');
});

test('IMG-44 비공개 그림은 눌러야 보이고, 누를 때마다 한 번만 요청하며, 가리면 다시 눌러야 한다', async (t) => {
  const VIEW = '/v1/ops/production-images/img-1/views';
  const s = await openImages(t, server([down()], { [`POST ${VIEW}`]: ok({ image: 'data:image/webp;base64,AAAA' }) }), { role: 'operator' });
  assert.deepEqual([pictures(s), s.server.count('POST', VIEW)], [[], 0]);
  await leaveAndReturn(s);
  assert.equal(s.server.count('GET', LIST), 1);
  await s.click(s.button('그림 보기(열람 기록이 남습니다)'));
  await s.until(() => pictures(s).length === 1, '그림');
  assert.deepEqual([pictures(s), s.server.count('POST', VIEW)], [['data:image/webp;base64,AAAA'], 1]);
  await s.click(s.button('다시 가리기'));
  assert.deepEqual([pictures(s), s.server.count('POST', VIEW)], [[], 1]);
  s.server.routes[`POST ${VIEW}`] = status(503);
  await s.click(s.button('그림 보기(열람 기록이 남습니다)'));
  await s.until(() => s.alerts() !== '', '실패');
  assert.deepEqual(pictures(s), []);
});

test('IMG-45 근거와 까닭이 있어야 내리고, 답이 오면 목록을 다시 읽어 그 값으로 그린다', async (t) => {
  const DOWN = '/v1/ops/production-images/img-1/takedown';
  const s = await openImages(t, server([image()], { [`POST ${DOWN}`]: ok({ takenDown: true }) }));
  await s.click(s.button('내리기'));
  await s.click(s.button('내립니다'));
  assert.match(s.alerts(), /근거를 골라/);
  await fill(s, '   ', 'RIGHTS');
  await s.click(s.button('내립니다'));
  assert.match(s.alerts(), /까닭을 적어/);
  assert.equal(s.server.count('POST', DOWN), 0);
  await fill(s, ' 사용 허락 없음 ');
  s.server.routes[`GET ${LIST}`] = page(down());
  await s.click(s.button('내립니다'));
  await s.until(() => s.text().includes('내려감'), '내려간 뒤');
  const [sent] = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(typeof sent.body === 'string' ? JSON.parse(sent.body) : sent.body, { basis: 'RIGHTS', reason: '사용 허락 없음' });
  assert.deepEqual([s.server.count('GET', LIST), pictures(s)], [2, []]);
  assert.match(s.text(), /권리 침해.*사용 허락 없음/s);
});

test('IMG-46 답을 듣지 못하면 처리됐는지 모른다고 하고, 저절로 다시 보내지 않으며, 지금 상태를 다시 읽는다', async (t) => {
  const BACK = '/v1/ops/production-images/img-1/restoration';
  const s = await openImages(t, server([down()], { [`POST ${BACK}`]: offline }));
  await s.click(s.button('되돌리기'));
  await fill(s, '문제 없음');
  s.server.routes[`GET ${LIST}`] = page(image({ takedowns: [record({ restoredAt: '2026-12-25T02:00:00.000Z', restoredBy: 'bbbbbbbb-0000', restoreReason: '문제 없음' })] }));
  await s.click(s.button('되돌립니다'));
  await s.until(() => s.text().includes('되돌림'), '다시 읽은 상태');
  assert.match(s.alerts(), /처리되었는지 알 수 없습니다/);
  assert.equal(s.server.count('POST', BACK), 1);
  assert.equal(s.button('내리기') !== undefined, true);
});

test('IMG-47 조치한 뒤 다시 읽지 못하면 앞 목록을 지금 것처럼 보이지 않는다', async (t) => {
  const s = await openImages(t, server([image()], { 'POST /v1/ops/production-images/img-1/takedown': ok({ takenDown: true }) }));
  await s.click(s.button('내리기'));
  await fill(s, '까닭', 'POLICY');
  s.server.routes[`GET ${LIST}`] = status(403);
  await s.click(s.button('내립니다'));
  await s.until(() => s.text().includes('지금 상태를 읽지 못했습니다'), '실패 안내');
  assert.deepEqual([pictures(s), s.buttons('내리기').length], [[], 0]);
});

test('IMG-48 operator와 휴대폰은 보기만 하고, viewer는 묻지도 않는다', async (t) => {
  for (const [role, wide] of [['operator', true], ['commander', true], ['cs_agent', false]]) {
    await t.test(`${role} ${wide ? '데스크톱' : '휴대폰'}`, async (tt) => {
      const s = await openImages(tt, server([image(), down({ imageId: 'img-2', kind: 'DETAIL' })]), { role, wide });
      assert.equal(pictures(s).length, 1);
      assert.deepEqual([s.buttons('내리기').length, s.buttons('되돌리기').length], [0, 0]);
    });
  }
  await t.test('viewer', async (tt) => {
    const s = await openImages(tt, server([image()]), { role: 'viewer', path: '/production-images/prod-1?q=겨울' });
    assert.equal(s.server.calls.filter((c) => c.path.startsWith(FIND)).length, 0);
    assert.match(s.text(), /메뉴에 없습니다/);
  });
});

test('IMG-49 그림을 누르면 가장 큰 그림을 화면 가득 열고, 확대·전체 보기·닫기를 할 수 있다', async (t) => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => delete globalThis.ResizeObserver);
  const s = await openImages(t, server([image({ enlarged: 'https://img.test/production/img-1/1280.webp' })]));
  await s.click(s.all((n) => n.props.className === 'image-open')[0]);
  assert.ok(pictures(s).includes('https://img.test/production/img-1/1280.webp'));
  assert.match(s.text(), /100%/);
  await s.click(s.all((n) => n.getAttribute('aria-label') === '확대')[0]);
  assert.match(s.text(), /140%/);
  await s.click(s.button('전체 보기'));
  assert.match(s.text(), /100%/);
  await s.click(s.button('닫기'));
  assert.deepEqual(pictures(s), ['https://img.test/production/img-1/320.webp']);
});
