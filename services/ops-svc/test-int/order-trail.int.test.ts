// 주문 하나가 겪은 일(SCR-031 ③, ADR-0679)을 purchase-svc의 실제 PostgreSQL 18 저장소와 진짜 gRPC 처리기로 본다(서비스 사이 계약을 함께 본다).
import { randomUUID } from 'node:crypto';
import { createDatabase, systemClock, uuidv7, type Database } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ensureSeatHoldPartitions, migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { startPurchaseGrpcServer } from '../../purchase-svc/src/grpc-server.js';
import { DrizzleOrderTrail, orderTrailHandlers, orderTrailPackage } from '../../purchase-svc/src/modules/booking/index.js';
import { GrpcOrderTrails } from '../src/modules/order-trails/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const at = (minutes: number) => new Date(Date.parse('2026-12-31T03:00:00.000Z') + minutes * 60_000);
// 홀드 원장은 회차 ID(UUIDv7)에 든 달로 파티션을 나눈다
const EVENT = uuidv7(systemClock);
const SEAT = randomUUID();
const FAN = randomUUID();
const RIVAL = randomUUID();
const CS = randomUUID();
const BOOKING_NO = '2026123100001';

let pg: PostgresContainer;
let database: Database;
let server: Awaited<ReturnType<typeof startPurchaseGrpcServer>>;
let trails: GrpcOrderTrails;
let orderId: string;
let ticketId: string;
const labels = { resolve: async (_eventId: string, seatIds: readonly string[]) => seatIds.map((id) => (id === SEAT ? { label: 'A구역 3열 16번', tierName: 'R석' } : undefined)) };
const failures: string[] = [];

const hold = (accountId: string, token: number, status: string, minutes: number) =>
  database.pool.query(
    `insert into seat_hold (event_id, seat_id, account_id, fencing_token, status, kind, held_at, expires_at, hold_id, purchase_session_id) values ($1, $2, $3, $4, $5, 'FAN', $6, $7, $8, 's')`,
    [EVENT, SEAT, accountId, token, status, at(minutes), at(minutes + 5), randomUUID()],
  );

