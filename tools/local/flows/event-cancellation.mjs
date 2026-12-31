#!/usr/bin/env node
// 회차 취소와 연기를 처음부터 끝까지 본다(로컬 서버 전용). 회차 A는 표를 판 뒤 취소해 모두 돌려주고, 회차 B는 연기해 표를 그대로 쓰면서 원하는 사람만 돌려준다.
// 두 회차 모두 온라인 표, 종이로 바꾼 온라인 표, 매표소에서 산 종이 표를 섞어 판다.
// 매표소는 온라인 판매가 끝난 뒤에 열린다. 그래서 판매를 6분만 열고, B는 바뀐 입장 시작까지 기다린다. 모두 35~45분 걸린다.
// 만든 회차는 지우지 않는다(제목이 '[흐름 시험]'으로 시작한다).
// 쓰는 법: node tools/local/flows/event-cancellation.mjs [--server-root <서버를 켠 폴더>] [--only cancel | postpone]
import { randomUUID } from 'node:crypto';
import { loginAdmin, reauthAdmin, signOutAdmin } from './lib/admin.mjs';
import { BoxOffice, bookerOf, confirmExchangePrint, exchangeForPaper, saleEndsAtMs, scanFresh, staffDevice } from './lib/box-office.mjs';
import { approveEventChange, compensationOf, judgeEventChange, partnerEventChange, requestEventChange, waitForEventChange } from './lib/event-change.mjs';
import { reportInvariants } from './lib/event-invariants.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan, reauthFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { checkRefunds } from './lib/money.mjs';
import { answerOf, buySeats, sumOf } from './lib/orders.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { cancelTicket, quoteCancellation, waitForRefund } from './lib/purchase.mjs';
import { ScannerShift } from './lib/scanner.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor, waitUntilTime } from './lib/wait.mjs';
import { newPhone, qrTextOf, registerPhone } from './lib/wallet.mjs';

const GATE = '동문';
const MINUTE = 60_000;
const SALE_MS = 6 * MINUTE;
/** B의 입장 시작은 판매 종료 15분 뒤다. 그 전에 연기를 확정하고 환급 신청까지 마친다 */
const ENTRY_AFTER_SALE_MS = 15 * MINUTE;
const POSTPONED_BY_MS = 3 * MINUTE;
/** 흉내 송금은 끝 네 자리가 0000이면 실패한다 */
const TEST_ACCOUNT = { bankCode: '88', accountNumber: '110-123-456789', holderName: '흐름 시험' };

/** 팬 둘이 석 장을 사고, 매표소에서 walkups장을 한 장씩 따로 판다 */
async function sellTickets(context, walkups) {
  const { stage, simulator, partner, commander, event, cleanup } = context;
  const [pairFan, singleFan] = await Promise.all([createFan(stage, 'pair'), createFan(stage, 'single')]);
  const booth = { stage, partner, commander, event, gateZone: GATE, cleanup };
  const lead = await staffDevice({ ...booth, role: 'gate_lead' });
  const seller = await staffDevice({ ...booth, role: 'box_office' });
  await partner.client.call('매표소 켜기', `PUT /v1/partner/events/${event.eventId}/box-office`, { body: { enabled: true } });

  await waitForOpen(pairFan.client, event);
  const seats = (await publishedSeats(pairFan.client, event.eventId)).filter((s) => s.tierId === 'R');
  const [pair, single] = await Promise.all([buySeats({ simulator, event, fan: pairFan, seats: seats.slice(0, 2) }), buySeats({ simulator, event, fan: singleFan, seats: seats.slice(2, 3) })]);
  const phone = await newPhone();
  for (const { ticketId } of pair.tickets) await registerPhone(pairFan, ticketId, phone);

  await waitUntilTime(saleEndsAtMs(event) + 1_000);
  const office = new BoxOffice({ event, lead, seller, simulator });
  await office.openWhenReady();
  const free = (await office.freeSeats()).filter((s) => s.tierName === 'R석');
  const walkupSales = [];
  for (const { seatId } of free.slice(0, walkups)) walkupSales.push(await office.sell([seatId]));
  const singleIds = single.tickets.map((t) => t.ticketId);
  const { body: exchanged } = await exchangeForPaper(seller, bookerOf(single), singleIds);
  await confirmExchangePrint(seller, singleIds);
  return { pair, single, phone, walkupSales, exchangedPaper: exchanged.items[0], office, shift: new ScannerShift(lead, event.eventId) };
}

