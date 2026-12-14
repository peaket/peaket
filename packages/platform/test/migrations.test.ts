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
  /** 적용 기록의 rollback_floor 칸(D-T55). 적지 않은 행은 널이다 */
  floors: Map<string, string>;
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
        rows: [...this.state.ledger.entries()].map(([name, checksum]) => ({ name, checksum, rollback_floor: this.state.floors.get(name) ?? null })),
        rowCount: this.state.ledger.size,
      };
    }
    if (normalized.startsWith('insert into peaket_migration')) {
      const [name, checksum, floor] = params as readonly [string, string, (string | null)?];
      this.state.ledger.set(name, checksum);
      if (floor != null) this.state.floors.set(name, floor);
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

const newState = (): SharedState => ({ lockOwner: null, lockAttempts: 0, ledger: new Map(), floors: new Map() });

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

// 앱만 되돌릴 때의 마이그레이션 잡(docs/devops.md §7.2, ADR-0467). 옛 이미지의 실행기가 자기가 모르는 뒤쪽 마이그레이션까지 적용된 DB를 만난다.
describe('앱만 되돌리기(앞선 DB)', () => {
  const SQL = (n: number) => `CREATE TABLE t${n} (id int);`;
  const name = (n: number) => `${String(n).padStart(4, '0')}_t${n}.sql`;
  const image = (...numbers: number[]) => migrations(Object.fromEntries(numbers.map((n) => [name(n), SQL(n)])));
  /** 같은 파일을 적용한 DB의 기록. 글을 주면 그 이름의 기록이다(체크섬은 이미지가 모르는 값) */
  const record = (entry: number | string): [string, string] => (typeof entry === 'number' ? [name(entry), sha256(SQL(entry))] : [entry, sha256(`다른 파일 ${entry}`)]);

  /** 역할 파일과 훅을 준 실행. DB에 남은 것과 부른 것을 함께 본다 */
  async function world(dir: string, entries: readonly (number | string)[], o: { floors?: Record<string, string>; checksums?: Record<string, string> } = {}) {
    const roles = join(dir, 'meta', 'roles.sql');
    await writeFile(roles, 'GRANT SELECT ON outbox TO "old_app";\nREVOKE SELECT ON outbox FROM "new_app";', 'utf8');
    const state = newState();
    for (const entry of entries) state.ledger.set(...record(entry));
    for (const [file, checksum] of Object.entries(o.checksums ?? {})) state.ledger.set(file, checksum);
    for (const [file, floor] of Object.entries(o.floors ?? {})) state.floors.set(file, floor);
    const before = JSON.stringify([...state.ledger]);
    const client = new FakeClient(state, 'old-image');
    const hook = vi.fn<(client: MigrationClient) => Promise<void>>(async () => {});
    const log: string[] = [];
    const run = (extra: { dryRun?: boolean; maxLockRetries?: number } = {}) =>
      runMigrations({ client, dir, rolesFile: roles, afterMigrate: hook, sleep: async () => {}, log: (line) => log.push(line), ...extra });
    /** 적용 기록 표를 만드는 문장(있으면 아무 일도 없다)과 시간 한도 말고는 DB를 바꾸는 문장이 없다 */
    const expectUntouched = (what: string) => {
      const writes = client.sqlCalls().filter((line) => /\b(BEGIN|COMMIT|INSERT|UPDATE|DELETE|ALTER|DROP|GRANT|REVOKE|CREATE TABLE t\d+)\b/i.test(line));
      expect(writes, what).toEqual([]);
      expect(hook, what).not.toHaveBeenCalled();
      expect(JSON.stringify([...state.ledger]), what).toBe(before);
      expect(state.lockOwner, `${what}: 잠금을 풀었다`).toBeNull();
    };
    return { state, client, hook, log, run, expectUntouched };
  }

  it('D-T55 ① 이미지의 파일이 모두 같고 뒤에만 더 있으면 앞선 기록으로 돌려준다', async () => {
    const files = await readMigrationFiles(await image(0, 1));
    const plan = (...entries: number[]) => {
      const p = planMigrations(files, entries.map(record).map(([file, checksum]) => ({ name: file, checksum })));
      return { pending: p.pending.map((f) => f.name), alreadyApplied: p.alreadyApplied.map((a) => a.name), ahead: p.ahead.map((a) => a.name) };
    };
    // 뒤 둘의 이름과 차례
    expect(plan(0, 1, 2, 3)).toMatchObject({ pending: [], ahead: [name(2), name(3)] });
    // 번호는 건너뛸 수 있다(이미지의 마지막보다 크고 차례로 커지면 된다)
    expect(plan(0, 1, 5)).toMatchObject({ pending: [], ahead: [name(5)] });
    expect(plan(0, 1, 5, 9)).toMatchObject({ pending: [], ahead: [name(5), name(9)] });
    // 기록이 파일과 같거나 적으면 지금과 같다
    expect(plan(0, 1)).toEqual({ pending: [], alreadyApplied: [name(0), name(1)], ahead: [] });
    expect(plan(0)).toEqual({ pending: [name(1)], alreadyApplied: [name(0)], ahead: [] });
    expect(plan()).toEqual({ pending: [name(0), name(1)], alreadyApplied: [], ahead: [] });
  });

  it('D-T55 ① 앞선 DB에서는 쓰기·역할 SQL·훅 없이 성공하고 한 줄을 남긴다', async () => {
    const w = await world(await image(0, 1, 2), [0, 1, 2, 3, 4]);
    expect(await w.run()).toEqual({ applied: [], adopted: [], pending: [], ahead: [name(3), name(4)], dryRun: false });
    w.expectUntouched('뒤 둘');
    // 잠금은 평소처럼 잡고 푼다(새 판의 잡이 아직 돌 수 있다)
    const sql = w.client.sqlCalls();
    expect(sql.filter((line) => line.startsWith('SELECT pg_try_advisory_lock'))).toHaveLength(1);
    expect(sql.filter((line) => line.startsWith('SELECT pg_advisory_unlock'))).toHaveLength(1);
    const lines = w.log.filter((line) => line.startsWith('[rollback]'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('2개 앞서');
    expect(lines[0]).toContain('이미지의 3개');
    expect(lines[0]!.match(/\d{4}_t\d+\.sql/g)).toEqual([name(3), name(4)]);

    // 새 판의 잡이 잠금을 쥐고 있으면 앞선 DB라도 성공으로 넘기지 않는다
    const busy = await world(await image(0, 1, 2), [0, 1, 2, 3]);
    busy.state.lockOwner = 'new-image';
    await expect(busy.run({ maxLockRetries: 2 })).rejects.toMatchObject({ code: 'LOCK_BUSY' });
    expect(busy.hook).not.toHaveBeenCalled();

    // 뒤가 많으면 이름은 앞 10개까지 쓰고 나머지는 개수로 적는다
    const behind = Array.from({ length: 12 }, (_, i) => i + 1);
    const many = await world(await image(0), [0, ...behind]);
    expect((await many.run()).ahead).toEqual(behind.map(name));
    const long = many.log.filter((line) => line.startsWith('[rollback]'));
    expect(long).toHaveLength(1);
    expect(long[0]!.match(/\d{4}_t\d+\.sql/g)).toEqual(behind.slice(0, 10).map(name));
    expect(long[0]).toContain('12개 앞서');
    expect(long[0], '나머지 둘').toMatch(/(?<!\d)2개/);

    // 앞서지 않은 실행은 빈 목록을 주고 지금처럼 역할 SQL을 다시 적용한다
    const same = await world(await image(0, 1), [0, 1]);
    expect(await same.run()).toEqual({ applied: [], adopted: [], pending: [], ahead: [], dryRun: false });
    expect(same.client.sqlCalls().some((line) => /\bGRANT\b/.test(line))).toBe(true);
    expect(same.log.some((line) => line.includes('[rollback]'))).toBe(false);
  });

  it('D-T55 ② 고쳐진 파일·끼어든 번호·갈라진 기록·빈 이미지는 앞선 DB로 보지 않는다', async () => {
    const edited = sha256('이미 적용한 뒤 고친 파일');
    // 모두 이미지의 파일보다 기록이 더 많다. 개수만 보고 성공하면 전부 놓친다
    const cases: { what: string; files: number[]; db: (number | string)[]; checksums?: Record<string, string>; floors?: Record<string, string>; code: string }[] = [
      { what: '첫 파일이 고쳐짐', files: [0, 1, 2], db: [0, 1, 2, 3], checksums: { [name(0)]: edited }, code: 'CHECKSUM_DRIFT' },
      { what: '이미지의 마지막 파일이 고쳐짐', files: [0, 1, 2], db: [0, 1, 2, 3], checksums: { [name(2)]: edited }, code: 'CHECKSUM_DRIFT' },
      { what: '고쳐진 파일은 하한보다 먼저 본다', files: [0, 1], db: [0, 1, 2], checksums: { [name(1)]: edited }, floors: { [name(2)]: name(2) }, code: 'CHECKSUM_DRIFT' },
      { what: '가운데에 모르는 기록', files: [0, 1, 3], db: [0, 1, 2, 3, 4], code: 'UNKNOWN_APPLIED' },
      { what: '갈라진 이미지(같은 번호 다른 파일)', files: [0, 1, 2], db: [0, 1, '0002_other.sql', 3], code: 'UNKNOWN_APPLIED' },
      { what: '이미지의 파일이 DB에 빠져 있음', files: [0, 1, 2], db: [0, 2, 3, 4], code: 'OUT_OF_ORDER' },
      { what: '뒤늦게 끼어든 번호', files: [0, 1, 4], db: [0, 1, 4, 3], code: 'OUT_OF_ORDER' },
      { what: '이미지의 마지막과 같은 번호', files: [0, 1, 4], db: [0, 1, 4, '0004_other.sql'], code: 'OUT_OF_ORDER' },
      { what: '뒤 기록의 차례가 거꾸로', files: [0, 1, 4], db: [0, 1, 4, 6, 5], code: 'OUT_OF_ORDER' },
      { what: '뒤 기록 둘의 번호가 같음', files: [0, 1, 4], db: [0, 1, 4, 5, '0005_other.sql'], code: 'OUT_OF_ORDER' },
      { what: '번호가 네 자리가 아닌 이름', files: [0, 1], db: [0, 1, '2_t2.sql'], code: 'UNKNOWN_APPLIED' },
      { what: '손으로 넣은 이름', files: [0, 1], db: [0, 1, '0002-hotfix.sql'], code: 'UNKNOWN_APPLIED' },
      { what: '꼴이 다른 이름이 바른 이름 뒤에', files: [0, 1], db: [0, 1, 2, 'hotfix'], code: 'UNKNOWN_APPLIED' },
      { what: '파일이 빠진 이미지', files: [], db: [0, 1], code: 'OUT_OF_ORDER' },
    ];
    for (const c of cases) {
      const w = await world(await image(...c.files), c.db, c);
      await expect(w.run(), c.what).rejects.toMatchObject({ code: c.code });
      w.expectUntouched(c.what);
      expect(w.log.some((line) => line.includes('[rollback]')), `${c.what}: 되돌리기로 적지 않는다`).toBe(false);
    }
  });

  it('D-T55 ③ 하한보다 앞선 이미지는 막고 하한을 가진 이미지는 보낸다', async () => {
    const db = [0, 1, 2, 3];
    const blocked = async (what: string, files: number[], floors: Record<string, string>, mentions: string[], entries: number[] = db) => {
      const w = await world(await image(...files), entries, { floors });
      const err = await w.run().then(
        (v) => expect.fail(`${what}: 막아야 하는데 ${JSON.stringify(v)}로 끝났다`),
        (e: unknown) => e as MigrationError,
      );
      expect(err.code, what).toBe('ROLLBACK_BLOCKED');
      for (const m of mentions) expect(err.message, what).toContain(m);
      w.expectUntouched(what);
    };
    // 0003이 축소 파일이고, 옛 열을 그만 쓴 출시가 0001을 함께 냈다
    await blocked('하한이 없는 이미지', [0], { [name(3)]: name(1) }, [name(3), name(1)]);
    const allowed = await world(await image(0, 1), db, { floors: { [name(3)]: name(1) } });
    expect((await allowed.run()).ahead).toEqual([name(2), name(3)]);
    allowed.expectUntouched('하한을 가진 이미지');

    // 자기 이름이면 어느 이미지로도 되돌리지 못한다
    await blocked('자기 이름', [0, 1, 2], { [name(3)]: name(3) }, [name(3)]);
    // 마지막 기록만 보면 안 된다
    await blocked('뒤 기록의 첫째에만', [0, 1], { [name(2)]: name(2) }, [name(2)]);
    await blocked('가운데 기록의 하한만 높음', [0, 1], { [name(2)]: name(1), [name(3)]: name(2), [name(4)]: name(0) }, [name(3), name(2)], [0, 1, 2, 3, 4]);
    // 번호가 아니라 이름으로 본다: 갈라진 가지의 0001은 그 출시가 아니다
    await blocked('번호만 같고 이름이 다름', [0, 1], { [name(3)]: '0001_other.sql' }, [name(3), '0001_other.sql']);
  });

  it('D-T55 ④ 하한 표시가 틀리면 DB를 건드리기 전에 멈춘다', async () => {
    const FLOOR = '-- peaket:rollback-floor';
    const base = { [name(0)]: SQL(0), [name(1)]: SQL(1), [name(3)]: SQL(3) };
    const drop = 'DROP TABLE t0;';
    const bad: Record<string, string> = {
      '값이 없음': `${FLOOR}\n${drop}`,
      '폴더에 없는 이름': `${FLOOR} 0001_other.sql\n${drop}`,
      '자기보다 뒤 이름': `${FLOOR} ${name(3)}\n${drop}`,
      '두 줄': `${FLOOR} ${name(0)}\n${FLOOR} ${name(1)}\n${drop}`,
      'SQL 아래의 표시': `${drop}\n${FLOOR} ${name(1)}\n`,
      '트랜잭션 밖 파일의 표시': `-- peaket:no-transaction\n${FLOOR} ${name(1)}\nDROP INDEX CONCURRENTLY t0_idx;`,
    };
    for (const [what, sql] of Object.entries(bad)) {
      const w = await world(await migrations({ ...base, [name(2)]: sql }), [0, 1]);
      await expect(w.run(), what).rejects.toMatchObject({ code: 'ROLLBACK_FLOOR_INVALID' });
      expect(w.client.calls, `${what}: DB를 부르지 않는다`).toEqual([]);
    }

    // 맨 위 주석 묶음 안이면 첫 줄이 아니어도 읽는다. 값은 앞 파일이나 자기 이름이다
    const good: [string, string, string | undefined][] = [
      ['둘째 줄', `-- 옛 표를 지운다\n${FLOOR} ${name(1)}\n${drop}`, name(1)],
      ['빈 줄 뒤', `-- 옛 표를 지운다\n\n${FLOOR} ${name(0)}\n${drop}`, name(0)],
      ['자기 이름', `${FLOOR} ${name(2)}\n${drop}`, name(2)],
      ['표시 없음', drop, undefined],
    ];
    for (const [what, sql, floor] of good) {
      const files = await readMigrationFiles(await migrations({ ...base, [name(2)]: sql }));
      expect(files.map((f) => f.rollbackFloor), what).toEqual([undefined, undefined, floor, undefined]);
    }
  });

  it('D-T55 ① 드라이런도 앞선 DB를 같은 판정으로 보여 준다', async () => {
    const expectReadOnly = (w: Awaited<ReturnType<typeof world>>, what: string) => {
      w.expectUntouched(what);
      expect(w.client.sqlCalls().some((line) => /advisory|timeout|CREATE/i.test(line)), `${what}: 잠금도 표 만들기도 없다`).toBe(false);
    };
    const ok = await world(await image(0, 1), [0, 1, 2]);
    expect(await ok.run({ dryRun: true })).toEqual({ applied: [], adopted: [], pending: [], ahead: [name(2)], dryRun: true });
    const lines = ok.log.filter((line) => line.startsWith('[dry-run] [rollback]'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('1개 앞서');
    expect(lines[0]).toContain(name(2));
    expectReadOnly(ok, '성공 꼴');

    const no = await world(await image(0), [0, 1, 2], { floors: { [name(2)]: name(1) } });
    await expect(no.run({ dryRun: true })).rejects.toMatchObject({ code: 'ROLLBACK_BLOCKED' });
    expectReadOnly(no, '막는 꼴');

    const pending = await world(await image(0, 1), [0]);
    expect(await pending.run({ dryRun: true })).toEqual({ applied: [], adopted: [], pending: [name(1)], ahead: [], dryRun: true });
  });
});
