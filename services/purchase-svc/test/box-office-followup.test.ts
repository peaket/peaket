// 매표소 뒤처리: 거절된 환불, 끝나지 않은 판매, 연기, 종이 표 접수(ADR-0690~0692, docs/features/box-office.md §6.4·§6.5·§8.2·§8.3·§10).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { availableClaims, BoxOfficeProblem, type BoxOfficeProblemType, MemoryPaperCompensations, sellerNeedsReview } from '../src/modules/box-office/index.js';
import { walkupRefundEstimateOf } from '../src/modules/refund/index.js';
import { boxOfficeWorld, ENDS_AT, ENTRY_OPENS_AT, EVENT, LEAD, PROMOTER, SELLER, STARTS_AT } from './box-office-world.js';
import { paperCompensationsContract } from './paper-compensations-contract.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CS_AGENT = '0194f065-0000-7000-8000-00000000f001';
const CS_LEAD = '0194f065-0000-7000-8000-00000000f002';
const ACCOUNT = { bankCode: '06', accountNumber: '110-123-454321', holderName: '김관객' };

const problem = (type: BoxOfficeProblemType) => expect.objectContaining({ constructor: BoxOfficeProblem, type }) as unknown;

async function openWorld() {
  const w = boxOfficeWorld();
  await w.openOffice();
  return w;
}
type World = Awaited<ReturnType<typeof openWorld>>;

const saleOf = (w: World, saleId: string) => w.sales.get(saleId, LEAD);
/** 관객이 든 카드 영수증 */
const receiptOf = (sale: { amount: number; soldAtMs?: number }) => ({ amount: sale.amount, paidAtMs: sale.soldAtMs! });

describe('거절된 환불', () => {
  async function refusedRefund() {
    const w = await openWorld();
    const sale = await w.sell([1]);
    w.refunds.answer = 'REJECTED';
    const { cancellation } = await w.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' });
    return { w, saleId: sale.saleId, target: { cancellationId: cancellation!.cancellationId, orderId: sale.saleId, attempt: 0, amount: 50_000 } };
  }

  test('BX-T16 ③ 결제사가 거절하면 CS 처리함에 한 번 올리고, 받지 못했으면 다음에 다시 올린다', async () => {
    const { w, target } = await refusedRefund();
    w.notices.down = true;
    await w.watch.tick();
    expect(w.notices.refusals).toEqual([]);
    w.notices.down = false;
    await w.watch.tick();
    await w.watch.tick();
    expect(w.notices.refusals).toEqual([{ cancellationId: target.cancellationId, refundAttempt: 0 }]);
  });

  test('BX-T16 ④ 운영자가 다시 보내면 새 시도 번호로 한 번 나가고 환불이 끝난다', async () => {
    const { w, saleId, target } = await refusedRefund();
    expect(await w.refundOps.check('REFUND_RESEND', target)).toBeUndefined();
    w.refunds.answer = 'CANCELLED';
    const approvalId = randomUUID();
    expect(await w.refundOps.resend({ ...target, approvalId })).toEqual({ requeuedAtMs: w.clock.now() });
    await w.advance(1_000);
    expect((await saleOf(w, saleId)).cancellation).toMatchObject({ refundStatus: 'DONE', refundAttempt: 1 });
    expect(w.refunds.calls.map((c) => [c.cancellationId, c.refundAttempt])).toEqual([[target.cancellationId, 0], [target.cancellationId, 1]]);
  });

  test('BX-T16 ⑤ 대상이 맞지 않거나 거절된 상태가 아니면 까닭을 알리고 아무것도 바꾸지 않는다', async () => {
    const { w, saleId, target } = await refusedRefund();
    const other = randomUUID();
    expect(await w.refundOps.check('REFUND_RESEND', { ...target, cancellationId: other })).toBe('CANCELLATION_NOT_FOUND');
    expect(await w.refundOps.check('REFUND_RESEND', { ...target, orderId: other })).toBe('ORDER_MISMATCH');
    expect(await w.refundOps.check('REFUND_RESEND', { ...target, amount: 49_999 })).toBe('AMOUNT_MISMATCH');
    expect(await w.refundOps.check('REFUND_RESEND', { ...target, attempt: 1 })).toBe('ATTEMPT_MISMATCH');
    // 원장 정리는 결제사에서 끝난 시도를 사람이 고른다
    expect(await w.refundOps.check('RECORD_PG_REFUND', { ...target, attempt: 1 })).toBeUndefined();
    expect(await w.refundOps.confirm({ ...target, approvalId: randomUUID() })).toEqual({});
    expect((await saleOf(w, saleId)).cancellation?.refundStatus).toBe('DONE');
    expect(await w.refundOps.resend({ ...target, approvalId: randomUUID() })).toEqual({ blocked: 'REFUND_STATE' });
  });
});

