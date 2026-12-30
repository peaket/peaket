// SCR-045 종이 표 접수와 배상 계좌(ADR-0691, BX-T18·BX-T19). 진짜 패널을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { receiptOf, ticketIdOf } from '../model/paper-ticket.ts';

const TICKET = '0194f065-0000-7000-8000-00000000a001';
const COMPENSATION = '0194f065-0000-7000-8000-00000000b001';
const ONE = `/v1/ops/paper-tickets/${TICKET}`;
const SEND = `/v1/ops/paper-ticket-compensations/${COMPENSATION}/account`;
const sold = { eventId: 'e1', seatLabel: 'R구역 1열 1번', tierName: 'R석', ticketsInSale: 2, saleStatus: 'SOLD', refundWindowClosesAt: '2027-01-07T10:00:00.000Z', claims: ['POSTPONEMENT_REFUND'] };
const refunded = { ...sold, saleStatus: 'CANCELED', cancellation: { reason: 'EVENT_POSTPONED', refundStatus: 'DONE' }, claims: [] };
const receipt = { amount: 100_000, paidAt: '2026-12-31T08:00:00.000Z' };

const openInbox = (t, { role = 'cs_agent', routes = {}, path = '/cs/inbox', wide = true } = {}) =>
  open(t, {
    pathname: path,
    wide,
    server: serverOf({
      'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '준', designations: [] }),
      'GET /v1/ops/cases': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/approval-requests': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/admin-accounts': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/events': ok({ items: [], nextCursor: null }),
      'GET /v1/ops/notification-deliveries': ok({ items: [], nextCursor: null }),
      ...routes,
    }),
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: '/cs/inbox', element }, { path: '/cs/inbox/:caseId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
const fieldOf = (s, label) => s.all((n) => n.tag === 'label' && textOf(n).startsWith(label)).flatMap((l) => s.all((n) => ['input', 'select'].includes(n.tag) && l.contains(n)))[0];
const posted = (s, path) => s.server.calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => JSON.parse(c.body));

async function findTicket(s, text = ` ${TICKET.toUpperCase()} `) {
  await s.until(() => s.text().includes('종이 표 접수'), '접수 칸');
  await s.change(fieldOf(s, '표 번호'), text);
  await s.click(s.button('표 찾기'));
  await s.settle();
}

test('BX-T18 ⑨ 표를 찾아 영수증을 적으면 한 번 환불하고, 바뀐 상태를 보인다', async (t) => {
  const s = await openInbox(t, { routes: { [`GET ${ONE}`]: ok(sold), [`POST ${ONE}/postponement-refunds`]: ok(refunded) } });
  await findTicket(s);
  assert.match(s.text(), /R구역 1열 1번 · R석/);
  assert.match(s.text(), /함께 산 표 2장이 모두 무효가 되고 되돌릴 수 없습니다/);
  await s.click(s.button('산 카드로 전액 환불'));
  assert.match(s.alerts(), /영수증의 금액과 결제 시각을 적어 주세요/);
  assert.deepEqual(posted(s, `${ONE}/postponement-refunds`), []);
  await s.change(fieldOf(s, '영수증의 결제 금액'), '100,000');
  await s.change(fieldOf(s, '영수증의 결제 시각'), '2026-12-31T17:00');
  await s.click(s.button('산 카드로 전액 환불'));
  await s.until(() => s.text().includes('산 카드로 돌려주기 시작했습니다'), '알림');
  assert.deepEqual(posted(s, `${ONE}/postponement-refunds`), [{ receipt }]);
  assert.match(s.text(), /연기로 환불한 표입니다/);
  assert.deepEqual(s.buttons('산 카드로 전액 환불'), []);
});

test('BX-T18 ⑩ 서버가 거절한 까닭을 알리고, 답을 잃으면 하지 못했다고 하지 않는다', async (t) => {
  const s = await openInbox(t, { routes: { [`GET ${ONE}`]: ok(sold), [`POST ${ONE}/postponement-refunds`]: status(422, 'paper-receipt-mismatch') } });
  await findTicket(s, '표 번호 아님');
  assert.match(s.alerts(), /표 번호를 그대로 적어 주세요/);
  await findTicket(s);
  await s.change(fieldOf(s, '영수증의 결제 금액'), '100000');
  await s.change(fieldOf(s, '영수증의 결제 시각'), '2026-12-31T17:00');
  await s.click(s.button('산 카드로 전액 환불'));
  await s.until(() => s.alerts().includes('판매 기록과 다릅니다'), '거절');
  s.server.routes[`POST ${ONE}/postponement-refunds`] = offline;
  await s.click(s.button('산 카드로 전액 환불'));
  await s.until(() => s.alerts().includes('다시 눌러도 두 번 처리되지 않습니다'), '답 유실');
});

for (const [who, options] of [['운영자', { role: 'operator' }], ['휴대폰', { wide: false }]]) {
  test(`BX-T18 ⑪ ${who}에는 접수 칸이 없다`, async (t) => {
    const s = await openInbox(t, options);
    await s.until(() => s.text().includes('알림 미도달 건'), '화면');
    assert.ok(!s.text().includes('종이 표 접수'));
  });
}

const compensationCase = { caseId: 'case-1', kind: 'COMPENSATION_PENDING', category: 'WALKUP_COMPENSATION', targetRef: COMPENSATION, status: 'OPEN', assignee: null, resultNote: null, dueState: 'NONE', createdAt: '2026-12-31T00:00:00.000Z', version: 1 };
const caseRoutes = { 'GET /v1/ops/cases/case-1': ok(compensationCase), 'POST /v1/ops/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'token-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 60 }) };

