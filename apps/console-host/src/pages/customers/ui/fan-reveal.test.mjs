// SCR-066 가린 값 열람과 계정 찾기의 흐름(F-06-5, d5 §7.14). 진짜 연결 화면을 라우터 아래에 열고 누른다.
// 연 원문이 언제까지 보이고 언제 사라지는지, 실패했을 때 쓰던 사유가 남는지를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const A = '0194f065-0000-7000-8000-00000000000a';
const B = '0194f065-0000-7000-8000-00000000000b';
const UNMASK = `/v1/ops/fans/${A}/unmaskings`;
const LOOKUP = '/v1/ops/fan-lookups';
const EMPTY = ok({ items: [], nextCursor: null });
const fan = (accountId, nickname) => ({ accountId, memberCode: 'PK7-42Q9', nickname, status: 'ACTIVE', nameMasked: '김**트', phoneMasked: '****5678', emailMasked: 'f***@example.test', identityVerifiedAt: null, loginProviders: [], mergeHistory: [], bookingRestriction: null, selfRequestCaseIds: [] });
const order = (n) => ({ orderId: `order-${n}`, orderNo: `2026-${n}`, title: `공연 ${n}`, status: 'PAID', amount: 1000, orderedAt: '2026-12-01T00:00:00.000Z', buyerNameMasked: '이**', buyerPhoneMasked: '****1111' });
const unmasked = (over = {}) => ok({ name: '김테스트', phone: '+821000005678', email: null, reason: '분쟁 접수 확인', unmaskedAt: '2026-12-02T05:00:00.000Z', ...over });

async function openFan(t, routes = {}, path = `/customers/${A}`) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'cs_agent', displayName: '민호', designations: [] }),
    ...Object.fromEntries([[A, '가온'], [B, '나래']].flatMap(([id, name]) => [
      [`GET /v1/ops/fans/${id}`, ok(fan(id, name))],
      ...['orders', 'tickets', 'transfers', 'cases'].map((list) => [`GET /v1/ops/fans/${id}/${list}`, EMPTY]),
    ])),
    [`GET /v1/ops/fans/${A}/orders`]: ok({ items: [order(1), order(2)], nextCursor: null }),
    ...routes,
  });
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const client = await freshQueryClient();
      const page = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/customers', element: page }, { path: '/customers/:accountId', element: page }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  return Object.assign(s, { at: () => router.state.location.pathname, goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}
const tab = (s, name) => s.all((n) => n.getAttribute('role') === 'tab').find((n) => n.children.includes(name));
const accountReveal = (s) => s.buttons(/^열람$/)[0];
const dialogOf = (s) => s.all((n) => n.getAttribute('role') === 'dialog')[0];
const reasonOf = (s) => s.all((n) => n.tag === 'textarea')[0];
async function reveal(s, button, reason = '분쟁 접수 확인') {
  await s.click(button);
  await s.change(reasonOf(s), reason);
  await s.click(s.button('사유를 남기고 열기'));
}

test('F-06-5 SCR066_ 주문 줄에서 연 이름은 그 줄에만 보이고 탭을 오가도 남으며, 계정 요약은 가린 값 그대로다', async (t) => {
  const s = await openFan(t, { [`POST ${UNMASK}`]: unmasked({ name: '이주문', phone: '+821011111111' }) });
  await s.until(() => s.text().includes('공연 1'), '주문');
  await reveal(s, s.buttons(/^열람$/)[1]);
  await s.until(() => s.text().includes('이주문'), '연 이름');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'POST').body), { fields: ['NAME', 'PHONE'], reason: '분쟁 접수 확인', orderId: 'order-1' });
  assert.equal(s.text().split('이주문').length, 2, '다른 줄이나 요약에도 보인다');
  assert.ok(s.text().includes('김**트'));
  assert.ok(!s.text().includes('열람 기록'), '계정의 열람 기록을 그렸다');
  await s.click(tab(s, '티켓'));
  assert.ok(!s.text().includes('이주문'));
  await s.click(tab(s, '주문'));
  assert.ok(s.text().includes('이주문'));
});

