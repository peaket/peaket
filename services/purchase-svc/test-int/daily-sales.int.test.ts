// 날짜별 판매표가 판매 장부에서 세는 규칙(ADR-0720 결정 3, C-T81). 실제 PostgreSQL 18에 주문, 취소, 매표소 판매, 초대권을 넣는다.
// 파트너 판매 현황과 공연 개요가 쓰는 좌석 쓰임(seatCounts)과 합이 맞는지도 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ensureSeatHoldPartitions, migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleDailySales } from '../src/modules/daily-sales/index.js';
import { DrizzleReservedSeatStore } from '../src/modules/reserved-seats/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const kst = (at: string) => new Date(`${at}:00+09:00`);
const EVENT = randomUUID();
const OTHER_EVENT = randomUUID();

let pgc: PostgresContainer;
let database: Database;
beforeAll(async () => {
  pgc = await startPostgres();
  await migratePurchase(pgc.url);
  await ensureSeatHoldPartitions(pgc.url);
  database = createDatabase({ url: pgc.url, applicationName: 'purchase-daily-sales-int', max: 4 });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  pgc?.stop();
});
beforeEach(() => query('truncate table invitation, seat_reservation, walkup_sale_item, walkup_sale, order_compensation, order_cancellation, seat_sale, order_event, order_item, purchase_order cascade'));

const query = (text: string, values: unknown[] = []) => database.pool.query(text, values);

interface Ticket {
  readonly orderId: string;
  readonly seatId: string;
  readonly ticketId: string;
}

/** 승인된 주문. 좌석마다 표가 있다 */
async function buy(at: Date, prices: readonly number[], eventId = EVENT): Promise<Ticket[]> {
  const orderId = randomUUID();
  const accountId = randomUUID();
  // 주문과 이력은 한 트랜잭션에 있어야 한다(0003의 확인)
  const client = await database.pool.connect();
  await client.query('begin');
  await client.query(
    `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, payment_event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
     values ($1, $2, $3, 'APPROVED', $4, 2, 0, 'test', '01000000000', $5, 'v1', 'PICK', $6, $7, $8)`,
    [orderId, accountId, eventId, prices.reduce((sum, p) => sum + p, 0), `idem-${orderId}`, at, randomUUID(), `session-${orderId}`],
  );
  await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CREATED', 'T1', 'system:test', $2), ($1, 2, 'RESERVED', 'APPROVED', 'T9', 'system:test', $2)`, [orderId, at]);
  await client.query('commit');
  client.release();
  const tickets = prices.map(() => ({ orderId, seatId: randomUUID(), ticketId: randomUUID() }));
  for (const [i, { seatId, ticketId }] of tickets.entries()) {
    await query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, i + 1, seatId, prices[i], ticketId]);
    await query(`insert into seat_sale (event_id, seat_id, order_id, account_id, status, reserved_at) values ($1, $2, $3, $4, 'SOLD', $5)`, [eventId, seatId, orderId, accountId, at]);
  }
  return tickets;
}
const history = (orderId: string, seq: number, status: string, cause: string, at: Date) =>
  query(`insert into order_event (order_id, seq, to_status, cause, actor, occurred_at) values ($1, $2, $3, $4, 'system:test', $5)`, [orderId, seq, status, cause, at]);
const setSeats = (orderId: string, status: string, seatId?: string) => query(`update seat_sale set status = $2 where order_id = $1 and ($3::uuid is null or seat_id = $3)`, [orderId, status, seatId ?? null]);

