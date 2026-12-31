// V-T32 ⑫ 굿즈 수령인·소명 본문의 분리 보관과 파기, 탈퇴 때 알림 정보 파기(FR-044, ADR-0555, docs/data.md §6). 실제 PostgreSQL 18, 서비스 역할로 돈다.
// 지우면 안 되는 행을 남기는지를 먼저 본다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDatabase, type Database, fakeClock, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, erasureFunctionRow, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { DrizzleReviewStore } from '../src/modules/review/adapters/db/drizzle-review-store.js';
import { DrizzleInquiryRetentionStore } from '../src/modules/support/index.js';
import { purgeImageTakedowns, purgeImageViews } from '../src/production-image-record-retention.js';
import { DrizzleRecordHolds } from '../src/retention-holds.js';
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
  await admin.pool.query('truncate merch_order, inquiry, appeal, fraud_appeal_notice, push_subscription, notification_subscription, notification_inbox, retention.withdrawn_account cascade');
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
    const held = await appeal({ result_note: '남길 사유' });
    await seedRow(admin, 'retention.record_hold', { appeal_id: held, reason: 'INVESTIGATION' });
    const tomorrow = await appeal({ decided_at: at(3, 1) });
    const due = await appeal({ result: 'KEPT', result_note: '같은 카드로 여러 계정이 예매했습니다' });
    expect(await run('appeal-body-retention')).toMatchObject({ deleted: 1 });
    expect(await bodies()).toEqual([waiting, first, second, held, tomorrow].sort());
    expect(await recorded('appeal-body')).toEqual([due]);
    // 소명 행과 결과는 남고, 팬에게 보이던 사유는 소명 글과 함께 지운다(ADR-0625 결정 3)
    const kept = async (id: string) => (await admin.pool.query('select status, result, result_note from appeal where id = $1', [id])).rows;
    expect(await kept(due)).toEqual([{ status: 'DECIDED', result: 'KEPT', result_note: null }]);
    expect(await kept(held)).toMatchObject([{ result_note: '남길 사유' }]);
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
    const decided = await appeal({ account_id: gone, decided_at: at(1), result_note: '예매 기록과 맞지 않습니다' });
    const waiting = await appeal({ account_id: gone, status: 'SUBMITTED', decided_at: null });
    await store.handle(gone);
    expect(await run('withdrawal-separate')).toMatchObject({ recipients: 1, appeals: 1, forgotten: 0 });
    expect(await named()).toEqual([shipping, recent, returning, others].sort());
    expect(await bodies()).toEqual([waiting]);
    const kept = await admin.pool.query('select order_id::text as id, recipient_name, recipient_phone, delivery_address, delete_at from retention.merch_order_recipient');
    expect(kept.rows).toEqual([{ id: done, recipient_name: '홍길동', recipient_phone: '+821000000000', delivery_address: '서울시 어딘가 1', delete_at: at(-4) }]);
    expect((await admin.pool.query('select appeal_id::text as id, body, delete_at from retention.appeal_body')).rows).toEqual([{ id: decided, body: '사정이 있었습니다', delete_at: at(-2) }]);
    expect((await admin.pool.query('select result_note from appeal where id = $1', [decided])).rows).toEqual([{ result_note: null }]);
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