/** 요청 → 판정 → 승인. 판정한 사람은 승인하지 못하고, 승인 단추를 두 번 눌러도 한 번만 된다 */
async function confirmChange({ stage, results, partner, commander, second, event }, { request, fault }) {
  const key = randomUUID();
  const { requestId } = await requestEventChange(partner, event.eventId, request, key);
  const repeated = await requestEventChange(partner, event.eventId, request, key);
  results.same('같은 요청을 되풀이해도 요청은 하나다', repeated.requestId, requestId);
  const judged = await judgeEventChange(commander, requestId, fault);
  const own = await approveEventChange(commander, requestId, { expected: [403] });
  results.same('판정한 사람은 승인하지 못한다', answerOf(own), '403/approver-ineligible');
  const reauthToken = await reauthAdmin(stage, second, 'APPROVAL');
  const twice = await Promise.all([0, 1].map(() => approveEventChange(second, requestId, { reauthToken, expected: [200, 403, 409] })));
  results.check('승인을 동시에 두 번 보내도 한 번만 된다', twice.filter((a) => a.status === 200).length === 1, twice.map(answerOf).join(' · '));
  return { requestId, dryRun: judged.dryRun, reauthToken };
}

const statusesOf = (stage, eventId) => stage.rows('ticket', `select id, status from ticket where event_id = ${lit(eventId)} order by id`);
const isEnded = (status) => status === 'REFUNDED' || status === 'VOIDED';

async function payCompensation({ stage, results, order }) {
  const { fan, paid } = order;
  const { body: page } = await fan.client.call('배상 목록', 'GET /v1/compensations');
  const mine = page.items.filter((c) => c.orderId === paid.orderId);
  if (!results.same(`배상이 주문마다 하나이고 산 금액의 10%다(${paid.amount}원 주문)`, mine.map((c) => [c.amount, c.status]), [[compensationOf(paid.amount), 'ACCOUNT_PENDING']])) return;
  const { compensationId, amount } = mine[0];
  const send = async (expected) =>
    fan.client.call('배상 계좌', `POST /v1/compensations/${compensationId}/account`, {
      headers: { 'idempotency-key': randomUUID(), 'x-reauth-token': await reauthFan(stage, fan, 'COMPENSATION_ACCOUNT') },
      body: TEST_ACCOUNT,
      expected,
    });
  await send([202]);
  results.same('배상 계좌를 다시 넣으면 거절한다', answerOf(await send([409])), '409/compensation-not-account-pending');
  let seen;
  const isPaid = async () => (seen = (await fan.client.call('배상 상세', `GET /v1/compensations/${compensationId}`)).body.status) === 'PAID';
  await waitFor('배상 송금', isPaid, { timeoutMs: 90_000, everyMs: 3_000 }).catch(() => undefined);
  const receivables = stage.rows('payment', `select amount from partner_receivable where source_ref = ${lit(`compensation:${compensationId}`)}`);
  results.same('배상 송금이 끝나고 같은 금액이 파트너 미수금에 하나 남는다', [seen, receivables.map((r) => r.amount)], ['PAID', [amount]]);
}