async function cancel({ orderId, seatId, ticketId }: Ticket, at: Date, status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED' = 'REFUND_PENDING'): Promise<void> {
  await query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
     values ($1, $2, $3, 'USER', 3, false, 1000, 10000, 90000, $4, $5, $6)`,
    [randomUUID(), orderId, ticketId, status, at, kst('2027-01-20T12:00')],
  );
  if (status !== 'VOIDED') await setSeats(orderId, 'RETURNED', seatId);
}

async function compensate(orderId: string, reason: string, canceledAt: Date, seatsReturnedAt: Date | null): Promise<void> {
  await query(`insert into order_compensation (order_id, status, reason, started_at, canceled_at, updated_at, seats_returned_at) values ($1, 'COMPENSATED', $2, $3, $3, $3, $4)`, [orderId, reason, canceledAt, seatsReturnedAt]);
  if (seatsReturnedAt) await setSeats(orderId, 'RETURNED');
}

async function sellAtBoxOffice(at: Date, price: number, canceledAt?: Date): Promise<void> {
  const [id, seatId] = [randomUUID(), randomUUID()];
  await query(
    `insert into walkup_sale (id, event_id, seller_account_id, device_id, status, amount, idempotency_key, hold_expires_at, created_at, sold_at, canceled_at, cancellation_id, cancel_reason, refund_amount, refund_status)
     values ($1, $2, $3, 'd1', $4, $5, $6, $7, $7, $7, $8, $9, $10, $11, $12)`,
    [id, EVENT, randomUUID(), canceledAt ? 'CANCELED' : 'SOLD', price, `idem-${id}`, at, ...(canceledAt ? [canceledAt, randomUUID(), 'CUSTOMER', price - 1_000, 'PENDING'] : [null, null, null, null, null])],
  );
  await query(
    `insert into walkup_sale_item (sale_id, seat_id, seat_index, section_id, section_index, seat_offset, tier_id, tier_name, seat_label, gate_zone, unit_price) values ($1, $2, 1, 'A', 0, 1, 'R', 'R석', 'A구역 1번', '서문', $3)`,
    [id, seatId, price],
  );
  await query(`insert into seat_sale (event_id, seat_id, order_id, channel, status, reserved_at) values ($1, $2, $3, 'WALKUP', $4, $5)`, [EVENT, seatId, id, canceledAt ? 'RETURNED' : 'SOLD', at]);
}

async function invite(issuedAt: Date | null, endedAt: Date | null = null): Promise<void> {
  const reservationId = randomUUID();
  await query(
    `insert into seat_reservation (id, event_id, seat_id, seat_index, section_id, section_index, seat_offset, tier_id, tier_name, seat_label, gate_zone, reason, status, created_by, created_at)
     values ($1, $2, $3, 1, 'A', 0, 1, 'R', 'R석', 'A구역 1번', '서문', 'GUEST', 'HELD', $4, now())`,
    [reservationId, EVENT, randomUUID(), randomUUID()],
  );
  await query(
    `insert into invitation (id, event_id, reservation_id, recipient_name, personal_data_until, status, ticket_id, issued_by, created_at, issued_at, ended_at) values ($1, $2, $3, '손님', now(), $4, $5, $6, now(), $7, $8)`,
    [randomUUID(), EVENT, reservationId, endedAt ? 'RECLAIMED' : issuedAt ? 'ISSUED' : 'ISSUING', issuedAt ? randomUUID() : null, randomUUID(), issuedAt, endedAt],
  );
}

const read = () => new DrizzleDailySales({ database }).read(EVENT);
const soldNow = async () => (await new DrizzleReservedSeatStore({ database, clock: systemClock }).seatCounts([EVENT]))[0]!.soldSeats;
const day = (date: string, sold: [number, number], canceled: [number, number] = [0, 0], invited: [number, number] = [0, 0]) => ({ date, soldCount: sold[0], soldAmount: sold[1], canceledCount: canceled[0], canceledAmount: canceled[1], invitationIssuedCount: invited[0], invitationEndedCount: invited[1] });
const netOf = (rows: Awaited<ReturnType<typeof read>>) => rows.reduce((n, r) => n + r.soldCount - r.canceledCount, 0);

describe('날짜별 판매표의 장부 읽기', () => {
  test('C-T81 ⑨ 한국 시각 0시로 날을 끊고, 다른 회차의 판매는 세지 않는다', async () => {
    await buy(kst('2027-01-01T23:59'), [150_000, 150_000]);
    await buy(kst('2027-01-02T00:00'), [100_000]);
    await buy(kst('2027-01-02T10:00'), [999_000], OTHER_EVENT);
    expect(await read()).toEqual([day('2027-01-01', [2, 300_000]), day('2027-01-02', [1, 100_000])]);
  });

  test('C-T81 ⑩ 취소는 받은 날에 팔 때의 가격으로 센다. 환급이 끝나지 않아도 세고, 무효로 끝난 취소는 세지 않는다', async () => {
    const [first, second] = await buy(kst('2027-01-01T10:00'), [150_000, 100_000]);
    const [third] = await buy(kst('2027-01-01T11:00'), [80_000]);
    await cancel(first!, kst('2027-01-02T10:00'), 'REFUNDED');
    await cancel(second!, kst('2027-01-03T10:00'), 'REFUND_PENDING');
    await cancel(third!, kst('2027-01-03T11:00'), 'VOIDED');
    const rows = await read();
    expect(rows).toEqual([day('2027-01-01', [3, 330_000]), day('2027-01-02', [0, 0], [1, 150_000]), day('2027-01-03', [0, 0], [1, 100_000])]);
    expect(netOf(rows)).toBe(await soldNow());
  });

  test('C-T81 ⑪ 매표소 판매와 취소를 함께 세고, 돌려받은 금액이 아니라 팔 때의 가격을 쓴다', async () => {
    await sellAtBoxOffice(kst('2027-01-05T18:00'), 120_000);
    await sellAtBoxOffice(kst('2027-01-05T18:10'), 90_000, kst('2027-01-05T18:20'));
    const rows = await read();
    expect(rows).toEqual([day('2027-01-05', [2, 210_000], [1, 90_000])]);
    expect(netOf(rows)).toBe(await soldNow());
  });

  test('C-T81 ⑫ 되돌려진 입금과 발권하지 못한 주문은 판매에서 뺀다. 다시 입금되면 다시 센다', async () => {
    const [reversed] = await buy(kst('2027-01-01T10:00'), [100_000]);
    await history(reversed!.orderId, 3, 'AWAITING_DEPOSIT', 'T21', kst('2027-01-02T10:00'));
    await setSeats(reversed!.orderId, 'PENDING');
    const [failed] = await buy(kst('2027-01-01T11:00'), [70_000]);
    await compensate(failed!.orderId, 'EXCEPTION', kst('2027-01-01T12:00'), kst('2027-01-02T00:01'));
    const before = await read();
    expect(before).toEqual([day('2027-01-01', [2, 170_000]), day('2027-01-02', [0, 0], [2, 170_000])]);
    expect(netOf(before)).toBe(await soldNow());

    await history(reversed!.orderId, 4, 'APPROVED', 'T9', kst('2027-01-03T10:00'));
    await setSeats(reversed!.orderId, 'SOLD');
    const after = await read();
    expect(after.at(-1)).toEqual(day('2027-01-03', [1, 100_000]));
    expect(netOf(after)).toBe(await soldNow());
  });

  test('C-T81 ⑬ 회차 취소로 끝난 발권 전 주문도 취소로 센다', async () => {
    const [ticket] = await buy(kst('2027-01-01T10:00'), [100_000]);
    await compensate(ticket!.orderId, 'EVENT_CANCELLED', kst('2027-01-04T09:00'), null);
    expect((await read()).at(-1)).toEqual(day('2027-01-04', [0, 0], [1, 100_000]));
  });

  test('C-T81 ⑭ 초대권은 나간 수와 거둔 수를 따로 세고 판매에 넣지 않는다. 표를 만들기 전이면 세지 않는다', async () => {
    await invite(kst('2027-01-01T10:00'));
    await invite(kst('2027-01-01T10:00'), kst('2027-01-02T10:00'));
    await invite(null);
    expect(await read()).toEqual([day('2027-01-01', [0, 0], [0, 0], [2, 0]), day('2027-01-02', [0, 0], [0, 0], [0, 1])]);
  });

  test('C-T81 ⑮ 판 것이 없으면 빈 목록이다', async () => {
    expect(await read()).toEqual([]);
  });
});
