#!/usr/bin/env node
// 공연 당일 매표소를 처음부터 끝까지 본다(로컬 서버 전용): 켜기 → 책임자가 열기 → 팔기 → 종이 표 입장 → 다시 뽑기 → 취소, 온라인 표의 종이 교환,
// 초대권의 발행·인쇄·입장·거두기. 끝에 매표소 판매가 원장과 파트너 판매 현황에 맞게 들어갔는지 견준다.
// 매표소는 온라인 판매가 끝난 뒤에 열린다. 그래서 판매를 6분만 연다. 회차 기준 자료를 기다리는 시간까지 15~30분 걸린다.
// 만든 회차는 지우지 않는다(제목이 '[흐름 시험]'으로 시작한다).
// 쓰는 법: node tools/local/flows/box-office.mjs [--server-root <서버를 켠 폴더>]
import { randomUUID } from 'node:crypto';
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { BoxOffice, bookerOf, confirmExchangePrint, exchangeForPaper, lookUpBooking, reissueExchanged, saleEndsAtMs, scanFresh, staffDevice } from './lib/box-office.mjs';
import { reportInvariants } from './lib/event-invariants.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { checkRefunds } from './lib/money.mjs';
import { answerOf, buySeats, sumOf } from './lib/orders.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { partnerSales } from './lib/sales.mjs';
import { ScannerShift } from './lib/scanner.mjs';
import { waitFor, waitUntilTime } from './lib/wait.mjs';
import { newPhone, qrTextOf, registerPhone } from './lib/wallet.mjs';
import { waitForReference } from './lib/warehouse.mjs';

const GATE = '동문';
const MINUTE = 60_000;
/** 초대권 거두기는 입장 시작 전까지만 된다. 입장을 판매 종료 한 시간 뒤로 둔다 */
const SCHEDULE = { saleMs: 6 * MINUTE, entryAfterSaleMs: 60 * MINUTE };

const partnerPath = (event, rest) => `/v1/partner/events/${event.eventId}/${rest}`;

/** 온라인 두 장을 팔고 휴대폰을 등록한다. 초대 두 자리와 현장 판매용 한 자리를 유보한다 */
async function prepare({ results, simulator, partner, fan, event }) {
  const seats = (await publishedSeats(fan.client, event.eventId)).filter((s) => s.tierId === 'R');
  const order = await buySeats({ simulator, event, fan, seats: seats.slice(0, 2) });
  const phone = await newPhone();
  for (const { ticketId } of order.tickets) await registerPhone(fan, ticketId, phone);

  const reserve = async (chosen, reason) => (await partner.client.call('좌석 유보', `POST ${partnerPath(event, 'reserved-seats')}`, { body: { seatIds: chosen.map((s) => s.seatId), reason }, expected: [201] })).body.items;
  const guests = await reserve(seats.slice(-2), 'GUEST');
  const onSite = await reserve(seats.slice(-3, -2), 'ON_SITE');
  const invite = (reservationIds, recipientName, expected) =>
    partner.client.call('초대권 발행', `POST ${partnerPath(event, 'invitations')}`, { body: { reservationIds, recipientName, recipientPhoneLast4: '0000' }, expected });
  const [first, second] = guests;
  const issued = [];
  for (const [guest, name] of [[first, '흐름 손님'], [second, '흐름 손님둘']]) issued.push((await invite([guest.reservationId], name, [201])).body.items[0]);
  results.same('같은 유보석에 초대권을 또 내지 못한다', answerOf(await invite([first.reservationId], '흐름 손님', [409])), '409/reserved-seat-invited');
  return { order, phone, onSiteSeatId: onSite[0].seatId, invitationIds: issued.map((i) => i.invitationId) };
}

async function openOffice({ results, partner, event, office }) {
  results.same('켜지 않은 매표소는 열리지 않는다', answerOf(await office.change('OPEN', { expected: [409] })), '409/box-office-disabled');
  const { body: enabled } = await partner.client.call('매표소 켜기', `PUT ${partnerPath(event, 'box-office')}`, { body: { enabled: true } });
  results.same('파트너가 매표소를 켠다', [enabled.enabled, enabled.status], [true, 'READY']);
  if (Date.now() < saleEndsAtMs(event) - 5_000) results.same('온라인 판매 중에는 열리지 않는다', answerOf(await office.change('OPEN', { expected: [409] })), '409/box-office-not-ready');
  else results.skip('온라인 판매 중에는 열리지 않는다', '준비가 길어져 온라인 판매가 이미 끝남');
  await waitUntilTime(saleEndsAtMs(event) + 1_000);
  results.same('온라인 판매가 끝나면 책임자가 연다', (await office.openWhenReady()).status, 'OPEN');
}

