// F-06-9 GAT-252-cs 통합 시험: 실제 PostgreSQL 18에서 0078 적용·역할 권한·동시 임대·finishJob 트랜잭션·정비 파기를 본다.
// 정본: docs/features/notify.md §4.10.1·§10, docs/data.md notification_cs_case_job, ADR-0109·0389,
//       docs/review/plans/GAT-252-cs.md §6 N-T29 ⑭·⑳-c·⑳-d, F-06-9-queue N-T29 ㉔(docs/review/plans/F-06-9-queue.md).
// Docker가 필요하다. 이 묶음(시험 담당)에서는 작성만 하고 돌리지 않는다.
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureMonthlyPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import {
  DrizzleFanNotifyStore,
  FanNotificationWorker,
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  MailTransportError,
  MemoryRecipientDirectory,
  notifyCsCaseEventKey,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type NotifyCsCaseInput,
  type NotifyCsCaseJob,
  type NotifyCsCaseSink,
  type Recipient,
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

const NOTICE: BookingNoticeView = {
  bookingNo: '2026122400001',
  status: 'CONFIRMED',
  noticeAllowed: true,
  phoneE164: '+821012345678',
  eventId: '0190f3a1-7c2e-7c00-8000-0000000000c9',
  tierIds: ['R'],
  amount: 100_000,
  items: [{ tierId: 'R', count: 1 }],
};

const CATALOG: BookingNoticeCatalog = {
  productionName: '겨울 콘서트',
  venueName: '피켓홀',
  eventStartsAt: '2026-12-24T19:30:00+09:00',
  tierNames: { R: 'R석' },
  seller: {
    legalName: '(주)겨울공연',
    representative: '김대표',
    address: '서울특별시 중구 세종대로 1',
    phone: '02-1234-5678',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
  },
};

const jobOf = (o: { dedupKey?: string; resendOf?: string; at?: Date; accountId?: string } = {}): NotificationJob => {
  const at = o.at ?? NOW;
  const accountId = o.accountId ?? randomUUID();
  return {
    dedupKey: o.dedupKey ?? `BOOKING_CONFIRMED:${randomUUID()}:CONFIRMED:${accountId}:EMAIL`,
    kind: 'BOOKING_CONFIRMED',
    targetId: randomUUID(),
    accountId,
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

type FinishRecord = { job: NotificationJob; delivery: NotificationDeliveryRecord; csCase?: NotifyCsCaseJob };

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

    // RV-01: 정상 경로는 워커 processDue가 실제 finishJob을 타서 원장 1행·작업 삭제·대기열 1행을 남긴다
    const store = new DrizzleFanNotifyStore(notify);
    const accountId = randomUUID();
    const job = jobOf({ at: NOW, accountId });
    await store.enqueue(job, NOW);
    const recipients = new MemoryRecipientDirectory();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test' } satisfies Recipient);
    const mail = new FakeMailTransport();
    mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
    const opened: NotifyCsCaseInput[] = [];
    const sink: NotifyCsCaseSink = { async open(input) { opened.push(input); } };
    const worker = new FanNotificationWorker({
      store,
      mail,
      sms: new FakeSmsTransport(),
      push: new FakePushTransport(),
      recipients,
      clock: fakeClock({ now: NOW.getTime() }),
      optOutKey: Buffer.alloc(32, 1).toString('base64url'),
      noticeReader: {
        async get() {
          return NOTICE;
        },
        async getPhone() {
          return '+821012345678';
        },
      },
      catalog: {
        async getBookingNotice() {
          return CATALOG;
        },
      },
      csCases: sink,
      log: () => undefined,
    });
    expect(await worker.processDue(new Date(NOW.getTime() + 1_000))).toMatchObject({ attempted: 1, dead: 1 });
    const delivery = (await store.findDelivery(job.dedupKey))!;
    expect(delivery).toMatchObject({ status: 'DEAD', kind: 'BOOKING_CONFIRMED', channel: 'EMAIL' });
    expect(await store.findJob(job.dedupKey)).toBeUndefined();
    const eventKey = notifyCsCaseEventKey(delivery.deliveryId!);
    const queueRows = await query(`select event_key, delivery_id, status, attempts from notification_cs_case_job where event_key = $1`, [eventKey]);
    expect(queueRows).toEqual([{ event_key: eventKey, delivery_id: delivery.deliveryId, status: 'PENDING', attempts: 0 }]);

    // 같은 워커의 다음 바퀴가 대기열 행을 집어 ops를 한 번 연다
    expect(await worker.processDue(new Date(NOW.getTime() + 2_000))).toMatchObject({ attempted: 0 });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ deliveryId: delivery.deliveryId, reason: 'DEAD' });
    const doneRows = await query(`select status, attempts from notification_cs_case_job where event_key = $1`, [eventKey]);
    expect(doneRows).toEqual([{ status: 'DONE', attempts: 1 }]);

    // CHECK 실패(201자 event_key)도 워커 processDue 경로로 만든다: 원장·작업 삭제가 함께 롤백되고 작업이 남아 다음 바퀴에 다시 집힌다.
    // 이 시험만 finishJob의 eventKey를 일부러 201자로 바꾸는 프록시를 쓴다(실제 워커가 부르는 경로는 그대로다).
    const tooLong = 'x'.repeat(201);
    const corrupting = new Proxy(store, {
      get(target, prop) {
        if (prop === 'finishJob') {
          return async (record: FinishRecord) => {
            const finish = (target as unknown as { finishJob(r: FinishRecord): Promise<void> }).finishJob;
            return finish.call(target, { ...record, csCase: { ...record.csCase!, eventKey: tooLong } });
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as DrizzleFanNotifyStore;
    const failingAccountId = randomUUID();
    const failingJob = jobOf({ at: NOW, accountId: failingAccountId });
    await corrupting.enqueue(failingJob, NOW);
    const failingRecipients = new MemoryRecipientDirectory();
    failingRecipients.rows.set(failingAccountId, { accountId: failingAccountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test' } satisfies Recipient);
    const failingMail = new FakeMailTransport();
    failingMail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
    const failingWorker = new FanNotificationWorker({
      store: corrupting,
      mail: failingMail,
      sms: new FakeSmsTransport(),
      push: new FakePushTransport(),
      recipients: failingRecipients,
      clock: fakeClock({ now: NOW.getTime() }),
      optOutKey: Buffer.alloc(32, 1).toString('base64url'),
      noticeReader: {
        async get() {
          return NOTICE;
        },
        async getPhone() {
          return '+821012345678';
        },
      },
      catalog: {
        async getBookingNotice() {
          return CATALOG;
        },
      },
      csCases: sink,
      log: () => undefined,
    });
    // finishJob이 던지면 워커는 작업을 RETRYING으로 남긴다(다음 바퀴에 다시 집는다)
    expect(await failingWorker.processDue(new Date(NOW.getTime() + 1_000))).toMatchObject({ attempted: 1, retrying: 1 });
    expect(await store.findJob(failingJob.dedupKey)).toMatchObject({ dedupKey: failingJob.dedupKey, status: 'RETRYING' });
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

  // F-06-9-queue(docs/review/plans/F-06-9-queue.md §2.1·§2.2·§5, notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기')
  test('N-T29 ㉔ 실제 PostgreSQL에서 되돌림은 DEAD일 때만 한 번 바뀌고 두 연결이 동시에 눌러도 한 번이며, 상태 읽기는 한 쪽을 한 질의로 읽는다', async () => {
    const insert = async (deliveryId: string, status: string, o: { attempts?: number; nextAttemptAt?: Date; lastError?: string | null; completedAt?: Date | null } = {}) => {
      await admin.pool.query(
        `insert into notification_cs_case_job
           (event_key, delivery_id, reason, occurred_at, status, attempts, next_attempt_at, lease_until, last_error, created_at, updated_at, completed_at)
         values ($1, $2, 'DEAD', $3, $4, $5, $6, null, $7, $3, $3, $8)`,
        [notifyCsCaseEventKey(deliveryId), deliveryId, new Date(NOW.getTime() - 60 * 60_000), status, o.attempts ?? 0, o.nextAttemptAt ?? NOW, o.lastError ?? null, o.completedAt ?? null],
      );
    };
    type Row = { status: string; attempts: number; next_attempt_at: Date; lease_until: Date | null; last_error: string | null; completed_at: Date | null; updated_at: Date };
    const rowOf = async (deliveryId: string): Promise<Row | undefined> =>
      (await query<Row>(`select status, attempts, next_attempt_at, lease_until, last_error, completed_at, updated_at from notification_cs_case_job where event_key = $1`, [notifyCsCaseEventKey(deliveryId)]))[0];

    // ── 두 연결(core_notify)이 같은 DEAD 행을 동시에 되돌려도 한 번만 바뀐다 ──
    const a = new DrizzleFanNotifyStore(notify);
    const b = new DrizzleFanNotifyStore(notify2);
    const deadId = randomUUID();
    await insert(deadId, 'DEAD', { attempts: 8, lastError: 'http-503', completedAt: new Date(NOW.getTime() - 10 * 60_000) });
    const at = new Date(NOW.getTime() + 5 * 60_000);
    const results = await Promise.all([a.requeueCsCase(deadId, at), b.requeueCsCase(deadId, at)]);
    expect([...results].sort()).toEqual(['ALREADY_PENDING', 'REQUEUED']);
    const revived = await rowOf(deadId);
    expect(revived).toMatchObject({ status: 'PENDING', attempts: 0, lease_until: null, last_error: null, completed_at: null });
    expect(revived!.next_attempt_at).toEqual(at);
    expect(revived!.updated_at).toEqual(at);

    // ── 처리 중이면 바꾸지 않는다, DONE은 ALREADY_DONE, 없으면 NOT_FOUND ──
    const retryingId = randomUUID();
    await insert(retryingId, 'RETRYING', { attempts: 3, nextAttemptAt: new Date(NOW.getTime() + 30 * 60_000), lastError: 'http-503' });
    const retryingBefore = await rowOf(retryingId);
    expect(await a.requeueCsCase(retryingId, at)).toBe('ALREADY_PENDING');
    expect(await rowOf(retryingId)).toEqual(retryingBefore);
    const doneId = randomUUID();
    await insert(doneId, 'DONE', { attempts: 2, completedAt: NOW });
    const doneBefore = await rowOf(doneId);
    expect(await b.requeueCsCase(doneId, at)).toBe('ALREADY_DONE');
    expect(await rowOf(doneId)).toEqual(doneBefore);
    expect(await a.requeueCsCase(randomUUID(), at)).toBe('NOT_FOUND');

    // ── 상태 읽기: 한 쪽(100개) 배송 ID를 notification_cs_case_job에 한 질의로 읽는다 ──
    const counted = await loginFor(admin, pg, 'core_notify_cs_case_count', 'core_notify', 1);
    const texts: string[] = [];
    // 풀이 연결을 만들 때마다 그 연결의 질의 글을 남긴다(pool.query·pool.connect 두 길이 모두 연결의 query를 지난다)
    counted.pool.on('connect', (client) => {
      const original = client.query.bind(client) as (...args: unknown[]) => unknown;
      const recording = (...args: unknown[]): unknown => {
        const first = args[0];
        texts.push(typeof first === 'string' ? first : typeof first === 'object' && first !== null && 'text' in first ? String(first.text) : '');
        return original(...args);
      };
      Object.defineProperty(client, 'query', { value: recording, configurable: true, writable: true });
    });
    try {
      const store = new DrizzleFanNotifyStore(counted);
      const ids = Array.from({ length: 100 }, () => randomUUID());
      const expected = new Map<string, string>();
      const statuses = ['PENDING', 'RETRYING', 'DONE', 'DEAD'] as const;
      // 60개만 행이 있고 40개는 없다(행이 없는 배송은 결과에 담지 않는다)
      for (const [i, id] of ids.slice(0, 60).entries()) {
        const status = statuses[i % statuses.length]!;
        await insert(id, status, status === 'DONE' || status === 'DEAD' ? { completedAt: NOW } : {});
        expected.set(id, status);
      }
      const before = texts.length;
      const states = await store.csCaseQueueStates(ids);
      const ours = texts.slice(before).filter((t) => /notification_cs_case_job/i.test(t));
      expect(ours, ours.join('\n---\n')).toHaveLength(1);
      expect(new Map(states)).toEqual(expected);
    } finally {
      await counted.close();
    }

    // core_app은 여전히 이 표에 닿지 못한다(0078 권한 그대로)
    const appGrant = await query<Record<string, boolean>>(`select
      has_table_privilege('core_app', 'notification_cs_case_job', 'SELECT') as app_select,
      has_table_privilege('core_app', 'notification_cs_case_job', 'UPDATE') as app_update`);
    expect(appGrant[0]).toEqual({ app_select: false, app_update: false });
  });
});
