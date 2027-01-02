// 매표소 판매 저장소의 계약 시험(ADR-0648, docs/features/box-office.md §5). 메모리 구현(단위)과 purchase DB 구현(통합)이 같은 묶음을 지난다.
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { NewWalkupSale, WalkupSaleStore } from '../src/modules/box-office/index.js';
import { seat } from './box-office-world.js';

const NOW = Date.parse('2026-12-31T08:00:00.000Z');
const HOLD_END = NOW + 300_000;
const ACTOR = { accountId: '0194f065-0000-7000-8000-00000000c001', deviceId: 'device-1' };

export function walkupSaleStoreContract(open: () => Promise<{ store: WalkupSaleStore; sellOnline(eventId: string, seatId: string): Promise<void> }>): void {
  async function office() {
    const { store, sellOnline } = await open();
    const eventId = randomUUID();
    await store.setEnabled({ eventId, enabled: true, actor: ACTOR, nowMs: NOW });
    await store.open({ eventId, actor: ACTOR, nowMs: NOW });
    const draft = (numbers: readonly number[], o: Partial<NewWalkupSale> = {}): NewWalkupSale => ({
      saleId: randomUUID(),
      eventId,
      sellerAccountId: ACTOR.accountId,
      deviceId: ACTOR.deviceId,
      seats: numbers.map(seat),
      amount: numbers.length * 50_000,
      idempotencyKey: randomUUID(),
      holdExpiresAtMs: HOLD_END,
      nowMs: NOW,
      ...o,
    });
    const sold = async (numbers: readonly number[]) => {
      const sale = draft(numbers);
      await store.create(sale);
      await store.startCollecting({ saleId: sale.saleId, actor: ACTOR, nowMs: NOW });
      await store.markSold({ saleId: sale.saleId, nowMs: NOW + 1_000 });
      const tickets = new Map(sale.seats.map((s) => [s.seatId, randomUUID()]));
      await store.saveTickets({ saleId: sale.saleId, generation: 1, tickets, nowMs: NOW + 1_000 });
      return { ...sale, tickets };
    };
    return { store, sellOnline, eventId, draft, sold };
  }

  test('BX-T1 ⑦ 켜지 않은 회차는 열리지 않고, 연 뒤에는 끌 수 없으며, 끝나지 않은 판매가 있으면 닫히지 않는다', async () => {
    const o = await office();
    expect(await o.store.open({ eventId: randomUUID(), actor: ACTOR, nowMs: NOW })).toBe(false);
    expect(await o.store.setEnabled({ eventId: o.eventId, enabled: false, actor: ACTOR, nowMs: NOW })).toBe(false);
    const sale = o.draft([1]);
    await o.store.create(sale);
    expect(await o.store.close({ eventId: o.eventId, actor: ACTOR, nowMs: NOW })).toBe(false);
    await o.store.releaseSale({ saleId: sale.saleId, from: 'HELD', detail: 'ABANDONED', actor: ACTOR, nowMs: NOW });
    expect(await o.store.close({ eventId: o.eventId, actor: ACTOR, nowMs: NOW })).toBe(true);
    expect(await o.store.create(o.draft([1]))).toBe('WINDOW_NOT_OPEN');
  });

  test('P-T100 ⑦ 팔 때의 공제율 구간을 판매에 적어 두고, 없으면 비워 둔다', async () => {
    const o = await office();
    const refundFees = [{ daysLeft: { gte: 0, lte: 0 }, rate: 40 }];
    const withFees = o.draft([1], { refundFees });
    await o.store.create(withFees);
    expect((await o.store.find(withFees.saleId))?.refundFees).toEqual(refundFees);
    const without = o.draft([2], { sellerAccountId: randomUUID() });
    await o.store.create(without);
    expect((await o.store.find(without.saleId))?.refundFees).toBeUndefined();
  });

  test('BX-T3 ⑦ 결제 시작은 좌석 판매 행을 한꺼번에 만들고, 온라인에서 팔린 좌석이 하나라도 있으면 아무것도 바꾸지 않는다', async () => {
    const o = await office();
    await o.sellOnline(o.eventId, seat(2).seatId);
    const clash = o.draft([1, 2]);
    await o.store.create(clash);
    expect(await o.store.startCollecting({ saleId: clash.saleId, actor: ACTOR, nowMs: NOW })).toBe('SEAT_TAKEN');
    expect((await o.store.find(clash.saleId))?.status).toBe('HELD');
    expect(await o.store.blockedSeatIds({ eventId: o.eventId, entryOpensAtMs: NOW })).toEqual(new Set([seat(2).seatId]));
  });

  test('BX-T3 ⑧ 두 판매가 같은 좌석의 결제를 동시에 시작하면 하나만 시작된다', async () => {
    const o = await office();
    const a = o.draft([1]);
    const b = o.draft([1], { sellerAccountId: randomUUID() });
    await o.store.create(a);
    await o.store.create(b);
    const started = await Promise.all([a, b].map((s) => o.store.startCollecting({ saleId: s.saleId, actor: ACTOR, nowMs: NOW })));
    expect([...started].sort()).toEqual(['SEAT_TAKEN', 'STARTED']);
  });

  test('BX-T3 ⑨ 담당자 한 명은 잡아 둔 판매 하나만 갖고, 결제 중이면 다음 판매를 잡을 수 있다', async () => {
    const o = await office();
    const first = o.draft([1]);
    expect(await o.store.create(first)).toBe('CREATED');
    expect(await o.store.create(o.draft([2]))).toBe('HELD_SALE_EXISTS');
    await o.store.startCollecting({ saleId: first.saleId, actor: ACTOR, nowMs: NOW });
    expect(await o.store.create(o.draft([2]))).toBe('CREATED');
  });

  test('BX-T14 ③ 잡아 둔 시간이 끝나는 순간부터 결제를 시작하지 못한다', async () => {
    const o = await office();
    const sale = o.draft([1]);
    await o.store.create(sale);
    expect(await o.store.startCollecting({ saleId: sale.saleId, actor: ACTOR, nowMs: HOLD_END })).toBe('CONFLICT');
    expect(await o.store.startCollecting({ saleId: sale.saleId, actor: ACTOR, nowMs: HOLD_END - 1 })).toBe('STARTED');
  });

  test('BX-T6 ⑥ 팔림·놓음·취소는 한 번만 바뀌고, 놓거나 취소하면 좌석을 다시 팔 수 있다', async () => {
    const o = await office();
    const released = o.draft([1]);
    await o.store.create(released);
    await o.store.startCollecting({ saleId: released.saleId, actor: ACTOR, nowMs: NOW });
    const release = { saleId: released.saleId, from: 'COLLECTING' as const, detail: 'NOT_CHARGED', actor: {}, nowMs: NOW };
    expect([await o.store.releaseSale(release), await o.store.releaseSale(release), await o.store.markSold({ saleId: released.saleId, nowMs: NOW })]).toEqual([true, false, false]);
    const sale = await o.sold([1, 2]);
    expect(await o.store.markSold({ saleId: sale.saleId, nowMs: NOW })).toBe(false);
    const cancel = { saleId: sale.saleId, cancellationId: randomUUID(), reason: 'MISTAKE' as const, refunds: new Map(sale.seats.map((s) => [s.seatId, 50_000])), actor: ACTOR, nowMs: NOW + 2_000 };
    expect([await o.store.cancel(cancel), await o.store.cancel({ ...cancel, cancellationId: randomUUID() })]).toEqual([true, false]);
    expect((await o.store.find(sale.saleId))?.cancellation).toEqual({ cancellationId: cancel.cancellationId, reason: 'MISTAKE', refundAmount: 100_000, refundStatus: 'PENDING', refundAttempt: 0, canceledAtMs: NOW + 2_000 });
    expect((await o.store.blockedSeatIds({ eventId: o.eventId, entryOpensAtMs: NOW })).size).toBe(0);
    await o.store.setRefundStatus({ saleId: sale.saleId, status: 'DONE', nowMs: NOW });
    expect(await o.store.totals(o.eventId)).toEqual({ soldCount: 0, soldAmount: 0, canceledCount: 2 });
  });

  test('BX-T7 ② 표 번호는 좌석마다 적고, 다시 뽑기는 세대를 올려 앞 세대의 늦은 발권을 받지 않는다', async () => {
    const o = await office();
    const sale = await o.sold([1, 2]);
    expect((await o.store.find(sale.saleId))?.seats.map((s) => s.ticketId)).toEqual(sale.seats.map((s) => sale.tickets.get(s.seatId)));
    expect(await o.store.confirmPrint({ saleId: sale.saleId, actor: ACTOR, nowMs: NOW })).toBe(true);
    expect(await o.store.nextGeneration({ saleId: sale.saleId, from: 1, detail: 'LOST', actor: ACTOR, nowMs: NOW })).toBe(true);
    expect(await o.store.nextGeneration({ saleId: sale.saleId, from: 1, detail: 'LOST', actor: ACTOR, nowMs: NOW })).toBe(false);
    expect(await o.store.saveTickets({ saleId: sale.saleId, generation: 1, tickets: sale.tickets, nowMs: NOW })).toBe(false);
    const again = await o.store.find(sale.saleId);
    expect([again?.issueGeneration, again?.printedAtMs, again?.seats[0]?.ticketId]).toEqual([2, undefined, undefined]);
    expect(await o.store.confirmPrint({ saleId: sale.saleId, actor: ACTOR, nowMs: NOW })).toBe(false);
  });

  test('BX-T5 ⑥ 살필 때가 된 판매는 한 번만 잡히고, 다시 볼 시각 전에는 잡히지 않는다', async () => {
    const o = await office();
    const sale = o.draft([1]);
    await o.store.create(sale);
    const mine = async (nowMs: number) => (await o.store.claimDue({ nowMs, holdMs: 15_000, limit: 100 })).filter((s) => s.saleId === sale.saleId).map((s) => s.checkAttempts);
    expect(await mine(HOLD_END - 1)).toEqual([]);
    expect(await mine(HOLD_END)).toEqual([1]);
    expect(await mine(HOLD_END + 14_999)).toEqual([]);
    expect(await mine(HOLD_END + 15_000)).toEqual([2]);
    await o.store.scheduleCheck({ saleId: sale.saleId, atMs: undefined });
    expect(await mine(HOLD_END + 60_000)).toEqual([]);
  });

  const canceledSale = async (o: Awaited<ReturnType<typeof office>>, numbers: readonly number[], nowMs = NOW + 2_000) => {
    const sale = await o.sold(numbers);
    const cancellationId = randomUUID();
    await o.store.cancel({ saleId: sale.saleId, cancellationId, reason: 'MISTAKE', refunds: new Map(sale.seats.map((s) => [s.seatId, 50_000])), actor: ACTOR, nowMs });
    return { saleId: sale.saleId, cancellationId };
  };
  const cancellationOf = async (store: WalkupSaleStore, saleId: string) => (await store.find(saleId))?.cancellation;

  test('BX-T16 ① 거절된 환불은 알릴 때까지 목록에 있고, 다시 보내면 시도 번호가 오르며 또 거절되면 다시 알린다', async () => {
    const o = await office();
    const { saleId, cancellationId } = await canceledSale(o, [1]);
    const mine = async () => (await o.store.refusedRefundsToReport(100)).filter((r) => r.saleId === saleId);
    await o.store.setRefundStatus({ saleId, status: 'FAILED', nowMs: NOW + 3_000 });
    expect(await mine()).toEqual([{ saleId, eventId: o.eventId, cancellationId, refundAttempt: 0, amount: 50_000 }]);
    await o.store.markRefusalReported({ saleId, refundAttempt: 0, nowMs: NOW + 4_000 });
    expect(await mine()).toEqual([]);

    const approvalId = randomUUID();
    expect(await o.store.resendRefund({ approvalId, cancellationId, nowMs: NOW + 5_000 })).toBe(true);
    expect(await cancellationOf(o.store, saleId)).toMatchObject({ refundStatus: 'PENDING', refundAttempt: 1 });
    // 같은 승인을 다시 실행해도 한 번 더 보내지 않는다. 다른 승인은 진행 중이라 받지 않는다
    expect(await o.store.resendRefund({ approvalId, cancellationId, nowMs: NOW + 6_000 })).toBe(true);
    expect(await o.store.resendRefund({ approvalId: randomUUID(), cancellationId, nowMs: NOW + 6_000 })).toBe(false);
    expect((await cancellationOf(o.store, saleId))?.refundAttempt).toBe(1);
    expect((await o.store.claimDue({ nowMs: NOW + 5_000, holdMs: 1, limit: 1_000 })).map((s) => s.saleId)).toContain(saleId);

    await o.store.setRefundStatus({ saleId, status: 'FAILED', nowMs: NOW + 7_000 });
    expect(await mine()).toEqual([{ saleId, eventId: o.eventId, cancellationId, refundAttempt: 1, amount: 50_000 }]);
  });

  test('BX-T16 ② 세 번 다시 보낸 뒤에는 더 보내지 않고, 결제사가 돌려준 것을 사람이 확인하면 끝난다', async () => {
    const o = await office();
    const { saleId, cancellationId } = await canceledSale(o, [1]);
    const refuse = () => o.store.setRefundStatus({ saleId, status: 'FAILED', nowMs: NOW + 3_000 });
    expect(await o.store.confirmRefund({ approvalId: randomUUID(), cancellationId, nowMs: NOW })).toBe(false);
    await refuse();
    for (const attempt of [1, 2, 3]) {
      expect(await o.store.resendRefund({ approvalId: randomUUID(), cancellationId, nowMs: NOW }), `시도 ${attempt}`).toBe(true);
      await refuse();
    }
    expect(await o.store.resendRefund({ approvalId: randomUUID(), cancellationId, nowMs: NOW })).toBe(false);
    expect(await o.store.confirmRefund({ approvalId: randomUUID(), cancellationId, nowMs: NOW })).toBe(true);
    expect(await cancellationOf(o.store, saleId)).toMatchObject({ refundStatus: 'DONE', refundAttempt: 3 });
    expect((await o.store.refusedRefundsToReport(100)).filter((r) => r.saleId === saleId)).toEqual([]);
  });

  test('BX-T17 ① 결제나 발권이 남은 회차만 알릴 목록에 있고, 알린 뒤에는 다시 나오지 않는다', async () => {
    const o = await office();
    const collecting = o.draft([1]);
    await o.store.create(collecting);
    await o.sold([2]);
    const mine = async () => (await o.store.unsettledEventsToReport(1_000)).filter((e) => e.eventId === o.eventId);
    // 아직 잡아 둔 판매와 표까지 나온 판매는 세지 않는다
    expect(await mine()).toEqual([]);
    await o.store.startCollecting({ saleId: collecting.saleId, actor: ACTOR, nowMs: NOW });
    expect(await mine()).toEqual([{ eventId: o.eventId, saleCount: 1 }]);
    await o.store.markSold({ saleId: collecting.saleId, nowMs: NOW });
    expect(await mine()).toEqual([{ eventId: o.eventId, saleCount: 1 }]);
    await o.store.markUnsettledReported({ eventId: o.eventId, nowMs: NOW });
    expect(await mine()).toEqual([]);
  });

  test('BX-T20 ① 담당자마다 판 건수·취소·다시 뽑기를 세고, 회차 취소로 돌려준 것은 취소에 넣지 않는다', async () => {
    const o = await office();
    const kept = await o.sold([1]);
    await o.store.nextGeneration({ saleId: kept.saleId, from: 1, detail: 'LOST', actor: ACTOR, nowMs: NOW });
    await canceledSale(o, [2]);
    const refunded = await o.sold([3]);
    await o.store.cancel({ saleId: refunded.saleId, cancellationId: randomUUID(), reason: 'EVENT_CANCELLED', refunds: new Map([[seat(3).seatId, 50_000]]), actor: {}, nowMs: NOW });
    expect(await o.store.sellerTallies(o.eventId)).toEqual([{ sellerAccountId: ACTOR.accountId, saleCount: 3, canceledCount: 1, reissueCount: 1 }]);
  });

  test('BX-T20 ② 판매 기록은 팔렸거나 취소한 것만 오래된 것부터 끊김 없이 나눠 준다', async () => {
    const o = await office();
    const sales = [await o.sold([1]), await o.sold([2]), await o.sold([3])].map((s) => s.saleId).sort();
    await o.store.create(o.draft([4]));
    const first = await o.store.soldSales({ eventId: o.eventId, limit: 2 });
    const last = first[1]!;
    const rest = await o.store.soldSales({ eventId: o.eventId, limit: 2, after: { createdAtMs: last.createdAtMs, saleId: last.saleId } });
    expect([...first, ...rest].map((s) => s.saleId)).toEqual(sales);
  });

  test('BX-T18 ① 지금 유효한 표 번호로만 판매를 찾는다', async () => {
    const o = await office();
    const sale = await o.sold([1, 2]);
    const ticketId = sale.tickets.get(seat(2).seatId)!;
    expect((await o.store.findByTicket(ticketId))?.saleId).toBe(sale.saleId);
    await o.store.nextGeneration({ saleId: sale.saleId, from: 1, detail: 'LOST', actor: ACTOR, nowMs: NOW });
    expect(await o.store.findByTicket(ticketId)).toBeUndefined();
  });

  test('BX-T6 ⑮ 카드가 거절된 시각은 마지막 것을 두고, 거절 소식이 없는 확인은 지우지 않는다', async () => {
    const o = await office();
    const sale = o.draft([1]);
    await o.store.create(sale);
    expect((await o.store.find(sale.saleId))?.cardDeclinedAtMs).toBeUndefined();
    for (const cardDeclinedAtMs of [NOW + 1_000, NOW + 5_000]) await o.store.scheduleCheck({ saleId: sale.saleId, atMs: NOW, cardDeclinedAtMs });
    await o.store.scheduleCheck({ saleId: sale.saleId, atMs: NOW });
    expect((await o.store.find(sale.saleId))?.cardDeclinedAtMs).toBe(NOW + 5_000);
  });
}