/** 세 번 판다: 두 장(거절 뒤 승인), 담당자가 취소할 한 장, 책임자가 취소할 한 장 */
async function sell({ results, office, order, onSiteSeatId }) {
  let free;
  const isReleased = async () => (free = await office.freeSeats()).some((s) => s.seatId === onSiteSeatId);
  await waitFor('현장 판매용 유보석 풀림', isReleased, { timeoutMs: 45_000, everyMs: 3_000 }).catch(() => undefined);
  const isOnSiteFree = results.check('현장 판매용 유보석이 매표소 목록에 나온다', free.some((s) => s.seatId === onSiteSeatId), `팔 수 있는 좌석 ${free.length}석`);
  // 40석 − 온라인 2석 − 초대 2석
  results.same('팔 수 있는 좌석은 온라인 판매와 초대 자리를 뺀 나머지다', free.length, 36);
  const rSeats = free.filter((s) => s.tierName === 'R석' && s.seatId !== onSiteSeatId).map((s) => s.seatId);

  const idempotencyKey = randomUUID();
  const pairSeats = [isOnSiteFree ? onSiteSeatId : rSeats[3], rSeats[0]];
  const { body: held } = await office.hold(pairSeats, { idempotencyKey });
  const { body: again } = await office.hold(pairSeats, { idempotencyKey });
  results.same('같은 요청을 되풀이해도 판매는 하나다', again.saleId, held.saleId);
  const { sale, declined } = await office.pay(held.saleId, { declineFirst: true });
  results.same('카드가 거절돼도 판매는 끝나지 않고 다른 카드로 팔린다', [declined.status, sale.status], ['COLLECTING', 'SOLD']);
  const papers = await office.papers(sale.saleId);
  await office.confirmPrint(sale.saleId);
  results.same('인쇄를 확인한 뒤에는 담당자가 다시 뽑지 못한다', answerOf(await office.print(sale.saleId, { expected: [409] })), '409/walkup-sale-state-conflict');
  results.same('팔린 좌석은 다시 잡지 못한다', answerOf(await office.hold([pairSeats[0]], { expected: [409] })), '409/walkup-seat-unavailable');

  const mistake = await office.sell([rSeats[1]]);
  const customer = await office.sell([rSeats[2]]);
  results.same('온라인과 매표소의 표 번호가 겹치지 않는다', new Set([...order.tickets, ...papers, ...mistake.papers, ...customer.papers].map((t) => t.ticketId)).size, 6);
  return { pair: { sale, papers }, mistake, customer };
}

async function reissueAndEnter({ results, office, shift, pair }) {
  const newPapers = await office.reissue(pair.sale.saleId);
  results.same('다시 뽑으면 앞 종이를 거절한다', await scanFresh(shift, pair.papers[0].qr), 'REJECT/TICKET_CANCELLED');
  await office.confirmPrint(pair.sale.saleId);
  results.same('새 종이로 들어간다', await scanFresh(shift, newPapers[0].qr), 'PASS');
  results.same('같은 종이를 다시 찍으면 거절한다', await scanFresh(shift, newPapers[0].qr), 'REJECT/ALREADY_IN');
  const uploaded = await shift.upload();
  results.same('종이 표의 입장 기록을 서버가 받는다', uploaded.acceptedIds.length, uploaded.sentIds.length);
  const refused = await office.cancel(pair.sale.saleId, { by: 'lead', reason: 'MISTAKE', expected: [409] });
  results.same('한 장이라도 들어간 판매는 취소하지 못한다', answerOf(refused), '409/walkup-sale-not-cancellable');
}

async function cancelSales({ stage, results, simulator, event, office, shift, sales }) {
  const { pair, mistake, customer } = sales;
  const denied = await office.cancel(customer.sale.saleId, { by: 'seller', reason: 'CUSTOMER', expected: [409] });
  results.same('담당자는 고객 사정으로 취소하지 못한다', answerOf(denied), '409/walkup-sale-not-cancellable');
  await office.cancel(mistake.sale.saleId, { by: 'seller', reason: 'MISTAKE' });
  const mistakeRefund = await office.waitForRefund(mistake.sale.saleId);
  results.same('담당자의 실수는 전액 돌려준다', [mistakeRefund.refundStatus, mistakeRefund.refundAmount], ['DONE', mistake.sale.amount]);
  const { customerRefund } = await office.sale(customer.sale.saleId);
  await office.cancel(customer.sale.saleId, { by: 'lead', reason: 'CUSTOMER' });
  const customerRefunded = await office.waitForRefund(customer.sale.saleId);
  results.same('고객 사정 취소는 미리 보인 금액을 돌려준다', [customerRefunded.refundStatus, customerRefunded.refundAmount], ['DONE', customerRefund.amount]);
  results.check('고객 사정 취소에는 공제가 있다', customerRefund.amount < customer.sale.amount, `${customer.sale.amount}원 가운데 ${customerRefund.amount}원`);
  results.same('취소한 종이 표를 거절한다', await scanFresh(shift, mistake.papers[0].qr), 'REJECT/TICKET_CANCELLED');
  await checkRefunds(results, '매표소 환불', { stage, simulator, eventId: event.eventId }, [
    { orderId: pair.sale.saleId, amount: 0 },
    { orderId: mistake.sale.saleId, amount: mistake.sale.amount },
    { orderId: customer.sale.saleId, amount: customerRefund.amount },
  ]);
  return customerRefund.amount;
}

