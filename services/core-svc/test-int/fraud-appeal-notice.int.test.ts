// N-T16 부정 예매 소명 알림 상태의 실제 PostgreSQL 통합 시험(notify §4.5 E13, ADR-0558, docs/data.md fraud_appeal_notice).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, ensureMonthlyPartitions, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { DrizzleFanNotifyStore, DrizzleFraudNoticeStore, FraudAppealNotices } from '../src/modules/notify/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureNotifyLogin, loginFor } from './roles.js';

const DAY = 86_400_000;
const clock = fakeClock({ now: Date.now() });
let pg: PostgresContainer;
let admin: Database;
let notify: Database;
let app: Database;
let maintenance: Database;
let notices: FraudAppealNotices;
let deliveries: DrizzleFanNotifyStore;

const view = (o: Record<string, unknown> = {}) => ({
  accountId: randomUUID(), caseId: randomUUID(), eventId: randomUUID(), party: 'PAYER' as const, version: 2, state: 'OPEN' as const, reasonCategories: ['MACRO_BOT'], dueAtMs: clock.now() + 3 * DAY,
  lockedTicketIds: ['t1'], heldTicketIds: [], excludedTicketIds: [], lockActive: true, lockExpiresAtMs: clock.now() + 14 * DAY, objectionDueAtMs: null, objectionState: 'NONE' as const, actionResult: null, priorityPurchases: [], caseStatus: 'APPEAL_PENDING', ...o,
});
const jobs = async (accountId: string) => (await admin.pool.query('select kind, channel, dedup_key from notification_job where account_id = $1 order by dedup_key', [accountId])).rows as { kind: string; channel: string; dedup_key: string }[];
const row = async (accountId: string) => (await admin.pool.query('select * from fraud_appeal_notice where account_id = $1', [accountId])).rows[0] as Record<string, unknown> | undefined;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-fraud-notice-int', max: 4 });
  await ensureMonthlyPartitions(admin, clock, { table: 'notification_delivery', key: 'timestamptz' });
  notify = createDatabase({ url: await ensureNotifyLogin(admin, pg), applicationName: 'core-notify-fraud-int', max: 6 });
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  maintenance = await loginFor(admin, pg, 'core_maintenance_login', 'core_maintenance', 2);
  deliveries = new DrizzleFanNotifyStore(notify);
  notices = new FraudAppealNotices({ store: new DrizzleFraudNoticeStore(notify), deliveries, events: { find: async () => undefined }, clock });
}, 180_000);
afterAll(async () => {
  await Promise.all([notify?.close(), app?.close(), maintenance?.close()]);
  await admin?.close();
  pg?.stop();
});

