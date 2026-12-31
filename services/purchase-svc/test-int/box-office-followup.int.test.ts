// 매표소 뒤처리의 SQL을 실제 PostgreSQL로 본다(ADR-0690~0692): 종이 표 배상, 연기 읽기, 회차 취소 미리보기, 표의 검사.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleBookedOrders, DrizzleOrderStore } from '../src/modules/booking/index.js';
import { DrizzlePaperCompensations, DrizzleWalkupSaleStore } from '../src/modules/box-office/index.js';
import { DrizzleCompensations, DrizzleWalkupSalesInEvent } from '../src/modules/refund/index.js';
import { seat } from '../test/box-office-world.js';
import { paperCompensationsContract } from '../test/paper-compensations-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-31T08:00:00.000Z');
const DAY = 86_400_000;

let server: PostgresContainer;
let database: Database;
beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'box-office-followup-int' });
}, 180_000);
afterAll(async () => {
  await database?.close();
  server?.stop();
});

const at = (ms: number) => sql`${new Date(ms)}::timestamptz`;

/** ops-svc가 확정해 purchase-svc에 온 회차 취소·연기 요청 */
async function eventRequest(q: { eventId: string; kind: 'CANCEL' | 'POSTPONE'; status: string; fault: string; createdAtMs: number; postponedToMs?: number }): Promise<void> {
  const to = q.postponedToMs === undefined ? sql`null` : at(q.postponedToMs);
  await database.db.execute(sql`
    insert into event_cancellation_request (id, event_id, kind, status, fault, fan_notice_reason, postponed_to, refund_window_closes_at, ruled_by, confirmed_by, created_at, updated_at)
    values (${randomUUID()}::uuid, ${q.eventId}::uuid, ${q.kind}, ${q.status}, ${q.fault}, '사유', ${to}, ${to}, 'a', 'b', ${at(q.createdAtMs)}, ${at(q.createdAtMs)})`);
}

describe('종이 표 배상 저장소(PostgreSQL)', () => {
  const store = () => new DrizzlePaperCompensations({ database, clock: systemClock });
  paperCompensationsContract(async () => ({ store: store(), cancelEvent: (eventId, fault) => eventRequest({ eventId, kind: 'CANCEL', status: 'RUNNING', fault, createdAtMs: NOW }) }));

  test('BX-T19 ⑧ 불가항력으로 취소된 회차는 배상 대상이 아니다', async () => {
    const eventId = randomUUID();
    await eventRequest({ eventId, kind: 'CANCEL', status: 'COMPLETED', fault: 'FORCE_MAJEURE', createdAtMs: NOW });
    expect(await store().compensableCancellation(eventId)).toBeUndefined();
  });

  test('BX-T19 ⑨ 맡긴 송금은 온라인 표의 배상과 같은 바퀴가 결과를 확정한다', async () => {
    const { compensationId } = await store().create({ requestId: randomUUID(), saleId: randomUUID(), eventId: randomUUID(), baseAmount: 100_000, amount: 10_000, receivedBy: randomUUID(), nowMs: NOW });
    await store().saveTransfer({ compensationId, status: 'REQUESTED', accountLast4: '4321', transferId: 'tr-1', nowMs: NOW });
    // 실제 조립처럼 주문 알림을 켠다. 종이 표에는 알릴 주문이 없다
    const shared = new DrizzleCompensations(database, new DrizzleOrderStore({ clock: systemClock }));
    expect((await shared.listRequested(100)).find((c) => c.compensationId === compensationId)).toMatchObject({ transferId: 'tr-1', amount: 10_000 });
    expect(await shared.settleRequested(compensationId, { status: 'PAID', receivableId: randomUUID(), nowMs: NOW })).toBe(true);
    expect((await store().find(compensationId))?.status).toBe('PAID');
  });

  test('BX-T19 ⑩ 배상에는 팬 계정이나 접수한 사람 가운데 꼭 하나가 있다', async () => {
    const insert = (accountId: string | null, receivedBy: string | null) =>
      database.db.execute(sql`insert into compensation (id, event_cancellation_request_id, order_id, event_id, account_id, received_by, base_amount, amount, status, created_at, updated_at)
        values (${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${accountId}::uuid, ${receivedBy}::uuid, 1, 1, 'ACCOUNT_PENDING', now(), now())`);
    await expect(insert(null, null)).rejects.toThrow();
    await expect(insert(randomUUID(), randomUUID())).rejects.toThrow();
    await expect(insert(randomUUID(), null)).resolves.toMatchObject({ rowCount: 1 });
  });
});

