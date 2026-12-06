// F-06-9 GAT-252-cs 통합 시험: 실제 PostgreSQL 18에서 0078 적용·역할 권한·동시 임대·finishJob 트랜잭션·정비 파기를 본다.
// 정본: docs/features/notify.md §4.10.1·§10, docs/data.md notification_cs_case_job, ADR-0109·0389,
//       docs/review/plans/GAT-252-cs.md §6 N-T29 ⑭·⑳-c·⑳-d.
// Docker가 필요하다. 이 묶음(시험 담당)에서는 작성만 하고 돌리지 않는다.
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureMonthlyPartitions, systemClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import {
  DrizzleFanNotifyStore,
  notifyCsCaseEventKey,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type NotifyCsCaseJob,
} from '../src/modules/notify/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = new Date('2026-12-24T10:00:00+09:00');
const DAY = 24 * 60 * 60 * 1_000;
let pg: PostgresContainer;
let admin: Database;
let notify: Database;
let notify2: Database;
let maintenance: Database;

const jobOf = (o: { dedupKey?: string; resendOf?: string; at?: Date } = {}): NotificationJob => {
  const at = o.at ?? NOW;
  return {
    dedupKey: o.dedupKey ?? `BOOKING_CONFIRMED:${randomUUID()}:CONFIRMED:${randomUUID()}:EMAIL`,
    kind: 'BOOKING_CONFIRMED',
    targetId: randomUUID(),
    accountId: randomUUID(),
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T10:30:00.000Z', venueName: '피켓홀', seatSummary: 'R석 1매', amount: 100_000, bookingNoLast4: '0001' },
    ...(o.resendOf ? { resendOf: o.resendOf, resendNo: 1 } : {}),
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: at,
    leaseUntil: null,
    expiresAt: new Date(at.getTime() + DAY),
    createdAt: at,
  };
};

const deliveryOf = (job: NotificationJob, o: { deliveryId?: string; at?: Date } = {}): NotificationDeliveryRecord => ({
  dedupKey: job.dedupKey,
  deliveryId: o.deliveryId ?? randomUUID(),
  sentAt: o.at ?? NOW,
  kind: job.kind,
  targetId: job.targetId,
  accountId: job.accountId,
  channel: 'EMAIL',
  requestedChannel: 'EMAIL',
  ...(job.resendOf ? { resendOf: job.resendOf } : {}),
  resendNo: job.resendNo ?? 0,
  status: 'DEAD',
  providerMessageId: null,
  createdAt: job.createdAt,
});

const csCaseOf = (deliveryId: string, o: { at?: Date; status?: NotifyCsCaseJob['status']; completedAt?: Date | null; eventKey?: string } = {}): NotifyCsCaseJob => {
  const at = o.at ?? NOW;
  return {
    eventKey: o.eventKey ?? notifyCsCaseEventKey(deliveryId),
    deliveryId,
    reason: 'DEAD',
    provider: null,
    resultCode: null,
    occurredAt: at,
    status: o.status ?? 'PENDING',
    attempts: 0,
    nextAttemptAt: at,
    leaseUntil: null,
    lastError: null,
    createdAt: at,
    updatedAt: at,
    completedAt: o.completedAt ?? null,
  };
};

const query = async <T extends Record<string, unknown> = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> => {
  const r = await admin.pool.query(text, values);
  return r.rows as T[];
};

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-cs-case-int-admin', max: 2 });
  // migrateCore는 마이그레이션만 돈다. notification_delivery는 sent_at 월 파티션이라 시험 날짜(2026-12)의 파티션을 만든다
  await ensureMonthlyPartitions(admin, systemClock, { table: 'notification_delivery', key: 'timestamptz' });
  await admin.db.execute(sql`create table if not exists notification_delivery_p202612 (like notification_delivery including defaults including constraints)`);
  await admin.db.execute(sql`alter table notification_delivery attach partition notification_delivery_p202612 for values from ('2026-12-01T00:00:00+09:00') to ('2027-01-01T00:00:00+09:00')`).catch(() => undefined);
  notify = await loginFor(admin, pg, 'core_notify_cs_case_login', 'core_notify', 2);
  notify2 = await loginFor(admin, pg, 'core_notify_cs_case_login2', 'core_notify', 2);
  maintenance = await loginFor(admin, pg, 'core_maintenance_cs_case_login', 'core_maintenance', 2);
}, 180_000);

