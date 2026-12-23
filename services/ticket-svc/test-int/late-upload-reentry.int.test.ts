// 재입장 허용 회차의 늦은 업로드(offline-gate §7.1): 실제 PostgreSQL 18과 Drizzle 저장소. 메모리 짝은 test/scanner-late-upload.test.ts다.
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { lateUploadStoreContract } from '../test/scanner-late-upload-store-contract.js';
import { CONTRACT_NOW } from '../test/scanner-override-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;
const deviceId = randomUUID();
beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-late-upload', max: 4 });
  await ensureOutboxPartitions(database, fakeClock({ now: CONTRACT_NOW }), { daysAhead: 3 });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

lateUploadStoreContract('PostgreSQL', 3, () => ({
  store: new DrizzleScannerGateStore(database),
  deviceId,
  ticket: async ({ eventId, gateZone }) => {
    const ticketId = randomUUID();
    await database.pool.query(
      `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
       values ($1, $2, $2, $3, $4, $5, $6, 'ACTIVE', 0, 'qr', 'hash', now())`,
      [ticketId, randomUUID(), randomUUID(), eventId, randomUUID(), gateZone],
    );
    return ticketId;
  },
  saved: async (scanId) => (await database.pool.query('select result, reason, flag from scan_event where id = $1', [scanId])).rows[0],
}));