/** 매표소에서 산 사람은 종이 표 번호와 카드 영수증으로 CS에 접수한다 */
async function claimWithPaper({ stage, results, cs, sale, paper, exchangedPaper }) {
  const look = async (ticketId, expected) => cs.client.call('종이 표 찾기', `GET /v1/ops/paper-tickets/${ticketId}`, { expected });
  results.same('CS가 종이 표로 배상을 접수할 수 있다', (await look(paper.ticketId)).body.claims, ['CANCELLATION_COMPENSATION']);
  results.same('종이로 바꾼 온라인 표는 CS 접수 대상이 아니다(온라인 규칙대로 돌려받는다)', answerOf(await look(exchangedPaper.ticketId, [404])), '404/not-found');
  const claim = (amount, expected) => cs.client.call('종이 표 배상 접수', `POST /v1/ops/paper-tickets/${paper.ticketId}/compensation-claims`, { body: { receipt: { amount, paidAt: sale.soldAt } }, expected });
  results.same('영수증 금액이 다르면 접수하지 않는다', answerOf(await claim(sale.amount + 1_000, [422])), '422/paper-receipt-mismatch');
  const { body: first } = await claim(sale.amount);
  const { body: again } = await claim(sale.amount);
  results.same('종이 표의 배상은 산 금액의 10%이고 다시 접수해도 하나다', [first.amount, first.status, again.compensationId === first.compensationId], [compensationOf(sale.amount), 'ACCOUNT_PENDING', true]);
  const cases = stage.rows('ops', `select kind from cs_case where target_ref = ${lit(first.compensationId)}`);
  results.same('CS 처리함에 배상 대기 건이 하나 열린다', cases.map((c) => c.kind), ['COMPENSATION_PENDING']);
  results.skip('종이 표 배상의 송금', '계좌는 접수하지 않은 CS 책임자(jun)가 패스키로 다시 인증해 넣는데, 시드에 그 패스키가 없음');
}

