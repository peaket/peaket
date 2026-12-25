// F-06-10 N-T33: 0062 알림함 표·권한과 Drizzle 저장소를 실제 PostgreSQL에서 본다.
// core_notify는 넣기만, core_app은 읽기·읽음 표시만 하는지(정본 docs/data.md §2 ⑥, ADR-0390)를 확인한다.
import { createDatabase, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleFanNotifyStore, DrizzleNotificationInboxStore, DrizzleNotificationIntakeWriter, encodeNotificationInboxCursor, notificationInboxRecordForJob, type NotificationInboxCategory, type NotificationInboxRecord } from '../src/modules/notify/index.js';
import { fanNotifyProviders, NOTIFICATION_INTAKE_WRITER } from '../src/modules/notify/notify.module.js';
import type { NotificationJob } from '../src/modules/notify/domain/fan-notify-records.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
let pg: PostgresContainer;
let admin: Database;
let app: Database;
let notify: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-notify-inbox-int-admin', max: 2 });
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  notify = await loginFor(admin, pg, 'core_notify_login', 'core_notify', 2);
}, 180_000);
afterAll(async () => {
  await Promise.all([app?.close(), notify?.close()]);
  await admin?.close();
  pg?.stop();
});

const rows = async (sql: string, params: unknown[] = []) => (await admin.pool.query(sql, params)).rows as Record<string, unknown>[];
const record = (o: Partial<NotificationInboxRecord> & { accountId: string }): NotificationInboxRecord => ({
  id: randomUUID(),
  logicalKey: `BOOKING_CONFIRMED:${randomUUID()}:CONFIRMED:${o.accountId}`,
  kind: 'BOOKING_CONFIRMED',
  category: 'BOOKING',
  targetRef: null,
  vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T10:00:00.000Z', seatSummary: 'A구역 2매' },
  templateVersion: 'v1',
  createdAt: new Date(NOW),
  readAt: null,
  ...o,
});
const job = (o: Partial<NotificationJob> & { accountId: string; dedupKey: string }): NotificationJob => ({
  kind: 'BOOKING_CONFIRMED',
  targetId: randomUUID(),
  channel: 'EMAIL',
  vars: { productionName: '겨울 콘서트' },
  status: 'PENDING',
  attempts: 0,
  nextAttemptAt: new Date(NOW),
  leaseUntil: null,
  expiresAt: new Date(NOW + 24 * 60 * 60 * 1_000),
  createdAt: new Date(NOW),
  ...o,
});