describe('N-T16 소명 알림 상태', () => {
  test('N-T16 ① 같은 판과 새 판이 함께 와도 소명 요청은 한 벌만 적히고 알림함은 한 줄이다', async () => {
    const v = view();
    await Promise.all([notices.apply(v), notices.apply(v), notices.apply({ ...v, version: 3 }), notices.apply(v)]);
    expect((await jobs(v.accountId)).map((j) => [j.kind, j.channel])).toEqual([['FRAUD_APPEAL_REQUESTED', 'EMAIL'], ['FRAUD_APPEAL_REQUESTED', 'WEB_PUSH']]);
    expect((await admin.pool.query('select count(*)::int as n from notification_inbox where account_id = $1', [v.accountId])).rows[0]).toEqual({ n: 1 });
    // 늦게 온 작은 판이 상태를 되돌리지 않는다
    expect(Number((await row(v.accountId))!.version)).toBe(3);
  });

  test('N-T16 ② 알림을 적다 실패하면 상태도 남지 않아 같은 판을 다시 보내면 알린다', async () => {
    const v = view();
    await admin.pool.query("alter table notification_inbox add constraint fraud_int_block check (kind <> 'FRAUD_APPEAL_REQUESTED') not valid");
    try {
      await expect(notices.apply(v)).rejects.toThrow();
      expect([await row(v.accountId), await jobs(v.accountId)]).toEqual([undefined, []]);
    } finally {
      await admin.pool.query('alter table notification_inbox drop constraint fraud_int_block');
    }
    expect(await notices.apply(v)).toEqual({ status: 'PENDING', deliveredAt: null });
    expect(await jobs(v.accountId)).toHaveLength(2);
  });

  test('POL-046 ③ 원장의 이메일 결과가 전달됨이면 전달, 반송이면 실패이고, 그 뒤 본인이 열면 전달이다', async () => {
    const v = view();
    await notices.apply(v);
    const key = (await jobs(v.accountId))[0]!.dedup_key;
    const at = new Date(clock.now());
    await admin.pool.query("insert into notification_delivery (dedup_key, delivery_id, sent_at, kind, target_id, account_id, channel, status, provider_status, provider_updated_at, created_at) values ($1, $2, $3, 'FRAUD_APPEAL_REQUESTED', $4, $5, 'EMAIL', 'SENT', 'BOUNCED', $3, $3)", [key, randomUUID(), at, v.caseId, v.accountId]);
    expect((await notices.apply(v)).status).toBe('FAILED');
    await admin.pool.query("update notification_delivery set provider_status = 'DELIVERED' where dedup_key = $1", [key]);
    expect(await notices.apply(v)).toEqual({ status: 'DELIVERED', deliveredAt: at });
    await admin.pool.query("update notification_delivery set provider_status = 'BOUNCED' where dedup_key = $1", [key]);
    expect(await notices.viewed(v.accountId, v.caseId)).toBe(true);
    expect(await notices.viewed(randomUUID(), v.caseId)).toBe(false);
    clock.advance(1_000);
    await notices.viewed(v.accountId, v.caseId);
    expect(await notices.apply(v)).toEqual({ status: 'DELIVERED', deliveredAt: at });
  });

  test('N-T16 ⑥ 문자를 켜면 반송된 소명 요청에 문자 작업이 함께 온 요청에도 하나만 적힌다', async () => {
    const texting = new FraudAppealNotices({ store: new DrizzleFraudNoticeStore(notify), deliveries, events: { find: async () => undefined }, clock, sms: true });
    const v = view();
    await texting.apply(v);
    const key = (await jobs(v.accountId)).find((j) => j.channel === 'EMAIL')!.dedup_key;
    const at = new Date(clock.now());
    await admin.pool.query("insert into notification_delivery (dedup_key, delivery_id, sent_at, kind, target_id, account_id, channel, status, provider_status, provider_updated_at, created_at) values ($1, $2, $3, 'FRAUD_APPEAL_REQUESTED', $4, $5, 'EMAIL', 'SENT', 'BOUNCED', $3, $3)", [key, randomUUID(), at, v.caseId, v.accountId]);
    expect((await Promise.all([texting.apply(v), texting.apply(v)])).map((d) => d.status)).toEqual(['PENDING', 'PENDING']);
    expect((await jobs(v.accountId)).filter((j) => j.channel === 'SMS').map((j) => j.dedup_key)).toEqual([key.replace(/:EMAIL$/, ':SMS')]);
  });

  test('ASVS 8.2.2 팬 경로 역할은 이 표를 읽지 못하고, 정비 역할은 기한이 지난 행만 지운다', async () => {
    await expect(app.pool.query('select * from fraud_appeal_notice')).rejects.toMatchObject({ code: '42501' });
    await expect(notify.pool.query('delete from fraud_appeal_notice')).rejects.toMatchObject({ code: '42501' });
    const keep = view();
    const gone = view();
    await notices.apply(keep);
    await notices.apply(gone);
    // 사건이 끝났다는 판을 받은 행만 지운다. 이의가 들어와 다시 열리면 남긴다(ADR-0585)
    const reopened = view();
    await notices.apply(reopened);
    for (const v of [gone, reopened]) await notices.apply({ ...v, version: 3, caseStatus: 'ACTIONED' });
    await notices.apply({ ...reopened, version: 4, caseStatus: 'OBJECTED' });
    await admin.pool.query("update fraud_appeal_notice set purge_after = now() - interval '1 minute'");
    const task = coreMaintenanceTasks(maintenance, systemClock, {}).tasks.find((t) => t.name === 'fraud-appeal-notice-purge')!;
    await task.run(new AbortController().signal);
    expect([await row(gone.accountId), (await row(keep.accountId)) !== undefined, (await row(reopened.accountId)) !== undefined]).toEqual([undefined, true, true]);
  });
});
