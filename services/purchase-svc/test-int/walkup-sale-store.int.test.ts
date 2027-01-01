// 매표소 판매 저장소를 실제 PostgreSQL로 본다(ADR-0648, docs/features/box-office.md §5·§6.3). 계약은 메모리 구현과 같은 묶음이고, 여기에는 DB만 볼 수 있는 것을 더한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleTicketStats } from '../src/modules/booking/index.js';
import { DrizzleWalkupSaleStore } from '../src/modules/box-office/index.js';
import { avroTradeEventCodec, DrizzleSeatSales, OutboxSeatSaleEvents, SEAT_EVENT_RECORD, SEAT_TOPIC_PRODUCES } from '../src/modules/inventory/index.js';
import { seat } from '../test/box-office-world.js';
import { walkupSaleStoreContract } from '../test/walkup-sale-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let server: PostgresContainer;
/** 저장소가 쓰는 풀 */
let database: Database;
/** 준비와 Outbox 읽기용 풀 */
let admin: Database;
beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 6, applicationName: 'walkup-store-int' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 2, applicationName: 'walkup-store-int-admin' });
  await ensureOutboxPartitions(admin, systemClock);
}, 180_000);
afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

const sellOnline = async (eventId: string, seatId: string): Promise<void> => {
  const order = { eventId, orderId: randomUUID(), seatIds: [seatId] };
  const sales = new DrizzleSeatSales(database);
  await sales.reserve({ ...order, accountId: randomUUID(), limit: 4 });
  await sales.markSold(order);
};

describe('매표소 판매 저장소(PostgreSQL)', () => {
  walkupSaleStoreContract(async () => ({ store: new DrizzleWalkupSaleStore({ database, clock: systemClock }), sellOnline }));

  test('BX-T3 ⑩ 온라인 판매 행은 계정이 꼭 있고, 매표소 행은 계정이 없어야 한다', async () => {
    const insert = (channel: string, accountId: string | null) =>
      database.db.execute(sql`insert into seat_sale (event_id, seat_id, order_id, account_id, channel, status) values (${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${accountId}::uuid, ${channel}, 'PENDING')`);
    await expect(insert('ONLINE', null)).rejects.toThrow();
    await expect(insert('WALKUP', randomUUID())).rejects.toThrow();
    await expect(insert('WALKUP', null)).resolves.toMatchObject({ rowCount: 1 });
  });

  test('BX-T12 ④ 전산망에 보내는 하루 표 수에 매표소에서 판 표와 환불이 끝난 표가 든다', async () => {
    const store = new DrizzleWalkupSaleStore({ database, clock: systemClock });
    const eventId = randomUUID();
    const soldAt = Date.parse('2026-12-31T09:00:00.000Z');
    await store.setEnabled({ eventId, enabled: true, actor: {}, nowMs: soldAt });
    await store.open({ eventId, actor: {}, nowMs: soldAt });
    const saleId = randomUUID();
    await store.create({ saleId, eventId, sellerAccountId: randomUUID(), deviceId: 'device-1', seats: [seat(1), seat(2)], amount: 100_000, idempotencyKey: 'k', holdExpiresAtMs: soldAt + 300_000, nowMs: soldAt });
    await store.startCollecting({ saleId, actor: {}, nowMs: soldAt });
    await store.markSold({ saleId, nowMs: soldAt });
    const stats = new DrizzleTicketStats({ database });
    expect((await stats.sold('2026-12-31')).get(eventId)).toBe(2);
    expect((await stats.refunded('2026-12-31')).get(eventId)).toBeUndefined();
    await store.cancel({ saleId, cancellationId: randomUUID(), reason: 'MISTAKE', refunds: new Map([1, 2].map((n) => [seat(n).seatId, 50_000])), actor: {}, nowMs: soldAt + 60_000 });
    await store.setRefundStatus({ saleId, status: 'DONE', nowMs: soldAt + 61_000 });
    expect((await stats.sold('2026-12-31')).get(eventId)).toBe(2);
    expect((await stats.refunded('2026-12-31')).get(eventId)).toBe(2);
  });

  test('F-04-23 매표소 ④ 팔림과 취소가 좌석마다 판매 번호·가격을 실은 줄을 Outbox에 남기고, 취소 줄의 환급액을 더하면 저장한 환불액이다. 이미 취소한 판매는 줄을 더 남기지 않는다', async () => {
    const codec = avroTradeEventCodec(createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: SEAT_TOPIC_PRODUCES }));
    const store = new DrizzleWalkupSaleStore({ database, clock: systemClock, seatEvents: new OutboxSeatSaleEvents({ clock: systemClock, codec }) });
    const [eventId, saleId, seller] = [randomUUID(), randomUUID(), randomUUID()];
    const nowMs = Date.parse('2026-12-31T09:00:00.000Z');
    const seats = [{ ...seat(1), price: 50_000 }, { ...seat(2), price: 70_000 }];
    const refunds = new Map([[seats[0]!.seatId, 45_000], [seats[1]!.seatId, 63_000]]);
    await store.setEnabled({ eventId, enabled: true, actor: {}, nowMs });
    await store.open({ eventId, actor: {}, nowMs });
    await store.create({ saleId, eventId, sellerAccountId: seller, deviceId: 'device-1', seats, amount: 120_000, idempotencyKey: 'k', holdExpiresAtMs: nowMs + 300_000, nowMs });
    await store.startCollecting({ saleId, actor: {}, nowMs });
    expect(await store.markSold({ saleId, nowMs })).toBe(true);
    const cancel = () => store.cancel({ saleId, cancellationId: randomUUID(), reason: 'CUSTOMER', refunds, actor: {}, nowMs: nowMs + 60_000 });
    expect(await cancel()).toBe(true);
    expect(await cancel()).toBe(false);

    const { rows } = await admin.pool.query<{ topic: string; payload: Buffer }>('select topic, payload from outbox where msg_key = $1 order by outbox.seq', [eventId]);
    const events = rows.map(({ topic, payload }) => {
      const { value, violations } = decodeProduced(Buffer.from(payload), SEAT_EVENT_RECORD);
      expect([topic, violations]).toEqual(['trade.seats', []]);
      return value;
    });
    const walkup = { eventId, saleChannel: 'WALKUP', orderId: saleId, tierId: 'R', accountId: null };
    const line = (type: string, n: 0 | 1, refundAmount: number | null) => ({ ...walkup, type, seatId: seats[n]!.seatId, price: seats[n]!.price, refundAmount });
    expect(events.filter((e) => e.type === 'SOLD')).toMatchObject([line('SOLD', 0, null), line('SOLD', 1, null)]);
    expect(events.filter((e) => e.type === 'RETURNED')).toMatchObject([line('RETURNED', 0, 45_000), line('RETURNED', 1, 63_000)]);
    expect((await database.pool.query<{ refund_amount: number }>('select refund_amount from walkup_sale where id = $1', [saleId])).rows).toEqual([{ refund_amount: 108_000 }]);
  });
});
