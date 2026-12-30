// 살 때의 취소 공제율을 주문 행에 적고, 환불·탈퇴 견적·확정 알림이 그 값을 읽는지 실제 PostgreSQL로 본다(P-T100, ADR-0695, docs/data.md purchase_order.refund_fees).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleBookingNoticeReader } from '../src/modules/booking/adapters/db/drizzle-booking-notice.js';
import { DrizzleOrderStore } from '../src/modules/booking/index.js';
import { DrizzleWithdrawalTickets } from '../src/modules/refund/adapters/db/drizzle-account-withdrawal-tickets.js';
import { DrizzleCancellationOrders, QuoteCancellation, WeekendBusinessCalendar } from '../src/modules/refund/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-31T01:00:00Z');
/** 공연일까지 남은 날 8일 */
const STARTS_AT = NOW + 8 * DAY;
const PRICE = 100_000;
const FEES: RefundFeeBand[] = [{ daysLeft: { gte: 7, lte: 9 }, rate: 5 }];

let server: PostgresContainer | undefined;
let db: Database;
beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  db = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'refund-fees-int' });
  const owner = createDatabase({ url: server.url, profile: 'general', max: 1, applicationName: 'refund-fees-int-owner' });
  await ensureOutboxPartitions(owner, fakeClock({ now: NOW })).finally(() => owner.close());
}, 180_000);
afterAll(async () => {
  await db?.close();
  server?.stop();
});

/** 주문을 만들고 발권까지 끝난 상태로 옮긴다 */
async function soldOrder(refundFees?: readonly RefundFeeBand[]) {
  const [orderId, accountId, eventId, purchaseSessionId, ticketId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const bookedAt = NOW - 20 * DAY;
  const store = new DrizzleOrderStore({ clock: fakeClock({ now: NOW }) });
  await db.transaction((tx) =>
    store.createOrder(tx, {
      id: orderId,
      accountId,
      eventId,
      amount: PRICE,
      buyerName: '홍길동',
      buyerPhone: '+821012345678',
      idempotencyKey: randomUUID(),
      consentVersion: 'v1',
      seatAssignment: 'PICK',
      items: [{ seatId: randomUUID(), tierId: 'R', sectionId: 'A', unitPrice: PRICE }],
      actor: `account:${accountId}`,
      created: { purchaseSessionId, refMissing: true },
      holdId: randomUUID(),
      purchaseSessionId,
      ...(refundFees ? { refundFees } : {}),
    }),
  );
  await db.transaction(async (tx) => {
    await tx.execute(sql`update purchase_order set status = 'CONFIRMED', event_seq = 2, created_at = ${new Date(bookedAt)}::timestamptz where id = ${orderId}::uuid`);
    await tx.execute(sql`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values (${orderId}::uuid, 2, 'CREATED', 'CONFIRMED', 'T1', 'system:test', now())`);
    await tx.execute(sql`update order_item set ticket_id = ${ticketId}::uuid where order_id = ${orderId}::uuid`);
  });
  return { orderId, accountId, ticketId };
}

const quoteOf = (o: { accountId: string; ticketId: string }) =>
  new QuoteCancellation({
    orders: new DrizzleCancellationOrders(db, { config: async () => ({ saleEndsAtMs: STARTS_AT - DAY }) }),
    calendar: new WeekendBusinessCalendar(),
  }).execute({ accountId: o.accountId, ticketId: o.ticketId, nowMs: NOW });

describe('P-T100 주문에 적어 둔 공제율', () => {
  test('P-T100 ⑨ 공제율을 적은 주문은 그 값으로, 적지 않은 옛 주문은 기본 공제표로 견적이 나온다', async () => {
    const [withFees, old] = [await soldOrder(FEES), await soldOrder()];
    expect(await quoteOf(withFees)).toMatchObject({ status: 'OK', quote: { daysBefore: 8, deductionAmount: 5_000, refundAmount: 95_000, refundFees: FEES } });
    expect(await quoteOf(old)).toMatchObject({ status: 'OK', quote: { daysBefore: 8, deductionAmount: 10_000, refundAmount: 90_000, refundFees: [] } });
  });

  test('P-T100 ⑨ 탈퇴 견적과 확정 알림도 같은 값을 읽는다', async () => {
    const [withFees, old] = [await soldOrder(FEES), await soldOrder()];
    const tickets = new DrizzleWithdrawalTickets(db);
    expect((await tickets.unusedTicketsOf(withFees.accountId, { statementTimeoutMs: 5_000 }))[0]?.refundFees).toEqual(FEES);
    expect((await tickets.unusedTicketsOf(old.accountId, { statementTimeoutMs: 5_000 }))[0]).not.toHaveProperty('refundFees');
    const notices = new DrizzleBookingNoticeReader(db);
    expect((await notices.get(withFees.orderId))?.refundFees).toEqual(FEES);
    expect((await notices.get(old.orderId))?.refundFees).toEqual([]);
  });

  test('P-T100 ⑨ 목록이 아닌 값은 DB가 받지 않는다', async () => {
    const { orderId } = await soldOrder();
    await expect(db.db.execute(sql`update purchase_order set refund_fees = '{"rate": 5}'::jsonb where id = ${orderId}::uuid`)).rejects.toMatchObject({ cause: { constraint: 'purchase_order_refund_fees_check' } });
  });
});
