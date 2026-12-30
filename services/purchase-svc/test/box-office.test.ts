// 매표소 판매의 규칙(ADR-0648, docs/features/box-office.md §2~§8). 시각·금액·횟수는 그 문서의 값이다.
import { describe, expect, test } from 'vitest';
import { epochMsOf } from '../src/modules/box-office/adapters/grpc-client.js';
import { saleView } from '../src/modules/box-office/inbound/views.js';
import { BEFORE_ENTRY, boxOfficeWorld, ENTRY_OPENS_AT, EVENT, LEAD, OTHER_SELLER, PROMOTER, SALE_ENDS_AT, seat, seatId, SELLER, STARTS_AT } from './box-office-world.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const problem = (type: string) => expect.objectContaining({ name: 'BoxOfficeProblem', type });

async function enabledWorld() {
  const w = boxOfficeWorld();
  await w.office.setEnabled({ eventId: EVENT, tenantId: PROMOTER, enabled: true, accountId: LEAD.accountId });
  return w;
}
async function openWorld(event: Parameters<typeof boxOfficeWorld>[0] = {}) {
  const w = boxOfficeWorld(event);
  await w.openOffice();
  return w;
}

describe('매표소 열기와 닫기', () => {
  test('BX-T1 ① 파트너가 켜지 않은 회차는 열리지 않는다', async () => {
    const w = boxOfficeWorld();
    expect((await w.office.view(EVENT)).status).toBe('DISABLED');
    await expect(w.office.open(LEAD)).rejects.toEqual(problem('box-office-disabled'));
  });

  test('BX-T1 ② 팬 홀드(시간이 멈춘 것 포함)나 끝나지 않은 주문이 하나라도 남으면 열리지 않고, 모두 끝나면 열린다', async () => {
    const w = await enabledWorld();
    w.seats.holds.set(EVENT, 1);
    w.store.openOrders.set(EVENT, 1);
    await expect(w.office.open(LEAD)).rejects.toEqual(problem('box-office-not-ready'));
    expect((await w.office.view(EVENT)).blockers).toEqual(['FAN_HOLDS_LEFT', 'ORDERS_IN_PROGRESS']);
    w.seats.holds.set(EVENT, 0);
    expect((await w.office.view(EVENT)).blockers).toEqual(['ORDERS_IN_PROGRESS']);
    w.store.openOrders.set(EVENT, 0);
    expect((await w.office.open(LEAD)).status).toBe('OPEN');
  });

  test('BX-T1 ③ 온라인 판매 중이거나 입장 시작 3시간 전보다 이르거나 공연이 시작됐으면 열리지 않는다', async () => {
    const w = await enabledWorld();
    w.clock.advance(SALE_ENDS_AT - 1 - BEFORE_ENTRY);
    expect((await w.office.view(EVENT)).blockers).toEqual(['ONLINE_SALE_OPEN', 'TOO_EARLY']);
    w.clock.advance(1);
    expect((await w.office.view(EVENT)).blockers).toEqual(['TOO_EARLY']);
    w.clock.advance(ENTRY_OPENS_AT - 3 * HOUR - SALE_ENDS_AT);
    expect((await w.office.view(EVENT)).blockers).toEqual([]);
    w.clock.advance(STARTS_AT - (ENTRY_OPENS_AT - 3 * HOUR));
    expect((await w.office.view(EVENT)).blockers).toEqual(['EVENT_STARTED']);
  });

  test('BX-T1 ④ 판매를 멈췄거나 회차가 취소됐거나 단말기 결제를 쓸 수 없으면 열리지 않는다', async () => {
    const stopped = await enabledWorld();
    stopped.stopSale();
    expect((await stopped.office.view(EVENT)).blockers).toEqual(['SALE_STOPPED']);
    const cancelled = await enabledWorld();
    cancelled.store.cancelledEvents.add(EVENT);
    expect((await cancelled.office.view(EVENT)).blockers).toEqual(['SALE_STOPPED']);
    const noTerminal = await enabledWorld();
    noTerminal.payments.usable = false;
    expect((await noTerminal.office.view(EVENT)).blockers).toEqual(['PAYMENT_UNAVAILABLE']);
  });

  test('BX-T5 ① 결과를 모르는 판매가 남으면 닫히지 않는다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    await expect(w.office.close(LEAD)).rejects.toEqual(problem('box-office-unsettled'));
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    await w.advance(1_000);
    expect((await w.office.close(LEAD)).status).toBe('CLOSED');
    await expect(w.hold([2])).rejects.toEqual(problem('box-office-closed'));
  });

  test('BX-T9 ① 남의 회차는 없는 회차와 같게 답하고, 연 뒤에는 끌 수 없다', async () => {
    const w = boxOfficeWorld();
    await expect(w.office.setEnabled({ eventId: EVENT, tenantId: 'other-promoter', enabled: true, accountId: LEAD.accountId })).rejects.toEqual(problem('not-found'));
    expect(await w.store.window(EVENT)).toBeUndefined();
    await w.openOffice();
    await expect(w.office.setEnabled({ eventId: EVENT, tenantId: PROMOTER, enabled: false, accountId: LEAD.accountId })).rejects.toEqual(problem('walkup-sale-state-conflict'));
  });
});