describe('0062 알림함(실제 PostgreSQL)', () => {
  test('N-T33 ⑦ 표·유일 논리 키·목록/안 읽음 인덱스·역할 권한을 만든다', async () => {
    const columns = await rows("select column_name from information_schema.columns where table_name = 'notification_inbox' order by ordinal_position");
    expect(columns.map((r) => r.column_name)).toEqual(['id', 'account_id', 'logical_key', 'kind', 'category', 'target_ref', 'vars', 'template_version', 'created_at', 'read_at']);
    const indexes = await rows("select indexname from pg_indexes where tablename = 'notification_inbox' order by indexname");
    expect(indexes.map((r) => r.indexname)).toEqual([
      'notification_inbox_account_created_idx',
      'notification_inbox_account_logical_key_uq',
      'notification_inbox_account_unread_idx',
      'notification_inbox_pkey',
    ]);
    const grants = await rows(`select
      has_table_privilege('core_app', 'notification_inbox', 'SELECT') as app_select,
      has_table_privilege('core_app', 'notification_inbox', 'UPDATE') as app_update,
      has_table_privilege('core_app', 'notification_inbox', 'INSERT') as app_insert,
      has_table_privilege('core_app', 'notification_inbox', 'DELETE') as app_delete,
      has_table_privilege('core_notify', 'notification_inbox', 'INSERT') as notify_insert`);
    expect(grants[0]).toEqual({ app_select: true, app_update: true, app_insert: false, app_delete: true, notify_insert: true });
  });

  test('N-T33 ① core_notify만 넣고 core_app은 읽기·읽음 표시와 파기(0104)만 하며, 논리 키는 하나다', async () => {
    const account = randomUUID();
    const other = randomUUID();
    const notifyStore = new DrizzleNotificationInboxStore(notify);
    const appStore = new DrizzleNotificationInboxStore(app);
    const first = record({ accountId: account, createdAt: new Date(NOW), targetRef: 'order-1', templateVersion: 'v3' });
    const second = record({ accountId: account, createdAt: new Date(NOW + 1_000), category: 'PAYMENT' });
    const third = record({ accountId: account, createdAt: new Date(NOW + 2_000), category: 'SECURITY', readAt: new Date(NOW + 3_000) });
    const stranger = record({ accountId: other, createdAt: new Date(NOW + 9_000) });

    for (const r of [first, second, third, stranger]) expect(await notifyStore.insert(r)).toEqual({ created: true });
    expect(await notifyStore.insert({ ...first, id: randomUUID(), createdAt: new Date(NOW + 5_000) })).toEqual({ created: false });
    expect((await rows('select count(*)::int as n from notification_inbox where account_id = $1', [account]))[0]).toEqual({ n: 3 });

    // 팬 경로에는 INSERT 권한이 없다
    await expect(appStore.insert(record({ accountId: account }))).rejects.toMatchObject({ cause: { code: '42501' } });

    expect(await appStore.countUnread(account)).toBe(2);
    expect(await appStore.countUnread(other)).toBe(1);

    const page1 = await appStore.list(account, { categories: [], unreadOnly: false, cursor: null, limit: 2 });
    expect(page1.map((r) => r.id)).toEqual([third.id, second.id]);
    const page2 = await appStore.list(account, {
      categories: [],
      unreadOnly: false,
      cursor: { createdAt: page1[1]!.createdAt, id: page1[1]!.id },
      limit: 2,
    });
    expect(page2.map((r) => r.id)).toEqual([first.id]);
    expect(encodeNotificationInboxCursor(page1[1]!)).toEqual(expect.any(String));

    expect((await appStore.list(account, { categories: ['PAYMENT'], unreadOnly: false, cursor: null, limit: 20 })).map((r) => r.id)).toEqual([second.id]);
    expect((await appStore.list(account, { categories: [], unreadOnly: true, cursor: null, limit: 20 })).map((r) => r.id)).toEqual([second.id, first.id]);

    // 남의 항목은 읽음으로 바꾸지 않고, 내 항목은 첫 읽은 시각을 지킨다
    expect(await appStore.markRead(other, first.id, new Date(NOW + 10_000))).toBe(false);
    expect(await appStore.markRead(account, first.id, new Date(NOW + 10_000))).toBe(true);
    expect(await appStore.markRead(account, first.id, new Date(NOW + 20_000))).toBe(true);
    const read = await appStore.list(account, { categories: [], unreadOnly: false, cursor: null, limit: 20 });
    expect(read.find((r) => r.id === first.id)).toMatchObject({ readAt: new Date(NOW + 10_000), templateVersion: 'v3', targetRef: 'order-1' });
    expect(await appStore.countUnread(account)).toBe(1);
  });

  test('N-T33 ④ core_app은 알림함에 쓸 수 없고, intake writer는 core_notify에서 작업·인박스를 함께 쓴다', async () => {
    const account = randomUUID();
    const order = randomUUID();
    const base = `BOOKING_CONFIRMED:${order}:CONFIRMED:${account}`;
    const email = job({ accountId: account, targetId: order, dedupKey: `${base}:EMAIL`, vars: { productionName: '겨울 콘서트', orderId: order, amount: 110_000 } });
    const emailInbox = notificationInboxRecordForJob(email, randomUUID())!;
    const appWriter = new DrizzleNotificationIntakeWriter(app);
    const notifyWriter = new DrizzleNotificationIntakeWriter(notify);

    // core_app은 중복 키·작업을 넣은 뒤 알림함에서 막힌다. 트랜잭션이라 앞의 두 행도 남지 않는다
    await expect(appWriter.enqueueWithInbox(email, emailInbox, new Date(NOW))).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await rows('select count(*)::int as n from notification_dedup where dedup_key = $1', [email.dedupKey])).toEqual([{ n: 0 }]);
    expect(await rows('select count(*)::int as n from notification_job where dedup_key = $1', [email.dedupKey])).toEqual([{ n: 0 }]);
    expect(await rows('select count(*)::int as n from notification_inbox where logical_key = $1', [emailInbox.logicalKey])).toEqual([{ n: 0 }]);

    // core_notify는 대표 작업과 알림함 한 행을 함께 쓴다
    await expect(notifyWriter.enqueueWithInbox(email, emailInbox, new Date(NOW))).resolves.toEqual({ created: true });
    const stored = await rows('select kind, category, target_ref, vars, template_version from notification_inbox where logical_key = $1', [emailInbox.logicalKey]);
    expect(stored[0]).toMatchObject({ kind: 'BOOKING_CONFIRMED', category: 'BOOKING', target_ref: order, template_version: 'v1' });
    expect(stored[0]!.vars).toMatchObject({ productionName: '겨울 콘서트', orderId: order, amount: 110_000 });

    // 같은 논리 키의 웹 푸시 작업은 따로 들어가지만 알림함 행은 늘지 않는다
    const push = job({
      accountId: account,
      targetId: order,
      channel: 'WEB_PUSH',
      dedupKey: `${base}:WEB_PUSH:${'k'.repeat(43)}`,
      vars: email.vars,
    });
    await expect(notifyWriter.enqueueWithInbox(push, notificationInboxRecordForJob(push, randomUUID())!, new Date(NOW))).resolves.toEqual({ created: true });
    expect(await rows('select count(*)::int as n from notification_job where account_id = $1', [account])).toEqual([{ n: 2 }]);
    expect(await rows('select count(*)::int as n from notification_inbox where logical_key = $1', [emailInbox.logicalKey])).toEqual([{ n: 1 }]);

    // 같은 작업을 다시 보내면 중복 키에서 걸러 아무것도 늘지 않는다
    await expect(notifyWriter.enqueueWithInbox(email, emailInbox, new Date(NOW))).resolves.toEqual({ created: false });
    expect(await rows('select count(*)::int as n from notification_job where account_id = $1', [account])).toEqual([{ n: 2 }]);
    expect(await rows('select count(*)::int as n from notification_inbox where logical_key = $1', [emailInbox.logicalKey])).toEqual([{ n: 1 }]);
  });

  test('N-T33 ④ 조립된 intake writer는 core_notify 연결로 작업·알림함을 함께 쓴다', async () => {
    const { providers } = fanNotifyProviders({ storage: 'database', appDatabase: app, senderDatabase: notify, env: { PEAKET_ENV: 'ci' } });
    const found = providers.find((p) => (p as { provide?: symbol }).provide === NOTIFICATION_INTAKE_WRITER) as { useValue?: DrizzleNotificationIntakeWriter } | undefined;
    expect(found?.useValue).toBeInstanceOf(DrizzleNotificationIntakeWriter);
    const writer = found!.useValue!;
    const account = randomUUID();
    const order = randomUUID();
    const jobRecord = job({ accountId: account, targetId: order, dedupKey: `BOOKING_CONFIRMED:${order}:CONFIRMED:${account}:EMAIL` });
    const inbox = notificationInboxRecordForJob(jobRecord, randomUUID())!;

    await expect(writer.enqueueWithInbox(jobRecord, inbox, new Date(NOW))).resolves.toEqual({ created: true });
    expect(await rows('select count(*)::int as n from notification_job where dedup_key = $1', [jobRecord.dedupKey])).toEqual([{ n: 1 }]);
    expect(await rows('select count(*)::int as n from notification_inbox where logical_key = $1', [inbox.logicalKey])).toEqual([{ n: 1 }]);
  });

  test('N-T33 ⑤ 알림함 쓰기가 실패하면 같은 트랜잭션의 작업·중복 키도 남지 않는다', async () => {
    const account = randomUUID();
    const order = randomUUID();
    const failed = job({ accountId: account, targetId: order, kind: 'REFUNDED', dedupKey: `REFUNDED:${order}:${account}:EMAIL`, vars: { refundAmount: 110_000 } });
    const inbox = notificationInboxRecordForJob(failed, randomUUID())!;
    const broken = { ...inbox, category: 'NOT_A_CATEGORY' as NotificationInboxCategory };

    await expect(new DrizzleNotificationIntakeWriter(notify).enqueueWithInbox(failed, broken, new Date(NOW))).rejects.toBeDefined();
    expect(await rows('select count(*)::int as n from notification_dedup where dedup_key = $1', [failed.dedupKey])).toEqual([{ n: 0 }]);
    expect(await rows('select count(*)::int as n from notification_job where dedup_key = $1', [failed.dedupKey])).toEqual([{ n: 0 }]);
    expect(await rows('select count(*)::int as n from notification_inbox where logical_key = $1', [inbox.logicalKey])).toEqual([{ n: 0 }]);
  });

  test('N-T33 ⑨ Drizzle 모두 읽음은 본인 안 읽은 행만 바꾸고 두 번 불러도 첫 읽은 시각을 지킨다', async () => {
    const account = randomUUID();
    const other = randomUUID();
    const appStore = new DrizzleNotificationInboxStore(app);
    const notifyStore = new DrizzleNotificationInboxStore(notify);
    const first = record({ accountId: account, createdAt: new Date(NOW) });
    const second = record({ accountId: account, createdAt: new Date(NOW + 1_000) });
    const oldRead = record({ accountId: account, createdAt: new Date(NOW + 2_000), readAt: new Date(NOW - 5_000) });
    const theirs = record({ accountId: other, createdAt: new Date(NOW + 3_000) });
    for (const r of [first, second, oldRead, theirs]) expect(await notifyStore.insert(r)).toEqual({ created: true });

    expect(await appStore.countUnread(account)).toBe(2);
    expect(await appStore.markAllRead(account, new Date(NOW + 10_000))).toBe(2);
    expect(await appStore.countUnread(account)).toBe(0);
    expect(await appStore.markAllRead(account, new Date(NOW + 20_000))).toBe(0);
    expect(await appStore.countUnread(other)).toBe(1);

    const mine = await appStore.list(account, { categories: [], unreadOnly: false, cursor: null, limit: 20 });
    expect(mine.find((r) => r.id === first.id)?.readAt).toEqual(new Date(NOW + 10_000));
    expect(mine.find((r) => r.id === second.id)?.readAt).toEqual(new Date(NOW + 10_000));
    expect(mine.find((r) => r.id === oldRead.id)?.readAt).toEqual(new Date(NOW - 5_000));
    expect((await appStore.list(other, { categories: [], unreadOnly: false, cursor: null, limit: 20 }))[0]?.readAt).toBeNull();
  });

  test('N-T33 ⑭ 계정을 합치면 흡수 계정의 알림함이 대표 계정으로 옮겨지고, 같은 알림은 하나만 남으며 하나라도 읽었으면 읽음이다', async () => {
    const [primary, absorbed, other] = [randomUUID(), randomUUID(), randomUUID()];
    const store = new DrizzleNotificationInboxStore(app);
    const read = new Date(NOW + 1_000);
    const add = async (accountId: string, target: string, readAt: Date | null = null) => {
      const r = record({ accountId, logicalKey: `BOOKING_CONFIRMED:${target}:${accountId}`, readAt });
      await admin.pool.query(
        'insert into notification_inbox (id, account_id, logical_key, kind, category, vars, template_version, created_at, read_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [r.id, r.accountId, r.logicalKey, r.kind, r.category, r.vars, r.templateVersion, r.createdAt, r.readAt],
      );
      return r.id;
    };
    const moved = await add(absorbed, 'only-absorbed');
    const kept = await add(primary, 'both');
    await add(absorbed, 'both', read);
    const keptRead = await add(primary, 'both-read', read);
    await add(absorbed, 'both-read');
    const theirs = await add(other, 'only-absorbed');
    const merge = () => new DrizzleFanNotifyStore(app).mergeInbox(primary, absorbed);
    expect(await merge()).toEqual({ moved: 1, deduped: 2 });
    const left = await rows('select id, account_id, logical_key, read_at from notification_inbox where account_id = any($1)', [[primary, absorbed, other]]);
    expect(Object.fromEntries(left.map((r) => [r.id, [r.account_id, r.logical_key, r.read_at]]))).toEqual({
      [moved]: [primary, `BOOKING_CONFIRMED:only-absorbed:${primary}`, null],
      [kept]: [primary, `BOOKING_CONFIRMED:both:${primary}`, read],
      [keptRead]: [primary, `BOOKING_CONFIRMED:both-read:${primary}`, read],
      [theirs]: [other, `BOOKING_CONFIRMED:only-absorbed:${other}`, null],
    });
    // 같은 병합 사건을 다시 받아도 그대로다
    expect(await merge()).toEqual({ moved: 0, deduped: 0 });
    expect(await store.find(primary, `BOOKING_CONFIRMED:only-absorbed:${primary}`)).toBeTruthy();
  });
});