async function cancelEvent(context) {
  const { stage, results, step, simulator, partner, commander, second, cs, event } = context;
  const sold = await step('[취소] 온라인과 매표소에서 팔기', () => sellTickets(context, 1));
  const { pair, single, phone, walkupSales, exchangedPaper, shift } = sold;
  const [walkup] = walkupSales;
  const orders = [pair, single];
  const [entered, waiting] = pair.tickets;

  await step('[취소] 한 장은 미리 입장', async () => {
    results.same('취소 전에는 휴대폰 QR로 입장한다', await scanFresh(shift, await qrTextOf(phone, entered.ticketId)), 'PASS');
    const uploaded = await shift.upload();
    results.same('입장 기록이 서버에 남는다', uploaded.acceptedIds.length, uploaded.sentIds.length);
  });

  const onlineAmount = sumOf(orders.map((o) => o.paid.amount));
  const onlineCompensation = sumOf(orders.map((o) => compensationOf(o.paid.amount)));
  const change = await step('[취소] 요청·판정·승인', async () => {
    const made = await confirmChange(context, { request: { kind: 'CANCEL', reason: '흐름 시험: 출연자 사정', faultOpinion: 'ORGANIZER' }, fault: 'ORGANIZER' });
    const { targetOrders, refundTotal, compensationTargets, compensationTotal, walkup: counter = {} } = made.dryRun;
    results.same('미리보기의 온라인 주문·환급·배상', [targetOrders, refundTotal, compensationTargets, compensationTotal], [2, onlineAmount, 2, onlineCompensation]);
    results.same('미리보기가 매표소 판매를 따로 보인다', [counter.sales, counter.tickets, counter.refundTotal, counter.compensationMax], [1, 1, walkup.sale.amount, compensationOf(walkup.sale.amount)]);
    return made;
  });

  await step('[취소] 일괄 환불', async () => {
    await waitForEventChange(commander, change.requestId, 'COMPLETED');
    const refunded = await sold.office.waitForRefund(walkup.sale.saleId);
    results.same('매표소 판매도 산 카드로 전액 돌려준다', [refunded.refundStatus, refunded.refundAmount], ['DONE', walkup.sale.amount]);
    await checkRefunds(results, '취소 환불은 산 값 전액', { stage, simulator, eventId: event.eventId }, [
      ...orders.map((o) => ({ orderId: o.paid.orderId, amount: o.paid.amount })),
      { orderId: walkup.sale.saleId, amount: walkup.sale.amount },
    ]);
    const { status, refundProgress, compensation } = await partnerEventChange(partner, event.eventId);
    results.same('파트너가 보는 진행', [status, refundProgress, compensation], ['COMPLETED', { total: 3, done: 3, failed: 0 }, { targetCount: 2, totalAmount: onlineCompensation }]);
    const late = await approveEventChange(second, change.requestId, { reauthToken: change.reauthToken, expected: [403, 409] });
    results.check('끝난 뒤 같은 승인을 다시 보내면 거절한다', late.status !== 200, answerOf(late));
    const rows = stage.rows('purchase', `select count(*)::int as n from order_cancellation c join purchase_order o on o.id = c.order_id where o.event_id = ${lit(event.eventId)}`);
    results.same('취소 원장의 줄은 온라인 표마다 하나다', rows[0].n, 3);
  });

  await step('[취소] 표와 회차', async () => {
    const tickets = statusesOf(stage, event.eventId);
    results.check('발권한 넉 장이 모두 끝난 표다', tickets.length === 4 && tickets.every((t) => isEnded(t.status)), tickets.map((t) => t.status).join(' · '));
    results.same('휴대폰 QR을 거절한다', await scanFresh(shift, await qrTextOf(phone, waiting.ticketId)), 'REJECT/TICKET_CANCELLED');
    results.same('종이로 바꾼 표를 거절한다', await scanFresh(shift, exchangedPaper.qr), 'REJECT/TICKET_CANCELLED');
    results.same('매표소 종이 표를 거절한다', await scanFresh(shift, walkup.papers[0].qr), 'REJECT/TICKET_CANCELLED');
    const quote = await single.fan.client.call('취소 견적', `GET /v1/tickets/${single.tickets[0].ticketId}/cancellation-quote`, { expected: [409] });
    results.same('팬이 따로 취소하지 못한다', answerOf(quote), '409/event-cancelled');
    let row;
    const isApplied = async () => ([row] = stage.rows('core', `select status from event where id = ${lit(event.eventId)}`))[0].status === 'CANCELLED';
    await waitFor('공연 정보의 취소 표시', isApplied, { timeoutMs: 90_000, everyMs: 3_000 }).catch(() => undefined);
    results.same('공연 정보에도 취소로 바뀐다', row.status, 'CANCELLED');
    const { body: office } = await partner.client.call('파트너가 보는 매표소', `GET /v1/partner/events/${event.eventId}/box-office`);
    results.same('매표소가 닫히고 남은 판매 금액이 0원이다', [office.status, office.soldCount, office.soldAmount, office.canceledCount], ['CLOSED', 0, 0, 1]);
  });

  await step('[취소] 배상', async () => {
    for (const order of orders) await payCompensation({ stage, results, order });
    await claimWithPaper({ stage, results, cs, sale: walkup.sale, paper: walkup.papers[0], exchangedPaper });
  });
  await step('[취소] 불변식', () => reportInvariants(context, INVARIANTS));
}