/** 온라인 표 두 장을 종이로 바꾼다. 하나는 그대로, 하나는 다시 뽑아 들어간다 */
async function exchangeOnline({ results, lead, seller, shift, order, phone }) {
  const booker = bookerOf(order);
  const ids = order.tickets.map((t) => t.ticketId);
  results.same('예매자 정보가 다르면 찾지 못한다', answerOf(await lookUpBooking(seller, { ...booker, name: '다른 사람' }, { expected: [404] })), '404/booker-not-matched');
  const { body: found } = await lookUpBooking(seller, booker);
  results.same('예매번호와 이름, 번호 뒤 네 자리로 두 장을 찾는다', found.items.map((t) => t.state), ['READY', 'READY']);
  const { body: exchanged } = await exchangeForPaper(seller, booker, ids);
  const paperOf = (items, ticketId) => items.find((t) => t.ticketId === ticketId).qr;
  await confirmExchangePrint(seller, ids);
  results.same('종이로 바꾸면 휴대폰 QR을 거절한다', await scanFresh(shift, await qrTextOf(phone, ids[0])), 'REJECT/KEY_REVOKED');
  results.same('바꾼 종이로 들어간다', await scanFresh(shift, paperOf(exchanged.items, ids[0])), 'PASS');
  const again = await exchangeForPaper(seller, booker, [ids[1]], { expected: [409] });
  results.same('인쇄를 확인한 종이는 담당자가 다시 뽑지 못한다', answerOf(again), '409/paper-exchange-not-available');
  const { body: reissued } = await reissueExchanged(lead, booker, [ids[1]]);
  results.same('책임자가 다시 뽑으면 앞 종이를 거절한다', await scanFresh(shift, paperOf(exchanged.items, ids[1])), 'REJECT/KEY_REVOKED');
  results.same('다시 뽑은 종이로 들어간다', await scanFresh(shift, paperOf(reissued.items, ids[1])), 'PASS');
  await confirmExchangePrint(lead, [ids[1]]);
}

