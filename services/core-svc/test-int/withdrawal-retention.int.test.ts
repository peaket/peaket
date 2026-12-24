// V-T32 ⑫ 굿즈 수령인·소명 본문의 분리 보관과 파기, 탈퇴 때 알림 정보 파기(FR-044, ADR-0555, docs/data.md §6). 실제 PostgreSQL 18, 서비스 역할로 돈다.
// 지우면 안 되는 행을 남기는지를 먼저 본다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDatabase, type Database, fakeClock, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, erasureFunctionRow, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { purgeFraudAppealNotices, WithdrawalRetention, withdrawalRetentionTasks } from '../src/withdrawal-retention.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
const NOW = Math.floor((Date.now() + 9 * 3_600_000) / DAY) * DAY - 4.5 * 3_600_000;
const clock = fakeClock({ now: NOW });
/** 지금부터 달력으로 years년 앞, days일 뒤 */
const at = (years: number, days = 0) => {
  const d = new Date(NOW + days * DAY);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
};

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let maintenance: Database;
let store: WithdrawalRetention;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'withdrawal-retention-admin', max: 4 });
  await admin.pool.query(readFileSync(new URL('../db/roles.sql', import.meta.url), 'utf8'));
  app = await loginFor(admin, pg, 'core_app_retention', 'core_app', 4);
  maintenance = await loginFor(admin, pg, 'core_maintenance_retention', 'core_maintenance', 2);
  store = new WithdrawalRetention(app, clock);
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), maintenance?.close(), admin?.close()]);
  pg?.stop();
});
beforeEach(async () => {
  await admin.pool.query('truncate merch_order, appeal, fraud_appeal_notice, push_subscription, notification_subscription, notification_inbox, retention.withdrawn_account cascade');
  await admin.pool.query("delete from outbox where topic = 'audit.data-erased'");
});