describe('예매번호로 온라인 주문 찾기(ADR-0708)', () => {
  test('BX-T28 ⑯ 그 회차의 주문만 예매자와 좌석 값으로 찾고, 다른 회차나 없는 번호는 찾지 못한다', async () => {
    const [orderId, eventId] = [randomUUID(), randomUUID()];
    const bookingNumber = '2026123100077';
    const seats = [randomUUID(), randomUUID()];
    // 주문 상태와 이력은 한 트랜잭션에서 맞아야 한다
    await database.transaction(async (tx) => {
      await tx.execute(sql`insert into purchase_order (id, account_id, event_id, status, booking_no, amount, event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
      values (${orderId}::uuid, ${randomUUID()}::uuid, ${eventId}::uuid, 'CONFIRMED', ${bookingNumber}, 154000, 1, '홍길동', '01012345678', ${randomUUID()}, 'v1', 'PICK', now(), ${randomUUID()}::uuid, ${randomUUID()})`);
      await tx.execute(sql`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values (${orderId}::uuid, 1, null, 'CONFIRMED', 'T1', 'test', now())`);
      for (const [i, seatId] of seats.entries()) await tx.execute(sql`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price) values (${orderId}::uuid, ${i + 1}, ${seatId}::uuid, 'R', 'S1', ${77_000 + i})`);
    });
    const orders = new DrizzleBookedOrders(database);
    expect(await orders.find({ eventId, bookingNumber })).toEqual({ orderId, buyerName: '홍길동', buyerPhone: '01012345678', prices: new Map([[seats[0], 77_000], [seats[1], 77_001]]) });
    expect(await orders.find({ eventId: randomUUID(), bookingNumber })).toBeUndefined();
    expect(await orders.find({ eventId, bookingNumber: '2026123100078' })).toBeUndefined();
  });
});

describe('연기와 회차 취소', () => {
  const sales = () => new DrizzleWalkupSaleStore({ database, clock: systemClock });

  test('BX-T22 ④ 연기 전에 연 매표소만 닫을 목록에 있고, 바뀐 날짜에 다시 연 것은 없다', async () => {
    const store = sales();
    const eventId = randomUUID();
    await store.setEnabled({ eventId, enabled: true, actor: {}, nowMs: NOW });
    await store.open({ eventId, actor: {}, nowMs: NOW });
    const isListed = async () => (await store.windowsOpenThroughPostponement(1_000)).includes(eventId);
    expect(await isListed()).toBe(false);
    expect(await store.postponement(eventId)).toBeUndefined();
    await eventRequest({ eventId, kind: 'POSTPONE', status: 'REFUND_WINDOW', fault: 'ORGANIZER', createdAtMs: NOW + 1, postponedToMs: NOW + 7 * DAY });
    expect(await isListed()).toBe(true);
    expect(await store.postponement(eventId)).toMatchObject({ confirmedAtMs: NOW + 1, postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 7 * DAY });
    await store.close({ eventId, actor: {}, nowMs: NOW + 2, force: true });
    await store.open({ eventId, actor: {}, nowMs: NOW + 7 * DAY });
    expect(await isListed()).toBe(false);
  });

  test('BX-T23 ② 미리보기는 지금 팔려 있는 매표소 판매만 센다', async () => {
    const store = sales();
    const eventId = randomUUID();
    await store.setEnabled({ eventId, enabled: true, actor: {}, nowMs: NOW });
    await store.open({ eventId, actor: {}, nowMs: NOW });
    const sell = async (numbers: readonly number[]) => {
      const saleId = randomUUID();
      await store.create({ saleId, eventId, sellerAccountId: randomUUID(), deviceId: 'device-1', seats: numbers.map(seat), amount: numbers.length * 50_000, idempotencyKey: saleId, holdExpiresAtMs: NOW + 300_000, nowMs: NOW });
      await store.startCollecting({ saleId, actor: {}, nowMs: NOW });
      await store.markSold({ saleId, nowMs: NOW });
      return saleId;
    };
    await sell([1, 2]);
    const canceled = await sell([3]);
    await store.cancel({ saleId: canceled, cancellationId: randomUUID(), reason: 'CUSTOMER', refunds: new Map([[seat(3).seatId, 5_000]]), actor: {}, nowMs: NOW });
    expect(await new DrizzleWalkupSalesInEvent(database).soldIn(eventId)).toEqual([{ amount: 100_000, tickets: 2 }]);
  });

  test('BX-T21 ④ 밀린 일의 지표는 끝난 판매를 세지 않는다', async () => {
    const store = sales();
    const eventId = randomUUID();
    const before = await store.backlog();
    await store.setEnabled({ eventId, enabled: true, actor: {}, nowMs: NOW });
    expect(await store.enabledUnopenedEvents(1_000)).toContain(eventId);
    await store.open({ eventId, actor: {}, nowMs: NOW });
    expect(await store.enabledUnopenedEvents(1_000)).not.toContain(eventId);
    const saleId = randomUUID();
    await store.create({ saleId, eventId, sellerAccountId: randomUUID(), deviceId: 'device-1', seats: [seat(1)], amount: 50_000, idempotencyKey: saleId, holdExpiresAtMs: NOW + 300_000, nowMs: NOW });
    const collectingAtMs = NOW - 365 * DAY;
    await store.startCollecting({ saleId, actor: {}, nowMs: collectingAtMs });
    expect((await store.backlog()).oldestCollectingAtMs).toBe(collectingAtMs);
    await store.markSold({ saleId, nowMs: NOW });
    await store.cancel({ saleId, cancellationId: randomUUID(), reason: 'MISTAKE', refunds: new Map([[seat(1).seatId, 50_000]]), actor: {}, nowMs: collectingAtMs });
    expect((await store.backlog()).oldestRefundAtMs).toBe(collectingAtMs);
    await store.setRefundStatus({ saleId, status: 'FAILED', nowMs: NOW });
    const after = await store.backlog();
    expect(after.refusedRefunds).toBe(before.refusedRefunds + 1);
    expect(after.oldestCollectingAtMs).toBe(before.oldestCollectingAtMs);
    expect(after.oldestRefundAtMs).toBe(before.oldestRefundAtMs);
  });
});