async function postponeEvent(context) {
  const { stage, results, step, simulator, partner, commander, cs, event } = context;
  const { pair, single, phone, walkupSales, exchangedPaper, office, shift } = await step('[연기] 온라인과 매표소에서 팔기', () => sellTickets(context, 2));
  const [kept, returned] = pair.tickets;
  const [refundedWalkup, keptWalkup] = walkupSales;
  const newStartsAt = new Date(Date.parse(event.startsAt) + POSTPONED_BY_MS).toISOString();
  const newEntryMs = Date.parse(event.entryOpensAt) + POSTPONED_BY_MS;

  const { requestId } = await step('[연기] 요청·판정·승인', () => confirmChange(context, { request: { kind: 'POSTPONE', reason: '흐름 시험: 태풍', faultOpinion: 'FORCE_MAJEURE', newStartsAt }, fault: 'FORCE_MAJEURE' }));

  await step('[연기] 새 일정과 그대로인 표', async () => {
    await waitForEventChange(commander, requestId, 'REFUND_WINDOW');
    let row;
    const isMoved = async () => ([row] = stage.rows('core', `select status, starts_at as "startsAt", entry_opens_at as "entryOpensAt" from event where id = ${lit(event.eventId)}`))[0].status === 'POSTPONED';
    await waitFor('공연 정보의 새 일정', isMoved, { timeoutMs: 90_000, everyMs: 3_000 }).catch(() => undefined);
    results.same('공연 정보의 시작과 입장이 같은 만큼 늦어진다', [row.status, Date.parse(row.startsAt), Date.parse(row.entryOpensAt)], ['POSTPONED', Date.parse(newStartsAt), newEntryMs]);
    const tickets = statusesOf(stage, event.eventId);
    results.check('판 표 다섯 장이 모두 유효하다', tickets.length === 5 && !tickets.some((t) => isEnded(t.status)), tickets.map((t) => t.status).join(' · '));
    const isClosed = async () => (await office.view()).status === 'CLOSED';
    results.check('연기 전에 연 매표소가 저절로 닫힌다', await waitFor('매표소 닫힘', isClosed, { timeoutMs: 60_000, everyMs: 3_000 }).catch(() => false));
  });

  await step('[연기] 입장 전 환급 신청', async () => {
    for (const [name, fan, ticketId] of [['휴대폰 표', pair.fan, returned.ticketId], ['종이로 바꾼 표', single.fan, single.tickets[0].ticketId]]) {
      const quote = await quoteCancellation(fan, ticketId);
      results.same(`${name}의 견적은 공제 0원이고 새 날짜를 알린다`, [quote.deductionAmount, quote.refundAmount, quote.postponement?.postponedTo], [0, quote.ticketPrice, newStartsAt]);
      const idempotencyKey = randomUUID();
      const { body: first } = await cancelTicket(stage, fan, ticketId, { expectedRefundAmount: quote.ticketPrice, idempotencyKey });
      const { body: again } = await cancelTicket(stage, fan, ticketId, { expectedRefundAmount: quote.ticketPrice, idempotencyKey });
      const detail = await waitForRefund(fan, first.cancellationId);
      results.same(`${name}의 환급이 연기 환급으로 한 번만 된다`, [detail.reason, detail.refundAmount, again.cancellationId === first.cancellationId], ['EVENT_POSTPONED', quote.ticketPrice, true]);
    }
    const [paper] = refundedWalkup.papers;
    const receipt = { amount: refundedWalkup.sale.amount, paidAt: refundedWalkup.sale.soldAt };
    const { body: accepted } = await cs.client.call('종이 표 연기 환불', `POST /v1/ops/paper-tickets/${paper.ticketId}/postponement-refunds`, { body: { receipt } });
    const refund = await office.waitForRefund(refundedWalkup.sale.saleId);
    results.same('CS가 매표소 종이 표를 전액 돌려준다', [accepted.saleStatus, accepted.cancellation?.reason, refund.refundStatus, refund.refundAmount], ['CANCELED', 'EVENT_POSTPONED', 'DONE', refundedWalkup.sale.amount]);
    results.check('환급 신청이 새 입장 시작 전에 끝났다', Date.now() < newEntryMs, `남은 시간 ${Math.round((newEntryMs - Date.now()) / 1_000)}초`);
    await checkRefunds(results, '연기 환급', { stage, simulator, eventId: event.eventId }, [
      { orderId: pair.paid.orderId, amount: pair.paid.amount / 2 },
      { orderId: single.paid.orderId, amount: single.paid.amount },
      { orderId: refundedWalkup.sale.saleId, amount: refundedWalkup.sale.amount },
      { orderId: keptWalkup.sale.saleId, amount: 0 },
    ]);
    const { status, postponement } = await partnerEventChange(partner, event.eventId);
    results.same('파트너가 보는 신청 수와 기한', [status, postponement?.refundApplicationCount, Date.parse(postponement?.refundDeadlineAt)], ['REFUND_WINDOW', 2, Date.parse(newStartsAt)]);
  });

  await step(`[연기] 새 입장 시작(${new Date(newEntryMs).toLocaleTimeString('ko-KR')})까지 기다리기`, () => waitUntilTime(newEntryMs + 2_000));
  await step('[연기] 새 날짜의 입장', async () => {
    results.same('돌려받은 휴대폰 표를 거절한다', await scanFresh(shift, await qrTextOf(phone, returned.ticketId)), 'REJECT/TICKET_CANCELLED');
    results.same('돌려받은 종이 교환 표를 거절한다', await scanFresh(shift, exchangedPaper.qr), 'REJECT/TICKET_CANCELLED');
    results.same('돌려받은 매표소 표를 거절한다', await scanFresh(shift, refundedWalkup.papers[0].qr), 'REJECT/TICKET_CANCELLED');
    results.same('옛 날짜에 뽑은 매표소 종이 표로 들어간다', await scanFresh(shift, keptWalkup.papers[0].qr), 'PASS');
    results.same('그대로 둔 휴대폰 표로 들어간다', await scanFresh(shift, await qrTextOf(phone, kept.ticketId)), 'PASS');
    const uploaded = await shift.upload();
    results.same('입장 기록이 서버에 남는다', uploaded.acceptedIds.length, uploaded.sentIds.length);
    const refused = await cancelTicket(stage, pair.fan, kept.ticketId, { expected: [409] });
    results.same('입장한 표는 연기 환급을 거절한다', answerOf(refused), '409/ticket-entered');
    const [{ status }] = stage.rows('ticket', `select status from ticket where id = ${lit(kept.ticketId)}`);
    results.check('거절한 표는 그대로 유효하다', !isEnded(status), status);
  });
  await step('[연기] 불변식', () => reportInvariants(context, INVARIANTS));
}