describe('끝나지 않은 판매와 밀린 일', () => {
  test('BX-T17 ② 공연이 끝나고 2시간이 지나도 결제가 끝나지 않은 회차는 CS와 파트너에게 한 번 알린다', async () => {
    const w = await openWorld();
    const sale = await w.hold([1]);
    await w.sales.startPayment(sale.saleId, SELLER);
    w.clock.advance(ENDS_AT + 2 * HOUR - 1 - w.clock.now());
    await w.watch.tick();
    expect(w.notices.unsettledCases).toEqual([]);
    w.clock.advance(1);
    await w.watch.tick();
    await w.watch.tick();
    expect(w.notices.unsettledCases).toEqual([{ eventId: EVENT, saleCount: 1 }]);
    expect(w.notices.partnerNotices).toEqual([{ eventId: EVENT, promoterId: PROMOTER }]);
    // 좌석은 풀지 않는다
    expect((await saleOf(w, sale.saleId)).status).toBe('COLLECTING');
  });

  test('BX-T21 ① 결제와 환불의 결과를 가장 오래 모르는 시간, 거절된 환불 수를 지표로 낸다', async () => {
    const w = await openWorld();
    const collecting = await w.hold([1]);
    await w.sales.startPayment(collecting.saleId, SELLER);
    w.clock.advance(MINUTE);
    const pending = await w.sell([2]);
    w.refunds.answer = 'UNKNOWN';
    await w.sales.cancel({ saleId: pending.saleId, actor: SELLER, reason: 'MISTAKE' });
    w.clock.advance(MINUTE);
    await w.watch.tick();
    expect(w.signals.latest).toMatchObject({ collectingOldestSeconds: 121, refundOldestSeconds: 60, refusedRefunds: 0 });
  });

  test('BX-T21 ② 켰는데 입장 시작 1시간 전까지 열지 못한 회차를 세고, 열거나 공연이 시작되면 세지 않는다', async () => {
    const w = boxOfficeWorld();
    await w.office.setEnabled({ eventId: EVENT, tenantId: PROMOTER, enabled: true, accountId: LEAD.accountId });
    const lateEvents = async () => {
      await w.watch.tick();
      return w.signals.latest?.lateToOpenEvents;
    };
    w.clock.advance(ENTRY_OPENS_AT - HOUR - 1 - w.clock.now());
    expect(await lateEvents()).toBe(0);
    w.clock.advance(1);
    expect(await lateEvents()).toBe(1);
    await w.office.open(LEAD);
    expect(await lateEvents()).toBe(0);
  });

  test('BX-T21 ③ 열기의 결과와 겹친 좌석을 센다', async () => {
    const w = boxOfficeWorld();
    await w.office.setEnabled({ eventId: EVENT, tenantId: PROMOTER, enabled: true, accountId: LEAD.accountId });
    w.store.openOrders.set(EVENT, 1);
    await expect(w.office.open(LEAD)).rejects.toEqual(problem('box-office-not-ready'));
    w.store.openOrders.clear();
    await w.office.open(LEAD);
    expect(w.signals.opens).toEqual(['blocked', 'opened']);
    await w.hold([1]);
    await expect(w.hold([1], LEAD)).rejects.toEqual(problem('walkup-seat-unavailable'));
    expect(w.signals.conflicts).toEqual(['hold']);
  });
});

