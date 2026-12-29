// SCR-066 팬 조회의 조회 횟수(FE-T50, ADR-0600, docs/frontend.md §3.1.1). 조회 하나마다 접속기록이 하나 남으므로 덜 부르지도 더 부르지도 않아야 한다.
// 진짜 연결 화면을 라우터 아래에 열고, 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const A = '0194f065-0000-7000-8000-00000000000a';
const B = '0194f065-0000-7000-8000-00000000000b';
const fan = (accountId, nickname) => ({ accountId, memberCode: 'PK7-42Q9', nickname, status: 'ACTIVE', nameMasked: '김**트', phoneMasked: '****5678', emailMasked: 'f***@example.test', identityVerifiedAt: null, loginProviders: [], mergeHistory: [], bookingRestriction: null, selfRequestCaseIds: [] });
const order = (n) => ({ orderId: `order-${n}`, orderNo: `2026-${n}`, title: `공연 ${n}`, status: 'PAID', amount: 1000, orderedAt: '2026-12-01T00:00:00.000Z' });
const EMPTY = ok({ items: [], nextCursor: null });

function fanServer({ role = 'cs_agent', ...routes } = {}) {
  return serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    ...Object.fromEntries(
      [[A, '가온'], [B, '나래']].flatMap(([id, name]) => [
        [`GET /v1/ops/fans/${id}`, ok(fan(id, name))],
        ...['orders', 'tickets', 'transfers', 'cases'].map((list) => [`GET /v1/ops/fans/${id}/${list}`, EMPTY]),
      ]),
    ),
    ...routes,
  });
}