const INVARIANTS = {
  S1: '오버셀 0(좌석마다 판매 하나)',
  S3: '좌석마다 유효한 표 하나',
  P1: '이중 결제 0(원장)',
  P2: '이중 결제 0(결제사)',
  P5: '승인 없는 발권 0',
  P7: '취소와 결제 원장',
  P8: '결제사 취소와 결제 원장',
};

const RUNS = {
  cancel: { title: '회차 취소', run: cancelEvent, entryAfterSaleMs: 60 * MINUTE },
  postpone: { title: '회차 연기', run: postponeEvent, entryAfterSaleMs: ENTRY_AFTER_SALE_MS },
};

async function flow({ stage, results, step, values, cleanup }) {
  const chosen = values.only === undefined ? Object.values(RUNS) : [RUNS[values.only]];
  if (chosen.includes(undefined)) throw new Error('--only는 cancel이나 postpone입니다');
  const simulator = simulatorOf(stage);
  const accounts = ['stella-admin', 'minho', 'sujin', 'second-commander', 'daeun'];
  const admins = await step('관리 계정 로그인', () => Promise.all(accounts.map((key) => loginAdmin(stage, key))));
  // 뒷정리는 거꾸로 돈다. 로그아웃이 맨 마지막이다
  for (const admin of admins) cleanup(() => signOutAdmin(admin));
  const [partner, operator, commander, second, cs] = admins;
  for (const { title, run, entryAfterSaleMs } of chosen) {
    const schedule = { saleMs: SALE_MS, entryAfterSaleMs };
    const event = await step(`${title}: 판매 승인된 새 회차`, () => createSellableEvent({ stage, partner, ops: operator, title: `${title} ${new Date().toISOString().slice(0, 16)}`, schedule }));
    console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}, 판매 종료 ${new Date(saleEndsAtMs(event)).toISOString()}`);
    useSimulator(stage, results, event.eventId);
    await run({ stage, results, step, simulator, partner, commander, second, cs, event, cleanup });
  }
}

await runFlow(import.meta.url, { options: { only: 'value' }, usage: '[--server-root <폴더>] [--only cancel | postpone]', flow });