async function useInvitations({ results, partner, event, seller, shift, invitationIds }) {
  let list;
  const isIssued = async () => (list = (await partner.client.call('초대권 목록', `GET ${partnerPath(event, 'invitations')}`)).body.items).every((i) => i.status === 'ISSUED');
  await waitFor('초대권 발권', isIssued, { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => undefined);
  results.same('초대권 두 장이 발행된다', list.map((i) => i.status), ['ISSUED', 'ISSUED']);
  const { body: onSite } = await seller.client.call('현장의 초대권 목록', 'GET /v1/scanner/invitations');
  results.check('현장에는 가린 이름만 보인다', onSite.items.length === 2 && onSite.items.every((i) => i.recipientMasked.includes('*')), onSite.items.map((i) => i.recipientMasked).join(' · '));
  const papers = [];
  for (const id of invitationIds) {
    const { body } = await seller.client.call('초대권 종이 표', `GET /v1/scanner/invitations/${id}/tickets`);
    await seller.client.call('초대권 인쇄 확인', `PUT /v1/scanner/invitations/${id}/print-confirmation`);
    papers.push(body.items[0]);
  }
  results.same('초대권의 값은 0원이다', papers.map((p) => p.price), [0, 0]);
  await shift.loadPackage();
  const entered = await shift.scan(papers[0].qr);
  results.same('초대권으로 들어가고 화면에 초대라고 나온다', [entered.result, entered.invitation], ['PASS', true]);
  const uploaded = await shift.upload();
  results.same('초대권의 입장 기록을 서버가 받는다', uploaded.acceptedIds.length, uploaded.sentIds.length);

  const reclaim = (invitationId, expected) => partner.client.call('초대권 거두기', `POST ${partnerPath(event, 'invitation-cancellations')}`, { body: { invitationId }, expected });
  results.same('들어간 초대권은 거두지 못한다', answerOf(await reclaim(invitationIds[0], [409])), '409/invitation-not-reclaimable');
  results.same('들어가지 않은 초대권을 거둔다', (await reclaim(invitationIds[1])).body.status, 'RECLAIMED');
  results.same('거둔 초대권의 종이를 거절한다', await scanFresh(shift, papers[1].qr), 'REJECT/TICKET_CANCELLED');
}

async function compareNumbers({ stage, results, partner, event, order, sales, customerRefund }) {
  const all = [sales.pair, sales.mistake, sales.customer].map((s) => s.sale);
  const kept = sales.pair.sale;
  const { body: summary } = await partner.client.call('파트너가 보는 매표소', `GET ${partnerPath(event, 'box-office')}`);
  const expectedAmount = kept.amount + sales.customer.sale.amount - customerRefund;
  results.same('파트너 매표소의 팔린 좌석·금액·취소', [summary.soldCount, summary.soldAmount, summary.canceledCount], [2, expectedAmount, 2]);
  const { body: page } = await partner.client.call('매표소 판매 기록', `GET ${partnerPath(event, 'box-office-sales')}`);
  results.same('판매 기록의 금액 합과 다시 뽑은 수', [page.items.length, sumOf(page.items.map((s) => s.amount)), sumOf(page.items.map((s) => s.reissueCount))], [3, sumOf(all.map((s) => s.amount)), 1]);

  await waitForReference(stage, event.eventId);
  const soldSeats = order.tickets.length + summary.soldCount;
  // 초대 두 자리는 유보석이라 팔 수 있는 좌석에서 빠진다
  const remaining = sumOf(event.tiers.map((t) => t.rows * t.seatsPerRow)) - 2 - soldSeats;
  let live;
  const isRight = async () => (live = await partnerSales(partner, event.eventId)).sold === soldSeats && live.remaining === remaining;
  await waitFor('파트너 판매 현황', isRight, { timeoutMs: 180_000, everyMs: 5_000 }).catch(() => undefined);
  results.same('파트너 판매 현황은 온라인과 매표소를 더하고 초대권은 세지 않는다', [live.sold, live.remaining], [soldSeats, remaining]);
}

const INVARIANTS = {
  S1: '오버셀 0(좌석마다 판매 하나)',
  S3: '좌석마다 유효한 표 하나',
  P1: '이중 결제 0(원장)',
  P5: '승인 없는 발권 0',
  P8: '결제사 취소와 결제 원장',
  P9: '매표소 판매와 결제·좌석',
  P10: '초대권과 유보석',
};

async function flow({ stage, results, step, cleanup }) {
  const simulator = simulatorOf(stage);
  const admins = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin'].map((key) => loginAdmin(stage, key))));
  // 뒷정리는 거꾸로 돈다. 로그아웃이 맨 마지막이다
  for (const admin of admins) cleanup(() => signOutAdmin(admin));
  const [partner, operator, commander] = admins;
  const fan = await step('새 팬', () => createFan(stage, 'booker'));
  const event = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `매표소 ${new Date().toISOString().slice(0, 16)}`, schedule: SCHEDULE }));
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}, 판매 종료 ${new Date(saleEndsAtMs(event)).toISOString()}`);
  useSimulator(stage, results, event.eventId);
  const booth = { stage, partner, commander, event, gateZone: GATE, cleanup };
  const lead = await step('현장 책임자', () => staffDevice({ ...booth, role: 'gate_lead' }));
  const seller = await step('매표 담당', () => staffDevice({ ...booth, role: 'box_office' }));
  const context = { stage, results, simulator, partner, fan, event, lead, seller, office: new BoxOffice({ event, lead, seller, simulator }), shift: new ScannerShift(lead, event.eventId) };

  await step('판매 시작까지 기다리기', () => waitForOpen(fan.client, event));
  const prepared = await step('온라인 예매와 초대권', () => prepare(context));
  await step('매표소 열기', () => openOffice(context));
  const sales = await step('매표소에서 팔기', () => sell({ ...context, ...prepared }));
  await step('다시 뽑기와 입장', () => reissueAndEnter({ ...context, pair: sales.pair }));
  const customerRefund = await step('판 표 취소', () => cancelSales({ ...context, sales }));
  await step('온라인 표를 종이로', () => exchangeOnline({ ...context, ...prepared }));
  await step('초대권', () => useInvitations({ ...context, ...prepared }));
  await step('매표 마감', async () => results.same('끝나지 않은 판매가 없으면 닫힌다', (await context.office.change('CLOSED')).body.status, 'CLOSED'));
  await step('판매 숫자(회차 기준 자료를 길면 10분 기다린다)', () => compareNumbers({ ...context, ...prepared, sales, customerRefund }));
  await step('불변식', () => reportInvariants(context, INVARIANTS));
}

await runFlow(import.meta.url, { flow });