describe('팔 수 있는 좌석', () => {
  test('BX-T2 ① 입금 대기·결과 모름·팔린 좌석과 입장 시작 뒤 취소된 좌석은 목록에 없고, ID를 직접 보내도 잡지 못한다', async () => {
    const w = await openWorld();
    // 판매 행만 있고 비트가 꺼진 드문 경우(저장소 유실)도 막는지 본다
    w.store.activeSeats.set(`${EVENT}/${seatId(1)}`, 'online-order');
    w.store.cancelledAfterEntry.add(`${EVENT}/${seatId(2)}`);
    expect(await w.freeNumbers()).toEqual([3, 4, 5, 6]);
    await expect(w.hold([1])).rejects.toEqual(problem('walkup-seat-unavailable'));
    await expect(w.hold([2, 3])).rejects.toEqual(problem('walkup-seat-unavailable'));
    expect(await w.freeNumbers()).toEqual([3, 4, 5, 6]);
  });

  test('BX-T4 ② 우선 구매 보류가 쥔 좌석과 판매 대상이 아닌 좌석은 잡지 못한다', async () => {
    const w = await openWorld();
    w.seats.taken.set(`${EVENT}/4`, { holdId: 'priority-grant' });
    await expect(w.hold([4])).rejects.toEqual(problem('walkup-seat-unavailable'));
    await expect(w.hold([99])).rejects.toEqual(problem('walkup-seat-unavailable'));
  });

  test('BX-T2 ② 한 번에 네 장까지만 잡는다(1인 한도가 6이어도)', async () => {
    const w = await openWorld();
    await expect(w.hold([1, 2, 3, 4, 5])).rejects.toEqual(problem('purchase-limit-exceeded'));
    const sale = await w.hold([1, 2, 3, 4]);
    expect(sale.amount).toBe(200_000);
  });
});

