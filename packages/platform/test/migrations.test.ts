// 마이그레이션 공용 실행기 계약 시험(docs/devops.md §7.2, D-T44 ①~⑤·D-T10, F-09-2 계획 §5).
// 실제 DB 없이 가짜 연결로 순서·트랜잭션·표 잠금·같은 적용 기록·TLS·이관을 본다.
// 실제 PostgreSQL 판은 test-int/migrations.int.test.ts다.
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertDirectDatabaseUrl,
  MigrationError,
  planMigrations,
  readMigrationFiles,
  roleStatements,
  runMigrations,
  type MigrationClient,
  type MigrationQueryResult,
} from '../src/migrations.js';

type Call = { sql: string; params?: readonly unknown[] };
type SharedState = {
  lockOwner: string | null;
  lockAttempts: number;
  ledger: Map<string, string>;
};

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

class FakeClient implements MigrationClient {
  readonly calls: Call[] = [];
  fail: { matcher: RegExp; code: string; times: number }[] = [];
  pauseLedgerRead?: () => Promise<void>;
  ledgerMissing = false;
  legacyNames = new Map<string, string[]>();
  legacyWhens: number[] = [];

  constructor(
    private readonly state: SharedState,
    private readonly id: string,
  ) {}

  get ledger(): Map<string, string> {
    return this.state.ledger;
  }

  async query(sql: string, params?: readonly unknown[]): Promise<MigrationQueryResult> {
    this.calls.push({ sql, params });
    const failure = this.fail.find((f) => f.times > 0 && f.matcher.test(sql));
    if (failure) {
      failure.times -= 1;
      const error = new Error(failure.code) as Error & { code: string };
      error.code = failure.code;
      throw error;
    }
    const normalized = sql.replace(/"/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalized.startsWith('select pg_try_advisory_lock')) {
      this.state.lockAttempts += 1;
      if (this.state.lockOwner === null) {
        this.state.lockOwner = this.id;
        return { rows: [{ locked: true }], rowCount: 1 };
      }
      return { rows: [{ locked: false }], rowCount: 1 };
    }
    if (normalized.startsWith('select pg_advisory_unlock')) {
      if (this.state.lockOwner === this.id) this.state.lockOwner = null;
      return { rows: [{ unlocked: true }], rowCount: 1 };
    }
    if (normalized.startsWith('create table if not exists peaket_migration')) {
      return { rows: [], rowCount: null };
    }
    if (normalized.startsWith('select') && normalized.includes('to_regclass')) {
      const value = this.ledgerMissing ? null : 'peaket_migration';
      return {
        rows: [{ to_regclass: value, regclass: value, ledger: value, name: value, exists: value !== null }],
        rowCount: 1,
      };
    }
    if (normalized.startsWith('select') && normalized.includes('from peaket_migration')) {
      if (this.ledgerMissing) {
        const error = new Error('42P01') as Error & { code: string };
        error.code = '42P01';
        throw error;
      }
      await this.pauseLedgerRead?.();
      return {
        rows: [...this.state.ledger.entries()].map(([name, checksum]) => ({ name, checksum })),
        rowCount: this.state.ledger.size,
      };
    }
    if (normalized.startsWith('insert into peaket_migration')) {
      const [name, checksum] = params as readonly [string, string];
      this.state.ledger.set(name, checksum);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes('from ops_migration')) {
      return { rows: (this.legacyNames.get('ops_migration') ?? []).map((name) => ({ name })), rowCount: 0 };
    }
    if (normalized.includes('from ticket_migration')) {
      return { rows: (this.legacyNames.get('ticket_migration') ?? []).map((name) => ({ name })), rowCount: 0 };
    }
    if (normalized.includes('from drizzle.__drizzle_migrations')) {
      return { rows: this.legacyWhens.map((created_at) => ({ created_at })), rowCount: this.legacyWhens.length };
    }
    return { rows: [], rowCount: 0 };
  }

  sqlCalls(): string[] {
    return this.calls.map((c) => c.sql.replace(/\s+/g, ' ').trim());
  }
}

