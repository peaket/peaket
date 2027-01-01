// V-T32 매표소 기록 속 직원 계정 ID의 보존 기한(회차 종료 뒤 1년, docs/data.md §6, ADR-0719 결정 6)을 실제 PostgreSQL 18에서 정비 역할로 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { kst, urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { boxOfficeStaffRetentionTask, canCancel, canSee, DrizzleWalkupSaleStore, type WalkupActor } from '../src/modules/box-office/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenance: Database;
let app: Database;
let clock: ReturnType<typeof fakeClock>;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'purchase', migrate: migratePurchase });
  maintenance = createDatabase({ url: s.maintenanceUrl, applicationName: 'box-office-staff-maintenance', max: 2 });
  app = createDatabase({ url: urlOf(s.ownerUrl, new URL(s.ownerUrl).pathname.slice(1), s.logins.app), applicationName: 'box-office-staff-app', max: 2 });
  clock = fakeClock({ now: kst(s.today, '04:30:00') });
}, 300_000);
afterAll(async () => {
  await maintenance?.close();
  await app?.close();
  await s?.close();
  container?.stop();
});
beforeEach(async () => {
  await s.admin.query('delete from walkup_sale_event; delete from walkup_sale_item; delete from walkup_sale; delete from seat_reservation_event; delete from compensation; delete from event_cancellation_request; delete from retention.order_hold; delete from outbox');
});

