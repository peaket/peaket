// 스태프 배정 저장소 계약을 실제 PostgreSQL에 돌린다(I-T99~I-T101, 마이그레이션 0068).
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleStaffAssignmentStore } from '../src/modules/session/adapters/db/drizzle-staff-assignment-store.js';
import { staffAssignmentStoreContract } from '../test/staff-assignment-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;
let store: DrizzleStaffAssignmentStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-staff-store-test', max: 4 });
  store = new DrizzleStaffAssignmentStore(database, fakeClock({ now: Date.parse('2026-12-31T05:00:00.000Z') }));
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

staffAssignmentStoreContract('PostgreSQL', () => ({
  store,
  addAccount: async (accountId, email) => {
    await database.pool.query("insert into account (id, status, email, email_verified, created_at) values ($1, 'ACTIVE', $2, true, now())", [accountId, email]);
  },
}));