afterAll(async () => {
  await Promise.all([notify?.close(), notify2?.close(), maintenance?.close()]);
  await admin?.close();
  pg?.stop();
});

beforeEach(async () => {
  // 한 파일 안의 시험이 서로의 대기열 행을 집지 않게 매번 비운다(시험 전용 컨테이너)
  await admin.pool.query('delete from notification_cs_case_job');
  await admin.pool.query('delete from notification_job');
  await admin.pool.query('delete from notification_delivery');
  await admin.pool.query('delete from notification_dedup');
});

describe('F-06-9 GAT-252-cs CS 건 대기열(실제 PostgreSQL)', () => {
  test('N-T29 ⑭ 두 연결이 동시에 집어도 한 행은 한 워커만 임대하고, 만료 전에는 다시 집히지 않으며 만료 뒤 다른 워커가 집는다', async () => {
    const a = new DrizzleFanNotifyStore(notify);
    const b = new DrizzleFanNotifyStore(notify2);
    const deliveryId = randomUUID();
    const job = jobOf({ at: NOW });
    await a.enqueue(job, NOW);
    await a.finishJob({ job, delivery: deliveryOf(job, { deliveryId }), csCase: csCaseOf(deliveryId, { at: NOW }) });

    const [left, right] = await Promise.all([a.leaseDueCsCases(NOW, 10, 120_000), b.leaseDueCsCases(NOW, 10, 120_000)]);
    expect(left.length + right.length).toBe(1);
    const leased = (left[0] ?? right[0])!;
    expect(leased).toMatchObject({ eventKey: notifyCsCaseEventKey(deliveryId), deliveryId, status: 'PENDING', attempts: 0 });
    expect(leased.leaseUntil).toEqual(new Date(NOW.getTime() + 120_000));

    // 임대가 살아 있는 동안(119초)에는 다른 연결도 집지 않는다
    expect(await a.leaseDueCsCases(new Date(NOW.getTime() + 119_000), 10, 120_000)).toHaveLength(0);

    // 임대가 끝난 뒤(121초)에는 다른 워커가 집는다
    const again = await b.leaseDueCsCases(new Date(NOW.getTime() + 121_000), 10, 120_000);
    expect(again.map((x: NotifyCsCaseJob) => x.eventKey)).toEqual([notifyCsCaseEventKey(deliveryId)]);
    expect(again[0]!.leaseUntil).toEqual(new Date(NOW.getTime() + 121_000 + 120_000));
  });

  test('N-T29 ⑳-c 0078이 실제 PostgreSQL에 적용되고 core_notify·core_maintenance 권한이 정확하며 finishJob은 한 트랜잭션이다(대기열 CHECK 실패면 원장·작업도 롤백)', async () => {
    const columns = await query<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'notification_cs_case_job'
        order by ordinal_position`,
    );
    expect(columns.map((c) => c.column_name)).toEqual([
      'event_key',
      'delivery_id',
      'reason',
      'provider',
      'result_code',
      'occurred_at',
      'status',
      'attempts',
      'next_attempt_at',
      'lease_until',
      'last_error',
      'created_at',
      'updated_at',
      'completed_at',
    ]);
    const byName = new Map(columns.map((c) => [c.column_name, c]));
    for (const col of ['event_key', 'delivery_id', 'reason', 'occurred_at', 'status', 'attempts', 'next_attempt_at', 'created_at', 'updated_at']) {
      expect(byName.get(col)?.is_nullable, `${col}은 not null이어야 한다`).toBe('NO');
    }
    for (const col of ['provider', 'result_code', 'lease_until', 'last_error', 'completed_at']) {
      expect(byName.get(col)?.is_nullable, `${col}은 null을 받아야 한다`).toBe('YES');
    }
    expect(byName.get('status')?.column_default).toMatch(/'PENDING'/);
    expect(byName.get('attempts')?.column_default).toMatch(/0/);

    const pk = await query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'notification_cs_case_job'::regclass and contype = 'p'`);
    expect(pk.map((r) => r.def).join(' ')).toMatch(/PRIMARY KEY \(event_key\)/);

    const checks = await query<{ conname: string; def: string }>(`select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'notification_cs_case_job'::regclass and contype = 'c' order by conname`);
    const checkDefs = new Map(checks.map((c) => [c.conname, c.def]));
    for (const name of [
      'notification_cs_case_job_status_check',
      'notification_cs_case_job_reason_check',
      'notification_cs_case_job_provider_check',
      'notification_cs_case_job_attempts_check',
      'notification_cs_case_job_event_key_check',
      'notification_cs_case_job_error_check',
    ]) {
      expect(checkDefs.has(name), `${name}이 없다`).toBe(true);
    }
    expect(checkDefs.get('notification_cs_case_job_status_check')).toMatch(/PENDING[\s\S]*RETRYING[\s\S]*DONE[\s\S]*DEAD/);
    expect(checkDefs.get('notification_cs_case_job_reason_check')).toMatch(/BOUNCED[\s\S]*COMPLAINED[\s\S]*DEAD[\s\S]*EXPIRED/);
    expect(checkDefs.get('notification_cs_case_job_provider_check')).toMatch(/ses[\s\S]*solapi/);
    expect(checkDefs.get('notification_cs_case_job_attempts_check')).toMatch(/attempts >= 0/);
    expect(checkDefs.get('notification_cs_case_job_event_key_check')).toMatch(/char_length\(event_key\) >= 1[\s\S]*<= 200|char_length\(event_key\) between 1 and 200/);
    expect(checkDefs.get('notification_cs_case_job_error_check')).toMatch(/char_length\(last_error\) <= 64/);

    const indexes = await query<{ indexname: string; indexdef: string }>(`select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'notification_cs_case_job' order by indexname`);
    const indexDefs = new Map(indexes.map((i) => [i.indexname, i.indexdef]));
    expect(indexDefs.get('notification_cs_case_job_due_idx')).toMatch(/WHERE .*status.*PENDING.*RETRYING/i);
    expect(indexDefs.get('notification_cs_case_job_delivery_idx')).toMatch(/\(delivery_id\)/i);

    const grants = await query<Record<string, boolean>>(`select
      has_table_privilege('core_notify', 'notification_cs_case_job', 'SELECT') as notify_select,
      has_table_privilege('core_notify', 'notification_cs_case_job', 'INSERT') as notify_insert,
      has_table_privilege('core_notify', 'notification_cs_case_job', 'UPDATE') as notify_update,
      has_table_privilege('core_notify', 'notification_cs_case_job', 'DELETE') as notify_delete,
      has_table_privilege('core_maintenance', 'notification_cs_case_job', 'SELECT') as maintenance_select,
      has_table_privilege('core_maintenance', 'notification_cs_case_job', 'INSERT') as maintenance_insert,
      has_table_privilege('core_maintenance', 'notification_cs_case_job', 'DELETE') as maintenance_delete,
      has_table_privilege('core_app', 'notification_cs_case_job', 'SELECT') as app_select,
      has_table_privilege('core_app', 'notification_cs_case_job', 'INSERT') as app_insert,
      has_table_privilege('core_app', 'notification_cs_case_job', 'UPDATE') as app_update,
      has_table_privilege('core_app', 'notification_cs_case_job', 'DELETE') as app_delete`);
    expect(grants[0]).toEqual({
      notify_select: true,
      notify_insert: true,
      notify_update: true,
      notify_delete: false,
      maintenance_select: true,
      maintenance_insert: false,
      maintenance_delete: true,
      app_select: false,
      app_insert: false,
      app_update: false,
      app_delete: false,
    });

    // 정상 finishJob: 원장 1행·작업 삭제·대기열 1행
    const store = new DrizzleFanNotifyStore(notify);
    const job = jobOf({ at: NOW });
    await store.enqueue(job, NOW);
    const delivery = deliveryOf(job);
    const csCase = csCaseOf(delivery.deliveryId!, { at: NOW });
    await store.finishJob({ job, delivery, csCase });
    expect(await store.findDelivery(job.dedupKey)).toMatchObject({ deliveryId: delivery.deliveryId, status: 'DEAD' });
    expect(await store.findJob(job.dedupKey)).toBeUndefined();
    const queueRows = await query(`select event_key, delivery_id, status, attempts from notification_cs_case_job where event_key = $1`, [csCase.eventKey]);
    expect(queueRows).toEqual([{ event_key: csCase.eventKey, delivery_id: delivery.deliveryId, status: 'PENDING', attempts: 0 }]);

    // CHECK 실패(201자 event_key): 원장·작업 삭제도 함께 롤백되고 작업이 남아 다음 바퀴에 다시 집힌다
    const failingJob = jobOf({ at: NOW });
    await store.enqueue(failingJob, NOW);
    const failingDelivery = deliveryOf(failingJob);
    const tooLong = 'x'.repeat(201);
    await expect(store.finishJob({ job: failingJob, delivery: failingDelivery, csCase: csCaseOf(failingDelivery.deliveryId!, { at: NOW, eventKey: tooLong }) })).rejects.toThrow();
    expect(await store.findJob(failingJob.dedupKey)).toMatchObject({ dedupKey: failingJob.dedupKey, status: 'PENDING' });
    expect(await store.findDelivery(failingJob.dedupKey)).toBeUndefined();
    const failedQueue = await query<{ n: number }>(`select count(*)::int as n from notification_cs_case_job where event_key = $1`, [tooLong]);
    expect(failedQueue[0]!.n).toBe(0);
  });

  test('N-T29 ⑳-d 정비 일은 DONE·DEAD 30일 지난 행만 지우고 PENDING·RETRYING·최근 행은 남긴다', async () => {
    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('notification-cs-case-purge');
    const oldDone = `notify-undelivered:${randomUUID()}`;
    const oldDead = `notify-undelivered:${randomUUID()}`;
    const oldPending = `notify-undelivered:${randomUUID()}`;
    const oldRetrying = `notify-undelivered:${randomUUID()}`;
    const recentDone = `notify-undelivered:${randomUUID()}`;
    const recentDead = `notify-undelivered:${randomUUID()}`;
    const insert = async (eventKey: string, status: string, completedAt: string | null) => {
      await admin.pool.query(
        `insert into notification_cs_case_job
           (event_key, delivery_id, reason, occurred_at, status, attempts, next_attempt_at, created_at, updated_at, completed_at)
         values ($1, $2, 'DEAD', now(), $3, 0, now(), now(), now(), ${completedAt ?? 'null'})`,
        [eventKey, randomUUID(), status],
      );
    };
    await insert(oldDone, 'DONE', `now() - interval '31 days'`);
    await insert(oldDead, 'DEAD', `now() - interval '31 days'`);
    await insert(oldPending, 'PENDING', null);
    await insert(oldRetrying, 'RETRYING', null);
    await insert(recentDone, 'DONE', `now() - interval '29 days'`);
    await insert(recentDead, 'DEAD', `now() - interval '29 days'`);

    const { tasks } = coreMaintenanceTasks(maintenance, systemClock, { PEAKET_ENV: 'local' });
    const task = tasks.find((t) => t.name === 'notification-cs-case-purge');
    expect(task?.when).toBe('daily');
    await task!.run(new AbortController().signal);

    const remaining = await query<{ event_key: string }>(
      `select event_key from notification_cs_case_job where event_key = any($1::text[]) order by event_key`,
      [[oldDone, oldDead, oldPending, oldRetrying, recentDone, recentDead]],
    );
    expect(remaining.map((r) => r.event_key).sort()).toEqual([oldPending, oldRetrying, recentDone, recentDead].sort());
    const gone = await query<{ n: number }>(`select count(*)::int as n from notification_cs_case_job where event_key = any($1::text[])`, [[oldDone, oldDead]]);
    expect(gone[0]!.n).toBe(0);
  });
});