describe('잡기와 결제', () => {
  test('BX-T3 ④ 다른 창구가 잡은 좌석은 잡지 못하고, 5분이 지나 풀리면 잡을 수 있다', async () => {
    const w = await openWorld();
    const first = await w.hold([1, 2]);
    await expect(w.hold([2], OTHER_SELLER)).rejects.toEqual(problem('walkup-seat-unavailable'));
    await w.advance(5 * MINUTE - 1);
    expect((await w.sales.get(first.saleId, SELLER)).status).toBe('HELD');
    await w.advance(1);
    expect((await w.sales.get(first.saleId, SELLER)).status).toBe('RELEASED');
    expect((await w.hold([2], OTHER_SELLER)).status).toBe('HELD');
  });

  test('BX-T3 ⑤ 담당자 한 명은 결제 전 판매를 하나만 잡는다. 진 요청의 좌석은 남지 않는다', async () => {
    const w = await openWorld();
    await w.hold([1]);
    await expect(w.hold([2])).rejects.toEqual(problem('walkup-sale-in-progress'));
    expect(await w.freeNumbers()).toEqual([2, 3, 4, 5, 6]);
  });

  test('BX-T6 ① 같은 멱등 키를 다시 보내면 처음 판매를 주고, 좌석이 다르면 거절한다', async () => {
    const w = await openWorld();
    const request = { actor: SELLER, seatIds: [seatId(1), seatId(2)], idempotencyKey: 'same' };
    const first = await w.sales.hold(request);
    expect((await w.sales.hold(request)).saleId).toBe(first.saleId);
    await expect(w.sales.hold({ ...request, seatIds: [seatId(3)] })).rejects.toEqual(problem('idempotency-key-reused'));
  });

  test('BX-T3 ⑥ 좌석 저장소가 기록을 잃어 두 판매가 같은 좌석을 잡아도, 판매 표가 하나만 받는다. 진 쪽은 단말기로 금액을 보내지 않는다', async () => {
    const w = await openWorld();
    const first = await w.hold([1]);
    w.seats.taken.clear();
    const second = await w.hold([1], OTHER_SELLER);
    await w.sales.startPayment(first.saleId, SELLER);
    await expect(w.sales.startPayment(second.saleId, OTHER_SELLER)).rejects.toEqual(problem('walkup-seat-unavailable'));
    expect(w.payments.started.map((s) => s.saleId)).toEqual([first.saleId]);
    expect((await w.sales.get(second.saleId, OTHER_SELLER)).status).toBe('RELEASED');
  });

  test('BX-T6 ② 결제사가 승인을 확인한 뒤에만 팔리고 표가 나온다. 확인 전에는 표를 주지 않는다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1, 2]);
    const collecting = await w.sales.startPayment(sale.saleId, SELLER);
    expect(collecting.status).toBe('COLLECTING');
    expect(w.payments.started).toEqual([{ saleId: sale.saleId, amount: 100_000, terminalId: SELLER.deviceId }]);
    await w.advance(1_000);
    await expect(w.sales.tickets(sale.saleId, SELLER)).rejects.toEqual(problem('walkup-sale-state-conflict'));
    expect(w.tickets.issued.size).toBe(0);
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    await w.advance(1_000);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('SOLD');
    expect((await w.sales.tickets(sale.saleId, SELLER)).map((t) => [t.seatId, t.label, t.gateZone, t.price])).toEqual([
      [seatId(1), seat(1).label, '서문', 50_000],
      [seatId(2), seat(2).label, '서문', 50_000],
    ]);
  });

  test('BX-T6 ③ 결제 시작을 다시 보내도 좌석 판매는 하나이고, 끝난 판매에는 보낼 수 없다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    await expect(w.sales.startPayment(sale.saleId, SELLER)).rejects.toEqual(problem('walkup-sale-state-conflict'));
    expect(w.payments.started).toHaveLength(1);
    expect(w.store.audits.filter((a) => a.kind === 'SOLD')).toHaveLength(1);
  });

  test('BX-T5 ② 결제사가 답하지 않으면 한 시간이 지나도 좌석을 풀지 않고, 30분부터 알린다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    w.payments.down = true;
    for (let i = 0; i < 60; i += 1) await w.advance(MINUTE);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('COLLECTING');
    expect(await w.freeNumbers()).toEqual([2, 3, 4, 5, 6]);
    expect(w.logs.some((l) => l.level === 'error' && l.kind === 'walkup-collecting-overdue')).toBe(true);
    // 늦게 확인된 승인은 그대로 팔림이 된다
    w.payments.down = false;
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    await w.advance(MINUTE);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('SOLD');
  });

  test('BX-T5 ③ 그만두기를 눌러도 결제사가 승인이 없다고 확인하기 전에는 풀지 않는다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    const stopping = await w.sales.abandon(sale.saleId, SELLER);
    expect([stopping.status, stopping.stopRequestedAtMs !== undefined, w.payments.stopped.has(sale.saleId)]).toEqual(['COLLECTING', true, true]);
    expect(await w.freeNumbers()).toEqual([2, 3, 4, 5, 6]);
    w.payments.ledger.set(sale.saleId, 'NOT_CHARGED');
    await w.advance(1_000);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('RELEASED');
    expect(await w.freeNumbers()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('BX-T6 ⑯ 카드가 거절되면 좌석을 묶어 둔 채 거절 시각을 알리고, 다른 카드로 승인되면 팔린다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    w.payments.declinedAt.set(sale.saleId, w.clock.now());
    const declinedAtMs = w.clock.now();
    await w.advance(1_000);
    const declined = await w.sales.get(sale.saleId, SELLER);
    expect([declined.status, declined.cardDeclinedAtMs]).toEqual(['COLLECTING', declinedAtMs]);
    expect(saleView(declined, SELLER, w.clock.now(), STARTS_AT).cardDeclinedAt).toBe(new Date(declinedAtMs).toISOString());
    expect(await w.freeNumbers()).toEqual([2, 3, 4, 5, 6]);
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    await w.advance(1_000);
    const sold = await w.sales.get(sale.saleId, SELLER);
    expect([sold.status, 'cardDeclinedAt' in saleView(sold, SELLER, w.clock.now(), STARTS_AT)]).toEqual(['SOLD', false]);
  });

  test('BX-T5 ④ 그만두는 사이 카드가 승인됐으면 팔린 것으로 끝난다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    expect((await w.sales.abandon(sale.saleId, SELLER)).status).toBe('SOLD');
  });

  test('BX-T5 ⑤ 단말기로 보내지 못한 결제는 바로 풀지 않고, 기록이 없음을 30초 뒤에도 확인하면 푼다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    w.payments.down = true;
    await expect(w.sales.startPayment(sale.saleId, SELLER)).rejects.toEqual(problem('onsite-payment-unavailable'));
    w.payments.down = false;
    expect((await w.sales.abandon(sale.saleId, SELLER)).status).toBe('COLLECTING');
    await w.advance(29_000);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('COLLECTING');
    await w.advance(1_000);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('RELEASED');
  });

  test('BX-T14 ② 공연이 시작되면 새로 잡지 못하지만 결제 중이던 판매는 끝난다', async () => {
    const w = await openWorld();
    w.clock.advance(STARTS_AT - BEFORE_ENTRY - MINUTE);
    const sale = await w.hold([1]);
    expect(sale.holdExpiresAtMs).toBe(STARTS_AT);
    await w.sales.startPayment(sale.saleId, SELLER);
    w.clock.advance(MINUTE);
    await expect(w.hold([2], OTHER_SELLER)).rejects.toEqual(problem('box-office-closed'));
    w.payments.ledger.set(sale.saleId, 'APPROVED');
    await w.advance(1_000);
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('SOLD');
  });

  test('BX-T6 ④ 발권이 실패하면 결제를 취소하지 않고 다시 발권한다', async () => {
    const w = await openWorld();
    w.tickets.down = true;
    const sale = await w.sell([1]);
    expect([sale.status, sale.seats[0]?.ticketId]).toEqual(['SOLD', undefined]);
    await expect(w.sales.tickets(sale.saleId, SELLER)).rejects.toEqual(problem('walkup-sale-state-conflict'));
    w.tickets.down = false;
    await w.advance(MINUTE);
    expect(await w.sales.tickets(sale.saleId, SELLER)).toHaveLength(1);
    expect(w.refunds.calls).toEqual([]);
  });
});

