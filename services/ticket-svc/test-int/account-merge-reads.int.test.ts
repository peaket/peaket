// F-05-11-merge 계정 병합 읽기 포트 계약 — 실제 PostgreSQL 18 어댑터(DrizzleAccountMergeReads, T7). 메모리 짝(test/account-merge-reads.test.ts, T6)과
// 같은 계약(test/account-merge-reads-contract.ts)을 돌린다. 표는 SQL insert로 심는다(마이그레이션이 만든 실제 ticket·entry_close 표).
// 계획 docs/review/plans/F-05-11-merge.md §4·§5 T7, 감독 결정 D-1 (가)(결제자 칸 인덱스 0025). 실행 계획(EXPLAIN)은 시험하지 않는다(구현이 data.md §5.1에 적는다).
// 구현 리뷰 IR-02: 결제자 인덱스는 data.md §5.1 '후기 자격(ticket)' 줄의 두 칸 (payer_account_id, event_id) 하나다(이름 ticket_payer_account_idx 그대로).
// 구현 리뷰 IR-01: 동시 생성이 끊겨 INVALID 인덱스가 남은 뒤 다시 돌면 쓸 수 있는(indisvalid) 인덱스로 바뀌어야 한다. 끊김은 시험 컨테이너의 슈퍼유저로
// pg_index.indisvalid를 false로 바꾸고 실행기 적용 기록(peaket_migration)에서 0025 줄을 지워 흉내 낸다(실행기는 성공한 파일만 기록하므로 끊긴 뒤 상태와 같다).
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
  test('F-05-11-merge T7-⑧ I-T31 마이그레이션 뒤 ticket 표에 (payer_account_id, event_id) 두 칸 ticket_payer_account_idx가 있다(감독 결정 D-1 (가), IR-02로 좁힘)', async () => {
    const r = await database.pool.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'ticket' and indexname = 'ticket_payer_account_idx'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.indexdef).toMatch(/ON public\.ticket USING btree \(payer_account_id, event_id\)$/);
  });

  test('F-05-11-merge IR-01 ② I-T31 동시 생성이 끊겨 INVALID 인덱스가 남은 뒤 0025를 다시 적용하면 쓸 수 있는 두 칸 인덱스가 남는다', async () => {
    const state = async () =>
      (
        await database.pool.query<{ valid: boolean; cols: string[] }>(
          `select i.indisvalid as valid,
                  array(select a.attname::text from unnest(i.indkey) with ordinality as k(attnum, n)
                        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum order by k.n) as cols
             from pg_index i where i.indexrelid = 'public.ticket_payer_account_idx'::regclass`,
        )
      ).rows;
    const applied = async () => Number((await database.pool.query(`select count(*)::int as n from peaket_migration where name = '0025_ticket_payer_account_idx.sql'`)).rows[0].n);
    // 끊긴 뒤 상태 흉내: 같은 이름 인덱스가 INVALID로 남고, 실행기 적용 기록에 0025가 없다(0025가 마지막 파일이라 지운 줄만 다시 돈다)
    await database.pool.query(`update pg_index set indisvalid = false where indexrelid = 'public.ticket_payer_account_idx'::regclass`);
    await database.pool.query(`delete from peaket_migration where name = '0025_ticket_payer_account_idx.sql'`);
    expect((await state()).map((r) => r.valid)).toEqual([false]);
    expect(await applied()).toBe(0);

    await migrateTicket(pg.url);

    expect(await state()).toEqual([{ valid: true, cols: ['payer_account_id', 'event_id'] }]);
    expect(await applied()).toBe(1);
  });
});
