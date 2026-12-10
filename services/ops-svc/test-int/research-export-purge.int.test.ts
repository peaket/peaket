// F-04-19 research_export_denial 90일 purge 실 PostgreSQL 통합 시험(동결 로컬, LCH-330, FX-T10).
// 정본: docs/features/forensic-replay.md §6.4, docs/data.md research_export_denial, deploy/jobs/research-export-purge.yaml.
// 계획 F-04-19의 0041은 이 합본 트리에서 0042_research_export_purge.sql로 번호가 밀렸다(0040_compliance_notice가 먼저 들어왔다).
// 실제 PostgreSQL 18 컨테이너에 마이그레이션 사슬을 적용하고, 89·90·91일 경계·역할 권한·SECURITY DEFINER 소유자를 본다.
// Docker가 없으면 건너뛰지 않고 실패한다(다른 test-int와 같다).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const PURGE = 'public.research_export_denial_purge()';
let container: PostgresContainer | undefined;
let raw: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  raw = new pg.Client({ connectionString: container.url, application_name: 'ops-svc-research-purge-int' });
  await raw.connect();
});

afterAll(async () => {
  await raw?.end().catch(() => {});
  container?.stop();
});

async function one<T extends pg.QueryResultRow>(sql: string, params: readonly unknown[] = []): Promise<T> {
  const r = await raw.query<T>(sql, params as unknown[]);
  return r.rows[0]!;
}

