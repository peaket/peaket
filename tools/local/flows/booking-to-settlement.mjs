#!/usr/bin/env node
// 예매에서 정산까지 한 번에 본다(로컬 서버 전용). 새 회차를 만들어 팬 둘이 표 석 장을 사고, 한 장으로 입장하고, 한 장을 취소한 뒤
// 결제사·원장·발권·판매 현황·정산서·분석의 숫자가 서로 같은지 견준다. 서비스 사이는 모두 진짜 호출이고 결제사와 본인확인 기관만 흉내다.
// 만든 회차와 정산서는 지우지 않는다(제목이 '[흐름 시험]'으로 시작한다).
// 쓰는 법: node tools/local/flows/booking-to-settlement.mjs [--server-root <서버를 켠 폴더>] [--skip-warehouse | --model-root <dbt 모델이 든 저장소 폴더>]
import { randomUUID } from 'node:crypto';
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { checkInvariants } from './lib/invariants.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { cancelTicket, payForHold, quoteCancellation, startPurchase, waitForRefund, waitForTickets } from './lib/purchase.mjs';
import { opsReports, opsSales, partnerResult, partnerSales } from './lib/sales.mjs';
import { hireStaff, placeDevice, registerDevice, revokeDevice, ScannerShift, signInDevice } from './lib/scanner.mjs';
import { createStatements, relabelPaymentsForSettlement } from './lib/settlement.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor } from './lib/wait.mjs';
import { newPhone, qrTextOf, registerPhone } from './lib/wallet.mjs';
import { closedTotals, closeEvent, countRecords, readRecords, waitForReference } from './lib/warehouse.mjs';

const GATE = '동문';
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const won = (n) => `${n.toLocaleString('ko-KR')}원`;

/** 두 팬이 저마다 줄을 서서 좌석을 잡고 결제한다 */
async function buyTickets({ results, simulator, fans, event }) {
  const [pair, single] = fans;
  const seats = (await publishedSeats(pair.client, event.eventId)).filter((s) => s.tierId === 'R');
  const buy = async (fan, chosen) => {
    const session = await startPurchase(fan, event.eventId);
    const hold = await session.hold(chosen.map((s) => s.seatId));
    const paid = await payForHold({ session, simulator, holdId: hold.holdId });
    const tickets = await waitForTickets(fan, event.eventId, chosen.length);
    await session.leave();
    return { fan, session, hold, paid, tickets };
  };
  const orders = await Promise.all([buy(pair, seats.slice(0, 2)), buy(single, seats.slice(2, 3))]);
  const price = event.tiers.find((t) => t.tierId === 'R').price;
  results.same('줄을 선 두 팬이 좌석 둘과 하나를 잡는다', orders.map((o) => o.hold.seatIds.length), [2, 1]);
  results.same('결제 금액이 좌석 값의 합이다', orders.map((o) => o.paid.amount), [price * 2, price]);
  results.same('두 주문이 모두 확정된다', orders.map((o) => o.paid.status), ['CONFIRMED', 'CONFIRMED']);
  results.same('산 만큼 발권되고 게이트가 적힌다', orders.flatMap((o) => o.tickets.map((t) => `${t.status}/${t.gateZone}`)), Array(3).fill(`ISSUED/${GATE}`));
  return orders;
}

/** 기기를 등록하고 스태프를 뽑아 로그인까지 마친다 */
async function openGate({ stage, partner, commander, event }) {
  const device = await registerDevice(commander, event.promoterId);
  await placeDevice(partner, event.eventId, device, GATE);
  const staff = await hireStaff(stage, partner, event.eventId);
  await signInDevice(device, staff, event.eventId);
  return device;
}

