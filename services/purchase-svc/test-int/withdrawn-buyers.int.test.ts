// S-T47 통합: 실제 PostgreSQL에서 탈퇴한 사람과 회차의 연결(withdrawn_buyer, ADR-0633). 산 수는 purchase_quota에서 읽는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleSeatSales, DrizzleWithdrawnBuyers } from '../src/modules/inventory/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-28T03:00:00.000Z');
const DAY = 86_400_000;
let server: PostgresContainer;
let database: Database;
let buyers: DrizzleWithdrawnBuyers;
let sales: DrizzleSeatSales;

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'withdrawn-buyers-int' });
  buyers = new DrizzleWithdrawnBuyers(database);
  sales = new DrizzleSeatSales(database);
}, 180_000);
afterAll(async () => {
  await database?.close();
  server?.stop();
});

/** 그 계정이 회차에서 n장을 결제까지 마쳤다 */
async function buy(accountId: string, eventId: string, n: number) {
  const order = { eventId, orderId: randomUUID(), seatIds: Array.from({ length: n }, () => randomUUID()) };
  expect(await sales.reserve({ ...order, accountId, limit: 4 })).toEqual({ status: 'RESERVED' });
  expect(await sales.markSold(order)).toBe(n);
  return { ...order, accountId };
}

test('S-T47 ⑧ 산 회차만 잇고, 여러 번 적어도 한 줄이며, 뒤늦은 환불로 줄어든 수를 그대로 따라간다', async () => {
  const [accountId, eventId, other] = [randomUUID(), randomUUID(), randomUUID()];
  const order = await buy(accountId, eventId, 3);
  expect(await sales.returnSold(await buy(accountId, other, 1))).toBe(1);
  expect(await buyers.eventsBoughtBy(accountId)).toEqual([eventId]);

  const link = { accountId, pids: ['pid-a', 'pid-old'], events: [{ eventId, deleteAtMs: NOW + DAY }] };
  await buyers.link(link);
  await buyers.link(link);
  const rows = await buyers.priorPurchasesOf(eventId);
  expect(rows.sort((a, b) => a.pid.localeCompare(b.pid))).toEqual([
    { pid: 'pid-a', accountId, used: 3 },
    { pid: 'pid-old', accountId, used: 3 },
  ]);
  expect(await sales.returnSold({ ...order, seatIds: order.seatIds.slice(0, 1) })).toBe(1);
  expect((await buyers.priorPurchasesOf(eventId)).map((r) => r.used)).toEqual([2, 2]);
});

test('S-T47 ⑨ 판매가 끝났거나 산 좌석이 남지 않은 연결만 지운다', async () => {
  const [ended, returned, kept] = [randomUUID(), randomUUID(), randomUUID()];
  const eventId = randomUUID();
  const orders = new Map<string, Awaited<ReturnType<typeof buy>>>();
  for (const id of [ended, returned, kept]) orders.set(id, await buy(id, eventId, 1));
  for (const id of [ended, returned, kept]) await buyers.link({ accountId: id, pids: [`pid-${id}`], events: [{ eventId, deleteAtMs: id === ended ? NOW : NOW + 1 }] });
  await sales.returnSold(orders.get(returned)!);
  await buyers.purge(NOW);
  const left = await database.db.execute<{ account_id: string }>(sql`select account_id::text as account_id from withdrawn_buyer where event_id = ${eventId}::uuid`);
  expect(left.rows.map((r) => r.account_id)).toEqual([kept]);
});