test('F-06-5 SCR066_ 열람이 503이면 까닭을 보이고 쓰던 사유를 남기며, 여는 중에는 두 번 보내거나 닫지 못한다', async (t) => {
  const answer = held(status(503, 'unavailable'));
  const s = await openFan(t, { [`POST ${UNMASK}`]: answer });
  await s.until(() => s.text().includes('공연 1'), '계정');
  await s.click(accountReveal(s));
  assert.equal(s.focused(), reasonOf(s).closest('section').querySelector('input'), '첫 칸에 초점이 간다');
  await s.change(reasonOf(s), '짧다');
  await s.click(s.button('사유를 남기고 열기'));
  assert.ok(s.alerts().includes('5자 이상'));
  assert.equal(s.server.count('POST', UNMASK), 0);
  await s.change(reasonOf(s), '분쟁 접수 확인');
  await s.click(s.button('사유를 남기고 열기'));
  await s.click(s.button('여는 중…'));
  await s.click(s.button('취소'));
  await s.key('Escape');
  assert.ok(dialogOf(s), '여는 중에 닫혔다');
  answer.release();
  await s.until(() => s.alerts().includes('잠시 뒤 다시 시도해 주세요'), '까닭');
  assert.equal(s.server.count('POST', UNMASK), 1);
  assert.equal(reasonOf(s).value, '분쟁 접수 확인');
  await s.click(s.button('취소'));
  assert.equal(dialogOf(s), undefined);
  await s.click(accountReveal(s));
  assert.equal(reasonOf(s).value, '', '앞에서 쓰던 사유가 새 대화상자에 남았다');
});

test('F-06-5 ⑫ SCR066_ 열람이 410이면 요약 [열람]만 막고, 다른 계정에는 막힘이 넘어가지 않는다', async (t) => {
  const s = await openFan(t, { [`POST ${UNMASK}`]: status(410, 'retention-ended') });
  await s.until(() => s.text().includes('공연 1'), '계정');
  await reveal(s, accountReveal(s));
  await s.until(() => s.alerts().includes('값을 지웠습니다'), '410 글');
  await s.click(s.button('취소'));
  assert.equal(accountReveal(s).props.disabled, true);
  assert.equal(s.buttons(/^열람$/)[1].props.disabled, undefined);
  assert.ok(s.text().includes('보존 기간이 끝난 계정입니다'));
  await s.goTo(`/customers/${B}`);
  await s.until(() => s.text().includes('나래'), '다음 계정');
  assert.equal(accountReveal(s).props.disabled, false);
});

test('F-06-5 SCR066_ 여는 중에 다른 계정으로 옮기면 늦게 온 원문이 어디에도 남지 않는다', async (t) => {
  const answer = held(unmasked());
  const s = await openFan(t, { [`POST ${UNMASK}`]: answer });
  await s.until(() => s.text().includes('공연 1'), '계정');
  await reveal(s, accountReveal(s));
  await s.goTo(`/customers/${B}`);
  await s.until(() => s.text().includes('나래'), '다음 계정');
  answer.release();
  await s.settle();
  assert.ok(!s.text().includes('김테스트'));
  assert.ok(!s.remembers('김테스트'));
  assert.equal(dialogOf(s), undefined);
});

test('F-06-5 SCR066_ 못 찾으면 보던 계정 자리에 까닭을 보이고, 찾으면 대표 계정으로 옮기며 찾은 길을 남긴다', async (t) => {
  let found = false;
  const s = await openFan(t, { [`POST ${LOOKUP}`]: (req) => (found ? ok({ accountId: 'old', memberCode: 'PK7-42Q9', nickname: '나래', status: 'MERGED', mergedIntoAccountId: B }) : status(404, 'fan-not-found'))(req) });
  await s.until(() => s.text().includes('가온'), '계정');
  const input = () => s.all((n) => n.id === 'fan-q')[0];
  await s.change(input(), 'NO-1');
  await s.click(s.button('찾기'));
  await s.until(() => s.text().includes('찾는 계정이 없습니다'), '없음');
  assert.ok(!s.text().includes('가온'));
  assert.equal(s.server.count('POST', LOOKUP), 2, '주문번호 다음 예매번호로 한 번 더 찾는다');
  assert.equal(input().value, 'NO-1');
  found = true;
  await s.click(s.button('찾기'));
  await s.until(() => s.text().includes('나래'), '찾은 계정');
  assert.equal(s.at(), `/customers/${B}`);
  assert.ok(s.text().includes('계정 1개를 찾았습니다(주문번호)'));
  assert.ok(!s.text().includes('찾는 계정이 없습니다'));
  assert.equal(input().value, '');
});