describe('F-04-19 research_export_denial 90일 purge (PostgreSQL)', () => {
  test('IR0419-03 0040·0042는 ops_app에 거절 메타데이터 DELETE·purge 함수 EXECUTE를 주지 않고 전용 역할에만 준다', async () => {
    const p = await one<Record<string, boolean>>(`
      select has_table_privilege('ops_app', 'research_export_denial', 'SELECT') as app_select,
             has_table_privilege('ops_app', 'research_export_denial', 'INSERT') as app_insert,
             has_table_privilege('ops_app', 'research_export_denial', 'DELETE') as app_delete,
             has_function_privilege('ops_app', $1, 'EXECUTE') as app_execute,
             has_table_privilege('ops_research_purger', 'research_export_denial', 'DELETE') as purger_table_delete,
             has_function_privilege('ops_research_purger', $1, 'EXECUTE') as purger_execute,
             has_table_privilege('ops_research_purge_login', 'research_export_denial', 'DELETE') as login_table_delete,
             pg_has_role('ops_research_purge_login', 'ops_research_purger', 'MEMBER') as login_member
    `, [PURGE]);
    expect(p).toEqual({
      app_select: true,
      app_insert: true,
      app_delete: false,
      app_execute: false,
      purger_table_delete: false,
      purger_execute: true,
      login_table_delete: false,
      login_member: true,
    });
  });

  test('FX-T10 ⑬ 89·90일은 남기고 91일만 지우며, 함수는 거절 메타데이터만 건드린다', async () => {
    const account = randomUUID();
    const sentinel = randomUUID();
    await raw.query(
      `insert into pseudonymization_log (id, event_id, purpose, items, key_version, usage, processed_from, destroy_due_at)
       values ($1, gen_random_uuid(), 'SCIENTIFIC_RESEARCH', '', 'test-v1', '{}'::jsonb, now(), now() + interval '3 years')`,
      [sentinel],
    );

    // 경계를 흔들지 않게 삽입과 함수 호출을 같은 트랜잭션(같은 now())에서 한다. 90일과 같으면 지우지 않는다.
    await raw.query('BEGIN');
    await raw.query(
      `insert into research_export_denial (id, account_id, at, problem_type) values
         (gen_random_uuid(), $1, now() - interval '89 days', 'KEPT_89'),
         (gen_random_uuid(), $1, now() - interval '90 days', 'KEPT_90'),
         (gen_random_uuid(), $1, now() - interval '91 days', 'GONE_91')`,
      [account],
    );
    const before = await one<{ n: string }>('select count(*) as n from research_export_denial');
    await raw.query('SET ROLE ops_research_purger');
    const out = await raw.query<{ deleted: number }>(`SELECT ${PURGE} AS deleted`);
    await raw.query('RESET ROLE');
    const left = await raw.query<{ problem_type: string }>("select problem_type from research_export_denial where problem_type like 'KEPT_%' order by problem_type");
    const gone = await raw.query("select 1 from research_export_denial where problem_type = 'GONE_91'");
    const after = await one<{ n: string }>('select count(*) as n from research_export_denial');
    const pseudo = await one<{ n: string }>('select count(*) as n from pseudonymization_log where id = $1', [sentinel]);
    await raw.query('COMMIT');

    expect(out.rows[0]!.deleted).toBe(1);
    expect(Number(before.n) - Number(after.n)).toBe(1);
    expect(left.rows.map((r) => r.problem_type)).toEqual(['KEPT_89', 'KEPT_90']);
    expect(gone.rowCount).toBe(0);
    // 가명처리 기록은 이 함수가 지우지 않는다
    expect(pseudo.n).toBe('1');
    const def = await one<{ src: string; secdef: boolean }>("select prosrc as src, prosecdef as secdef from pg_proc where oid = $1::regprocedure", [PURGE]);
    expect(def.secdef).toBe(true);
    expect(def.src).toContain('DELETE FROM research_export_denial');
    expect(def.src).not.toContain('pseudonymization_log');
    expect(def.src).not.toContain('audit_chain');
  });

  test('FX-T10 ⑭ ops_app과 purge 역할의 표 직접 DELETE, ops_app의 함수 실행은 모두 거부된다', async () => {
    await expect(async () => {
      await raw.query('BEGIN');
      await raw.query('SET ROLE ops_app');
      await raw.query('DELETE FROM research_export_denial');
    }).rejects.toThrow(/permission denied/);
    await raw.query('ROLLBACK');

    await expect(async () => {
      await raw.query('BEGIN');
      await raw.query('SET ROLE ops_app');
      await raw.query(`SELECT ${PURGE}`);
    }).rejects.toThrow(/permission denied/);
    await raw.query('ROLLBACK');

    await expect(async () => {
      await raw.query('BEGIN');
      await raw.query('SET ROLE ops_research_purger');
      await raw.query('DELETE FROM research_export_denial');
    }).rejects.toThrow(/permission denied/);
    await raw.query('ROLLBACK');

    const who = await one<{ user: string }>('select current_user as user');
    expect(who.user).toBe('postgres');
  });

  test('FX-T10 ⑮ CronJob 로그인 역할은 SET ROLE 후 함수만 실행하고 표는 직접 지우지 못한다', async () => {
    // 앞 시험이 남긴 경계 행(90일과 같던 KEPT_90)은 시간이 흐르면 91일 쪽이 되므로 지우고 센다
    await raw.query("delete from research_export_denial where problem_type like 'KEPT_%'");
    await raw.query("ALTER ROLE ops_research_purge_login PASSWORD 'peaket-purge-test'");
    const login = new pg.Client({ connectionString: container!.urlFor('ops_research_purge_login', 'peaket-purge-test') });
    await login.connect();
    try {
      const who = (await login.query<{ user: string }>('select current_user as user')).rows[0]!;
      expect(who.user).toBe('ops_research_purge_login');
      await login.query('BEGIN');
      await login.query('SET ROLE ops_research_purger');
      const out = await login.query<{ deleted: number }>(`SELECT ${PURGE} AS deleted`);
      expect(out.rows[0]!.deleted).toBe(0);
      await expect(login.query('DELETE FROM research_export_denial')).rejects.toThrow(/permission denied/);
      await login.query('ROLLBACK');
    } finally {
      await login.end();
    }
  });
});
