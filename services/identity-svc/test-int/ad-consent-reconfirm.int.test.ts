// I-T97 통합: 실제 PostgreSQL에서 광고 수신 동의 2년마다 확인. 규칙은 test/ad-consent-reconfirm-contract.ts에 있다.
import 'reflect-metadata';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import pgDriver from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleSessionStore } from '../src/modules/session/adapters/db/drizzle-session-store.js';
import { adConsentReconfirmContract } from '../test/ad-consent-reconfirm-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let db: Database;
/** 앱 역할은 Outbox를 쓰기만 하고 읽지 못한다. 사건은 표 주인 연결로 읽는다 */
let owner: pgDriver.Pool;
let store: DrizzleSessionStore;
beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'identity-ad-reconfirm-int', max: 2 });
  store = new DrizzleSessionStore(db, systemClock);
  owner = new pgDriver.Pool({ connectionString: pg.url, max: 1 });
}, 180_000);
afterAll(async () => {
  await db?.close();
  await owner?.end();
  pg?.stop();
});

adConsentReconfirmContract('PostgreSQL', () => ({
  store,
  events: async (accountId) =>
    (await owner.query<{ payload: Buffer }>("select payload from outbox where topic = 'identity.ad-consents-changed' and msg_key = $1 order by seq", [accountId])).rows.map((r) => JSON.parse(r.payload.toString()) as Record<string, unknown>),
}));

test('I-T97 ⑥ [ASVS v5.0.0-13.2.2] 앱 역할은 확인한 때만 고칠 수 있고 동의한 때는 고치지 못한다', async () => {
  await db.pool.query("update consent set reconfirmed_at = now() where kind = 'NONE'");
  await expect(db.pool.query("update consent set agreed_at = now() where kind = 'NONE'")).rejects.toMatchObject({ code: '42501' });
});