describe('연기', () => {
  test('BX-T22 ① 연기되면 매표소가 닫히고 끝나지 않은 판매만 끝난다. 판 표는 그대로다', async () => {
    const w = await openWorld();
    const sold = await w.sell([1]);
    const collecting = await w.hold([2]);
    await w.sales.startPayment(collecting.saleId, SELLER);
    const held = await w.hold([3]);
    w.clock.advance(1);
    w.postpone(7 * DAY);
    for (let i = 0; i < 12; i += 1) await w.advance(1_000);
    expect((await w.office.view(EVENT)).status).toBe('CLOSED');
    expect((await saleOf(w, held.saleId)).status).toBe('RELEASED');
    expect(w.payments.stopped.has(collecting.saleId)).toBe(true);
    expect((await saleOf(w, sold.saleId)).status).toBe('SOLD');
    expect(w.tickets.voided.size).toBe(0);
    expect(w.refunds.calls).toEqual([]);
  });

  test('BX-T22 ② 바뀐 일시가 아직 닿지 않은 옛 날짜로는 다시 열리지 않고, 바뀐 날짜에 열면 열린 채로 있다', async () => {
    const w = await openWorld();
    w.clock.advance(1);
    w.postpone(7 * DAY, { isConfigUpdated: false });
    for (let i = 0; i < 12; i += 1) await w.advance(1_000);
    await expect(w.office.open(LEAD)).rejects.toMatchObject({ type: 'box-office-not-ready', detail: 'SALE_STOPPED' });
    w.moveEvent(7 * DAY);
    // 닫힌 매표소도 다시 열지 못하는 까닭을 준다. 바뀐 날짜가 되면 까닭이 사라진다
    expect(await w.office.view(EVENT)).toMatchObject({ status: 'CLOSED', blockers: ['ONLINE_SALE_OPEN', 'TOO_EARLY'] });
    w.clock.advance(7 * DAY);
    expect(await w.office.view(EVENT)).toMatchObject({ status: 'CLOSED', blockers: [] });
    await w.office.open(LEAD);
    for (let i = 0; i < 12; i += 1) await w.advance(1_000);
    expect((await w.office.view(EVENT)).status).toBe('OPEN');
  });

  test('BX-T22 ③ 연기 전에 산 표는 신청 기간 안이면 매표소에서도 공제 없이 돌려주고, 연기 뒤에 산 표는 보통대로 공제한다', async () => {
    const w = await openWorld();
    const before = await w.sell([1]);
    w.clock.advance(1);
    w.postpone(7 * DAY);
    for (let i = 0; i < 12; i += 1) await w.advance(1_000);
    w.clock.advance(7 * DAY);
    await w.office.open(LEAD);
    const after = await w.sell([2]);
    const cancel = async (saleId: string) => (await w.sales.cancel({ saleId, actor: LEAD, reason: 'CUSTOMER' })).cancellation;
    expect(await cancel(before.saleId)).toMatchObject({ reason: 'EVENT_POSTPONED', refundAmount: 50_000 });
    expect(await cancel(after.saleId)).toMatchObject({ reason: 'CUSTOMER', refundAmount: 5_000 });
  });
});

describe('종이 표 접수', () => {
  test('BX-T18 ② 연기 환불은 영수증이 맞고 신청 기간 안일 때만 산 카드로 전액 한 번 나간다', async () => {
    const w = await openWorld();
    const sale = await w.sell([1, 2]);
    const ticketId = sale.seats[1]!.ticketId!;
    const receipt = receiptOf(sale);
    const refund = (o: Partial<typeof receipt> = {}) => w.claims.refundPostponed({ ticketId, receipt: { ...receipt, ...o }, receivedBy: CS_AGENT });
    await expect(refund()).rejects.toEqual(problem('paper-claim-not-available'));
    w.clock.advance(1);
    w.postpone(7 * DAY);
    await expect(refund({ amount: 50_000 })).rejects.toEqual(problem('paper-receipt-mismatch'));
    await expect(refund({ paidAtMs: receipt.paidAtMs + 10 * MINUTE + 1 })).rejects.toEqual(problem('paper-receipt-mismatch'));
    expect(w.refunds.calls).toEqual([]);

    const done = await refund({ paidAtMs: receipt.paidAtMs - 10 * MINUTE });
    expect(done.sale.cancellation).toMatchObject({ reason: 'EVENT_POSTPONED', refundAmount: 100_000, refundStatus: 'DONE' });
    expect(w.tickets.voided).toEqual(new Set([`${sale.saleId}/1`]));
    await refund();
    expect(w.refunds.calls.map((c) => c.amount)).toEqual([100_000]);
    expect(w.store.audits.find((a) => a.kind === 'CANCELED')).toMatchObject({ actor: { accountId: CS_AGENT }, detail: 'EVENT_POSTPONED: CS 접수' });
  });

  test('BX-T18 ③ 신청 기간이 끝난 순간부터, 그리고 이미 입장한 표는 환불하지 않는다', async () => {
    const w = await openWorld();
    const [late, entered] = [await w.sell([1]), await w.sell([2])];
    w.clock.advance(1);
    w.postpone(7 * DAY);
    w.tickets.entered.add(`${entered.saleId}/1`);
    await expect(w.claims.refundPostponed({ ticketId: entered.seats[0]!.ticketId!, receipt: receiptOf(entered), receivedBy: CS_AGENT })).rejects.toEqual(problem('walkup-sale-not-cancellable'));
    w.clock.advance(STARTS_AT + 7 * DAY - 1 - w.clock.now());
    expect((await w.claims.look(late.seats[0]!.ticketId!)).claims).toEqual(['POSTPONEMENT_REFUND']);
    w.clock.advance(1);
    expect((await w.claims.look(late.seats[0]!.ticketId!)).claims).toEqual([]);
  });

  async function cancelledEvent() {
    const w = await openWorld();
    const sale = await w.sell([1, 2]);
    w.store.cancelledEvents.add(EVENT);
    w.compensations.cancellations.set(EVENT, { requestId: randomUUID(), fault: 'ORGANIZER' });
    for (let i = 0; i < 12; i += 1) await w.advance(1_000);
    const claim = () => w.claims.claimCompensation({ ticketId: sale.seats[0]!.ticketId!, receipt: receiptOf(sale), receivedBy: CS_AGENT });
    return { w, sale, claim };
  }

  test('BX-T19 ④ 회차 취소 배상은 산 금액의 10%이고, 한 번에 산 표에 하나다', async () => {
    const { claim } = await cancelledEvent();
    const first = await claim();
    expect(first).toMatchObject({ amount: 10_000, status: 'ACCOUNT_PENDING', receivedBy: CS_AGENT });
    expect((await claim()).compensationId).toBe(first.compensationId);
  });

  test('BX-T19 ⑤ 접수한 사람은 계좌를 넣을 수 없고, 다른 사람이 넣으면 한 번만 송금한다', async () => {
    const { w, claim } = await cancelledEvent();
    const { compensationId } = await claim();
    await expect(w.claims.sendCompensation({ compensationId, account: ACCOUNT, sentBy: CS_AGENT })).rejects.toEqual(problem('approval-self-not-allowed'));
    expect(await w.claims.sendCompensation({ compensationId, account: ACCOUNT, sentBy: CS_LEAD })).toMatchObject({ status: 'REQUESTED', accountLast4: '4321' });
    await expect(w.claims.sendCompensation({ compensationId, account: ACCOUNT, sentBy: CS_LEAD })).rejects.toEqual(problem('compensation-not-account-pending'));
    expect(w.sender.sent).toEqual([{ compensationId, amount: 10_000, accountLast4: '4321' }]);
  });

  test('BX-T19 ⑥ 송금이 실패하면 실패로 남기고 알린다', async () => {
    const { w, claim } = await cancelledEvent();
    const { compensationId } = await claim();
    w.sender.status = 'FAILED';
    await expect(w.claims.sendCompensation({ compensationId, account: ACCOUNT, sentBy: CS_LEAD })).rejects.toEqual(problem('compensation-transfer-failed'));
    expect((await w.compensations.find(compensationId))?.status).toBe('FAILED');
  });

  test('BX-T19 ⑦ 취소가 확정되기 전에 스스로 환불받은 표와 배상 대상이 아닌 취소는 접수하지 않는다', async () => {
    const { w, sale } = await cancelledEvent();
    const refunded = await saleOf(w, sale.saleId);
    const cancellation = { requestId: randomUUID(), fault: 'ORGANIZER' } as const;
    expect(availableClaims({ sale: refunded, nowMs: 0 })).toEqual([]);
    expect(availableClaims({ sale: { ...refunded, cancellation: { ...refunded.cancellation!, reason: 'CUSTOMER' } }, cancellation, nowMs: 0 })).toEqual([]);
    expect(availableClaims({ sale: refunded, cancellation, nowMs: 0 })).toEqual(['CANCELLATION_COMPENSATION']);
  });
});

