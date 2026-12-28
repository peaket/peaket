// I-T98 통합: 실제 PostgreSQL에서 본인확인의 1년 유효기간과 안내(ADR-0631). 규칙은 test/verification-validity-contract.ts에 있다.
import 'reflect-metadata';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import pgDriver from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleSessionStore } from '../src/modules/session/adapters/db/drizzle-session-store.js';
import { DrizzleVerificationStore } from '../src/modules/verification/adapters/db/drizzle-verification-store.js';
import { verificationValidityContract } from '../test/verification-validity-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let db: Database;
/** 앱 역할은 Outbox를 쓰기만 하고 읽지 못한다. 사건은 표 주인 연결로 읽는다 */
let owner: pgDriver.Pool;
beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'identity-verification-validity-int', max: 3 });
  owner = new pgDriver.Pool({ connectionString: pg.url, max: 1 });
}, 180_000);
afterAll(async () => {
  await db?.close();
  await owner?.end();
  pg?.stop();
});

verificationValidityContract('PostgreSQL', () => ({
  sessions: new DrizzleSessionStore(db, systemClock),
  verifications: new DrizzleVerificationStore(db),
  events: async (accountId) =>
    (await owner.query<{ payload: Buffer }>("select payload from outbox where topic = 'identity.verifications-expiring' and msg_key = $1 order by seq", [accountId])).rows.map((r) => JSON.parse(r.payload.toString()) as Record<string, unknown>),
}));
