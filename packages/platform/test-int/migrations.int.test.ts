// 실제 PostgreSQL에서 마이그레이션 실행기 계약을 본다(D-T44 ②③④·D-T10, F-09-2 계획 §6).
// Docker 엔진이 필요하다. 이번 동결 로컬 턴에는 돌리지 않았고(미실행), 구현·검증 차례에 돌린다.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations, type MigrationClient } from '../src/migrations.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const quiet = { log: () => {} };
let container: PostgresContainer;
const dirs: string[] = [];

/** 마이그레이션 폴더(이름순 SQL 파일과 meta/_journal.json)를 임시로 만든다. afterEach가 지운다 */
async function migrations(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'peaket-migrations-int-'));
  dirs.push(dir);
  await mkdir(join(dir, 'meta'), { recursive: true });
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, sql] of entries) await writeFile(join(dir, name), sql, 'utf8');
  await writeFile(
    join(dir, 'meta', '_journal.json'),
    JSON.stringify({ version: '7', dialect: 'postgresql', entries: entries.map(([name], idx) => ({ idx, tag: name.replace(/\.sql$/, ''), when: 1000 + idx })) }),
    'utf8',
  );
  return dir;
}

const clientFor = async (url = container.url): Promise<pg.Client> => {
  const client = new pg.Client({ connectionString: url, application_name: 'peaket-migration-test' });
  await client.connect();
  return client;
};
const asMigrationClient = (client: pg.Client): MigrationClient => ({
  query: async (sql: string, params?: readonly unknown[]) => client.query(sql, params as unknown[] | undefined),
});

beforeAll(async () => {
  container = await startPostgres();
});

afterAll(() => {
  container.stop();
});

