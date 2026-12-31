// F-05-11-merge-purchase 계정 병합 읽기 포트 계약 — 실제 PostgreSQL 18 어댑터(DrizzleAccountMergeReads, T9). 메모리 짝(test/account-merge-reads.test.ts, T8)과
// 같은 계약(test/account-merge-reads-contract.ts)을 돌린다. 원장은 마이그레이션이 만든 실제 seat_hold(회차 ID 범위 월 파티션 표)에 SQL로 심고,
// 주문은 purchase_order와 첫 이력 행(지연 제약 order_status_has_event)을 한 트랜잭션에 넣는다(본보기 test-int/withdrawal-participant.int.test.ts의 order()).
// 계획 docs/review/plans/F-05-11-merge-purchase.md §4·§5 T9, 감독 결정 D-2 (가)(마이그레이션 0049 원장 계정 인덱스 (account_id, held_at), 부모에 걸어 파티션마다).
// 정본: docs/devops.md §7.2 '파티션 표의 인덱스'(새 파티션은 붙일 때 부모 인덱스가 만들어진다), docs/data.md §2 seat_hold.
// 실행 계획(EXPLAIN)은 시험하지 않는다(구현이 data.md §5.1에 적는다).
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database, ensureMonthlyPartitions, fakeClock } from '@peaket/platform';
import { readMigrationFiles } from '@peaket/platform/migrations';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ensureSeatHoldPartitions, migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleAccountMergeReads } from '../src/modules/booking/adapters/db/drizzle-account-merge-reads.js';
import { accountMergeReadsContract } from '../test/account-merge-reads-contract.js';
import { pgCodesOf } from './order-fixtures.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const INDEX = 'seat_hold_account_held_idx';
const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));

let pgc: PostgresContainer;
let database: Database;
let fencing = 1_000;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePurchase(pgc.url);
  // 이번 달부터 앞 달까지의 원장 파티션(운영은 migrate 스크립트의 afterMigrate가 만든다)
  await ensureSeatHoldPartitions(pgc.url);
  database = createDatabase({ url: pgc.url, applicationName: 'purchase-svc-merge-reads-int', max: 4 });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pgc?.stop();
});

accountMergeReadsContract('실제 PostgreSQL', 'T9', async () => ({
  reads: new DrizzleAccountMergeReads({ database }),
  putHold: async (h) => {
    await database.pool.query(
      `insert into seat_hold (event_id, seat_id, account_id, fencing_token, status, kind, held_at, expires_at, hold_id, purchase_session_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [h.eventId, randomUUID(), h.accountId, String(++fencing), h.status, h.kind, h.heldAtMs === null ? null : new Date(h.heldAtMs), new Date(h.expiresAtMs), h.holdId ?? randomUUID(), h.sessionId ?? null],
    );
  },
  putOrder: async (o) => {
    const c = await database.pool.connect();
    try {
      await c.query('begin');
      await c.query(
        `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
         values ($1, $2, $3, $4, 77000, 1, $5, 'f0511-merge-v1', 'PICK', now(), $6, 'ps-f0511-merge')`,
        [o.orderId, o.accountId, randomUUID(), o.status, randomUUID(), o.holdId ?? randomUUID()],
      );
      await c.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, $2, 'T1', 'test', now())`, [o.orderId, o.status]);
      await c.query('commit');
    } catch (err) {
      await c.query('rollback').catch(() => {});
      throw err;
    } finally {
      c.release();
    }
  },
}));

/** 인덱스의 칸 이름들(칸 차례대로) */
const COLS = `array(select a.attname::text from unnest(i.indkey) with ordinality as k(attnum, n)
                    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum order by k.n)`;