test('BX-T19 ⑮ CS 책임자가 계좌를 넣고 다시 인증하면 그 토큰으로 한 번 보내고, 계좌를 화면에서 지운다', async (t) => {
  const s = await openInbox(t, { role: 'cs_lead', path: '/cs/inbox/case-1', routes: { ...caseRoutes, [`POST ${SEND}`]: ok({ compensationId: COMPENSATION, amount: 10_000, status: 'REQUESTED', accountLast4: '4321' }) } });
  await s.until(() => s.text().includes('배상금 보내기'), '배상 칸');
  const submit = () => s.click(s.button('다시 인증하고 보내기'));
  await submit();
  assert.match(s.alerts(), /은행, 계좌번호, 예금주를 확인해 주세요/);
  await s.change(fieldOf(s, '은행'), '06');
  await s.change(fieldOf(s, '계좌번호'), '110-123-454321');
  await s.change(fieldOf(s, '예금주'), '김관객');
  await submit();
  assert.deepEqual(posted(s, SEND), []);
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
  await s.change(s.all((n) => n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
  await s.until(() => s.text().includes('끝 번호 4321 계좌로 배상금 10,000원의 송금을 맡겼습니다'), '알림');
  const sent = s.server.calls.filter((c) => c.path === SEND);
  assert.deepEqual(sent.map((c) => [c.headers['X-Reauth-Token'] ?? c.headers['x-reauth-token'], JSON.parse(c.body)]), [['token-1', { bankCode: '06', accountNumber: '110-123-454321', holderName: '김관객' }]]);
  assert.equal(fieldOf(s, '계좌번호').props.value, '');
});

test('BX-T19 ⑯ 담당자에게는 계좌 칸 없이 책임자가 넣는다고 알린다', async (t) => {
  const s = await openInbox(t, { path: '/cs/inbox/case-1', routes: caseRoutes });
  await s.until(() => s.text().includes('배상금 보내기'), '배상 칸');
  assert.match(s.text(), /계좌는 CS 책임자가 태블릿이나 데스크톱에서 넣습니다/);
  assert.equal(fieldOf(s, '계좌번호'), undefined);
});

test('BX-T18 ⑫ 종이에서 옮겨 적은 번호와 한국 시각을 서버가 읽는 값으로 바꾼다', () => {
  assert.equal(ticketIdOf(`${TICKET.slice(0, 18)} ${TICKET.slice(18)}`), TICKET);
  assert.equal(ticketIdOf('123'), null);
  assert.deepEqual(receiptOf({ amount: '100,000원', paidAt: '2026-12-31T17:00' }), receipt);
  for (const wrong of [{ amount: '0', paidAt: '2026-12-31T17:00' }, { amount: '십만', paidAt: '2026-12-31T17:00' }, { amount: '1000', paidAt: '' }]) assert.equal(receiptOf(wrong), null);
});