/** 한 휴대폰을 산 표 모두에 등록하고, 한 장의 같은 QR을 두 번 찍는다. 첫 번째만 들어간다 */
async function enterWithQr({ stage, results, device, event, order }) {
  const phone = await newPhone();
  for (const ticket of order.tickets) await registerPhone(order.fan, ticket.ticketId, phone);
  const [{ ticketId }] = order.tickets;
  const shift = new ScannerShift(device, event.eventId);
  await shift.loadPackage();
  const qr = await qrTextOf(phone, ticketId);
  const first = await shift.scan(qr);
  const second = await shift.scan(qr);
  results.same('등록한 휴대폰의 QR로 입장한다', first.result, 'PASS');
  results.same('같은 QR을 다시 찍으면 거절한다', `${second.result}/${second.reason}`, 'REJECT/ALREADY_IN');
  const uploaded = await shift.upload();
  results.same('서버가 두 기록을 모두 받는다', [...uploaded.acceptedIds].sort(), [...uploaded.sentIds].sort());
  const scans = stage.rows('ticket', `select result, reason from scan_event where ticket_id = ${lit(ticketId)} order by device_seq`);
  results.same('서버 원장에 통과 하나와 거절 하나가 남는다', scans.map((s) => s.result), ['PASS', 'REJECT']);
  // 다른 스캐너도 이 표가 이미 들어갔다는 것을 안다
  const fresh = new ScannerShift(device, event.eventId);
  await fresh.loadPackage();
  const elsewhere = await fresh.scan(await qrTextOf(phone, ticketId));
  results.same('목록을 새로 받은 스캐너도 거절한다', `${elsewhere.result}/${elsewhere.reason}`, 'REJECT/ALREADY_IN');
  return phone;
}

/** 두 장 가운데 들어가지 않은 한 장을 취소하고, 같은 요청을 되풀이한다 */
async function cancelOne({ stage, results, simulator, order }) {
  const { ticketId } = order.tickets[1];
  const quote = await quoteCancellation(order.fan, ticketId);
  const idempotencyKey = randomUUID();
  const first = await cancelTicket(stage, order.fan, ticketId, { expectedRefundAmount: quote.refundAmount, idempotencyKey });
  const again = await cancelTicket(stage, order.fan, ticketId, { expectedRefundAmount: quote.refundAmount, idempotencyKey });
  results.same('같은 취소 요청을 되풀이해도 취소는 하나다', again.body.cancellationId, first.body.cancellationId);
  const cancellation = await waitForRefund(order.fan, first.body.cancellationId);
  const charge = (await simulator.ledger()).find((r) => r.payment_ref === order.paid.paymentKey);
  const cancels = stage.rows('payment', `select c.amount from payment_cancel c join payment p on p.id = c.payment_id where p.pg_payment_ref = ${lit(order.paid.paymentKey)} and c.status = 'CANCELED'`);
  results.check('환급액이 공제한 만큼만 적다', quote.refundAmount === quote.ticketPrice - quote.deductionAmount, `${won(quote.ticketPrice)} − 공제 ${won(quote.deductionAmount)} = ${won(quote.refundAmount)}`);
  results.same('견적 = 취소 상세 = 결제사 취소액 = 결제 원장', [cancellation.refundAmount, charge.canceled_amount, ...cancels.map((c) => c.amount)], Array(3).fill(quote.refundAmount));
  return { ticketId, refundAmount: quote.refundAmount };
}

/** 취소하기 전에 받아 둔 휴대폰의 QR도 들어가지 못한다 */
async function refuseCancelled({ results, device, event, phone, ticketId }) {
  const shift = new ScannerShift(device, event.eventId);
  await shift.loadPackage();
  const outcome = await shift.scan(await qrTextOf(phone, ticketId));
  results.same('취소한 표의 QR은 거절한다', `${outcome.result}/${outcome.reason}`, 'REJECT/TICKET_CANCELLED');
}

const seatCountOf = (event) => sum(event.tiers.map((t) => t.rows * t.seatsPerRow));

/**
 * 석 장을 팔고 한 장을 취소했으니 두 석이다. 판매 금액은 취소해도 줄지 않고 환급이 따로 쌓인다.
 * 남은 좌석은 회차 기준 자료(전체 좌석 수)가 실린 뒤에 나오고, 파트너 현황은 1분에 한 번 새로 센다
 */
async function compareSales({ results, partner, commander, event, soldSeats, gross }) {
  const remaining = seatCountOf(event) - soldSeats;
  let live;
  const isLiveRight = async () => (live = await partnerSales(partner, event.eventId)).sold === soldSeats && live.remaining === remaining;
  await waitFor('파트너 판매 현황', isLiveRight, { timeoutMs: 150_000, everyMs: 5_000 }).catch(() => undefined);
  results.same('파트너 판매 현황의 판매·남은 좌석', [live.sold, live.remaining], [soldSeats, remaining]);

  let ops;
  const isOpsRight = async () => (ops = await opsSales(commander, event.eventId)).ticketsIssued === soldSeats && ops.remaining === remaining;
  await waitFor('관제 판매 위젯', isOpsRight, { timeoutMs: 20_000, everyMs: 2_000 }).catch(() => undefined);
  results.same('관제 대시보드의 판매·남은 좌석', [ops.sold, ops.remaining], [soldSeats, remaining]);
  results.same('관제 대시보드의 판매 금액과 확정 주문', [ops.salesAmount, ops.ordersConfirmed], [gross, 2]);
  results.same('관제 대시보드의 유효한 표', ops.ticketsIssued, soldSeats);
}