async function merch(o: { account?: string; orderedAt?: Date; order?: Record<string, unknown>; item?: Record<string, unknown> } = {}): Promise<string> {
  const id = randomUUID();
  const orderedAt = o.orderedAt ?? at(5);
  await seedRow(admin, 'merch_order', { id, account_id: o.account ?? randomUUID(), status: 'PAID', fulfillment: 'DELIVERY', recipient_name: '홍길동', recipient_phone: '+821000000000', delivery_address: '서울시 어딘가 1', ordered_at: orderedAt, ...o.order });
  await seedRow(admin, 'merch_order_item', { order_id: id, status: 'DELIVERED', fulfillment: 'DELIVERY', shipped_at: orderedAt, delivered_at: orderedAt, statement_id: randomUUID(), ...o.item });
  return id;
}
async function appeal(o: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await seedRow(admin, 'appeal', { id, kind: 'RECLAIM', body: '사정이 있었습니다', status: 'DECIDED', decided_at: at(3), ...o });
  return id;
}
const ids = async (text: string): Promise<string[]> => (await admin.pool.query<{ id: string }>(text)).rows.map((r) => r.id).sort();
const named = () => ids('select id::text as id from merch_order where recipient_name is not null and recipient_phone is not null and delivery_address is not null');
const bodies = () => ids("select id::text as id from appeal where body <> ''");
const recorded = async (target: string): Promise<string[]> =>
  (await admin.pool.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by id")).rows
    .map((r) => JSON.parse(r.payload.toString()) as { target: string; refs: string[] })
    .filter((r) => r.target === target)
    .flatMap((r) => r.refs)
    .sort();
const run = async (name: string) => withdrawalRetentionTasks(app, clock).find((t) => t.name === name)!.run();

describe('V-T32 ⑫ 굿즈 수령인 5년', () => {
  test('V-T32 ⑫ 환불·반품·분쟁·정산이 끝나지 않았거나 보전 표시가 있으면 기한이 지나도 남긴다', async () => {
    const keep: string[] = [];
    for (const status of ['READY', 'LOCKED', 'RETURN_REQUESTED', 'RETURN_RECEIVED', 'DISPUTED']) keep.push(await merch({ item: { status } }));
    keep.push(await merch({ item: { statement_id: null } }));
    keep.push(await merch({ order: { status: 'AWAITING_DEPOSIT' } }));
    const refunding = await merch();
    await seedRow(admin, 'merch_refund', { order_id: refunding, status: 'CANCEL_PENDING', item_ids: [randomUUID()], updated_at: at(5) });
    const held = await merch();
    await seedRow(admin, 'retention.record_hold', { merch_order_id: held, reason: 'DISPUTE' });
    keep.push(refunding, held);
    expect(await run('merch-recipient-retention')).toMatchObject({ deleted: 0 });
    expect(await named()).toEqual([...keep].sort());
  });

  test('V-T32 ⑫-2 5년이 되는 날 지우고 하루 전에는 남긴다. 배송과 환급이 늦으면 그때부터 센다', async () => {
    const due = await merch();
    const tomorrow = await merch({ orderedAt: at(5, 1) });
    const lateDelivery = await merch({ item: { delivered_at: at(5, 1) } });
    const lateRefund = await merch();
    await seedRow(admin, 'merch_refund', { order_id: lateRefund, status: 'CANCELLED', item_ids: [randomUUID()], updated_at: at(5, 1) });
    expect(await run('merch-recipient-retention')).toMatchObject({ deleted: 1 });
    expect(await named()).toEqual([tomorrow, lateDelivery, lateRefund].sort());
    expect(await recorded('merch-recipient')).toEqual([due]);
    expect(await run('merch-recipient-retention')).toMatchObject({ deleted: 0 });
    expect(await recorded('merch-recipient')).toEqual([due]);
  });

  test('V-T32 ⑫-3 한 번에 정한 수까지만 지운다', async () => {
    for (let i = 0; i < 3; i++) await merch();
    expect(await store.purgeRecipients(2)).toBe(2);
    expect(await store.purgeRecipients(2)).toBe(1);
    expect(await store.purgeRecipients(2)).toBe(0);
  });
});

describe('V-T32 ⑬ 소명 본문 처리 뒤 3년', () => {
  test('V-T32 ⑬ 결정 전이거나, 같은 대상의 소명이 진행 중이거나, 보전 표시가 있으면 남긴다', async () => {
    const waiting = await appeal({ status: 'SUBMITTED', decided_at: null });
    const account = randomUUID();
    const first = await appeal({ account_id: account, target_id: 'case-1' });
    const second = await appeal({ account_id: account, target_id: 'case-1', status: 'SUBMITTED', decided_at: null });
    const held = await appeal();
    await seedRow(admin, 'retention.record_hold', { appeal_id: held, reason: 'INVESTIGATION' });
    const tomorrow = await appeal({ decided_at: at(3, 1) });
    const due = await appeal();
    expect(await run('appeal-body-retention')).toMatchObject({ deleted: 1 });
    expect(await bodies()).toEqual([waiting, first, second, held, tomorrow].sort());
    expect(await recorded('appeal-body')).toEqual([due]);
    // 소명 행과 결과는 남는다
    expect((await admin.pool.query("select status from appeal where id = $1", [due])).rows).toEqual([{ status: 'DECIDED' }]);
    expect(await run('appeal-body-retention')).toMatchObject({ deleted: 0 });
  });
});

describe('V-T32 ⑭ 탈퇴', () => {
  test('V-T32 ⑭ 푸시 구독과 알림 신청, 알림함은 바로 지우고, 늦게 생긴 것은 정비가 다시 지운다', async () => {
    const gone = randomUUID();
    const other = randomUUID();
    const subscribe = async (account: string) => {
      await seedRow(admin, 'push_subscription', { account_id: account });
      await seedRow(admin, 'notification_subscription', { account_id: account });
      await seedRow(admin, 'notification_inbox', { account_id: account });
    };
    await subscribe(gone);
    await subscribe(other);
    const left = async () => ({ push: await ids('select account_id::text as id from push_subscription'), alerts: await ids('select account_id::text as id from notification_subscription'), inbox: await ids('select account_id::text as id from notification_inbox') });
    await store.handle(gone);
    await store.handle(gone);
    expect(await left()).toEqual({ push: [other], alerts: [other], inbox: [other] });
    expect(new Set(await recorded('push-subscription'))).toEqual(new Set([gone]));

    await subscribe(gone);
    expect(await run('withdrawal-separate')).toMatchObject({ late: 1 });
    expect(await left()).toEqual({ push: [other], alerts: [other], inbox: [other] });
  });

  test('V-T32 ⑭-2 끝난 주문의 수령인과 끝난 소명의 본문만 옮긴다. 판매자가 배송지를 볼 수 있는 동안은 그대로 둔다', async () => {
    const gone = randomUUID();
    const done = await merch({ account: gone, orderedAt: at(1) });
    const shipping = await merch({ account: gone, orderedAt: at(0, -100), item: { status: 'SHIPPED', delivered_at: null } });
    const recent = await merch({ account: gone, orderedAt: at(0, -30) });
    const returning = await merch({ account: gone, orderedAt: at(1), item: { status: 'RETURN_REQUESTED' } });
    const others = await merch({ orderedAt: at(1) });
    const decided = await appeal({ account_id: gone, decided_at: at(1) });
    const waiting = await appeal({ account_id: gone, status: 'SUBMITTED', decided_at: null });
    await store.handle(gone);
    expect(await run('withdrawal-separate')).toMatchObject({ recipients: 1, appeals: 1, forgotten: 0 });
    expect(await named()).toEqual([shipping, recent, returning, others].sort());
    expect(await bodies()).toEqual([waiting]);
    const kept = await admin.pool.query('select order_id::text as id, recipient_name, recipient_phone, delivery_address, delete_at from retention.merch_order_recipient');
    expect(kept.rows).toEqual([{ id: done, recipient_name: '홍길동', recipient_phone: '+821000000000', delivery_address: '서울시 어딘가 1', delete_at: at(-4) }]);
    expect((await admin.pool.query('select appeal_id::text as id, body, delete_at from retention.appeal_body')).rows).toEqual([{ id: decided, body: '사정이 있었습니다', delete_at: at(-2) }]);
    await expect(app.pool.query('select delivery_address from retention.merch_order_recipient')).rejects.toThrow(/permission denied/);
    await expect(app.pool.query('select body from retention.appeal_body')).rejects.toThrow(/permission denied/);
  });

  test('V-T32 ⑭-3 옮긴 기록도 기한이 되면 지운다', async () => {
    const gone = randomUUID();
    await merch({ account: gone });
    await appeal({ account_id: gone });
    await store.handle(gone);
    await run('withdrawal-separate');
    expect(await run('merch-recipient-retention')).toMatchObject({ deleted: 1 });
    expect(await run('appeal-body-retention')).toMatchObject({ deleted: 1 });
    expect((await admin.pool.query('select 1 from retention.merch_order_recipient union all select 1 from retention.appeal_body')).rowCount).toBe(0);
  });
});

describe('V-T32 ⑯ 알림함 1년', () => {
  const item = async (createdAt: Date, values: Record<string, unknown> = {}) => {
    const id = uuidv7(fakeClock({ now: createdAt.getTime() }));
    await seedRow(admin, 'notification_inbox', { id, created_at: createdAt, ...values });
    return id;
  };
  const left = () => ids('select id::text as id from notification_inbox');

  test('V-T32 ⑯ 1년이 되는 날 지우고 하루 전에는 남긴다. 읽지 않았어도 같고, 다시 돌리면 0건이다', async () => {
    const due = await item(at(1));
    const unread = await item(at(2), { read_at: null });
    const tomorrow = await item(at(1, 1));
    const recent = await item(at(0, -1));
    expect(await run('notification-inbox-retention')).toMatchObject({ deleted: 2 });
    expect(await left()).toEqual([tomorrow, recent].sort());
    expect(await recorded('notification-inbox-expired')).toEqual([due, unread].sort());
    expect(await run('notification-inbox-retention')).toMatchObject({ deleted: 0 });
    expect(await recorded('notification-inbox-expired')).toHaveLength(2);
  });

  test('V-T32 ⑯-2 한 번에 정한 수까지만 지운다', async () => {
    for (let i = 0; i < 3; i++) await item(at(1, -i));
    expect(await store.purgeInbox(2)).toBe(2);
    expect(await store.purgeInbox(2)).toBe(1);
    expect(await store.purgeInbox(2)).toBe(0);
  });

  test('V-T32 ⑯-3 알림함을 지워도 소명 안내의 전달 기록과 소명은 남는다', async () => {
    const gone = randomUUID();
    const caseId = randomUUID();
    const viewedAt = at(0, -1);
    await seedRow(admin, 'fraud_appeal_notice', { account_id: gone, case_id: caseId, first_viewed_at: viewedAt, purge_after: at(-1) });
    await seedRow(admin, 'notification_delivery', { account_id: gone, sent_at: new Date(NOW), target_id: caseId });
    const waiting = await appeal({ account_id: gone, kind: 'FRAUD_CASE', target_id: caseId, status: 'SUBMITTED', decided_at: null });
    await item(at(1), { account_id: gone, target_ref: caseId });
    await store.handle(gone);
    await run('withdrawal-separate');
    expect(await left()).toEqual([]);
    expect((await admin.pool.query('select first_viewed_at from fraud_appeal_notice where account_id = $1', [gone])).rows).toEqual([{ first_viewed_at: viewedAt }]);
    expect((await admin.pool.query('select 1 from notification_delivery where account_id = $1', [gone])).rowCount).toBe(1);
    expect(await bodies()).toEqual([waiting]);
  });
});

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ core 정비 역할은 정해 둔 파기 기록만 Outbox에 적고, 다른 사건과 꼴이 틀린 기록은 거절된다', async () => {
  const c = await maintenance.pool.connect();
  try {
    const at = { clock, service: 'core-svc', target: 'content-report', ref: anyRef() };
    expect(await erasureFunctionAttempts(c, at)).toEqual(EXPECTED_ERASURE_ATTEMPTS);
    const { good, rolledBack, committed } = await erasureFunctionRow(c, admin.pool, at);
    expect(rolledBack).toEqual([]);
    expect(committed).toEqual([{ topic: 'audit.data-erased', key: 'core-svc:content-report', record: good }]);
    const pair = `${anyRef()}:${anyRef()}`;
    expect((await erasureFunctionAttempts(c, { ...at, target: 'fraud-appeal-notice', ref: pair }))['맞는 기록']).toBe('ok');
    expect((await erasureFunctionAttempts(c, { ...at, target: 'notification-delivery', ref: 'notification_delivery_p202601' }))['맞는 기록']).toBe('ok');
    // 앱 역할은 함수를 부르지 못한다(정비 역할에만 연다)
    await expect(app.pool.query('select public.peaket_erasure_record(null, null, null)')).rejects.toThrow(/permission denied/);
  } finally {
    c.release();
  }
});

test('V-T32 ⑮ 부정 예매 소명 알림 상태는 지울 때가 지나면 지우되, 결정을 기다리는 소명이 있으면 남긴다', async () => {
  const notice = async (purgeAfter: Date) => {
    const row = { account_id: randomUUID(), case_id: randomUUID() };
    await seedRow(admin, 'fraud_appeal_notice', { ...row, purge_after: purgeAfter });
    return row;
  };
  const due = await notice(new Date(NOW - 1));
  const today = await notice(new Date(NOW));
  const open = await notice(new Date(NOW - DAY));
  await appeal({ account_id: open.account_id, kind: 'FRAUD_CASE', target_id: open.case_id, status: 'SUBMITTED', decided_at: null });
  expect(await purgeFraudAppealNotices(maintenance, clock, 100)).toBe(1);
  expect(await ids('select case_id::text as id from fraud_appeal_notice')).toEqual([today.case_id, open.case_id].sort());
  expect(await recorded('fraud-appeal-notice')).toEqual([`${due.account_id}:${due.case_id}`]);
  expect(await purgeFraudAppealNotices(maintenance, clock, 100)).toBe(0);
});