describe('F-05-11-merge-purchase 마이그레이션 0049 원장 계정 인덱스(실제 PostgreSQL)', () => {
  test('F-05-11-merge-purchase T9-⑨ I-T31 마이그레이션 뒤 seat_hold 부모에 (account_id, held_at) 인덱스 seat_hold_account_held_idx가 있고 쓸 수 있다(indisvalid)', async () => {
    const r = await database.pool.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'seat_hold' and indexname = $1`, [INDEX]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.indexdef).toMatch(/ON ONLY public\.seat_hold USING btree \(account_id, held_at\)$|ON public\.seat_hold USING btree \(account_id, held_at\)$/);
    const v = await database.pool.query<{ valid: boolean; cols: string[] }>(
      `select i.indisvalid as valid, ${COLS} as cols from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = $1`,
      [INDEX],
    );
    expect(v.rows).toEqual([{ valid: true, cols: ['account_id', 'held_at'] }]);
  });

  test('F-05-11-merge-purchase T9-⑩ I-T31 새로 만든 달 파티션에도, 마이그레이션 파일을 파티션이 이미 있는 표에 다시 돌린 뒤에도 파티션마다 같은 칸의 인덱스가 부모 인덱스에 이어져 있다', async () => {
    const partitionsOf = async (): Promise<string[]> =>
      (await database.pool.query<{ name: string }>(`select c.relname as name from pg_inherits h join pg_class c on c.oid = h.inhrelid where h.inhparent = 'public.seat_hold'::regclass order by 1`)).rows.map((r) => r.name);
    /** 파티션마다: 부모 인덱스(seat_hold_account_held_idx)에 이어진(pg_inherits) 인덱스와 그 칸·쓸 수 있는지 */
    const attachedOf = async () =>
      (
        await database.pool.query<{ partition: string; valid: boolean; cols: string[] }>(
          `select t.relname as partition, i.indisvalid as valid, ${COLS} as cols
             from pg_inherits h
             join pg_index i on i.indexrelid = h.inhrelid
             join pg_class t on t.oid = i.indrelid
            where h.inhparent = (select oid from pg_class where relname = $1 and relkind = 'I')
            order by 1`,
          [INDEX],
        )
      ).rows;
    const before = await partitionsOf();
    expect(before.length, '마이그레이션 뒤 원장 파티션이 있다').toBeGreaterThan(0);

    // ① 새 달: 앞으로 만들 달(지금의 약 1년 뒤)을 가짜 시계로 만든다(운영의 정비 잡과 같은 플랫폼 함수). 붙일 때 부모 인덱스가 만들어져야 한다
    const { created } = await ensureMonthlyPartitions(database, fakeClock({ now: Date.now() + 400 * 86_400_000 }), { table: 'seat_hold', key: 'uuidv7' });
    expect(created.length, '새 달 파티션을 만들었다').toBeGreaterThan(0);
    const all = await partitionsOf();
    expect(all).toEqual([...new Set([...before, ...created])].sort());
    const expected = all.map((partition) => ({ partition, valid: true, cols: ['account_id', 'held_at'] }));
    expect(await attachedOf()).toEqual(expected);

    // ② 이미 있던 파티션: 운영 DB처럼 파티션이 다 있는 표에 이 마이그레이션 파일(실행기가 읽은 문장 그대로)을 다시 돌린다(계획 M18: 부모에 ON ONLY만 걸면 여기서 빈다)
    const file = (await readMigrationFiles(MIGRATIONS)).find((f) => f.name.endsWith('_seat_hold_account_held_idx.sql'));
    expect(file?.name, '원장 계정 인덱스 마이그레이션 파일').toMatch(/^\d{4}_seat_hold_account_held_idx\.sql$/);
    await database.pool.query(`drop index ${INDEX}`);
    expect(await attachedOf(), '지운 뒤에는 이어진 인덱스가 없다').toEqual([]);
    for (const statement of file!.statements) await database.pool.query(statement);
    expect(await attachedOf()).toEqual(expected);
  });

  test('F-05-11-merge-purchase T9-⑪ I-T31 문장 시간 한도: statementTimeoutMs 1로 만든 어댑터는 다른 연결이 표를 잠근 동안 네 읽기 모두 시간 초과(57014)로 던진다(빈 목록·0이 아니다)', async () => {
    const reads = new DrizzleAccountMergeReads({ database, statementTimeoutMs: 1 });
    const a = randomUUID();
    // pg_sleep 없이: 다른 연결의 열린 트랜잭션이 두 표를 잠가 둔다. 한도가 없으면 읽기가 잠금을 기다리다 시험 시간 한도에 걸려 실패한다
    const locker = new pg.Client({ connectionString: pgc.url });
    await locker.connect();
    try {
      await locker.query('begin');
      await locker.query('lock table seat_hold, purchase_order in access exclusive mode');
      const calls: [string, () => Promise<unknown>][] = [
        ['heldHolds', () => reads.heldHolds({ accountIds: [a], sinceMs: 0 })],
        ['sessionCandidates', () => reads.sessionCandidates({ accountIds: [a], sinceMs: 0 })],
        ['pendingOrders', () => reads.pendingOrders({ accountId: a, limit: 100 })],
        ['visibleOrderCount', () => reads.visibleOrderCount({ accountIds: [a] })],
      ];
      for (const [name, call] of calls) {
        const err = await call().then(
          (v) => ({ resolved: v }),
          (e: unknown) => e,
        );
        expect(pgCodesOf(err), `${name}는 문장 시간 초과로 던진다`).toContain('57014');
      }
    } finally {
      await locker.query('rollback').catch(() => {});
      await locker.end().catch(() => {});
    }
  });
});