describe('표 뽑기와 취소', () => {
  test('BX-T9 ② 담당자는 남의 판매를 보거나 취소하지 못하고(없는 판매와 같은 답), 책임자는 그 회차의 판매를 본다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    await expect(w.sales.get(sale.saleId, OTHER_SELLER)).rejects.toEqual(problem('not-found'));
    await expect(w.sales.cancel({ saleId: sale.saleId, actor: OTHER_SELLER, reason: 'MISTAKE' })).rejects.toEqual(problem('not-found'));
    await expect(w.sales.get(sale.saleId, { ...LEAD, eventId: 'other-event' })).rejects.toEqual(problem('not-found'));
    expect((await w.sales.get(sale.saleId, LEAD)).saleId).toBe(sale.saleId);
    expect((await w.sales.list(OTHER_SELLER)).length).toBe(0);
  });

  test('BX-T9 ③ 담당자의 취소는 판 지 10분 안의 실수만이고, 그 뒤는 책임자가 한다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    await expect(w.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'CUSTOMER' })).rejects.toEqual(problem('walkup-sale-not-cancellable'));
    w.clock.advance(10 * MINUTE);
    await expect(w.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' })).rejects.toEqual(problem('walkup-sale-not-cancellable'));
    expect((await w.sales.cancel({ saleId: sale.saleId, actor: LEAD, reason: 'MISTAKE' })).cancellation).toMatchObject({ refundAmount: 50_000, refundStatus: 'DONE' });
  });

  test('BX-T12 ① 실수는 전액, 고객 사정은 공연 당일 90%를 뺀 금액을 산 카드로 한 번만 돌려준다', async () => {
    const w = await openWorld();
    const mistake = await w.sell([1]);
    const customer = await w.sell([2, 3]);
    await w.sales.cancel({ saleId: mistake.saleId, actor: SELLER, reason: 'MISTAKE' });
    await w.sales.cancel({ saleId: customer.saleId, actor: LEAD, reason: 'CUSTOMER' });
    await w.sales.cancel({ saleId: customer.saleId, actor: LEAD, reason: 'CUSTOMER' });
    expect(w.refunds.calls.map((c) => [c.orderId, c.amount])).toEqual([
      [mistake.saleId, 50_000],
      [customer.saleId, 10_000],
    ]);
    expect(await w.office.partnerView(EVENT, PROMOTER)).toMatchObject({ soldCount: 0, canceledCount: 3, soldAmount: 90_000 });
  });

  test('P-T100 ⑦ 매표소 표도 팔 때 적어 둔 판매자의 공제율로 돌려준다', async () => {
    const w = await openWorld({ refundFees: [{ daysLeft: { gte: 0, lte: 0 }, rate: 40 }] });
    const sale = await w.sell([1]);
    expect(sale.refundFees).toEqual([{ daysLeft: { gte: 0, lte: 0 }, rate: 40 }]);
    expect((await w.sales.cancel({ saleId: sale.saleId, actor: LEAD, reason: 'CUSTOMER' })).cancellation?.refundAmount).toBe(30_000);
  });

  test('BX-T12 ② 환불 결과를 모르면 같은 취소 번호로 다시 하고, 결제사가 거절하면 실패로 남겨 알린다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    w.refunds.answer = 'UNKNOWN';
    expect((await w.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' })).cancellation?.refundStatus).toBe('PENDING');
    w.refunds.answer = 'REJECTED';
    await w.advance(MINUTE);
    expect((await w.sales.get(sale.saleId, SELLER)).cancellation?.refundStatus).toBe('FAILED');
    expect(new Set(w.refunds.calls.map((c) => c.cancellationId)).size).toBe(1);
    expect(w.logs).toContainEqual({ level: 'error', kind: 'walkup-refund-failed' });
  });

  test('BX-T8 ① 이미 입장한 표는 취소하거나 다시 뽑지 못한다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    await w.sales.confirmPrint(sale.saleId, SELLER);
    w.tickets.entered.add(`${sale.saleId}/1`);
    await expect(w.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' })).rejects.toEqual(problem('walkup-sale-not-cancellable'));
    await expect(w.sales.reissue(sale.saleId, LEAD, 'LOST')).rejects.toEqual(problem('walkup-sale-state-conflict'));
    expect((await w.sales.get(sale.saleId, SELLER)).status).toBe('SOLD');
    expect(w.refunds.calls).toEqual([]);
  });

  test('BX-T4 ③ 입장 시작 뒤 고객 사정으로 취소한 좌석은 다시 팔지 않고, 10분 안의 실수와 입장 시작 전 취소는 다시 판다', async () => {
    const w = await openWorld();
    const early = await w.sell([1]);
    await w.sales.cancel({ saleId: early.saleId, actor: LEAD, reason: 'CUSTOMER' });
    expect(await w.freeNumbers()).toContain(1);
    w.clock.advance(ENTRY_OPENS_AT - w.clock.now());
    const late = await w.sell([2]);
    await w.sales.cancel({ saleId: late.saleId, actor: LEAD, reason: 'CUSTOMER' });
    const wrongSeat = await w.sell([3]);
    await w.sales.cancel({ saleId: wrongSeat.saleId, actor: SELLER, reason: 'MISTAKE' });
    expect(await w.freeNumbers()).toEqual([1, 3, 4, 5, 6]);
  });

  test('BX-T7 ① 처음 인쇄를 마친 뒤에는 책임자만 다시 뽑고, 앞 표는 무효가 되며 표 번호가 바뀐다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    const [first] = await w.sales.tickets(sale.saleId, SELLER);
    await w.sales.confirmPrint(sale.saleId, SELLER);
    await expect(w.sales.tickets(sale.saleId, SELLER)).rejects.toEqual(problem('walkup-sale-state-conflict'));
    const [again] = await w.sales.reissue(sale.saleId, LEAD, 'LOST');
    expect(w.tickets.voided).toEqual(new Set([`${sale.saleId}/1`]));
    expect(again?.ticketId).not.toBe(first?.ticketId);
    // 답을 잃고 다시 보내도 한 번 더 무효로 하지 않는다
    expect((await w.sales.reissue(sale.saleId, LEAD, 'LOST'))[0]?.ticketId).toBe(again?.ticketId);
  });

  test('BX-T9 ④ 켜기부터 취소까지 누가 했는지 남는다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1]);
    await w.sales.confirmPrint(sale.saleId, SELLER);
    await w.sales.cancel({ saleId: sale.saleId, actor: LEAD, reason: 'MISTAKE', note: '열을 잘못 고름' });
    expect(w.store.audits.map((a) => [a.kind, a.actor.accountId])).toEqual([
      ['ENABLED', LEAD.accountId],
      ['OPENED', LEAD.accountId],
      ['HELD', SELLER.accountId],
      ['COLLECTING', SELLER.accountId],
      ['SOLD', undefined],
      ['TICKETS_ISSUED', undefined],
      ['PRINTED', SELLER.accountId],
      ['CANCELED', LEAD.accountId],
      ['REFUND_DONE', undefined],
    ]);
    expect(w.store.audits.at(-2)?.detail).toBe('MISTAKE: 열을 잘못 고름');
  });
});

