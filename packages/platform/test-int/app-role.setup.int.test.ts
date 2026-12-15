// 네 서비스 통합 시험을 앱 역할로 돌리는 준비(app-role.setup.ts)가 정말 앱 역할로 여는지 실제 PostgreSQL 18에서 본다(F-09-2, BAS-060 FAG ⑥,
// 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.4·§4). 이 준비가 조용히 슈퍼유저로 남으면 기존 통합 시험(⑦)이 모두 거짓으로 통과한다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { createDatabase, type Database } from '../src/index.js';
import { type AppRoleHook, installAppRole, kindOf } from './app-role-connection.js';
import { PENDING } from './app-role-pending.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SERVICES = ['identity-svc', 'payment-svc', 'purchase-svc', 'ticket-svc'];

let container: PostgresContainer;
let hook: AppRoleHook | undefined;
const databases: Database[] = [];
const clients: pg.Client[] = [];

beforeAll(async () => {
  container = await startPostgres();
  await seed('peaket', (c) => c.query('create role ticket_app nologin; create role ticket_outbox_relay nologin; create role payment_outbox_relay nologin'));
}, 120_000);
afterEach(async () => {
  await Promise.allSettled([...databases.splice(0).map((d) => d.close()), ...clients.splice(0).map((c) => c.end())]);
  hook?.uninstall();
  hook = undefined;
});
afterAll(() => container?.stop());

const urlOf = (database: string) => Object.assign(new URL(container.url), { pathname: `/${database}` }).toString();
async function seed(database: string, fn: (c: pg.Client) => Promise<unknown>, applicationName?: string): Promise<void> {
  const c = new pg.Client({ connectionString: urlOf(database), application_name: applicationName });
  await c.connect();
  try {
    await fn(c);
  } finally {
    await c.end();
  }
}
/** 마이그레이션이 끝난 ticket DB의 꼴: 그 서비스에만 있는 표, Outbox, 끝에 도는 db/roles.sql의 릴레이 권한 */
const MIGRATED = `create table ticket_issue_guard (id int); create table outbox (id int); create table secret (id int);
  insert into ticket_issue_guard values (1);
  grant select, insert on ticket_issue_guard to ticket_app; grant select on outbox to ticket_outbox_relay`;
const empty = (database: string) => seed('peaket', (c) => c.query(`create database ${database}`));
const migrate = (database: string, sql = MIGRATED) => seed(database, (c) => c.query(sql), 'ticket-svc-migrate');
const service = (database: string, applicationName = 'ticket-svc-it') => {
  const db = createDatabase({ url: urlOf(database), applicationName, max: 1 });
  databases.push(db);
  return db;
};
const who = async (db: { query(text: string): Promise<{ rows: unknown[] }> }) => ((await db.query('select current_user::text as role')).rows[0] as { role: string }).role;
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? String(e));