beforeAll(async () => {
  pg = await startPostgres();
  await migratePurchase(pg.url);
  await ensureSeatHoldPartitions(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'purchase-order-trail-int', max: 4 });
  orderId = randomUUID();
  ticketId = randomUUID();
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, booking_no, amount, event_seq, payment_event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'REFUNDED', $4, 150000, 3, 0, '홍길동', '01012345678', 'idem-secret', 'v1', 'PICK', $5, $6, 'session-secret')`,
      [orderId, FAN, EVENT, BOOKING_NO, at(2), randomUUID()],
    );
    await client.query(
      `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       values ($1, 1, null, 'CREATED', 'T1', $2, $3), ($1, 2, 'CREATED', 'CONFIRMED', 'T18', 'system:order-saga', $4), ($1, 3, 'CONFIRMED', 'REFUNDED', 'T24', $5, $6)`,
      [orderId, `account:${FAN}`, at(2), at(4), `admin:${CS}`, at(60)],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
  await database.pool.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, 1, $2, 'tier-r', 'sec-a', 150000, $3)`, [orderId, SEAT, ticketId]);
  await database.pool.query(`insert into payment_attempt (id, order_id, pg, pg_order_ref, status, created_at, accepted_at) values ($1, $2, 'TOSS', 'pg-ref-secret', 'ACCEPTED', $3, $4)`, [randomUUID(), orderId, at(2), at(3)]);
  await database.pool.query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
     values ($1, $2, $3, 'USER', 10, false, 1000, 15000, 135000, 'REFUNDED', $4, $5)`,
    [randomUUID(), orderId, ticketId, at(59), at(60)],
  );
  await hold(RIVAL, 1, 'EXPIRED', -10);
  await hold(FAN, 2, 'RELEASED', 0);
  await database.pool.query(`insert into seat_sale (event_id, seat_id, order_id, account_id, status, reserved_at) values ($1, $2, $3, $4, 'RETURNED', $5)`, [EVENT, SEAT, orderId, FAN, at(3)]);
  server = await startPurchaseGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: orderTrailPackage().OrderTrailService.service, handlers: orderTrailHandlers({ reader: new DrizzleOrderTrail(database), labels }, (method) => failures.push(method)) }],
  });
  trails = new GrpcOrderTrails({ address: `127.0.0.1:${server.port}` });
}, 180_000);

afterAll(async () => {
  trails?.close();
  await server?.close();
  await database?.close();
  pg?.stop();
});

test('SCR-031 ③-1 예매번호로도 주문 ID로도 그 주문의 상태 변화·결제·취소와, 같은 좌석을 먼저 잡았던 사람까지 시각 차례로 준다', async () => {
  const trail = await trails.find(BOOKING_NO);
  expect(trail).toEqual({
    order: {
      orderId,
      bookingNo: BOOKING_NO,
      accountId: FAN,
      eventId: EVENT,
      status: 'REFUNDED',
      amount: 150_000,
      createdAt: at(2).toISOString(),
      failureReason: null,
      seats: [{ seatId: SEAT, seatLabel: 'A구역 3열 16번', tierName: 'R석', unitPrice: 150_000, ticketId }],
    },
    statusChanges: [
      { seq: 1, fromStatus: null, toStatus: 'CREATED', cause: 'T1', actorKind: 'FAN', actorId: FAN, occurredAt: at(2).toISOString() },
      { seq: 2, fromStatus: 'CREATED', toStatus: 'CONFIRMED', cause: 'T18', actorKind: 'SYSTEM', actorId: null, occurredAt: at(4).toISOString() },
      { seq: 3, fromStatus: 'CONFIRMED', toStatus: 'REFUNDED', cause: 'T24', actorKind: 'ADMIN', actorId: CS, occurredAt: at(60).toISOString() },
    ],
    paymentAttempts: [{ pg: 'TOSS', status: 'ACCEPTED', createdAt: at(2).toISOString(), acceptedAt: at(3).toISOString() }],
    cancellations: [{ ticketId, status: 'REFUNDED', reason: 'USER', deductionAmount: 15_000, refundAmount: 135_000, requestedAt: at(59).toISOString(), statusChangedAt: at(60).toISOString() }],
    seatUses: [
      { seatId: SEAT, seatLabel: 'A구역 3열 16번', kind: 'HOLD', status: 'EXPIRED', accountId: RIVAL, orderId: null, occurredAt: at(-10).toISOString(), expiresAt: at(-5).toISOString() },
      { seatId: SEAT, seatLabel: 'A구역 3열 16번', kind: 'HOLD', status: 'RELEASED', accountId: FAN, orderId: null, occurredAt: at(0).toISOString(), expiresAt: at(5).toISOString() },
      { seatId: SEAT, seatLabel: 'A구역 3열 16번', kind: 'SALE', status: 'RETURNED', accountId: FAN, orderId, occurredAt: at(3).toISOString(), expiresAt: null },
    ],
  });
  expect(await trails.find(orderId.toUpperCase())).toEqual(trail);
  expect(failures).toEqual([]);
});

test('SCR-031 ③-2 ASVS-14.2.6 이름·연락처·결제 참조·세션은 어디에도 없다', async () => {
  const body = JSON.stringify(await trails.find(BOOKING_NO));
  for (const secret of ['홍길동', '01012345678', 'pg-ref-secret', 'session-secret', 'idem-secret']) expect(body).not.toContain(secret);
});

test('SCR-031 ③-3 없는 주문은 없다고 답하고, 번호 모양이 아니면 DB에 묻지 않고 거절한다', async () => {
  expect(await trails.find('2026123199999')).toBeUndefined();
  expect(await trails.find(randomUUID())).toBeUndefined();
  await expect(trails.find("1' or '1'='1")).rejects.toMatchObject({ code: 3 });
});

test('SCR-031 ③-4 좌석 이름을 읽지 못해도 이력은 준다', async () => {
  const resolve = labels.resolve;
  labels.resolve = () => Promise.reject(new Error('좌석표 없음'));
  try {
    const trail = await trails.find(BOOKING_NO);
    expect(trail?.order.seats[0]).toMatchObject({ seatId: SEAT, seatLabel: null, tierName: null });
    expect(trail?.statusChanges).toHaveLength(3);
  } finally {
    labels.resolve = resolve;
  }
});