describe('회차 취소', () => {
  test('BX-T12 ③ 회차가 취소되면 매표소가 닫히고, 잡은 좌석은 풀리고, 결제 중인 것은 닫고, 판 것은 전액 한 번만 돌려준다', async () => {
    const w = await openWorld();
    const sold = await w.sell([1, 2]);
    const collecting = await w.hold([3]);
    await w.sales.startPayment(collecting.saleId, SELLER);
    const held = await w.hold([4]);
    w.store.cancelledEvents.add(EVENT);
    for (let i = 0; i < 25; i += 1) await w.advance(1_000);
    expect((await w.office.view(EVENT)).status).toBe('CLOSED');
    expect((await w.sales.get(held.saleId, SELLER)).status).toBe('RELEASED');
    expect(w.payments.stopped.has(collecting.saleId)).toBe(true);
    expect((await w.sales.get(sold.saleId, SELLER)).cancellation).toMatchObject({ reason: 'EVENT_CANCELLED', refundAmount: 100_000, refundStatus: 'DONE' });
    expect(w.refunds.calls.map((c) => c.amount)).toEqual([100_000]);
  });
});

test('BX-T6 ⑱ 결제 서비스가 준 거절 시각을 읽고, 비었거나 틀린 값은 없는 것으로 본다', () => {
  expect(epochMsOf({ seconds: 1_798_000_000, nanos: 250_000_000 })).toBe(1_798_000_000_250);
  for (const empty of [null, undefined, {}, { seconds: 0, nanos: 0 }, { seconds: 'x' }]) expect(epochMsOf(empty)).toBeUndefined();
});