describe('통합 시험의 앱 역할 준비(FIX-app-role-grants-2026-12-14)', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑥ 마이그레이션이 끝난 DB의 서비스 연결은 앱 역할이고, 이름 없는 연결과 admin 연결은 슈퍼유저다', async () => {
    await empty('fag_basic');
    await migrate('fag_basic');
    hook = installAppRole();
    const db = service('fag_basic');
    expect(await who(db.pool)).toBe('ticket_app');
    expect(await codeOf(db.pool.query('select * from ticket_issue_guard'))).toBe('ok');
    expect(await codeOf(db.pool.query('select * from secret'))).toBe('42501');
    expect(await codeOf(db.transaction((tx) => tx.execute('update ticket_issue_guard set id = 2')))).not.toBe('ok');
    expect(await who(service('fag_basic', 'ticket-it-admin').pool)).toBe('postgres');
    await seed('fag_basic', async (c) => expect(await who(c)).toBe('postgres'));
    // 권한 없는 secret 조회 뒤 pg 풀이 그 연결을 버리므로 트랜잭션이 새 연결을 열어 앱 역할 연결은 둘이다
    expect(hook.report()).toEqual({ app: { ticket_app: 2 }, untouched: 0, testOnly: 0 });
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑥ 마이그레이션 전 DB의 서비스 연결은 그대로이고, 마이그레이션이 끝나면 먼저 연 연결도 다음 문장부터 앱 역할이다', async () => {
    await empty('fag_before');
    hook = installAppRole();
    const early = service('fag_before');
    expect(await who(early.pool)).toBe('postgres');
    await migrate('fag_before');
    expect(await who(early.pool)).toBe('ticket_app');
    expect(await who(service('fag_before').pool)).toBe('ticket_app');
    expect(await codeOf(early.pool.query('select * from secret'))).toBe('42501');
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑥ 시험만 보내는 문장(DDL)은 그 문장만 슈퍼유저로 돌고, 성공하든 실패하든 트랜잭션을 되돌리든 다음 문장은 앱 역할이다', async () => {
    await empty('fag_ddl');
    await migrate('fag_ddl');
    hook = installAppRole();
    const db = service('fag_ddl');
    await db.pool.query('-- 장애 주입\ncreate table extra (id int)');
    expect(await who(db.pool)).toBe('ticket_app');
    expect(await codeOf(db.pool.query('create table extra (id int)'))).toBe('42P07');
    expect(await who(db.pool)).toBe('ticket_app');
    const c = await db.pool.connect();
    try {
      await c.query('begin');
      await c.query('drop table extra');
      expect(await who(c)).toBe('ticket_app');
      expect(await codeOf(c.query('drop table no_such'))).toBe('42P01');
      await c.query('rollback');
      expect(await who(c)).toBe('ticket_app');
    } finally {
      c.release();
    }
    // 되돌렸으므로 표가 남아 있고, 앱 역할은 읽지 못한다
    expect(await codeOf(db.pool.query('select * from extra'))).toBe('42501');
    expect(hook.report().testOnly).toBe(4);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑥ 앱 역할로 바꾸지 못하면 슈퍼유저로 남지 않고 연결이 실패한다', async () => {
    await empty('fag_norole');
    await migrate('fag_norole', 'create table payment_confirm_job (id int); create table outbox (id int); grant select on outbox to payment_outbox_relay');
    hook = installAppRole();
    await expect(service('fag_norole').pool.query('select 1')).rejects.toThrow(/payment_app/);
  });

  test('BAS-060 FAG ⑥ PENDING 파일과 다른 서비스의 DB는 그대로 둔다', async () => {
    await empty('fag_other');
    await migrate('fag_other', 'create table event (id int); create table outbox (id int)');
    hook = installAppRole();
    expect(await who(service('fag_other', 'core-svc-it').pool)).toBe('postgres');
    expect(hook.report()).toEqual({ app: {}, untouched: 1, testOnly: 0 });
    hook.uninstall();

    await empty('fag_pending');
    await migrate('fag_pending');
    hook = installAppRole({ pending: true });
    expect(await who(service('fag_pending').pool)).toBe('postgres');
    hook.uninstall();
    hook = installAppRole();
    expect(await who(service('fag_pending').pool)).toBe('ticket_app');
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑥ 네 서비스의 통합 시험 설정이 이 준비를 쓰고, 서비스 소스의 연결 이름은 씨앗으로 보이지 않으며, PENDING에는 있는 파일과 까닭만 있다', async () => {
    const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
    for (const s of SERVICES) {
      const config = (await import(new URL(`../../../services/${s}/vitest.integration.config.mjs`, import.meta.url).href)) as { default: { test: { setupFiles?: string | string[] } } };
      const setup = [config.default.test.setupFiles ?? []].flat().map((f) => f.replaceAll('\\', '/'));
      expect(setup.filter((f) => f.endsWith('packages/platform/test-int/app-role.setup.ts')), s).toHaveLength(1);

      const names = sources(join(ROOT, 'services', s, 'src')).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/applicationName:\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!.replace('${SERVICE}', s)));
      expect(names.length, s).toBeGreaterThan(1);
      expect(names.filter((n) => kindOf(n) === 'seed'), s).toEqual([]);
    }
    for (const [file, reason] of Object.entries(PENDING)) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      expect(reason.length, file).toBeGreaterThan(10);
    }
  });
});
