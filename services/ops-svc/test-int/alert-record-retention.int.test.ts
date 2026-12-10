// F011C ② 13개월 보존 지우기의 실제 PostgreSQL 18·역할 시험(F-01-11-close 계획 §3.1·§4).
// 정본: docs/data.md ops_alert_record(received_at 13개월 뒤 정비 시간에 지운다), docs/features/control-tower.md §8.
// 계획 §3.1: ops-svc/db/roles.sql이 ops_maintenance에 SELECT(id, received_at)·DELETE를 주고 ops_app에는 DELETE를 주지 않는다.
//   지우기는 starts_at이 아니라 received_at 기준이고 FIRING도 기간이 지나면 지운다.
// Docker가 필요하다. 잠금 lane-obs-F-01-11-close 안에서 돌린다.
import 'reflect-metadata';
import { createDatabase, fakeClock, maintenanceMetrics, PlatformMetrics, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { alertRecordOverdueSeconds, alertRecordRetentionTask } from '../src/modules/alerts/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 24 * 60 * 60 * 1000;
const RETENTION_MS = 403 * DAY;
/** 2026-12-10 04:30 KST(정비 시간 04:00~06:00 안) */
const NOW = Date.parse('2026-12-09T19:30:00.000Z');

let pgc: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-alert-retention-it', max: 4 });
  admin = new pg.Client({ connectionString: pgc.url });
  await admin.connect();
}, 240_000);

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  pgc?.stop();
});

beforeEach(async () => {
  await admin.query('delete from ops_alert_record');
});

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

async function insert(r: { alertId: string; status?: 'FIRING' | 'RESOLVED'; startsAtMs: number; receivedAtMs: number; title?: string }): Promise<void> {
  await admin.query(
    `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at)
     values (gen_random_uuid(), $1, $2, 'SEV2', 'flow', $3, $4::timestamptz, $5::timestamptz)`,
    [r.alertId, r.status ?? 'FIRING', r.title ?? `${r.alertId} 경보`, new Date(r.startsAtMs), new Date(r.receivedAtMs)],
  );
}
const remaining = async () => (await admin.query<{ alert_id: string }>('select alert_id from ops_alert_record order by alert_id')).rows.map((r) => r.alert_id);

describe('F011C ② ops_alert_record 13개월 지우기(PostgreSQL)', () => {
  test('F011C ②-1 ops_maintenance는 지울 수 있고 ops_app은 DELETE가 거부되며, 정비 역할은 id·received_at만 읽는다', async () => {
    const grants = (
      await admin.query<{ m_del: boolean; a_del: boolean; m_id: boolean; m_recv: boolean; m_title: boolean }>(
        `select has_table_privilege('ops_maintenance', 'ops_alert_record', 'DELETE') as m_del,
                has_table_privilege('ops_app', 'ops_alert_record', 'DELETE') as a_del,
                has_column_privilege('ops_maintenance', 'ops_alert_record', 'id', 'SELECT') as m_id,
                has_column_privilege('ops_maintenance', 'ops_alert_record', 'received_at', 'SELECT') as m_recv,
                has_column_privilege('ops_maintenance', 'ops_alert_record', 'title', 'SELECT') as m_title`,
      )
    ).rows[0]!;
    expect(grants).toEqual({ m_del: true, a_del: false, m_id: true, m_recv: true, m_title: false });

    // SET ROLE로 실제 역할이 지우는지 본다. 롤백해 시험 데이터를 남기지 않는다.
    await insert({ alertId: 'role-marker', startsAtMs: NOW - 10 * DAY, receivedAtMs: NOW - RETENTION_MS - DAY });
    await admin.query('begin');
    await admin.query('set local role ops_maintenance');
    expect((await admin.query('delete from ops_alert_record where alert_id = $1', ['role-marker'])).rowCount).toBe(1);
    await admin.query('rollback');
    expect(await remaining()).toEqual(['role-marker']);

    await admin.query('begin');
    await admin.query('set local role ops_app');
    await expect(admin.query('delete from ops_alert_record where alert_id = $1', ['role-marker'])).rejects.toMatchObject({ code: '42501' });
    await admin.query('rollback');
  });

  test('F011C ②-2 received_at이 지금−403일−1ms인 행과 FIRING인 오래된 행만 지우고, 경계·새 received_at·오래된 starts_at은 남긴다', async () => {
    await insert({ alertId: 'delete-old', status: 'FIRING', startsAtMs: NOW, receivedAtMs: NOW - RETENTION_MS - 1 });
    await insert({ alertId: 'delete-firing', status: 'FIRING', startsAtMs: NOW - 500 * DAY, receivedAtMs: NOW - RETENTION_MS - DAY });
    await insert({ alertId: 'keep-boundary', startsAtMs: NOW - 10 * DAY, receivedAtMs: NOW - RETENTION_MS });
    await insert({ alertId: 'keep-boundary-plus', startsAtMs: NOW - 10 * DAY, receivedAtMs: NOW - RETENTION_MS + 1 });
    await insert({ alertId: 'keep-received-new', status: 'FIRING', startsAtMs: NOW - 500 * DAY, receivedAtMs: NOW - 1 });

    const registry = new PlatformMetrics('ops-svc').registry;
    const metrics = maintenanceMetrics(registry, 'ops-svc');
    const task = alertRecordRetentionTask(db, fakeClock({ now: NOW }), metrics);
    const report = await task.run();

    expect(report).toMatchObject({ deleted: 2, stopped: 'done' });
    expect(await remaining()).toEqual(['keep-boundary', 'keep-boundary-plus', 'keep-received-new']);
    const text = await registry.metrics();
    expect(text).toContain('maintenance_retention_incomplete{service="ops-svc",table="ops_alert_record"} 0');
    expect(text).toContain('maintenance_retention_overdue_seconds{service="ops-svc",table="ops_alert_record"} 0');
  });

  test('F011C ②-3 지연초는 남은 가장 오래된 received_at이 기한을 넘긴 시간이고, 지운 뒤에는 0이다', async () => {
    await insert({ alertId: 'overdue-day', startsAtMs: NOW - 10 * DAY, receivedAtMs: NOW - RETENTION_MS - DAY });
    const clock = fakeClock({ now: NOW });
    expect(await alertRecordOverdueSeconds(db, clock)).toBe(86_400);

    await alertRecordRetentionTask(db, clock, maintenanceMetrics(new PlatformMetrics('ops-svc').registry, 'ops-svc')).run();
    expect(await remaining()).toEqual([]);
    expect(await alertRecordOverdueSeconds(db, clock)).toBe(0);
  });
});