async function openFan(t, server, path = `/customers/${A}`) {
  let router;
  let client;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      client = await freshQueryClient();
      const page = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/customers', element: page }, { path: '/customers/:accountId', element: page }, { path: '/else', element: createElement('p', null, '다른 화면') }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  return Object.assign(s, { client, router, goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}
/** 접속기록이 남는 조회(팬 자료)만, 부른 차례대로 */
const reads = (s) => s.server.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/v1/ops/fans/')).map((c) => c.path.replace('/v1/ops/fans/', '') + (c.query ?? '').replace(/^\?limit=50$/, ''));
const tab = (s, name) => s.all((n) => n.getAttribute('role') === 'tab' && n.tag === 'button').find((n) => n.children.includes(name));

test('FE-T50 계정을 열면 상세와 첫 탭만 1번씩 묻고, 탭을 오가거나 창으로 돌아와도 다시 묻지 않는다', async (t) => {
  const s = await openFan(t, fanServer());
  await s.until(() => s.text().includes('주문이 없습니다'), '주문 탭');
  assert.deepEqual(reads(s), [A, `${A}/orders`]);
  await s.click(tab(s, '티켓'));
  await s.until(() => s.text().includes('티켓이 없습니다'), '티켓 탭');
  await s.click(tab(s, '주문'));
  assert.ok(s.text().includes('주문이 없습니다'));
  await leaveAndReturn(s);
  assert.deepEqual(reads(s), [A, `${A}/orders`, `${A}/tickets`]);
});

test('FE-T50 operator에게는 볼 수 없는 주문 탭을 묻지 않고 문의·건만 1번 묻는다', async (t) => {
  const s = await openFan(t, fanServer({ role: 'operator' }));
  await s.until(() => s.text().includes('문의·건이 없습니다'), '문의·건 탭');
  assert.deepEqual(reads(s), [A, `${A}/cases`]);
});

test('FE-T50 [더 보기]를 두 번 눌러도 다음 쪽 요청은 1번이고, 받은 줄 아래에 이어진다', async (t) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const s = await openFan(t, fanServer({
    [`GET /v1/ops/fans/${A}/orders`]: async (req) => {
      if (!req.query.includes('cursor=c2')) return ok({ items: [order(1)], nextCursor: 'c2' })();
      await gate;
      return ok({ items: [order(2)], nextCursor: null })();
    },
  }));
  await s.until(() => s.text().includes('공연 1'), '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.click(s.button('더 보기'));
  release();
  await s.until(() => s.text().includes('공연 2'), '다음 쪽');
  assert.ok(s.text().includes('공연 1'));
  assert.equal(s.server.calls.filter((c) => c.path.endsWith('/orders')).length, 2);
});

test('FE-T50 다른 계정으로 옮기면 앞 계정의 값이 한 번도 보이지 않고, 화면을 떠나면 캐시에 팬 자료가 남지 않는다', async (t) => {
  const s = await openFan(t, fanServer());
  await s.until(() => s.text().includes('주문이 없습니다'), '첫 계정');
  await s.goTo(`/customers/${B}`);
  await s.until(() => s.text().includes('나래'), '다음 계정');
  assert.ok(!s.text().includes('가온'));
  await s.until(() => reads(s).length === 4, '다음 계정의 탭');
  assert.deepEqual(reads(s), [A, `${A}/orders`, B, `${B}/orders`]);
  await s.goTo('/else');
  const kept = () => s.client.getQueryCache().getAll().filter(({ queryKey: [path] }) => String(path).startsWith('/v1/ops/fans/'));
  await s.until(() => kept().length === 0, '캐시 비우기');
});

test('FE-T50 열람한 원문은 캐시에 들어가지 않고, 열람 1번에 요청은 1번이다', async (t) => {
  const path = `/v1/ops/fans/${A}/unmaskings`;
  const s = await openFan(t, fanServer({ [`POST ${path}`]: ok({ name: '김테스트', phone: '+821000005678', email: null, reason: '분쟁 접수 확인', unmaskedAt: '2026-12-02T05:00:00.000Z' }) }));
  await s.until(() => s.text().includes('주문이 없습니다'), '계정');
  await s.click(s.buttons(/열람/)[0]);
  await s.change(s.all((n) => n.tag === 'textarea')[0], '분쟁 접수 확인');
  await s.click(s.button('사유를 남기고 열기'));
  await s.until(() => s.text().includes('김테스트'), '열람한 이름');
  assert.equal(s.server.count('POST', path), 1);
  assert.ok(!JSON.stringify(s.client.getQueryCache().getAll().map((q) => q.state.data)).includes('김테스트'));
  await s.goTo(`/customers/${B}`);
  assert.ok(!s.remembers('김테스트'), '앞 계정의 원문이 남았다');
});

test('FE-T50 목록 하나가 403이면 그 까닭을 보이고 저절로 다시 묻지 않는다', async (t) => {
  const s = await openFan(t, fanServer({ [`GET /v1/ops/fans/${A}/orders`]: status(403, 'fan-list-forbidden') }));
  await s.until(() => s.text().includes('이 목록을 볼 권한이 없습니다'), '권한 글');
  await s.click(tab(s, '티켓'));
  await s.click(tab(s, '주문'));
  assert.equal(s.server.count('GET', `/v1/ops/fans/${A}/orders`), 1);
});

const hit = (accountId, nickname, memberCode) => ({ accountId, memberCode, nickname, status: 'ACTIVE', nameMasked: '김**트', phoneMasked: '****5678', emailMasked: null });
async function searchFor(s, value) {
  await s.change(s.all((n) => n.getAttribute('id') === 'fan-q')[0], value);
  await s.click(s.button('찾기'));
}

test('SCR-066 ② 이름이 같은 계정이 여럿이면 가린 목록에서 고르고, 고르면 그 계정을 연다. 찾은 이름은 주소에 없다', async (t) => {
  const s = await openFan(t, fanServer({ 'POST /v1/ops/fan-searches': ok({ items: [hit(A, '가온', 'PK7-42Q9'), hit(B, '나래', 'PK8-0002')], hasMore: false }) }), '/customers');
  await searchFor(s, '김테스트');
  await s.until(() => s.text().includes('같은 이름의 계정 2개'), '고를 목록');
  for (const shown of ['김**트', '****5678', 'PK7-42Q9', 'PK8-0002', '정상']) assert.ok(s.text().includes(shown), shown);
  assert.deepEqual(reads(s), [], '고르기 전에는 계정을 읽지 않는다');
  await s.click(s.all((n) => n.getAttribute('aria-label') === '나래 계정 열기')[0]);
  await s.until(() => s.text().includes('주문이 없습니다'), '고른 계정');
  assert.deepEqual(reads(s), [B, `${B}/orders`]);
  assert.ok(!s.text().includes('같은 이름의 계정'));
  assert.ok(!decodeURIComponent(JSON.stringify(s.router.state.location)).includes('김테스트'));
});

test('SCR-066 ② 열려 있는 계정을 목록에서 다시 골라도 목록이 걷힌다', async (t) => {
  const s = await openFan(t, fanServer({ 'POST /v1/ops/fan-searches': ok({ items: [hit(A, '가온', 'PK7-42Q9'), hit(B, '나래', 'PK8-0002')], hasMore: true }) }));
  await s.until(() => s.text().includes('주문이 없습니다'), '첫 계정');
  await searchFor(s, '김테스트');
  await s.until(() => s.text().includes('같은 이름의 계정 2개 이상'), '고를 목록');
  await s.click(s.all((n) => n.getAttribute('aria-label') === '가온 계정 열기')[0]);
  await s.until(() => s.text().includes('계정 요약'), '다시 연 계정');
  assert.ok(!s.text().includes('같은 이름의 계정'));
});

test('SCR-066 ② 휴대폰 번호의 계정이 하나면 바로 열고, 없으면 전체가 같아야 한다고 알린다', async (t) => {
  let items = [];
  const s = await openFan(t, fanServer({ 'POST /v1/ops/fan-searches': () => ok({ items, hasMore: false })() }), '/customers');
  await searchFor(s, '010-0000-5678');
  await s.until(() => s.text().includes('찾는 계정이 없습니다'), '없음');
  assert.ok(s.text().includes('전체가 똑같아야 나옵니다'));
  items = [hit(A, '가온', 'PK7-42Q9')];
  await searchFor(s, '010-0000-5678');
  await s.until(() => s.text().includes('계정 요약'), '바로 연 계정');
  assert.deepEqual(reads(s).slice(0, 1), [A]);
});