beforeEach(async () => {
  const admin = await clientFor();
  await admin.query('DROP TABLE IF EXISTS a, b, hot, account, ops_migration, ticket_migration, peaket_migration CASCADE');
  await admin.query('DROP ROLE IF EXISTS peaket_ddl_test').catch(() => {});
  await admin.end();
});

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('마이그레이션 실행기(실제 PostgreSQL)', () => {
  it('D-T44 ② 트랜잭션 밖 표시 파일은 트랜잭션 없이 문장마다 실행한다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_index.sql': '-- peaket:no-transaction\nCREATE INDEX CONCURRENTLY a_idx ON a (id);',
    });
    const client = await clientFor();
    try {
      const result = await runMigrations({ client: asMigrationClient(client), dir, ...quiet });
      expect(result.applied).toEqual(['0000_a.sql', '0001_index.sql']);
      const index = await client.query("SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'a_idx'");
      expect(index.rowCount).toBe(1);
      const ledger = await client.query('SELECT name FROM peaket_migration ORDER BY name');
      expect(ledger.rows.map((r) => r.name)).toEqual(['0000_a.sql', '0001_index.sql']);
    } finally {
      await client.end();
    }
  });

  it('D-T44 ③ 다른 트랜잭션이 표를 잡고 있으면 3초 뒤 물러나 5회 다시 시도한 뒤 실패한다', async () => {
    const setup = await clientFor();
    await setup.query('CREATE TABLE hot (id int)');
    await setup.end();
    const dir = await migrations({ '0000_hot.sql': 'ALTER TABLE hot ADD COLUMN c int;' });
    const blocker = await clientFor();
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE hot IN ACCESS EXCLUSIVE MODE');
    const client = await clientFor();
    try {
      await expect(
        runMigrations({ client: asMigrationClient(client), dir, lockTimeoutMs: 200, maxLockRetries: 2, ...quiet }),
      ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
      const ledger = await client.query("SELECT to_regclass('public.peaket_migration') AS t");
      expect(ledger.rows[0]?.t).toBe('peaket_migration');
      const rows = await client.query('SELECT name FROM peaket_migration');
      expect(rows.rowCount).toBe(0);
    } finally {
      await client.end();
      await blocker.query('ROLLBACK').catch(() => {});
      await blocker.end();
    }
    const retry = await clientFor();
    try {
      const result = await runMigrations({ client: asMigrationClient(retry), dir, ...quiet });
      expect(result.applied).toEqual(['0000_hot.sql']);
    } finally {
      await retry.end();
    }
  });

  it('D-T44 ④ 같은 DB의 두 실행은 하나만 돌고 다른 하나는 기다리거나 실패한다', async () => {
    const dir = await migrations({ '0000_slow.sql': 'SELECT pg_sleep(0.4);\nCREATE TABLE b (id int);' });
    const one = await clientFor();
    const two = await clientFor();
    try {
      const results = await Promise.allSettled([
        runMigrations({ client: asMigrationClient(one), dir, lockTimeoutMs: 100, maxLockRetries: 5, ...quiet }),
        runMigrations({ client: asMigrationClient(two), dir, lockTimeoutMs: 100, maxLockRetries: 5, ...quiet }),
      ]);
      expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
      const check = await clientFor();
      try {
        const rows = await check.query('SELECT name FROM peaket_migration');
        expect(rows.rows.map((r) => r.name)).toEqual(['0000_slow.sql']);
      } finally {
        await check.end();
      }
      const rejected = results.filter((r) => r.status === 'rejected');
      for (const r of rejected) expect((r as PromiseRejectedResult).reason).toMatchObject({ code: 'LOCK_BUSY' });
    } finally {
      await one.end();
      await two.end();
    }
  });

  it('D-T10 긴 트랜잭션이 표를 잡고 있으면 마이그레이션이 실패하고 롤아웃이 시작되지 않는다', async () => {
    const setup = await clientFor();
    await setup.query('CREATE TABLE hot (id int)');
    await setup.end();
    const dir = await migrations({ '0000_hot.sql': 'ALTER TABLE hot ADD COLUMN c int;' });
    const blocker = await clientFor();
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE hot IN ACCESS EXCLUSIVE MODE');
    const client = await clientFor();
    try {
      await expect(
        runMigrations({ client: asMigrationClient(client), dir, lockTimeoutMs: 200, maxLockRetries: 2, ...quiet }),
      ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
      const rows = await client.query('SELECT name FROM peaket_migration');
      expect(rows.rowCount).toBe(0);
      const column = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'hot' AND column_name = 'c'",
      );
      expect(column.rowCount).toBe(0);
    } finally {
      await client.end();
      await blocker.query('ROLLBACK').catch(() => {});
      await blocker.end();
    }
  });

  it('D-T10 statement_timeout 57014은 다시 시도하지 않고 STATEMENT_TIMEOUT이다', async () => {
    const dir = await migrations({ '0000_slow.sql': 'SELECT pg_sleep(1);' });
    const client = await clientFor();
    try {
      await expect(
        runMigrations({ client: asMigrationClient(client), dir, statementTimeoutMs: 100, ...quiet }),
      ).rejects.toMatchObject({ code: 'STATEMENT_TIMEOUT' });
      const rows = await client.query('SELECT name FROM peaket_migration');
      expect(rows.rowCount).toBe(0);
    } finally {
      await client.end();
    }
  });

  it('D-T8 확장 뒤 N-1 앱 질의가 동작한다', async () => {
    const setup = await clientFor();
    await setup.query('CREATE TABLE account (id int PRIMARY KEY, email text NOT NULL)');
    await setup.query("INSERT INTO account (id, email) VALUES (1, 'a@example.com')");
    await setup.end();
    const dir = await migrations({ '0000_expand.sql': 'ALTER TABLE account ADD COLUMN nickname text;' });
    const client = await clientFor();
    try {
      await runMigrations({ client: asMigrationClient(client), dir, ...quiet });
      const oldRead = await client.query('SELECT id, email FROM account WHERE email = $1', ['a@example.com']);
      expect(oldRead.rows).toEqual([{ id: 1, email: 'a@example.com' }]);
      await client.query("INSERT INTO account (id, email) VALUES (2, 'b@example.com')");
      const count = await client.query('SELECT count(*)::int AS n FROM account');
      expect(count.rows[0]?.n).toBe(2);
    } finally {
      await client.end();
    }
  });

  it('D-T44 ⑤ DDL 역할로 직접 붙어 마이그레이션한다', async () => {
    const admin = await clientFor();
    await admin.query("CREATE ROLE peaket_ddl_test LOGIN PASSWORD 'peaket-test'");
    await admin.query('GRANT CREATE, USAGE ON SCHEMA public TO peaket_ddl_test');
    await admin.end();
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = await clientFor(container.urlFor('peaket_ddl_test', 'peaket-test'));
    try {
      const result = await runMigrations({ client: asMigrationClient(client), dir, ...quiet });
      expect(result.applied).toEqual(['0000_a.sql']);
      const me = await client.query('SELECT current_user AS user');
      expect(me.rows[0]?.user).toBe('peaket_ddl_test');
    } finally {
      await client.end();
      const cleanup = await clientFor();
      await cleanup.query('DROP OWNED BY peaket_ddl_test').catch(() => {});
      await cleanup.query('DROP ROLE IF EXISTS peaket_ddl_test').catch(() => {});
      await cleanup.end();
    }
  });

  it('D-T44 기존 ops_migration 기록이 있는 DB를 peaket_migration으로 이관한다', async () => {
    const setup = await clientFor();
    await setup.query('CREATE TABLE ops_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await setup.query("INSERT INTO ops_migration (name) VALUES ('0000_a.sql')");
    await setup.end();
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = await clientFor();
    try {
      const result = await runMigrations({
        client: asMigrationClient(client),
        dir,
        legacy: { table: 'ops_migration', kind: 'name' },
        ...quiet,
      });
      expect(result.adopted).toEqual(['0000_a.sql']);
      expect(result.applied).toEqual([]);
      const a = await client.query("SELECT to_regclass('public.a') AS t");
      expect(a.rows[0]?.t).toBeNull();
      const ledger = await client.query('SELECT name FROM peaket_migration');
      expect(ledger.rows.map((r) => r.name)).toEqual(['0000_a.sql']);
    } finally {
      await client.end();
    }
  });

  it('드라이런은 빈 DB에 기록 표를 만들지 않는다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = await clientFor();
    try {
      const result = await runMigrations({ client: asMigrationClient(client), dir, dryRun: true, ...quiet });
      expect(result.pending).toEqual(['0000_a.sql']);
      const table = await client.query("SELECT to_regclass('public.peaket_migration') AS t");
      expect(table.rows[0]?.t).toBeNull();
      const a = await client.query("SELECT to_regclass('public.a') AS t");
      expect(a.rows[0]?.t).toBeNull();
    } finally {
      await client.end();
    }
  });
});