describe('종이 표 배상 저장소(메모리)', () => {
  paperCompensationsContract(async () => {
    const store = new MemoryPaperCompensations();
    return { store, cancelEvent: async (eventId, fault) => void store.cancellations.set(eventId, { requestId: randomUUID(), fault }) };
  });
});

test.each([
  { name: '취소 셋 이상이고 다섯 가운데 하나 이상이면', saleCount: 15, canceledCount: 3, reissueCount: 0, expected: true },
  { name: '취소 비율이 낮으면', saleCount: 16, canceledCount: 3, reissueCount: 0, expected: false },
  { name: '취소가 둘뿐이면 비율이 높아도', saleCount: 2, canceledCount: 2, reissueCount: 0, expected: false },
  { name: '다시 뽑기가 세 번이면', saleCount: 50, canceledCount: 0, reissueCount: 3, expected: true },
])('BX-T20 ③ 살펴볼 담당자: $name $expected', ({ expected, saleCount, canceledCount, reissueCount }) => {
  expect(sellerNeedsReview({ sellerAccountId: 'a', saleCount, canceledCount, reissueCount })).toBe(expected);
});

test('BX-T23 ① 회차 취소 미리보기는 매표소 판매의 건수·장수·금액과 배상의 최댓값을 따로 센다', () => {
  const sales = [{ tickets: 2, amount: 100_000 }, { tickets: 1, amount: 33_333 }];
  expect(walkupRefundEstimateOf(sales, 'ORGANIZER')).toEqual({ sales: 2, tickets: 3, refundTotal: 133_333, compensationMax: 13_334 });
  expect(walkupRefundEstimateOf(sales, 'FORCE_MAJEURE')?.compensationMax).toBe(0);
  expect(walkupRefundEstimateOf([], 'ORGANIZER')).toBeUndefined();
});
