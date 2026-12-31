// OPS-210 통계작성 가명정보 처리 기록 실 PostgreSQL 통합 시험.
// 마이그레이션 0052를 적용한 실제 PostgreSQL 18에서 DrizzleStatisticsLogStore의 쓰기·멱등·권한을 본다.
// Docker가 없으면 건너뛰지 않고 실패한다(다른 test-int와 같다).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleStatisticsLogStore, statisticsLogRow } from '../src/modules/statistics-log/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-03T07:00:00.000Z');
let container: PostgresContainer | undefined;
let db: Database | undefined;
let raw: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-statistics-log-it' });
  raw = new pg.Client({ connectionString: container.url, application_name: 'ops-svc-statistics-log-int' });
  await raw.connect();
});

afterAll(async () => {
  await raw?.end().catch(() => {});
  await db?.close().catch(() => {});
  container?.stop();
});

describe('OPS-210 통계작성 가명정보 처리 기록(PostgreSQL)', () => {
  test('OPS-210 ⑥ 같은 eventKey는 pseudonymization_log 한 줄이고 usage·destroy_due_at이 정본대로다', async () => {
    const eventId = randomUUID();
    const runId = randomUUID();
    const eventKey = `close-stat:${eventId}:R2:${runId}`;
    const store = new DrizzleStatisticsLogStore(db!);
    const row = statisticsLogRow({
      eventId,
      stage: 'R2',
      runId,
      processedAtMs: NOW,
      sourceLoadedAtMs: NOW - 60_000,
      keyVersion: 'v9',
    });
    expect(await store.accept(eventKey, row)).toEqual({ duplicate: false });
    expect(await store.accept(eventKey, { ...row, processedFromMs: NOW + 1_000 })).toEqual({ duplicate: true });

    const log = await raw.query<{ purpose: string; items: string; key_version: string; usage: Record<string, unknown>; processed_from: Date; destroy_due_at: Date }>(
      'select purpose, items, key_version, usage, processed_from, destroy_due_at from pseudonymization_log where event_id = $1',
      [eventId],
    );
    expect(log.rowCount).toBe(1);
    expect(log.rows[0]).toMatchObject({
      purpose: 'STATISTICS',
      items: expect.stringContaining('pid'),
      key_version: 'v9',
      usage: { kind: 'CLOSE_STAGE', stage: 'R2', runId, sourceLoadedAtMs: NOW - 60_000 },
    });
    expect(log.rows[0]!.processed_from.toISOString()).toBe(new Date(NOW).toISOString());
    expect(log.rows[0]!.destroy_due_at.toISOString()).toBe(new Date(NOW - 60_000 + 90 * 24 * 60 * 60 * 1_000).toISOString());

    const intake = await raw.query('select count(*)::int as n from pseudonymization_log_intake where event_key = $1', [eventKey]);
    expect(intake.rows[0].n).toBe(1);
  });

  test('OPS-210 ⑥ ops_app은 접수 표에 SELECT·INSERT만 갖고 가명정보 처리 기록을 지우거나 비우지 못한다', async () => {
    const p = await raw.query<Record<string, boolean>>(`
      select has_table_privilege('ops_app', 'pseudonymization_log_intake', 'SELECT') as app_select,
             has_table_privilege('ops_app', 'pseudonymization_log_intake', 'INSERT') as app_insert,
             has_table_privilege('ops_app', 'pseudonymization_log_intake', 'UPDATE') as intake_update,
             has_table_privilege('ops_app', 'pseudonymization_log_intake', 'DELETE') as intake_delete,
             has_table_privilege('ops_app', 'pseudonymization_log_intake', 'TRUNCATE') as intake_truncate,
             has_table_privilege('ops_app', 'pseudonymization_log', 'INSERT') as log_insert,
             has_table_privilege('ops_app', 'pseudonymization_log', 'DELETE') as log_delete,
             has_table_privilege('ops_app', 'pseudonymization_log', 'TRUNCATE') as log_truncate
    `);
    expect(p.rows[0]).toEqual({
      app_select: true,
      app_insert: true,
      intake_update: false,
      intake_delete: false,
      intake_truncate: false,
      log_insert: true,
      log_delete: false,
      log_truncate: false,
    });
  });

  test('ADR-0666 연구 내보내기의 표와 역할은 남지 않고 가명정보 처리 기록은 남는다', async () => {
    const names = await raw.query("select relname from pg_class where relname in ('research_export', 'research_export_denial', 'pseudonymization_log') order by 1");
    expect(names.rows.map((r) => r.relname)).toEqual(['pseudonymization_log']);
    const roles = await raw.query("select count(*)::int as n from pg_roles where rolname like 'ops_research%'");
    expect(roles.rows[0].n).toBe(0);
  });
});