const ago = (days: number) => new Date(clock.now() - days * DAY);
const run = () => boxOfficeStaffRetentionTask(maintenance, clock).run();
const records = async () =>
  (await s.admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq")).rows
    .map((r) => JSON.parse(r.payload.toString('utf8')) as { target: string; refs: string[]; tables: { table: string }[] })
    .map((r) => [r.target, [...r.refs].sort(), r.tables.map((t) => t.table)]);
const logWalkup = (eventId: string, kind: string, at: Date, actor: string | null, device: string | null) =>
  s.admin.query('insert into walkup_sale_event (id, event_id, kind, actor_account_id, device_id, occurred_at) values ($1, $2, $3, $4, $5, $6)', [randomUUID(), eventId, kind, actor, device, at]);

/** 마지막 직원 기록이 daysAgo일 앞인 회차: 팔린 판매 하나와 그 기록 */
async function soldEvent(daysAgo: number, over: { status?: string; refund?: string; nextCheck?: boolean } = {}) {
  const [eventId, saleId, seller] = [randomUUID(), randomUUID(), randomUUID()];
  const canceled = over.refund !== undefined;
  await s.admin.query(
    `insert into walkup_sale (id, event_id, seller_account_id, device_id, status, amount, idempotency_key, hold_expires_at, created_at, sold_at, printed_at, next_check_at, canceled_at, cancellation_id, cancel_reason, refund_amount, refund_status)
     values ($1, $2, $3, 'device-1', $4, 50000, 'key', $5, $5, $5, $5, $6, $7, $8, $9, $10, $11)`,
    [saleId, eventId, seller, over.status ?? (canceled ? 'CANCELED' : 'SOLD'), ago(daysAgo), over.nextCheck ? ago(0) : null, canceled ? ago(daysAgo) : null, canceled ? randomUUID() : null, canceled ? 'MISTAKE' : null, canceled ? 50_000 : null, over.refund ?? null],
  );
  await s.admin.query(
    `insert into walkup_sale_item (sale_id, seat_id, seat_index, section_id, section_index, seat_offset, tier_id, tier_name, seat_label, gate_zone, unit_price) values ($1, $2, 0, 'R', 0, 0, 'R', 'R석', 'R구역 1열 1번', '동문', 50000)`,
    [saleId, randomUUID()],
  );
  await logWalkup(eventId, 'PRINTED', ago(daysAgo), seller, 'device-1');
  return { eventId, saleId, seller };
}
const staffOf = async (eventId: string) =>
  (await s.admin.query<{ who: string }>(
    `select seller_account_id::text as who from walkup_sale where event_id = $1 and seller_account_id is not null
     union all select actor_account_id::text from walkup_sale_event where event_id = $1 and actor_account_id is not null and device_id is not null
     union all select actor_account_id::text from seat_reservation_event where event_id = $1 and actor_account_id is not null and device_id is not null`,
    [eventId],
  )).rows.length;

test('V-T32 매표소 직원 ID ① 마지막 직원 기록 뒤 1년이 지난 회차의 판매·판매 기록·초대권 인쇄 기록에서 직원 ID만 비우고 나머지 칸과 기획사 관리자의 ID는 남긴다', async () => {
  const due = await soldEvent(367);
  const admin = randomUUID();
  // 기획사 관리자가 켠 기록과 시스템이 나중에 남긴 기록은 세지도 비우지도 않는다
  await logWalkup(due.eventId, 'ENABLED', ago(5), admin, null);
  await logWalkup(due.eventId, 'REFUND_DONE', ago(3), null, null);
  const recent = await soldEvent(364);
  const invitationOnly = randomUUID();
  const logInvitation = (kind: string, actor: string, device: string | null) =>
    s.admin.query("insert into seat_reservation_event (id, event_id, kind, reservation_ids, actor_account_id, device_id, occurred_at) values ($1, $2, $3, '{}', $4, $5, $6)", [randomUUID(), invitationOnly, kind, actor, device, ago(367)]);
  await logInvitation('INVITED', admin, null);
  await logInvitation('PRINTED', randomUUID(), 'device-1');
  const facts = () => s.admin.query("select to_jsonb(w) - 'seller_account_id' as row from walkup_sale w union all select to_jsonb(e) - 'actor_account_id' from walkup_sale_event e union all select to_jsonb(r) - 'actor_account_id' from seat_reservation_event r").then((r) => r.rows.map((x) => JSON.stringify(x)).sort());
  const before = await facts();

  await run();
  expect([await staffOf(due.eventId), await staffOf(invitationOnly), await staffOf(recent.eventId)]).toEqual([0, 0, 2]);
  expect(await facts()).toEqual(before);
  const admins = await s.admin.query('select actor_account_id from walkup_sale_event where actor_account_id = $1 union all select actor_account_id from seat_reservation_event where actor_account_id = $1', [admin]);
  expect(admins.rows).toHaveLength(2);
  expect(await records()).toEqual([['box-office-staff', [due.eventId, invitationOnly].sort(), ['walkup_sale', 'walkup_sale_event', 'seat_reservation_event']]]);
  // 이미 비운 회차는 다시 적지 않는다
  await run();
  expect(await records()).toHaveLength(1);
});

async function heldOrder(eventId: string): Promise<void> {
  const orderId = randomUUID();
  await s.admin.query('begin');
  await s.admin.query(
    `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, hold_id, purchase_session_id, created_at)
     values ($1, $2, $3, 'CONFIRMED', 1000, 1, 'fmt', 'fmt', $4, 'v1', 'PICK', $5, 'fmt', now())`,
    [orderId, randomUUID(), eventId, randomUUID(), randomUUID()],
  );
  await s.admin.query(`insert into order_event (order_id, seq, to_status, cause, actor, occurred_at) values ($1, 1, 'CONFIRMED', 'fmt', 'system:fmt', now())`, [orderId]);
  await s.admin.query('commit');
  await s.admin.query("insert into retention.order_hold (order_id, reason, held_at) values ($1, 'DISPUTE', now())", [orderId]);
}
const cancellation = (eventId: string, kind: string, status: string, postponedTo: Date | null = null) =>
  s.admin.query('insert into event_cancellation_request (id, event_id, kind, status, postponed_to, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $6)', [randomUUID(), eventId, kind, status, postponedTo, ago(380)]);

test.each([
  ['환불 결과를 기다리는 판매가 있으면', () => soldEvent(400, { refund: 'PENDING' })],
  ['결제사가 거절한 환불이 남았으면', () => soldEvent(400, { refund: 'FAILED' })],
  ['결제 결과를 모르는 판매가 있으면', () => soldEvent(400, { status: 'COLLECTING', nextCheck: true })],
  ['보내지 않은 종이 표 배상이 있으면', async () => {
    const e = await soldEvent(400);
    await s.admin.query(
      `insert into compensation (id, event_cancellation_request_id, order_id, event_id, received_by, base_amount, amount, status, created_at, updated_at) values ($1, $2, $3, $4, $5, 50000, 5000, 'ACCOUNT_PENDING', $6, $6)`,
      [randomUUID(), randomUUID(), e.saleId, e.eventId, randomUUID(), ago(390)],
    );
    return e;
  }],
  ['회차 취소 환불이 끝나지 않았으면', async () => {
    const e = await soldEvent(400);
    await cancellation(e.eventId, 'CANCEL', 'RUNNING');
    return e;
  }],
  ['연기한 새 날짜가 1년이 지나지 않았으면', async () => {
    const e = await soldEvent(400);
    await cancellation(e.eventId, 'POSTPONE', 'COMPLETED', ago(200));
    return e;
  }],
  ['그 회차의 주문에 분쟁·수사 보전 표시가 있으면', async () => {
    const e = await soldEvent(400);
    await heldOrder(e.eventId);
    return e;
  }],
])('V-T32 매표소 직원 ID ② %s 남긴다', async (_name, arrange) => {
  const { eventId } = await arrange();
  await run();
  expect(await staffOf(eventId)).toBe(2);
  expect(await records()).toEqual([]);
  // 함수를 바로 불러도 비우지 않는다
  expect((await s.maintenance.query('select public.peaket_box_office_staff_clear($1::uuid[])', [[eventId]])).rows).toEqual([]);
});

test('[ASVS v5.0.0-13.2.2] V-T32 매표소 직원 ID ③ 정비 역할은 그 칸을 읽거나 바로 고치지 못하고, 앱 역할은 함수도 기록 고치기도 하지 못한다', async () => {
  const codeOf = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
  await soldEvent(10);
  for (const text of ['select seller_account_id from walkup_sale', 'update walkup_sale set seller_account_id = null', 'select actor_account_id from walkup_sale_event', 'update walkup_sale_event set actor_account_id = null', 'update seat_reservation_event set actor_account_id = null']) {
    expect(await codeOf(s.maintenance.query(text)), text).toBe('42501');
  }
  for (const text of ['select public.peaket_box_office_staff_due()', "select public.peaket_box_office_staff_clear('{}'::uuid[])", 'update walkup_sale_event set actor_account_id = null', 'update seat_reservation_event set actor_account_id = null']) {
    expect(await codeOf(s.app.query(text)), text).toBe('42501');
  }
  expect(await erasureFunctionAttempts(s.maintenance, { clock, service: 'purchase-svc', target: 'box-office-staff', ref: anyRef() })).toEqual(EXPECTED_ERASURE_ATTEMPTS);
});

test('V-T32 매표소 직원 ID ④ 비운 뒤에도 판매 기록과 현장 책임자의 화면은 그대로 읽히고, 담당자별 수에서는 빠지며, 누구의 판매도 아니다', async () => {
  const sold = await soldEvent(367);
  const store = new DrizzleWalkupSaleStore({ database: app, clock });
  expect(await store.sellerTallies(sold.eventId)).toEqual([{ sellerAccountId: sold.seller, saleCount: 1, canceledCount: 0, reissueCount: 0 }]);
  await run();
  expect(await store.sellerTallies(sold.eventId)).toEqual([]);
  const [sale] = await store.soldSales({ eventId: sold.eventId, limit: 10 });
  expect(sale).toMatchObject({ saleId: sold.saleId, amount: 50_000, deviceId: 'device-1', status: 'SOLD' });
  expect(sale).not.toHaveProperty('sellerAccountId');
  const actor = (role: WalkupActor['role']): WalkupActor => ({ accountId: sold.seller, deviceId: 'device-1', eventId: sold.eventId, role });
  expect([canSee(sale!, actor('gate_lead')), canSee(sale!, actor('box_office'))]).toEqual([true, false]);
  expect(canCancel(sale!, actor('box_office'), 'MISTAKE', sale!.soldAtMs! + 1, clock.now() + DAY)).toBe(false);
  expect(await store.list({ eventId: sold.eventId, sellerAccountId: sold.seller, limit: 10 })).toEqual([]);
});