/** 정산서의 판매 대금과 환급이 실제 결제·취소와 같고, 지급액이 그 차에서 수수료를 뺀 값이다 */
async function settle({ stage, results, event, gross, refund }) {
  await relabelPaymentsForSettlement(stage, results, event.eventId);
  const statements = await createStatements(stage, event);
  results.same('정산서가 하나 만들어지고 통지된다', statements.map((s) => s.status), ['NOTIFIED']);
  const [s] = statements;
  results.same('정산서의 판매 대금과 환급', [s.gross, s.refund], [gross, refund]);
  results.check('지급액 = 판매 대금 − 환급 − 수수료 − 부가세', s.payout === s.gross - s.refund - s.commission - s.vat, `${won(s.gross)} − ${won(s.refund)} − ${won(s.commission)} − ${won(s.vat)} = ${won(s.payout)}`);
  return s;
}

/** 원천 표와, 이 흐름이면 꼭 남아야 하는 줄 수 */
const COLLECTED = [
  ['홀드 시도', 'brz_hold_attempt', 2],
  ['봇 판정', 'brz_trust_verdict', 2],
  ['발권 셋·무효·입장', 'brz_ticket_event', 5],
  ['좌석', 'brz_seat_event', 4],
  ['결제 승인 둘', 'brz_payment_event', 2],
];

/** 서버가 낸 기록이 분석 저장소에 쌓였는지. 적재기는 몇 초에 한 번 모아 쓴다. 하나가 없어도 나머지를 이어서 본다 */
async function checkCollected({ stage, results, event, refund }) {
  for (const [name, table, atLeast] of COLLECTED) {
    let counts = {};
    const isEnough = async () => sum(Object.values((counts = await countRecords(stage, table, event.eventId)))) >= atLeast;
    const arrived = await waitFor(table, isEnough, { timeoutMs: 45_000, everyMs: 3_000 }).catch(() => false);
    results.check(`분석 저장소에 기록이 쌓인다: ${name}`, arrived, `${table} ${JSON.stringify(counts)}`);
  }
  let refunds = [];
  const isRefunded = async () => (refunds = (await readRecords(stage, 'brz_order_event', event.eventId)).filter((r) => r.type === 'REFUND_COMPLETED')).length > 0;
  await waitFor('환급 완료 사건', isRefunded, { timeoutMs: 45_000, everyMs: 3_000 }).catch(() => undefined);
  results.same('환급 완료 사건이 한 번이고 금액이 취소액과 같다', refunds.map((r) => Number(r.refundAmount)), [refund]);
}

async function closeAndCompare({ stage, results, partner, commander, event, statement, modelRoot }) {
  await waitFor('정산서 사건 적재', async () => (await countRecords(stage, 'brz_settlement_event', event.eventId)).SettlementEvent > 0, { timeoutMs: 90_000 });
  const closed = await closeEvent(stage, event.eventId, { modelRoot });
  if (!results.check('회차 마감이 끝난다', closed.result === 'DONE', closed.detail)) {
    results.skip('확정 집계와 정산서의 차이가 0원이다', '마감이 끝나지 않아 견줄 판이 없음');
    return;
  }
  results.same('마감이 보류한 지표가 없다', closed.qualityFailed, []);
  const totals = await closedTotals(stage, event.eventId, closed.runId);
  results.check('확정 집계와 정산서의 차이가 0원이다', totals.sales === statement.gross && totals.refund === statement.refund, `판매 ${won(totals.sales)} / ${won(statement.gross)}, 환급 ${won(totals.refund)} / ${won(statement.refund)}`);

  const result = await waitFor('파트너 공연 결과', () => partnerResult(partner, event.eventId), { timeoutMs: 90_000, everyMs: 5_000 });
  results.same('파트너 공연 결과의 판매 금액과 환급', [sum(result.byTier.map((t) => t.salesAmount)), result.refunds], [statement.gross, { count: 1, amount: statement.refund }]);
  let final;
  const isReported = async () => (final = (await opsReports(commander, event.eventId)).find((r) => r.stage === 'R3'))?.status === 'DONE';
  await waitFor('공연 리포트', isReported, { timeoutMs: 180_000, everyMs: 5_000 }).catch(() => undefined);
  results.same('관제의 공연 리포트가 만들어지고 품질 검사를 통과한다', [final?.status, final?.qualityPassed], ['DONE', true]);
}

