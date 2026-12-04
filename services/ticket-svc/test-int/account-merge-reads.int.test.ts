// F-05-11-merge 계정 병합 읽기 포트 계약 — 실제 PostgreSQL 18 어댑터(DrizzleAccountMergeReads, T7). 메모리 짝(test/account-merge-reads.test.ts, T6)과
// 같은 계약(test/account-merge-reads-contract.ts)을 돌린다. 표는 SQL insert로 심는다(마이그레이션이 만든 실제 ticket·entry_close 표).
// 계획 docs/review/plans/F-05-11-merge.md §4·§5 T7, 감독 결정 D-1 (가)(결제자 칸 인덱스 0025). 실행 계획(EXPLAIN)은 시험하지 않는다(구현이 data.md §5.1에 적는다).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleAccountMergeReads } from '../src/modules/ticket/adapters/db/drizzle-account-merge-reads.js';
import { accountMergeReadsContract } from '../test/account-merge-reads-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-merge-reads-int', max: 4 });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

accountMergeReadsContract('실제 PostgreSQL', 'T7', async () => ({
  reads: new DrizzleAccountMergeReads(database),
  putTicket: async (t) => {
    await database.pool.query(
      `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, event_starts_at, created_at)
       values ($1, $2, $3, $4, $5, $6, '동문', $7, 1, 'qr', 'hash', $8, now())`,
      [t.ticketId, t.accountId, t.payerAccountId, randomUUID(), t.eventId, randomUUID(), t.status, t.eventStartsAtMs === undefined ? null : new Date(t.eventStartsAtMs)],
    );
  },
  putEntryClose: async (eventId, closedAtMs) => {
    await database.pool.query(`insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'ALL_REPORTED', $2)`, [eventId, new Date(closedAtMs)]);
  },
}));

describe('F-05-11-merge 마이그레이션 0025 결제자 인덱스(실제 PostgreSQL)', () => {
  test('F-05-11-merge T7-⑧ I-T31 마이그레이션 뒤 ticket 표에 첫 칸이 payer_account_id인 ticket_payer_account_idx가 있다(감독 결정 D-1 (가))', async () => {
    const r = await database.pool.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'ticket' and indexname = 'ticket_payer_account_idx'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.indexdef).toMatch(/ON public\.ticket USING btree \(payer_account_id[,)]/);
  });
});
