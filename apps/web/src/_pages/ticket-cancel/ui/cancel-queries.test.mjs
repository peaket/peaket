// 예매 취소의 읽기와 취소 뒤의 반영을 본다(FE-T50 웹 ㉝·㉞, SCR-038, docs/frontend.md §3.1.1, ADR-0600). 재인증 왕복과 보내기의 규칙은 live-wiring.test.mjs에 있다.
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const TICKET = '0190f3a1-7c2e-7a00-8000-0000000000a1';
const quote = (over = {}) => ({ ticketPrice: 154000, deductionRate: 0.1, deductionAmount: 15400, refundAmount: 138600, refundAccountRequired: false, ...over });
const openCancel = async (t, routes = {}) => {
  const { getGetTicketCancellationQuoteQueryKey } = await import('@peaket/api-client/endpoints/tickets');
  return open(t, {
    pathname: `/my/tickets/${TICKET}/cancel`,
    server: fanServer({ [`GET /v1/tickets/${TICKET}`]: ok({ ticketId: TICKET, eventTitle: '바다의 노래', seatLabel: 'R구역 12열 7번', status: 'ACTIVE' }), [`GET ${getGetTicketCancellationQuoteQueryKey(TICKET)[0]}`]: ok(quote()), ...routes }),
    screen: async () => {
      const { TicketCancelLive } = await import('./TicketCancelLive.tsx');
      function Page() {
        const [isOpen, setIsOpen] = useState(true);
        return createElement('div', null, createElement('button', { type: 'button', onClick: () => setIsOpen(!isOpen) }, '여닫기'), isOpen ? createElement(TicketCancelLive, { ticketId: TICKET }) : null);
      }
      return createElement(Page);
    },
  });
};
const reads = (s) => s.server.count('GET', `/v1/tickets/${TICKET}`);

test('FE-T50 웹 ㉝ 환급액은 화면을 열 때마다 새로 묻고, 새 답이 오기 전에 옛 금액을 보이지 않는다', async (t) => {
  const s = await openCancel(t);
  await s.until(() => s.text().includes('138,600'), '환급 예상액');
  const next = held(ok({ ticketId: TICKET, eventTitle: '바다의 노래', status: 'ACTIVE' }));
  s.server.routes[`GET /v1/tickets/${TICKET}`] = next;
  await s.click(s.button('여닫기'));
  await s.click(s.button('여닫기'));
  assert.ok(!s.text().includes('138,600'));
  assert.equal(reads(s), 2);
  next.release();
  await s.until(() => s.text().includes('138,600'), '새 환급 예상액');
});

test('FE-T50 웹 ㉞ 다른 탭에서 계정이 바뀌면 앞 사람의 표와 금액이 사라진다', async (t) => {
  const s = await openCancel(t);
  await s.until(() => s.text().includes('바다의 노래'), '앞 사람의 표');
  const next = held(ok({ ticketId: TICKET, status: 'ACTIVE' }));
  s.server.routes[`GET /v1/tickets/${TICKET}`] = next;
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage({ identity: 'member:다른 사람' });
  await s.until(() => reads(s) === 2, '새로 묻기');
  assert.ok(!/바다의 노래|138,600/.test(s.text()));
  next.release();
});