/** 이 회차에서 볼 수 있는 불변식. 이름은 docs/verification.md §2.5와 같다 */
const INVARIANTS = {
  S1: '오버셀 0(좌석마다 판매 하나)',
  S2: '오버셀 0(좌석 수 안)',
  S3: '좌석마다 유효한 표 하나',
  S4: '1인 한도',
  P1: '이중 결제 0(원장)',
  P2: '이중 결제 0(결제사)',
  P3: '승인 뒤 발권 접수',
  P4: '발권 기한',
  P5: '승인 없는 발권 0',
  P6: '원장이 모르는 승인 0',
  P7: '취소와 결제 원장',
  P8: '결제사 취소와 결제 원장',
  M4: '한 환급은 정산서 하나에',
};

async function checkEventInvariants({ stage, results, simulator, event }) {
  const { results: all, own, truncated } = await checkInvariants(stage, event.eventId, await simulator.ledger());
  for (const [id, name] of Object.entries(INVARIANTS)) {
    const title = `불변식 ${id} ${name}`;
    if (all[id] === undefined || all[id] === 'SKIPPED') results.skip(title, '검사기가 건너뜀');
    else if (truncated.includes(id)) results.skip(title, '다른 회차의 위반이 많아 이 회차를 가려낼 수 없음');
    else results.check(title, own[id] === undefined, own[id] === undefined ? '이 회차의 위반 0' : JSON.stringify(own[id]));
  }
  results.skip('불변식 M5 정산서와 대사 끝난 승인의 합', '결제 다음 날 도는 대사를 거친 뒤에만 볼 수 있음');
}

async function flow({ stage, results, step, values, cleanup }) {
  const simulator = simulatorOf(stage);
  const [partner, operator, commander] = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin'].map((key) => loginAdmin(stage, key))));
  // 뒷정리는 거꾸로 돈다. 로그아웃이 맨 마지막이다
  for (const admin of [partner, operator, commander]) cleanup(() => signOutAdmin(admin));
  const fans = await step('새 팬 둘', () => Promise.all([createFan(stage, 'pair'), createFan(stage, 'single')]));
  const event = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `예매에서 정산까지 ${new Date().toISOString().slice(0, 16)}` }));
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}`);
  useSimulator(stage, results, event.eventId);
  const context = { stage, results, simulator, partner, commander, fans, event };

  const device = await step('스캐너와 스태프', () => openGate(context));
  cleanup(() => revokeDevice(commander, device));
  await step('판매 시작까지 기다리기', () => waitForOpen(fans[0].client, event));
  const orders = await step('줄 서기에서 발권까지', () => buyTickets(context));
  const phone = await step('입장', () => enterWithQr({ ...context, device, order: orders[0] }));
  const cancelled = await step('한 장 취소', () => cancelOne({ ...context, order: orders[0] }));
  await step('취소한 표', () => refuseCancelled({ ...context, device, phone, ticketId: cancelled.ticketId }));
  const gross = sum(orders.map((o) => o.paid.amount));
  const { seats } = await step('회차 기준 자료 기다리기(길면 10분)', () => waitForReference(stage, event.eventId));
  results.same('회차 기준 자료의 좌석 수', seats, seatCountOf(event));
  await step('판매 현황', () => compareSales({ ...context, soldSeats: 2, gross }));
  await step('분석 저장소 적재', () => checkCollected({ ...context, refund: cancelled.refundAmount }));
  const statement = await step('정산서', () => settle({ ...context, gross, refund: cancelled.refundAmount }));
  if (values['skip-warehouse']) results.skip('확정 집계와 정산서', '--skip-warehouse로 넘김');
  else await step('회차 마감', () => closeAndCompare({ ...context, statement, modelRoot: values['model-root'] }));
  await step('불변식', () => checkEventInvariants(context));
}

await runFlow(import.meta.url, { options: { 'skip-warehouse': 'flag', 'model-root': 'value' }, usage: '[--server-root <폴더>] [--skip-warehouse | --model-root <폴더>]', flow });
