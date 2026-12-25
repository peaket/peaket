// 병합한 계정의 옛 주문 취소(U-06, docs/features/payment.md §2 '계정을 병합해도', ADR-0566, P-T84).
// 주문·표·좌석에는 산 계정(흡수된 옛 계정)이 그대로 적혀 있다. 대표 계정으로 들어온 사람은 그 주문을 자기 주문으로 취소한다.
import { ownsOrder } from '../src/modules/refund/domain/order-owner.js';
import { describe, expect, test } from 'vitest';
import { CancelTicket, GetCancellationDetail, QuoteCancellation, RequestRefundAccount, WeekendBusinessCalendar, type CancellationOrderView } from '../src/modules/refund/index.js';

const NOW = Date.parse('2026-11-05T10:00:00+09:00');
const START = Date.parse('2026-11-20T19:00:00+09:00');
const OLD = '01900000-0000-7000-8000-000000000003';
const PRIMARY = '01900000-0000-7000-8000-000000000013';
const STRANGER = '01900000-0000-7000-8000-000000000023';
const TICKET = '01900000-0000-7000-8000-000000000001';
const CANCEL = '01900000-0000-4000-8000-000000000004';
const ORDER: CancellationOrderView = { orderId: '01900000-0000-7000-8000-000000000002', eventId: '01900000-0000-7000-8000-000000000005', ticketId: TICKET, seatId: '01900000-0000-7000-8000-000000000006', payerAccountId: OLD, ticketPrice: 33_333, bookedAtMs: NOW - 86_400_000, saleEndsAtMs: START - 86_400_000, entryOpensAtMs: START - 3_600_000, orderStatus: 'CONFIRMED' };
const accounts = { accountIdsOf: async (id: string) => (id === PRIMARY || id === OLD ? [PRIMARY, OLD] : [id]) };
const calendar = new WeekendBusinessCalendar();

const world = (o: { accounts?: { accountIdsOf(id: string): Promise<readonly string[]> } } = { accounts }) => {
  const ticketCalls: { requestedByAccountId: string }[] = [];
  const seatCalls: { accountId: string }[] = [];
  const created: { actor?: string }[] = [];
  const cancel = new CancelTicket({
    orders: { findByTicket: async () => ORDER, findCancellation: async () => undefined },
    calendar,
    tickets: { cancel: async (q: { requestedByAccountId: string }) => (ticketCalls.push(q), 'REFUND_NOW') },
    payments: { cancel: async () => 'CANCELLED' },
    writes: { create: async (q: { actor?: string }) => (created.push(q), { status: 'CREATED' }), updateStatus: async () => true },
    seats: { returnSold: async (q: { accountId: string }) => (seatCalls.push(q), 1) },
    ...o,
  } as never);
  return { run: (accountId: string) => cancel.execute({ accountId, ticketId: TICKET, cancellationId: CANCEL, reason: 'USER', nowMs: NOW, deadlineMs: 5_000 }), ticketCalls, seatCalls, created };
};

describe('병합한 계정의 옛 주문', () => {
  test('P-T84 대표 계정이 옛 계정의 표를 취소하면 표와 좌석은 산 계정으로 끝내고, 기록에는 실제로 취소한 계정을 남긴다', async () => {
    const w = world();
    expect(await w.run(PRIMARY)).toMatchObject({ status: 'ACCEPTED', cancellationId: CANCEL });
    expect(w.ticketCalls).toEqual([expect.objectContaining({ requestedByAccountId: OLD })]);
    expect(w.seatCalls).toEqual([expect.objectContaining({ accountId: OLD })]);
    expect(w.created).toEqual([expect.objectContaining({ actor: `account:${PRIMARY}` })]);
  });

  test('P-T84 묶음 밖의 계정은 전처럼 결제자가 아니고 아무것도 부르지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    for (const w of [world(), world({})]) {
      expect(await w.run(STRANGER)).toEqual({ status: 'NOT_PAYER' });
      expect([w.ticketCalls, w.seatCalls, w.created]).toEqual([[], [], []]);
    }
    // 대응표를 꽂지 않은 조립은 넓히지 않는다
    expect(await world({}).run(PRIMARY)).toEqual({ status: 'NOT_PAYER' });
  });

  test('P-T84 묶음을 읽지 못하면 던지고 아무것도 취소하지 않는다', async () => {
    const w = world({ accounts: { accountIdsOf: async () => { throw new Error('db'); } } });
    await expect(w.run(PRIMARY)).rejects.toThrow('db');
    expect(w.ticketCalls).toEqual([]);
  });

  test('P-T84 견적·취소 상세·환불 계좌 다시 받기도 대표 계정에게 열리고 남에게는 같은 404다 [ASVS v5.0.0-8.2.2]', async () => {
    const record = { cancellationId: CANCEL, orderId: ORDER.orderId, ticketId: TICKET, state: 'REFUND_PENDING', refundAmount: 33_333, refundAttempts: 0, refundAccountRequired: true, createdAtMs: NOW };
    const orders = { findByTicket: async () => ORDER, findCancellation: async () => record } as never;
    const quote = new QuoteCancellation({ orders, calendar, accounts });
    expect((await quote.execute({ accountId: PRIMARY, ticketId: TICKET, nowMs: NOW })).status).toBe('OK');
    expect((await quote.execute({ accountId: STRANGER, ticketId: TICKET, nowMs: NOW })).status).toBe('NOT_PAYER');
    const detail = new GetCancellationDetail({ orders, accounts });
    expect(await detail.run({ cancellationId: CANCEL, accountId: PRIMARY })).toMatchObject({ cancellationId: CANCEL });
    await expect(detail.run({ cancellationId: CANCEL, accountId: STRANGER })).rejects.toMatchObject({ status: 404 });
    // 재인증 확인까지 갔다는 것은 주문 확인을 지났다는 뜻이다. 토큰의 계정은 실제로 들어온 대표 계정이다
    const seen: string[] = [];
    const refundAccount = new RequestRefundAccount({ orders, writes: {} as never, payments: {} as never, accounts, reauth: { verify: async (_t: unknown, q: { accountId: string }) => (seen.push(q.accountId), false) } as never });
    const input = { cancellationId: CANCEL, idempotencyKey: 'k-12345678', account: { bankCode: '88', accountNumber: '110123456789', holderName: '홍길동' } };
    await expect(refundAccount.run({ ...input, accountId: PRIMARY } as never)).rejects.not.toMatchObject({ name: 'RefundAccountNotFound' });
    expect(seen).toEqual([PRIMARY]);
    await expect(refundAccount.run({ ...input, accountId: STRANGER } as never)).rejects.toThrow();
    expect(seen).toEqual([PRIMARY]);
  });
});

describe('한 방향만', () => {
  test('P-T84 대표 계정은 흡수한 계정의 주문을 갖지만, 흡수된 계정은 대표나 다른 흡수 계정의 주문을 갖지 못한다', async () => {
    const [rep, a, b] = ['rep', 'a', 'b'];
    const groups = { accountIdsOf: async () => [rep, a, b] };
    expect(await ownsOrder(a, rep, groups)).toBe(true);
    expect([await ownsOrder(rep, a, groups), await ownsOrder(b, a, groups)]).toEqual([false, false]);
    expect(await ownsOrder(a, rep, undefined)).toBe(false);
  });
});