describe('V-T32 ⑱ 탈퇴 회원 문의의 분리 보관', () => {
  let n = 0;
  async function inquiry(account: string, o: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID();
    n += 1;
    const open = o.status !== undefined && o.status !== 'CLOSED';
    await seedRow(admin, 'inquiry', { id, account_id: account, number: `Q-2612-${String(n).padStart(4, '0')}`, category: 'OTHER', title: '홍길동 환불 문의', status: 'CLOSED', ...(open ? {} : { closed_at: at(1), purge_at: at(-4) }), ...o });
    await seedRow(admin, 'inquiry_message', { inquiry_id: id, author_kind: 'FAN', kind: 'MESSAGE', body: '제 번호는 01012345678입니다', created_at: at(1) });
    await seedRow(admin, 'inquiry_message', { inquiry_id: id, author_kind: 'AGENT', kind: 'ANSWER', body: '답변입니다', created_at: at(1, 1) });
    return id;
  }
  const texts = async () => (await admin.pool.query<{ id: string; title: string; messages: { body: string }[]; delete_at: Date }>('select inquiry_id::text as id, title, messages, delete_at from retention.inquiry_text')).rows;

  test('V-T32 ⑱ 닫힌 문의의 제목과 팬이 쓴 글만 옮기고 답변은 둔다. 열린 문의는 닫힌 뒤 옮긴다', async () => {
    const gone = randomUUID();
    const closed = await inquiry(gone);
    const answering = await inquiry(gone, { status: 'ANSWERED' });
    const others = await inquiry(randomUUID());
    await store.handle(gone);
    expect(await run('withdrawal-separate')).toMatchObject({ inquiries: 1, forgotten: 0 });
    expect(await texts()).toEqual([{ id: closed, title: '홍길동 환불 문의', messages: [{ id: expect.any(String), body: '제 번호는 01012345678입니다' }], delete_at: at(-4) }]);
    const readable = async (id: string) => (await admin.pool.query('select title from inquiry where id = $1 union all select body from inquiry_message where inquiry_id = $1 order by 1', [id])).rows.map((r) => String(Object.values(r)[0])).sort();
    expect(await readable(closed)).toEqual(['답변입니다', '분리 보관한 문의', '분리 보관한 문의 내용입니다'].sort());
    for (const id of [answering, others]) expect((await readable(id)).join()).toContain('01012345678');

    await admin.pool.query("update inquiry set status = 'CLOSED', closed_at = $2, purge_at = $3 where id = $1", [answering, new Date(NOW), at(-5)]);
    expect(await run('withdrawal-separate')).toMatchObject({ inquiries: 1 });
    expect((await texts()).map((r) => r.id).sort()).toEqual([closed, answering].sort());
    expect(await run('withdrawal-separate')).toMatchObject({ inquiries: 0 });
  });

  test('V-T32 ⑱-2 옮긴 글도 문의의 기한에 함께 지우고, 분쟁·수사 표시가 있으면 남긴다. 정비 역할의 기록이 남는다', async () => {
    const gone = randomUUID();
    const due = await inquiry(gone, { closed_at: at(6), purge_at: at(1) });
    const held = await inquiry(gone, { closed_at: at(6), purge_at: at(1), retention_hold: 'INVESTIGATION', retention_hold_at: at(1) });
    const early = await inquiry(gone, { closed_at: at(1), purge_at: at(0, 1) });
    await store.handle(gone);
    await run('withdrawal-separate');
    expect(await new DrizzleInquiryRetentionStore(maintenance).purgeExpired(NOW, 100)).toEqual([due]);
    expect((await texts()).map((r) => r.id).sort()).toEqual([held, early].sort());
    expect(await recorded('inquiry')).toEqual([due]);
    expect((await recorded('inquiry-text-separate')).sort()).toEqual([due, held, early].sort());
  });

  test('[ASVS v5.0.0-8.2.1] V-T32 ⑱-3 앱 역할은 옮긴 글을 읽지 못하고, 문의 기록을 다른 글로 고치지 못한다. 보존 읽기 역할만 읽는다', async () => {
    const gone = randomUUID();
    const id = await inquiry(gone);
    await expect(app.pool.query("update inquiry_message set body = '분리 보관한 문의 내용입니다' where inquiry_id = $1", [id])).rejects.toThrow(/고치지 못한다|permission denied/);
    await store.handle(gone);
    await run('withdrawal-separate');
    await expect(app.pool.query('select title from retention.inquiry_text')).rejects.toThrow(/permission denied/);
    await expect(app.pool.query("update inquiry_message set body = '지어낸 문의 본문입니다' where inquiry_id = $1", [id])).rejects.toThrow(/고치지 못한다/);
    const c = await admin.pool.connect();
    try {
      await c.query('begin; set local role core_retention_reader');
      expect((await c.query('select title from retention.inquiry_text')).rows).toEqual([{ title: '홍길동 환불 문의' }]);
    } finally {
      await c.query('rollback');
      c.release();
    }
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

describe('V-T32 ㉕ 공연 그림의 조치·열람 기록 3년(D25-28)', () => {
  const takedowns = () => ids('select id::text as id from production_image_takedown');
  const views = () => ids('select id::text as id from production_image_view');
  async function seed(table: string, o: Record<string, unknown>): Promise<string> {
    const id = randomUUID();
    await seedRow(admin, table, { id, ...o });
    return id;
  }
  const takedown = (o: Record<string, unknown>) => seed('production_image_takedown', { taken_down_at: at(4), restored_at: null, restored_by: null, restore_reason: null, image_removed_at: null, ...o });
  const restored = (when: Date) => ({ restored_at: when, restored_by: randomUUID(), restore_reason: '문제 없음' });
  beforeEach(async () => void (await admin.pool.query('truncate production_image_takedown, production_image_view')));

  test('V-T32 ㉕ 아직 내려가 있는 그림의 기록은 몇 년이 지나도 남기고, 되돌리거나 그림이 지워진 지 3년 하루 전이어도 남긴다', async () => {
    const keep = [await takedown({}), await takedown(restored(at(3, 1))), await takedown({ image_removed_at: at(3, 1) })];
    const seen = await seed('production_image_view', { viewed_at: at(3, 1) });
    expect([await purgeImageTakedowns(maintenance, NOW, 100), await purgeImageViews(maintenance, NOW, 100)]).toEqual([0, 0]);
    expect([await takedowns(), await views()]).toEqual([keep.sort(), [seen]]);
    expect(await recorded('production-image-takedown')).toEqual([]);
  });

  test('V-T32 ㉕ 끝난 지, 연 지 3년이 된 당일부터 정비 역할이 묶음으로 지우고 기록하며, 까닭과 관리 계정은 읽지 못한다', async () => {
    const old = [await takedown(restored(at(3))), await takedown({ image_removed_at: at(3) }), await takedown({ taken_down_at: at(3), ...restored(at(3)) })];
    const down = await takedown({});
    const seen = [await seed('production_image_view', { viewed_at: at(3) }), await seed('production_image_view', { viewed_at: at(4) })];
    expect([await purgeImageTakedowns(maintenance, NOW, 2), await purgeImageTakedowns(maintenance, NOW, 2), await purgeImageTakedowns(maintenance, NOW, 2)]).toEqual([2, 1, 0]);
    await coreMaintenanceTasks(maintenance, clock, { PEAKET_ENV: 'local' }).tasks.find((t) => t.name === 'production-image-record-retention')!.run();
    expect([await takedowns(), await views()]).toEqual([[down], []]);
    expect([await recorded('production-image-takedown'), await recorded('production-image-view')]).toEqual([old.sort(), seen.sort()]);
    for (const text of ['select reason from production_image_takedown', 'select taken_down_by from production_image_takedown', 'select viewed_by from production_image_view']) await expect(maintenance.pool.query(text), text).rejects.toThrow(/permission denied/);
    for (const text of ['delete from production_image_takedown', 'delete from production_image_view']) await expect(app.pool.query(text), text).rejects.toThrow(/permission denied/);
  });
});

describe('V-T32 ㉒ 가린 조치 기록 3년', () => {
  const actions = () => ids('select id::text as id from takedown_action');
  const purge = (limit = 1_000) => new DrizzleReviewStore(maintenance).purgeTakedowns(NOW, limit);
  async function takedown(o: Record<string, unknown> = {}, r?: Record<string, unknown>): Promise<string> {
    const id = randomUUID();
    const reviewId = randomUUID();
    if (r) await seedRow(admin, 'review', { id: reviewId, rating: 5, content_fingerprint: 'f', author_display: '홍**', status: 'HIDDEN', ...r });
    await seedRow(admin, 'takedown_action', { id, review_id: reviewId, hidden_at: at(4), restored_at: at(3), ...o });
    return id;
  }
  beforeEach(async () => void (await admin.pool.query('truncate takedown_action, review cascade')));

  test('V-T32 ㉒ 아직 가리고 있는 조치는 몇 년이 지나도 남기고, 되살린 지 3년 하루 전이어도 남긴다', async () => {
    const keep: string[] = [];
    for (const reason of ['NOTICE', 'SAME_CONTENT', 'SAME_AUTHOR', 'POLICY']) keep.push(await takedown({ reason, restored_at: null }, {}));
    keep.push(await takedown({ restored_at: at(3, 1) }));
    keep.push(await takedown({ hidden_at: at(3, 1), restored_at: null }));
    expect(await purge()).toBe(0);
    expect(await actions()).toEqual(keep.sort());
    expect(await recorded('takedown-action')).toEqual([]);
  });

  test('V-T32 ㉒ 되살린 지 3년, 또는 후기가 지워진 지 3년이 된 당일부터 정비 역할이 지우고 기록하며, 다시 돌려도 같다', async () => {
    const deleted = (deletedAt: Date) => ({ status: 'DELETED', body: '', rating: null, content_fingerprint: null, author_display: '', deleted_at: deletedAt });
    const old = [await takedown(), await takedown({ restored_at: null }, deleted(at(3))), await takedown({ hidden_at: at(3), restored_at: null })];
    const young = await takedown({ restored_at: null }, deleted(at(3, 1)));
    expect(await purge(2)).toBe(2);
    expect(await purge(2)).toBe(1);
    expect(await purge(2)).toBe(0);
    expect(await actions()).toEqual([young]);
    expect(await recorded('takedown-action')).toEqual(old.sort());
    // 정비 역할은 본문 지문을 읽지 못하고, 앱 역할은 지우지 못한다
    await expect(maintenance.pool.query('select content_fingerprint from takedown_action')).rejects.toThrow(/permission denied/);
    await expect(app.pool.query('delete from takedown_action')).rejects.toThrow(/permission denied/);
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

test('V-T32 ⑮ 부정 예매 소명 알림 상태는 지울 때가 지나면 지우되, 사건이 끝나지 않았거나 결정을 기다리는 소명이 있으면 남긴다', async () => {
  const notice = async (purgeAfter: Date, ended = true) => {
    const row = { account_id: randomUUID(), case_id: randomUUID() };
    await seedRow(admin, 'fraud_appeal_notice', { ...row, purge_after: purgeAfter, case_ended: ended });
    return row;
  };
  const due = await notice(new Date(NOW - 1));
  const today = await notice(new Date(NOW));
  const open = await notice(new Date(NOW - DAY));
  // 조사 중인 사건은 몇 해가 지나도, 그 사이 탈퇴해도 남긴다(ADR-0585)
  const investigating = await notice(at(3), false);
  await store.handle(investigating.account_id);
  await appeal({ account_id: open.account_id, kind: 'FRAUD_CASE', target_id: open.case_id, status: 'SUBMITTED', decided_at: null });
  expect(await purgeFraudAppealNotices(maintenance, clock, 100)).toBe(1);
  expect(await ids('select case_id::text as id from fraud_appeal_notice')).toEqual([today.case_id, open.case_id, investigating.case_id].sort());
  expect(await recorded('fraud-appeal-notice')).toEqual([`${due.account_id}:${due.case_id}`]);
  expect(await purgeFraudAppealNotices(maintenance, clock, 100)).toBe(0);
});

describe('V-T32 ⑫ 관제가 거는 보전 표시(ADR-0586)', () => {
  const holds = () => new DrizzleRecordHolds(app, clock);

  test('V-T32 ⑫-보전 ① 앱 역할로 굿즈 주문과 소명에 걸면 기한이 지나도 남고, 풀면 다음 정비에 지워진다', async () => {
    const order = await merch({ order: { order_number: 'G-20211225-1' } });
    const body = await appeal();
    expect(await holds().find('MERCH_ORDER', 'G-20211225-1')).toEqual({ state: 'PRESENT', targetId: order, hold: null });
    expect(await holds().set('MERCH_ORDER', order, 'DISPUTE')).toMatchObject({ state: 'PRESENT', hold: 'DISPUTE' });
    expect(await holds().set('MERCH_ORDER', order, 'INVESTIGATION')).toMatchObject({ hold: 'INVESTIGATION' });
    expect(await holds().set('APPEAL', body, 'INVESTIGATION')).toMatchObject({ state: 'PRESENT', hold: 'INVESTIGATION' });
    for (const name of ['merch-recipient-retention', 'appeal-body-retention']) await run(name);
    expect([await named(), await bodies()]).toEqual([[order], [body]]);
    await holds().set('MERCH_ORDER', order, null);
    await holds().set('APPEAL', body, null);
    for (const name of ['merch-recipient-retention', 'appeal-body-retention']) await run(name);
    expect([await named(), await bodies()]).toEqual([[], []]);
    // 지운 뒤에는 걸 수 없다
    expect(await holds().set('MERCH_ORDER', order, 'DISPUTE')).toEqual({ state: 'ERASED', targetId: order, hold: null });
    expect((await holds().set('APPEAL', body, 'DISPUTE')).state).toBe('ERASED');
    expect((await holds().find('APPEAL', 'G-20211225-1')).state).toBe('NOT_FOUND');
    expect((await admin.pool.query('select 1 from retention.record_hold')).rows).toHaveLength(0);
  });

  test('V-T32 ⑫-보전 ② 탈퇴해 옮겨 둔 수령인과 소명 본문에도 걸리고, 정비가 지우지 않는다', async () => {
    const order = await merch({ order: { recipient_name: null, recipient_phone: null, delivery_address: null } });
    const body = await appeal({ body: '' });
    await seedRow(admin, 'retention.merch_order_recipient', { order_id: order, recipient_name: '홍길동', delete_at: at(0, -1) });
    await seedRow(admin, 'retention.appeal_body', { appeal_id: body, body: '사정', delete_at: at(0, -1) });
    expect((await holds().set('MERCH_ORDER', order, 'DISPUTE')).state).toBe('SEPARATED');
    expect((await holds().set('APPEAL', body, 'DISPUTE')).state).toBe('SEPARATED');
    for (const name of ['merch-recipient-retention', 'appeal-body-retention']) await run(name);
    expect(await ids('select order_id::text as id from retention.merch_order_recipient')).toEqual([order]);
    expect(await ids('select appeal_id::text as id from retention.appeal_body')).toEqual([body]);
  });
});
