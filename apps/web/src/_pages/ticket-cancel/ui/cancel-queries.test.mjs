// 예매 취소의 읽기와 취소 뒤의 반영을 본다(FE-T50 웹 ㉝·㉞, SCR-038, docs/frontend.md §3.1.1, ADR-0600). 재인증 왕복과 보내기의 규칙은 live-wiring.test.mjs에 있다.
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const TICKET = '0190f3a1-7c2e-7a00-8000-0000000000a1';
const quote = (over = {}) => ({ ticketPrice: 154000, deductionRate: 0.1, deductionAmount: 15400, refundAmount: 138600, refundAccountRequired: false, ...over });
const openCancel = async (t, routes = {}) => {
  const { getGetTicketCancellationQuoteUrl } = await import('@peaket/api-client/endpoints/tickets');
  return open(t, {
    pathname: `/my/tickets/${TICKET}/cancel`,
    server: fanServer({ [`GET /v1/tickets/${TICKET}`]: ok({ ticketId: TICKET, eventTitle: '바다의 노래', seatLabel: 'R구역 12열 7번', status: 'ACTIVE' }), [`GET ${getGetTicketCancellationQuoteUrl(TICKET)}`]: ok(quote()), ...routes }),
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

const EVENT = '0190f3a1-7c2e-7a00-8000-0000000000e1';
/** 서버의 표에는 공연 이름이 없다. ticket-svc는 회차 번호만 안다 */
const nameless = ok({ ticketId: TICKET, eventId: EVENT, seatLabel: 'R구역 12열 7번', status: 'ACTIVE' });

test('SCR-038 공연 이름과 장소는 표가 아니라 회차에서 읽어 보인다', async (t) => {
  const s = await openCancel(t, { [`GET /v1/tickets/${TICKET}`]: nameless, [`GET /v1/events/${EVENT}`]: ok({ eventId: EVENT, title: '바다의 노래', placeName: '피켓홀' }) });
  await s.until(() => s.text().includes('바다의 노래 · 피켓홀 · R구역 12열 7번'), '공연 이름');
});

test('SCR-038 회차를 읽지 못해도 환급액을 보이고 취소할 수 있다', async (t) => {
  const s = await openCancel(t, { [`GET /v1/tickets/${TICKET}`]: nameless, [`GET /v1/events/${EVENT}`]: status(503) });
  await s.until(() => s.text().includes('138,600'), '환급 예상액');
});

test('SCR-038 양도 요청 중인 표는 견적을 묻지 않고 고르지 못하게 하며, 그 요청으로 가는 길을 보인다', async (t) => {
  const { getGetTicketCancellationQuoteUrl } = await import('@peaket/api-client/endpoints/tickets');
  const SECOND = TICKET.slice(0, -2) + 'a2';
  // 구매 서버의 견적은 양도 요청을 모른다. 표의 pendingTransfer로 가른다
  const booked = (ticketId, seatLabel, over = {}) => ({ ticketId, seatLabel, bookingNumber: '2026101400123', status: 'ACTIVE', pendingTransfer: null, ...over });
  const offered = booked(SECOND, 'R구역 12열 8번', { pendingTransfer: { offerId: 'o1', expiresAt: '2026-10-14T10:00:00.000Z' } });
  const s = await openCancel(t, {
    [`GET /v1/tickets/${TICKET}`]: ok(booked(TICKET, 'R구역 12열 7번')),
    'GET /v1/tickets': ok({ items: [booked(TICKET, 'R구역 12열 7번'), offered], nextCursor: null }),
    [`GET ${getGetTicketCancellationQuoteUrl(SECOND)}`]: ok(quote()),
  });
  await s.until(() => s.text().includes('R구역 12열 8번'), '같은 예매의 표');
  assert.match(s.text(), /양도 요청을 철회한 뒤 취소할 수 있습니다/);
  assert.equal(s.server.count('GET', getGetTicketCancellationQuoteUrl(SECOND)), 0);
  const boxes = s.all((n) => n.id?.startsWith('tc-') && n.tag === 'input');
  assert.deepEqual(boxes.map(({ props }) => props.disabled === true), [false, true]);
  assert.ok(s.all((n) => n.tag === 'a').some((a) => a.getAttribute('href') === `/my/tickets/${SECOND}/transfer`), '요청 보기');
});

test('SCR-038 이미 입장한 표는 견적을 묻지 않고 고르지 못하게 하며 까닭을 보인다', async (t) => {
  const { getGetTicketCancellationQuoteUrl } = await import('@peaket/api-client/endpoints/tickets');
  const SECOND = TICKET.slice(0, -2) + 'a2';
  const booked = (ticketId, seatLabel, over = {}) => ({ ticketId, seatLabel, bookingNumber: '2026101400123', status: 'ISSUED', pendingTransfer: null, enteredAt: null, ...over });
  const s = await openCancel(t, {
    [`GET /v1/tickets/${TICKET}`]: ok(booked(TICKET, 'R구역 12열 7번')),
    'GET /v1/tickets': ok({ items: [booked(TICKET, 'R구역 12열 7번'), booked(SECOND, 'R구역 12열 8번', { enteredAt: '2026-10-14T10:00:00.000Z' })], nextCursor: null }),
    [`GET ${getGetTicketCancellationQuoteUrl(SECOND)}`]: ok(quote()),
  });
  await s.until(() => s.text().includes('R구역 12열 8번'), '같은 예매의 표');
  assert.match(s.text(), /이미 입장한 티켓은 취소할 수 없습니다/);
  assert.equal(s.server.count('GET', getGetTicketCancellationQuoteUrl(SECOND)), 0);
  assert.deepEqual(s.all((n) => n.id?.startsWith('tc-') && n.tag === 'input').map(({ props }) => props.disabled === true), [false, true]);
});

test('SCR-038 한 장뿐인 표가 양도 요청 중이면 환급액 대신 까닭과 요청 보기를 보인다', async (t) => {
  const s = await openCancel(t, { [`GET /v1/tickets/${TICKET}`]: ok({ ticketId: TICKET, seatLabel: 'R구역 12열 7번', status: 'ACTIVE', pendingTransfer: { offerId: 'o1' } }) });
  await s.until(() => s.text().includes('양도 요청을 철회한 뒤 취소할 수 있습니다'), '까닭');
  assert.ok(!s.text().includes('138,600'));
  assert.ok(s.all((n) => n.tag === 'a').some((a) => a.getAttribute('href') === `/my/tickets/${TICKET}/transfer`), '요청 보기');
});

test('FR-047 같은 예매의 표를 함께 보이고, 고른 표의 환급액을 더한다. 취소할 수 없는 표는 까닭을 보이고 고르지 못한다', async (t) => {
  const { getGetTicketCancellationQuoteUrl } = await import('@peaket/api-client/endpoints/tickets');
  const [SECOND, OFFERED, OTHER] = ['a2', 'a3', 'a4'].map((n) => TICKET.slice(0, -2) + n);
  const booked = (ticketId, seatLabel, bookingNumber = '2026101400123') => ({ ticketId, seatLabel, bookingNumber, eventTitle: '바다의 노래', status: 'ACTIVE' });
  const s = await openCancel(t, {
    [`GET /v1/tickets/${TICKET}`]: ok(booked(TICKET, 'R구역 12열 7번')),
    'GET /v1/tickets': ok({ items: [booked(TICKET, 'R구역 12열 7번'), booked(SECOND, 'R구역 12열 8번'), booked(OFFERED, 'R구역 12열 9번'), booked(OTHER, 'S구역 1열 1번', '2026101400999')], nextCursor: null }),
    [`GET ${getGetTicketCancellationQuoteUrl(SECOND)}`]: ok(quote()),
    [`GET ${getGetTicketCancellationQuoteUrl(OFFERED)}`]: status(409, 'transfer-pending'),
  });
  await s.until(() => s.text().includes('R구역 12열 9번'), '같은 예매의 표');
  assert.ok(!s.text().includes('S구역 1열 1번'), '다른 예매의 표');
  assert.match(s.text(), /양도 요청을 철회한 뒤 취소할 수 있습니다/);
  assert.ok(!s.text().includes('277,200'));
  const boxes = s.all((n) => n.id?.startsWith('tc-') && n.tag === 'input');
  assert.deepEqual(boxes.map(({ props }) => [props.checked === true, props.disabled === true]), [[true, false], [false, false], [false, true]]);
  await s.change(boxes[1], true);
  await s.until(() => s.text().includes('277,200'), '두 장의 환급액');
});
