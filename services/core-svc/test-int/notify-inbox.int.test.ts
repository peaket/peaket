// F-06-10 N-T33: 0062 알림함 표·권한과 Drizzle 저장소를 실제 PostgreSQL에서 본다.
// core_notify는 넣기만, core_app은 읽기·읽음 표시만 하는지(정본 docs/data.md §2 ⑥, ADR-0390)를 확인한다.
import { createDatabase, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleNotificationInboxStore, encodeNotificationInboxCursor, type NotificationInboxRecord } from '../src/modules/notify/index.js';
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
    expect(grants[0]).toEqual({ app_select: true, app_update: true, app_insert: false, app_delete: false, notify_insert: true });
  });

  test('N-T33 ① core_notify만 넣고 core_app은 읽기·읽음 표시만 하며, 논리 키는 하나다', async () => {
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
});
