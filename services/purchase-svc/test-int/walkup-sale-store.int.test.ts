// 매표소 판매 저장소를 실제 PostgreSQL로 본다(ADR-0648, docs/features/box-office.md §5·§6.3). 계약은 메모리 구현과 같은 묶음이고, 여기에는 DB만 볼 수 있는 것을 더한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleTicketStats } from '../src/modules/booking/index.js';
import { DrizzleWalkupSaleStore } from '../src/modules/box-office/index.js';
import { DrizzleSeatSales } from '../src/modules/inventory/index.js';
import { seat } from '../test/box-office-world.js';
import { walkupSaleStoreContract } from '../test/walkup-sale-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let server: PostgresContainer;
let database: Database;
beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 6, applicationName: 'walkup-store-int' });
}, 180_000);
afterAll(async () => {
  await database?.close();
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
});
