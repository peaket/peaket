// 폐기된 키로 찍은 기록의 판정을 실제 PostgreSQL 저장소에서 본다(FIX-revoked-key-scan-2026-12-24, GAT-060, O-T7).
import { createDatabase, ensureOutboxPartitions, systemClock, type Database } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { revokedKeyStoreContract } from '../test/scanner-revoked-key-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;
beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-revoked-key', max: 4 });
  await ensureOutboxPartitions(database, systemClock, { daysAhead: 2 });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

revokedKeyStoreContract('PostgreSQL', async () => {
  const [eventId, ticketId] = [randomUUID(), randomUUID()];
  const [oldKey, newKey] = [randomBytes(8), randomBytes(8)];
  const revokedAtMs = Date.parse('2026-12-01T09:00:00.000Z');
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $3, $4, $5, $6, '', 'ACTIVE', 1, 'qr', 'hash', now())`,
    [ticketId, randomUUID(), randomUUID(), randomUUID(), eventId, randomUUID()],
  );
  const insert = (key: Buffer, reason: string, revokedAt: Date | null) =>
    database.pool.query('insert into device_key (id, ticket_id, key_id, public_key, account_id, reason, registered_at, revoked_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [
      randomUUID(),
      ticketId,
      key,
      Buffer.alloc(33, 2),
      randomUUID(),
      reason,
      new Date(revokedAtMs - 86_400_000),
      revokedAt,
    ]);
  await insert(oldKey, 'ISSUE', new Date(revokedAtMs));
  await insert(newKey, 'TRANSFER', null);
  return {
    store: new DrizzleScannerGateStore(database),
    eventId,
    ticketId,
    oldKey: oldKey.toString('base64url'),
    newKey: newKey.toString('base64url'),
    revokedAtMs,
    verdicts: async () =>
      (await database.pool.query<{ result: string; reason: string | null }>('select result, reason from scan_event where event_id = $1 order by scanned_at_device', [eventId])).rows.map((r) => [r.result, r.reason] as const),
  };
});