const newState = (): SharedState => ({ lockOwner: null, lockAttempts: 0, ledger: new Map() });

const dirs: string[] = [];
async function migrations(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'peaket-migrations-'));
  dirs.push(dir);
  await mkdir(join(dir, 'meta'), { recursive: true });
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, sql] of entries) await writeFile(join(dir, name), sql, 'utf8');
  const journal = {
    version: '7',
    dialect: 'postgresql',
    entries: entries.map(([name], idx) => ({ idx, tag: name.replace(/\.sql$/, ''), when: 1000 + idx })),
  };
  await writeFile(join(dir, 'meta', '_journal.json'), JSON.stringify(journal), 'utf8');
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const quiet = { log: () => {} };
const hasTimeoutSql = (sql: string[], local: boolean) =>
  sql.some((s) => new RegExp(`SET ${local ? 'LOCAL ' : ''}lock_timeout = '3000ms'`).test(s)) &&
  sql.some((s) => new RegExp(`SET ${local ? 'LOCAL ' : ''}statement_timeout = '30000ms'`).test(s));

describe('마이그레이션 실행기', () => {
  it('D-T44 ① 파일마다 트랜잭션을 건다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_b.sql': 'CREATE TABLE b (id int);',
    });
    const client = new FakeClient(newState(), 'one');
    const result = await runMigrations({ client, dir, ...quiet });

    expect(result.applied).toEqual(['0000_a.sql', '0001_b.sql']);
    const sql = client.sqlCalls();
    const firstBegin = sql.indexOf('BEGIN');
    const firstA = sql.findIndex((s) => s.includes('CREATE TABLE a'));
    const firstInsertA = sql.findIndex((s) => s.startsWith('INSERT INTO peaket_migration') && s.includes('$1'));
    const firstCommit = sql.indexOf('COMMIT');
    const secondBegin = sql.indexOf('BEGIN', firstCommit + 1);
    const firstB = sql.findIndex((s) => s.includes('CREATE TABLE b'));
    expect(firstBegin).toBeGreaterThanOrEqual(0);
    expect(firstBegin).toBeLessThan(firstA);
    expect(firstA).toBeLessThan(firstCommit);
    expect(firstInsertA).toBeGreaterThan(firstA);
    expect(firstInsertA).toBeLessThan(firstCommit);
    expect(secondBegin).toBeGreaterThan(firstCommit);
    expect(secondBegin).toBeLessThan(firstB);
    expect(hasTimeoutSql(sql, true)).toBe(true);
    expect(client.ledger.size).toBe(2);
  });

  it('D-T44 ② 트랜잭션 밖 표시 파일은 트랜잭션 없이 문장마다 실행한다', async () => {
    const dir = await migrations({
      '0000_index.sql': [
        '-- peaket:no-transaction',
        'CREATE INDEX CONCURRENTLY a_idx ON a (id);--> statement-breakpoint',
        'CREATE INDEX CONCURRENTLY b_idx ON b (id);',
      ].join('\n'),
    });
    const client = new FakeClient(newState(), 'one');
    const result = await runMigrations({ client, dir, ...quiet });

    expect(result.applied).toEqual(['0000_index.sql']);
    const sql = client.sqlCalls();
    expect(sql).not.toContain('BEGIN');
    expect(sql).not.toContain('COMMIT');
    expect(sql.filter((s) => s.startsWith('CREATE INDEX CONCURRENTLY'))).toHaveLength(2);
    expect(hasTimeoutSql(sql, false)).toBe(true);
    expect(client.ledger.size).toBe(1);
  });

  it('D-T44 ③ 다른 트랜잭션이 표를 잡으면 3초 뒤 물러나 5회 다시 시도한 뒤 실패한다', async () => {
    const dir = await migrations({ '0000_hot.sql': 'ALTER TABLE hot ADD COLUMN c int;' });
    const client = new FakeClient(newState(), 'one');
    client.fail.push({ matcher: /ALTER TABLE hot/, code: '55P03', times: 6 });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(
      runMigrations({ client, dir, sleep, lockTimeoutMs: 3000, maxLockRetries: 5, ...quiet }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    const sql = client.sqlCalls();
    expect(sql.filter((s) => s.includes('ALTER TABLE hot'))).toHaveLength(6);
    expect(hasTimeoutSql(sql, true)).toBe(true);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 400, 800, 1600]);
    expect(sql).not.toContain('COMMIT');
    expect(client.ledger.size).toBe(0);
  });

  it('D-T44 ④ 같은 DB의 두 실행은 하나만 돌고 다른 하나는 기다리거나 실패한다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const state = newState();
    const first = new FakeClient(state, 'first');
    const second = new FakeClient(state, 'second');
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstRead!: () => void;
    const firstReadDone = new Promise<void>((resolve) => {
      firstRead = resolve;
    });
    first.pauseLedgerRead = async () => {
      firstRead();
      await gate;
    };

    const one = runMigrations({ client: first, dir, ...quiet });
    await Promise.race([firstReadDone, new Promise((r) => setTimeout(r, 200))]);
    const two = runMigrations({ client: second, dir, sleep: async () => new Promise((r) => setTimeout(r, 1)), ...quiet });
    for (let i = 0; i < 200 && state.lockAttempts < 2; i += 1) await new Promise((r) => setTimeout(r, 1));
    expect(state.lockAttempts).toBeGreaterThanOrEqual(1);
    releaseFirst();

    const [a, b] = await Promise.allSettled([one, two]);
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const r of rejected) expect((r as PromiseRejectedResult).reason).toMatchObject({ code: 'LOCK_BUSY' });
    expect(state.ledger.size).toBe(1);
    const applyCount = first.sqlCalls().filter((s) => s.includes('CREATE TABLE a')).length +
      second.sqlCalls().filter((s) => s.includes('CREATE TABLE a')).length;
    expect(applyCount).toBe(1);
    const secondFulfilled = b.status === 'fulfilled' ? b.value : undefined;
    if (secondFulfilled) expect(secondFulfilled.applied).toEqual([]);
  });

  it('D-T44 ④ advisory 잠금을 못 잡은 실행은 LOCK_BUSY다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const state = newState();
    state.lockOwner = 'other';
    const client = new FakeClient(state, 'me');
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(
      runMigrations({ client, dir, sleep, lockTimeoutMs: 3000, maxLockRetries: 5, ...quiet }),
    ).rejects.toMatchObject({ code: 'LOCK_BUSY' });
    expect(client.sqlCalls().filter((s) => s.startsWith('SELECT pg_try_advisory_lock'))).toHaveLength(6);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 400, 800, 1600]);
    expect(client.ledger.size).toBe(0);
  });

  it('D-T44 ⑤ PgBouncer·TLS 주소를 거절한다', () => {
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db-pgbouncer:6432/purchase?sslmode=verify-full')).toThrow(MigrationError);
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase?pgbouncer=true&sslmode=verify-full')).toThrow(MigrationError);
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase')).toThrow(MigrationError);
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase?sslmode=disable')).toThrow(MigrationError);
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase?sslmode=require')).toThrow(MigrationError);
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase?sslmode=verify-full')).not.toThrow();
    expect(() => assertDirectDatabaseUrl('postgres://peaket@db.example:5432/purchase', { requireTls: false })).not.toThrow();
  });

  it('D-T10 잠금이 안 풀리면 3초·5회 뒤 실패하고 기록·COMMIT이 없다', async () => {
    const dir = await migrations({ '0000_hot.sql': 'ALTER TABLE hot ADD COLUMN c int;' });
    const client = new FakeClient(newState(), 'one');
    client.fail.push({ matcher: /ALTER TABLE hot/, code: '55P03', times: 6 });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(
      runMigrations({ client, dir, sleep, lockTimeoutMs: 3000, maxLockRetries: 5, ...quiet }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    const sql = client.sqlCalls();
    expect(sql.filter((s) => s.includes('ALTER TABLE hot'))).toHaveLength(6);
    expect(hasTimeoutSql(sql, true)).toBe(true);
    expect(sql).not.toContain('COMMIT');
    expect(client.ledger.size).toBe(0);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 400, 800, 1600]);
  });

  it('D-T10 잠금이 풀리면 다시 시도한 뒤 적용한다', async () => {
    const dir = await migrations({ '0000_hot.sql': 'ALTER TABLE hot ADD COLUMN c int;' });
    const client = new FakeClient(newState(), 'one');
    client.fail.push({ matcher: /ALTER TABLE hot/, code: '55P03', times: 2 });
    const sleep = vi.fn(async (_ms: number) => {});
    const result = await runMigrations({ client, dir, sleep, ...quiet });
    expect(result.applied).toEqual(['0000_hot.sql']);
    expect(client.sqlCalls().filter((s) => s.includes('ALTER TABLE hot'))).toHaveLength(3);
    expect(client.sqlCalls()).toContain('COMMIT');
    expect(client.ledger.size).toBe(1);
  });

  it('D-T10 57014 statement_timeout은 다시 시도하지 않고 STATEMENT_TIMEOUT이다', async () => {
    const dir = await migrations({ '0000_slow.sql': 'SELECT pg_sleep(30);' });
    const client = new FakeClient(newState(), 'one');
    client.fail.push({ matcher: /SELECT pg_sleep/, code: '57014', times: 1 });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(runMigrations({ client, dir, sleep, ...quiet })).rejects.toMatchObject({ code: 'STATEMENT_TIMEOUT' });
    const sql = client.sqlCalls();
    expect(sql.filter((s) => s.includes('SELECT pg_sleep'))).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(sql).toContain('ROLLBACK');
    expect(sql).not.toContain('COMMIT');
    expect(client.ledger.size).toBe(0);
  });

  it('D-T44 기존 ops_migration 기록을 peaket_migration으로 이관하고 파일을 다시 적용하지 않는다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);', '0001_b.sql': 'CREATE TABLE b (id int);' });
    const client = new FakeClient(newState(), 'one');
    client.legacyNames.set('ops_migration', ['0000_a.sql', '0001_b.sql']);
    const result = await runMigrations({ client, dir, legacy: { table: 'ops_migration', kind: 'name' }, ...quiet });
    expect(result.adopted).toEqual(['0000_a.sql', '0001_b.sql']);
    expect(result.applied).toEqual([]);
    expect(client.ledger.get('0000_a.sql')).toBe(sha256('CREATE TABLE a (id int);'));
    expect(client.sqlCalls().some((s) => s.includes('CREATE TABLE a'))).toBe(false);
  });

  it('D-T44 기존 drizzle 기록을 created_at으로 이관한다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);', '0001_b.sql': 'CREATE TABLE b (id int);' });
    const client = new FakeClient(newState(), 'one');
    client.legacyWhens = [1000, 1001];
    const result = await runMigrations({
      client,
      dir,
      legacy: { table: 'drizzle.__drizzle_migrations', kind: 'drizzle' },
      ...quiet,
    });
    expect(result.adopted).toEqual(['0000_a.sql', '0001_b.sql']);
    expect(result.applied).toEqual([]);
    expect(client.ledger.size).toBe(2);
  });

  it('D-T44 이관 기록이 파일과 맞지 않으면 ADOPTION_MISMATCH로 멈춘다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = new FakeClient(newState(), 'one');
    client.legacyNames.set('ops_migration', ['0009_missing.sql']);
    await expect(
      runMigrations({ client, dir, legacy: { table: 'ops_migration', kind: 'name' }, ...quiet }),
    ).rejects.toMatchObject({ code: 'ADOPTION_MISMATCH' });
    expect(client.ledger.size).toBe(0);
  });

  it('[ASVS v5.0.0-13.2.2] roleStatements는 릴레이 최소 권한·purchase order_event 회수·정비 네 권한을 만든다', () => {
    const sql = roleStatements('purchase', {
      outboxTable: 'outbox',
      orderEventTable: 'order_event',
      maintenanceTables: ['purchase_order'],
    }).join('\n');
    expect(sql).toMatch(/GRANT SELECT ON (?:TABLE )?"?outbox"? TO "?purchase_outbox_relay"?/i);
    expect(sql).toMatch(/GRANT UPDATE \(sent_at\) ON (?:TABLE )?"?outbox"? TO "?purchase_outbox_relay"?/i);
    expect(sql).not.toMatch(/GRANT (?:INSERT|DELETE|UPDATE) ON (?:TABLE )?"?outbox"? TO "?purchase_outbox_relay"?/i);
    expect(sql).toMatch(/REVOKE UPDATE, DELETE ON (?:TABLE )?"?order_event"? FROM "?purchase_app"?/i);
    expect(sql).toMatch(/GRANT MAINTAIN ON (?:TABLE )?"?purchase_order"? TO "?purchase_maintenance"?/i);
    expect(sql).toMatch(/GRANT DELETE ON (?:TABLE )?"?purchase_order"? TO "?purchase_maintenance"?/i);
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS pgstattuple/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION pgstattuple/i);
    const core = roleStatements('core', { outboxTable: 'outbox', maintenanceTables: ['core_order'] }).join('\n');
    expect(core).not.toMatch(/order_event/);
  });

  // docs/devops.md §7.2 '도구 판정과 실행기 계약': pgstattuple 확장 설치와 EXECUTE만 42501이면 건너뛰고 알림(NOTICE)을 남긴다.
  // db/roles.sql은 이 함수의 결과를 담으므로 같은 꼴이어야 한다(FIX-f092-roles-2026-12-08 계획 범위, 시험 리뷰 RV-01)
  it('[ASVS v5.0.0-13.2.2] BAS-060 ④-c roleStatements의 pgstattuple 두 문장은 42501만 잡아 RAISE NOTICE로 건너뛰는 DO 블록 하나 안에 있다', () => {
    const sql = roleStatements('payment', { outboxTable: 'outbox', maintenanceTables: ['payment'] })
      .join('\n')
      .replace(/--[^\n]*/g, '');
    const DO_BLOCK = /\bDO\s+(\$[A-Za-z_]*\$)([\s\S]*?)\1/gi;
    // 블록 밖에는 pgstattuple 문장이 없다
    expect(sql.replace(DO_BLOCK, '')).not.toMatch(/pgstattuple/i);
    const guarded = [...sql.matchAll(DO_BLOCK)].map((m) => m[2]!).filter((b) => /pgstattuple/i.test(b));
    expect(guarded).toHaveLength(1);
    const block = guarded[0]!;
    const at = block.search(/\bEXCEPTION\b/i);
    expect(at).toBeGreaterThan(0);
    const body = block.slice(0, at);
    const handler = block.slice(at);
    const create = body.search(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pgstattuple\b/i);
    const grant = body.search(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+pgstattuple\s*\(\s*regclass\s*\)\s+TO\s+"?payment_maintenance"?/i);
    expect(create).toBeGreaterThanOrEqual(0);
    expect(grant).toBeGreaterThan(create);
    // 잡는 조건은 권한 없음(42501) 하나뿐이다. WHEN OTHERS처럼 다른 오류까지 삼키지 않는다
    const conditions = [...handler.matchAll(/\bWHEN\s+([\s\S]*?)\s+THEN\b/gi)].map((m) => m[1]!.replace(/\s+/g, ' ').trim());
    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toMatch(/^(insufficient_privilege|SQLSTATE '42501')$/i);
    expect(handler).toMatch(/\bRAISE\s+NOTICE\b/i);
  });

  it('D-T9 트랜잭션 밖 표시는 첫 줄에만 인정한다', async () => {
    const dir = await migrations({
      '0000_late.sql': '-- 설명\n-- peaket:no-transaction\nCREATE INDEX CONCURRENTLY a_idx ON a (id);',
    });
    const files = await readMigrationFiles(dir);
    expect(files[0]?.noTransaction).toBe(false);
  });

  it('D-T9 .down.sql은 받지 않는다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);', '0000_a.down.sql': 'DROP TABLE a;' });
    await expect(readMigrationFiles(dir)).rejects.toMatchObject({ code: 'DOWN_NOT_SUPPORTED' });
  });

  it('D-T9 같은 번호의 파일 둘은 거절한다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);', '0000_b.sql': 'CREATE TABLE b (id int);' });
    await expect(readMigrationFiles(dir)).rejects.toMatchObject({ code: 'DUPLICATE_NUMBER' });
  });

  it('적용한 파일의 체크섬이 다르면 멈춘다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = new FakeClient(newState(), 'one');
    client.ledger.set('0000_a.sql', sha256('다른 파일'));
    await expect(runMigrations({ client, dir, ...quiet })).rejects.toMatchObject({ code: 'CHECKSUM_DRIFT' });
    expect(client.sqlCalls()).not.toContain('BEGIN');
  });

  it('DB에만 있는 적용 기록은 멈춘다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const client = new FakeClient(newState(), 'one');
    client.ledger.set('0000_old.sql', sha256('old'));
    await expect(runMigrations({ client, dir, ...quiet })).rejects.toMatchObject({ code: 'UNKNOWN_APPLIED' });
  });

  it('F092M ⑤ 드라이런은 읽기 전용으로 적용 기록을 읽어 대기 목록을 정확히 보여 준다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_b.sql': 'CREATE TABLE b (id int);',
    });
    await writeFile(join(dir, 'meta', 'roles.sql'), 'GRANT SELECT ON outbox TO "x";', 'utf8');
    const client = new FakeClient(newState(), 'one');
    client.ledger.set('0000_a.sql', sha256('CREATE TABLE a (id int);'));
    const log: string[] = [];
    const hook = vi.fn(async (_client: MigrationClient) => {});
    const result = await runMigrations({
      client,
      dir,
      dryRun: true,
      rolesFile: join(dir, 'meta', 'roles.sql'),
      afterMigrate: hook,
      log: (line: string) => log.push(line),
    });
    expect(result).toMatchObject({ dryRun: true, applied: [], adopted: [], pending: ['0001_b.sql'] });
    expect(hook).not.toHaveBeenCalled();
    const sql = client.sqlCalls();
    expect(sql.some((line) => /^SELECT\b.*\bFROM\s+"?peaket_migration"?\b/i.test(line))).toBe(true);
    // 드라이런은 쓰기·잠금·역할 SQL을 하지 않는다.
    expect(sql.some((line) => /^(BEGIN|COMMIT|ROLLBACK|INSERT|CREATE TABLE)\b/i.test(line))).toBe(false);
    expect(sql.some((line) => /lock_timeout|pg_try_advisory_lock/i.test(line))).toBe(false);
    expect(sql.some((line) => /\bGRANT\b/i.test(line))).toBe(false);
  });

  it('F092M ⑤ 드라이런은 기록 표가 없으면 빈 DB로 보고 모든 파일을 대기로 보여 준다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_b.sql': 'CREATE TABLE b (id int);',
    });
    const client = new FakeClient(newState(), 'one');
    client.ledgerMissing = true;
    const log: string[] = [];
    const result = await runMigrations({ client, dir, dryRun: true, log: (line: string) => log.push(line) });
    expect(result.pending).toEqual(['0000_a.sql', '0001_b.sql']);
    expect(result.applied).toEqual([]);
    expect(log.some((line) => line.includes('빈 DB 가정'))).toBe(true);
    // 표가 없다는 것을 알려면 기록 표를 읽으려는 시도가 최소 한 번 있어야 한다(42P01 또는 to_regclass null).
    const sql = client.sqlCalls();
    expect(sql.some((line) => /to_regclass|FROM\s+"?peaket_migration"?/i.test(line))).toBe(true);
    expect(sql.some((line) => /^(BEGIN|INSERT|CREATE TABLE)\b/i.test(line))).toBe(false);
  });

  it('F092M ⑤ 드라이런은 연결이 없으면 빈 DB 가정으로 모든 파일을 대기로 보여 준다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_b.sql': '-- peaket:no-transaction\nCREATE INDEX CONCURRENTLY b_idx ON b (id);',
    });
    const log: string[] = [];
    const result = await runMigrations({ dir, dryRun: true, log: (line: string) => log.push(line) });
    expect(result.dryRun).toBe(true);
    expect(result.pending).toEqual(['0000_a.sql', '0001_b.sql']);
    expect(result.applied).toEqual([]);
    expect(log.some((line) => line.includes('빈 DB 가정'))).toBe(true);
    expect(log.some((line) => line.includes('0000_a.sql') && line.includes('transaction'))).toBe(true);
    expect(log.some((line) => line.includes('0001_b.sql') && line.includes('no-transaction'))).toBe(true);
  });

  it('마이그레이션 뒤 훅을 같은 연결로 한 번 부르고 실패·드라이런에는 부르지 않는다', async () => {
    const dir = await migrations({ '0000_a.sql': 'CREATE TABLE a (id int);' });
    const ok = new FakeClient(newState(), 'one');
    const hook = vi.fn(async (_client: MigrationClient) => {});
    await runMigrations({ client: ok, dir, afterMigrate: hook, ...quiet });
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith(ok);

    const dry = new FakeClient(newState(), 'two');
    const dryHook = vi.fn(async (_client: MigrationClient) => {});
    await runMigrations({ client: dry, dir, dryRun: true, afterMigrate: dryHook, ...quiet });
    expect(dryHook).not.toHaveBeenCalled();

    const broken = new FakeClient(newState(), 'three');
    broken.fail.push({ matcher: /CREATE TABLE a/, code: '23505', times: 1 });
    const brokenHook = vi.fn(async (_client: MigrationClient) => {});
    await expect(runMigrations({ client: broken, dir, afterMigrate: brokenHook, ...quiet })).rejects.toBeTruthy();
    expect(brokenHook).not.toHaveBeenCalled();
  });

  it('[ASVS v5.0.0-16.3.4] 마이그레이션 실패 로그는 파일·문장·SQLSTATE를 남기고 값을 싣지 않는다', async () => {
    const secret = 'SECRET_VALUE_DO_NOT_LOG';
    const dir = await migrations({ '0000_a.sql': `CREATE TABLE a (v text DEFAULT '${secret}');` });
    const client = new FakeClient(newState(), 'one');
    client.fail.push({ matcher: /CREATE TABLE a/, code: '42P01', times: 1 });
    const log: string[] = [];
    const error = await runMigrations({ client, dir, ...quiet, log: (line: string) => log.push(line) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MigrationError);
    const text = `${String((error as Error).message)}\n${log.join('\n')}`;
    expect(text).toContain('0000_a.sql');
    expect(text).toContain('42P01');
    expect(text).not.toContain(secret);
    expect(text).not.toContain('CREATE TABLE a');
  });

  it('planMigrations는 적용 기록이 파일 순서의 앞부분일 때만 통과한다', async () => {
    const dir = await migrations({
      '0000_a.sql': 'CREATE TABLE a (id int);',
      '0001_b.sql': 'CREATE TABLE b (id int);',
    });
    const files = await readMigrationFiles(dir);
    const good = planMigrations(files, [{ name: '0000_a.sql', checksum: files[0]?.checksum ?? '' }]);
    expect(good.pending.map((f: { name: string }) => f.name)).toEqual(['0001_b.sql']);
    let outOfOrder: unknown;
    try {
      planMigrations(files, [{ name: '0001_b.sql', checksum: files[1]?.checksum ?? '' }]);
    } catch (error) {
      outOfOrder = error;
    }
    expect((outOfOrder as MigrationError).code).toMatch(/OUT_OF_ORDER|UNKNOWN_APPLIED/);
  });
});