// 앱만 되돌릴 때의 마이그레이션 잡(docs/devops.md §7.2, ADR-0467). 시험마다 새 DB를 쓰고 지운다.
describe('앱만 되돌리기(실제 PostgreSQL)', () => {
  const sha = (sql: string) => createHash('sha256').update(sql, 'utf8').digest('hex');
  const ROLE = 'peaket_rollback_app';
  let db: pg.Client;
  let name = '';

  beforeEach(async () => {
    name = `rollback_${randomUUID().slice(0, 8)}`;
    const admin = await clientFor();
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      await admin.query(`CREATE ROLE ${ROLE} NOLOGIN`);
    } finally {
      await admin.end();
    }
    const url = new URL(container.url);
    url.pathname = `/${name}`;
    db = await clientFor(url.toString());
  });

  afterEach(async () => {
    await db.end();
    const admin = await clientFor();
    try {
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.query(`DROP ROLE ${ROLE}`);
    } finally {
      await admin.end();
    }
  });

  async function run(files: Record<string, string>, roles?: string) {
    const dir = await migrations(files);
    const rolesFile = join(dir, 'meta', 'roles.sql');
    if (roles !== undefined) await writeFile(rolesFile, roles, 'utf8');
    return runMigrations({ client: asMigrationClient(db), dir, ...quiet, ...(roles === undefined ? {} : { rolesFile }) });
  }
  const rowsOf = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows;
  /** 스키마(열)·표 권한·적용 기록의 모든 칸. 기록은 행 판(xmin)까지 보아 같은 값으로 다시 쓴 것도 잡는다 */
  const snapshot = async () => ({
    columns: await rowsOf("SELECT table_name, column_name, ordinal_position, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position"),
    grants: await rowsOf("SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public' ORDER BY table_name, grantee, privilege_type"),
    ledger: await rowsOf('SELECT m.*, m.applied_at::text AS applied_at_text, m.xmin::text AS row_version FROM peaket_migration m ORDER BY applied_at, name'),
  });
  const ledgerNames = async () => (await rowsOf('SELECT name FROM peaket_migration ORDER BY applied_at, name')).map((x) => x.name);
  const hasFloorColumn = async () => (await rowsOf("SELECT 1 FROM information_schema.columns WHERE table_name = 'peaket_migration' AND column_name = 'rollback_floor'")).length === 1;

  const A = { '0000_a.sql': 'CREATE TABLE a (id int);' };
  const B = { '0001_b.sql': 'CREATE TABLE b (id int);' };
  const C = { '0002_c.sql': 'CREATE TABLE c (id int);' };
  const D = { '0003_d.sql': 'CREATE TABLE d (id int);' };
  const GRANT = `GRANT SELECT ON a TO ${ROLE};`;
  const REVOKE = `REVOKE SELECT ON a FROM ${ROLE};`;

  it('D-T55 ① 새 판을 올린 DB에서 옛 판 실행기가 아무것도 바꾸지 않고 성공한다', async () => {
    expect((await run({ ...A, ...B, ...C }, GRANT)).applied).toHaveLength(3);
    const before = await snapshot();
    expect(before.grants).toContainEqual({ table_name: 'a', grantee: ROLE, privilege_type: 'SELECT' });
    // 옛 판의 역할 SQL은 새 판이 준 권한을 거둔다. 새 파드가 아직 도는 동안이라 돌면 안 된다
    expect(await run({ ...A, ...B }, REVOKE)).toEqual({ applied: [], adopted: [], pending: [], ahead: ['0002_c.sql'], dryRun: false });
    expect(await snapshot()).toEqual(before);
    expect(await rowsOf("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())"), '잠금을 풀었다').toEqual([{ n: 0 }]);
  });

  it('D-T55 ② 실제 DB에서 고쳐진 파일과 끼어든 번호는 실패하고 스키마가 그대로다', async () => {
    await run({ ...A, ...C, ...D }, GRANT);
    const before = await snapshot();
    // 기록은 셋, 이미지의 파일은 둘이다
    await expect(run({ '0000_a.sql': 'CREATE TABLE a (id int, note text);', ...C }, REVOKE)).rejects.toMatchObject({ code: 'CHECKSUM_DRIFT' });
    expect(await snapshot()).toEqual(before);

    // 다른 가지의 0001이 뒤늦게 적용됐다
    await db.query('INSERT INTO peaket_migration (name, checksum) VALUES ($1, $2)', ['0001_b.sql', sha(B['0001_b.sql'])]);
    expect(await ledgerNames()).toEqual(['0000_a.sql', '0002_c.sql', '0003_d.sql', '0001_b.sql']);
    const late = await snapshot();
    await expect(run({ ...A, ...C, ...D }, REVOKE)).rejects.toMatchObject({ code: 'OUT_OF_ORDER' });
    expect(await snapshot()).toEqual(late);
  });

  it('D-T55 ③ 축소 파일의 하한이 기록에 남아 앞선 판을 막는다', async () => {
    // 축소가 실패하면 행도 하한도 남지 않는다
    const broken = { '0002_drop_b.sql': '-- peaket:rollback-floor 0001_b.sql\nDROP TABLE b;\nDROP TABLE no_such_table;' };
    await expect(run({ ...A, ...B, ...broken })).rejects.toMatchObject({ code: 'STATEMENT_FAILED', file: '0002_drop_b.sql' });
    expect(await ledgerNames()).toEqual(['0000_a.sql', '0001_b.sql']);
    expect(await rowsOf("SELECT to_regclass('public.b')::text AS t")).toEqual([{ t: 'b' }]);
    expect((await run(A)).ahead, '축소가 남지 않았으므로 앞선 판으로 되돌아갈 수 있다').toEqual(['0001_b.sql']);

    const contract = { '0002_drop_b.sql': '-- 옛 표를 지운다\n-- peaket:rollback-floor 0001_b.sql\nDROP TABLE b;' };
    expect((await run({ ...A, ...B, ...contract }, GRANT)).applied).toEqual(['0002_drop_b.sql']);
    expect(await rowsOf('SELECT name, rollback_floor FROM peaket_migration ORDER BY name')).toEqual([
      { name: '0000_a.sql', rollback_floor: null },
      { name: '0001_b.sql', rollback_floor: null },
      { name: '0002_drop_b.sql', rollback_floor: '0001_b.sql' },
    ]);
    const before = await snapshot();
    // 0000까지의 판은 b를 아직 쓴다. 되돌리면 없는 표를 읽는다
    const err = await run(A, REVOKE).then(
      (v) => expect.fail(`막아야 하는데 ${JSON.stringify(v)}로 끝났다`),
      (e: unknown) => e as Error & { code: string },
    );
    expect(err.code).toBe('ROLLBACK_BLOCKED');
    expect(err.message).toContain('0002_drop_b.sql');
    expect(err.message).toContain('0001_b.sql');
    expect(await snapshot()).toEqual(before);
    // 0001까지의 판은 b를 그만 쓴 출시다
    expect((await run({ ...A, ...B }, REVOKE)).ahead).toEqual(['0002_drop_b.sql']);
    expect(await snapshot()).toEqual(before);
  });

  it('D-T55 ⑤ 칸이 없던 적용 기록 표에서도 읽고, 되돌린 뒤 다시 올라간다', async () => {
    // v1.0.0 실행기가 만든 꼴이다
    await db.query('CREATE TABLE peaket_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const [file, sql] of Object.entries({ ...A, ...B })) {
      await db.query(sql);
      await db.query('INSERT INTO peaket_migration (name, checksum) VALUES ($1, $2)', [file, sha(sql)]);
    }
    // ㉠ 되돌리는 실행과 적용할 것이 없는 실행은 칸도 더하지 않는다
    const before = await snapshot();
    expect((await run(A)).ahead).toEqual(['0001_b.sql']);
    expect(await snapshot()).toEqual(before);
    expect((await run({ ...A, ...B })).applied).toEqual([]);
    expect(await hasFloorColumn()).toBe(false);
    // ㉡ 새 파일이 있으면 칸을 더하고 적용한다
    expect((await run({ ...A, ...B, ...C })).applied).toEqual(['0002_c.sql']);
    expect(await hasFloorColumn()).toBe(true);
    // ㉢ 앱만 되돌렸다가 다시 올린다
    expect((await run({ ...A, ...B })).ahead).toEqual(['0002_c.sql']);
    expect(await run({ ...A, ...B, ...C })).toEqual({ applied: [], adopted: [], pending: [], ahead: [], dryRun: false });
    expect(await ledgerNames()).toEqual(['0000_a.sql', '0001_b.sql', '0002_c.sql']);
    // ㉣ v1.0.0 실행기가 쓰는 두 문장은 칸이 생긴 표에서도 그대로 돈다
    expect((await db.query('SELECT name, checksum FROM peaket_migration ORDER BY applied_at, name')).rows).toEqual(
      Object.entries({ ...A, ...B, ...C }).map(([file, sql]) => ({ name: file, checksum: sha(sql) })),
    );
    await db.query('INSERT INTO peaket_migration (name, checksum) VALUES ($1, $2)', ['0003_d.sql', sha(D['0003_d.sql'])]);
    expect(await rowsOf("SELECT rollback_floor FROM peaket_migration WHERE name = '0003_d.sql'")).toEqual([{ rollback_floor: null }]);
  });
});
