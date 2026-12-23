// F-05-11-merge 계정 병합 읽기 포트 계약 — 실제 PostgreSQL 18 어댑터(DrizzleAccountMergeReads, T7). 메모리 짝(test/account-merge-reads.test.ts, T6)과
// 같은 계약(test/account-merge-reads-contract.ts)을 돌린다. 표는 SQL insert로 심는다(마이그레이션이 만든 실제 ticket·entry_close 표).
// 계획 docs/review/plans/F-05-11-merge.md §4·§5 T7, 감독 결정 D-1 (가)(결제자 칸 인덱스 0025). 실행 계획(EXPLAIN)은 시험하지 않는다(구현이 data.md §5.1에 적는다).
// 구현 리뷰 IR-02: 결제자 인덱스는 data.md §5.1 '후기 자격(ticket)' 줄의 두 칸 (payer_account_id, event_id) 하나다(이름 ticket_payer_account_idx 그대로).
// 구현 리뷰 IR-01: 동시 생성이 끊겨 INVALID 인덱스가 남은 뒤 다시 돌면 쓸 수 있는(indisvalid) 인덱스로 바뀌어야 한다. 끊김은 따로 만든 DB에 0025 앞까지만 적용하고
// 같은 이름 인덱스를 만든 뒤 시험 컨테이너의 슈퍼유저로 pg_index.indisvalid를 false로 바꿔 흉내 낸다(실행기는 성공한 파일만 기록하므로 끊긴 뒤 상태와 같다).
// 적용 기록의 줄을 지우지 않는다: 실행기는 적용 기록이 파일 목록의 앞부분과 같아야 돌고, 0025 뒤의 파일은 두 번 적용되지 않을 수 있다(0026의 CREATE FUNCTION).
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database } from '@peaket/platform';
import { runMigrations } from '@peaket/platform/migrations';
import pgDriver from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleAccountMergeReads } from '../src/modules/ticket/adapters/db/drizzle-account-merge-reads.js';
import { accountMergeReadsContract } from '../test/account-merge-reads-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const PAYER_INDEX_FILE = '0025_ticket_payer_account_idx.sql';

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
    if (t.entryOpensAtMs !== undefined) {
      await database.pool.query('insert into event_entry_time (event_id, starts_at, entry_opens_at) values ($1, $2, $3) on conflict do nothing', [t.eventId, new Date(t.eventStartsAtMs!), new Date(t.entryOpensAtMs)]);
    }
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
    // 0025는 이름으로 가리킨다. 그 앞 파일만 든 폴더 사본을 실행기로 적용하고, 나머지는 실제 실행기(migrateTicket)가 0025부터 이어 적용한다
    const files = readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort();
    expect(files).toContain(PAYER_INDEX_FILE);
    const before = files.slice(0, files.indexOf(PAYER_INDEX_FILE));
    const dir = mkdtempSync(join(tmpdir(), 'ticket-mig-0025-'));
    const name = 'peaket_ir01_interrupted';
    await database.pool.query(`create database ${name}`);
    const url = pg.url.replace(/\/peaket$/, `/${name}`);
    const client = new pgDriver.Client({ connectionString: url });
    await client.connect();
    try {
      for (const n of before) copyFileSync(join(MIGRATIONS, n), join(dir, n));
      await runMigrations({ client, dir });

      const state = async () =>
        (
          await client.query<{ valid: boolean; cols: string[] }>(
            `select i.indisvalid as valid,
                    array(select a.attname::text from unnest(i.indkey) with ordinality as k(attnum, n)
                          join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum order by k.n) as cols
               from pg_index i where i.indexrelid = to_regclass('public.ticket_payer_account_idx')`,
          )
        ).rows;
      const applied = async () => (await client.query<{ name: string }>('select name from peaket_migration order by name')).rows.map((r) => r.name);
      // 끊긴 뒤 상태 흉내: 같은 이름 인덱스가 INVALID로 남고, 실행기 적용 기록에는 0025 앞까지만 있다
      await client.query('create index ticket_payer_account_idx on ticket (payer_account_id, event_id)');
      await client.query(`update pg_index set indisvalid = false where indexrelid = 'public.ticket_payer_account_idx'::regclass`);
      expect((await state()).map((r) => r.valid)).toEqual([false]);
      expect(await applied()).toEqual(before);

      await migrateTicket(url);

      expect(await state()).toEqual([{ valid: true, cols: ['payer_account_id', 'event_id'] }]);
      // 0025가 한 번 기록되고, 그 뒤 파일까지 차례대로 모두 적용됐다
      expect(await applied()).toEqual(files);
    } finally {
      await client.end();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
