// 공연예술통합전산망이 읽는 표 수의 purchase DB 쪽(R-T16 ⑯, F-07-16 G-1, ADR-0434 결정 6).
// 실제 PostgreSQL 18에 purchase_order·order_event·seat_sale·order_cancellation을 넣고,
// 승인된 날의 표 수와 REFUNDED가 된 날의 표 수를 KST 하루 경계로 센다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ensureSeatHoldPartitions, migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleTicketStats } from '../src/modules/booking/adapters/db/drizzle-ticket-stats.js';
import { GetDailyTicketCounts } from '../src/modules/booking/application/ticket-stats.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (iso: string) => new Date(`${iso}+09:00`);
const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';

let pgc: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePurchase(pgc.url);
  await ensureSeatHoldPartitions(pgc.url);
  database = createDatabase({ url: pgc.url, applicationName: 'purchase-ticket-stats-int', max: 4 });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pgc?.stop();
});

beforeEach(async () => {
  await database.pool.query('truncate table order_cancellation, seat_sale, order_event, purchase_order restart identity cascade');
});

async function order(eventId: string, approvedAt: Date, status = 'APPROVED'): Promise<string> {
  const id = randomUUID();
  const account = randomUUID();
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order
         (id, account_id, event_id, status, booking_no, amount, event_seq, payment_event_seq, buyer_name, buyer_phone,
          idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, $4, null, 10_000, 2, 0, 'test', '01000000000', $5, 'v1', 'PICK', $6, $7, $8)`,
      [id, account, eventId, status, `idem-${id}`, approvedAt, randomUUID(), `session-${id}`],
    );
    await client.query(
      `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       values ($1, 1, null, 'CREATED', 'T1', 'system:test', $2),
              ($1, 2, 'RESERVED', 'APPROVED', 'T9', 'system:test', $2)`,
      [id, approvedAt],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
  return id;
}

async function seat(orderId: string, eventId: string, status: 'SOLD' | 'RETURNED' = 'SOLD'): Promise<void> {
  const account = randomUUID();
  await database.pool.query(
    `insert into seat_sale (event_id, seat_id, order_id, account_id, status, reserved_at)
     values ($1, $2, $3, $4, $5, $6)`,
    [eventId, randomUUID(), orderId, account, status, KST('2026-12-01T12:00:00')],
  );
}

async function refund(orderId: string, status: 'REFUNDED' | 'REFUND_PENDING' | 'VOIDED', at: Date): Promise<void> {
  await database.pool.query(
    `insert into order_cancellation
       (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount,
        status, created_at, status_changed_at)
     values ($1, $2, $3, 'USER', 3, true, 0, 0, 10_000, $4, $5, $5)`,
    [randomUUID(), orderId, randomUUID(), status, at],
  );
}

const day = async (date: string) => new GetDailyTicketCounts({ reader: new DrizzleTicketStats({ database }) }).execute({ reportDate: date });

describe('R-T16 ⑯ 표 수 조회의 purchase DB', () => {
  test('R-T16 ⑯ 승인된 주문의 좌석 행을 그날 판매 표 수로, REFUNDED 전이를 그날 환급 표 수로 센다', async () => {
    const a = await order(E1, KST('2026-12-01T12:00:00'));
    await seat(a, E1);
    await seat(a, E1);
    const b = await order(E2, KST('2026-12-01T13:00:00'));
    await seat(b, E2);
    await refund(a, 'REFUNDED', KST('2026-12-01T14:00:00'));
    await refund(a, 'REFUNDED', KST('2026-12-01T15:00:00'));

    expect(await day('2026-12-01')).toEqual([
      { eventId: E1, soldCount: 2, refundedCount: 2 },
      { eventId: E2, soldCount: 1, refundedCount: 0 },
    ]);
  });

  test('R-T16 ⑯ KST 하루 경계를 지키고, 다른 날 승인·REFUNDED 아닌 취소를 뺀다', async () => {
    const before = await order(E1, KST('2026-11-30T23:59:59'));
    await seat(before, E1);
    const inDay = await order(E1, KST('2026-12-01T00:00:00'));
    await seat(inDay, E1);
    await seat(inDay, E1, 'RETURNED');
    const after = await order(E1, KST('2026-12-02T00:00:00'));
    await seat(after, E1);
    await refund(inDay, 'REFUND_PENDING', KST('2026-12-01T12:00:00'));
    await refund(inDay, 'VOIDED', KST('2026-12-01T13:00:00'));
    await refund(inDay, 'REFUNDED', KST('2026-12-02T00:00:00'));

    expect(await day('2026-12-01')).toEqual([{ eventId: E1, soldCount: 2, refundedCount: 0 }]);
    expect(await day('2026-12-02')).toEqual([{ eventId: E1, soldCount: 1, refundedCount: 1 }]);
  });

  test('R-T16 ⑯ 판매가 없던 날은 빈 목록이다', async () => {
    expect(await day('2026-12-01')).toEqual([]);
  });
});
