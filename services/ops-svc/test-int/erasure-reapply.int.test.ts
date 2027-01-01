// V-T32 파기 기록에서 다시 지우기까지 끝에서 끝(ADR-0555, FR-044, RB-10). 실제 PostgreSQL 18에서 다섯 서비스의 실제 파기 코드가 지우고 적으면,
// 그 기록만으로 파기 전 사본(백업을 되살린 DB)을 다시 지웠을 때 살아 있는 DB와 같아지는지 본다.
// 되살린 DB는 파기 전에 뜬 사본(CREATE DATABASE … TEMPLATE)이다. 실제 시점 복원은 loadtest/gameday-pitr.mjs가 한다.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, DATA_ERASED_TOPIC, type Database, ensureMonthlyPartitions, ensureOutboxPartitions, ERASURE_TARGETS, type ErasureRecord, fakeClock, maintenanceMetrics, PlatformMetrics, uuidLowerBound, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../../core-svc/src/maintenance-tasks.js';
import { purgeImageTakedowns, purgeImageViews } from '../../core-svc/src/production-image-record-retention.js';
import { purgeFraudAppealNotices, WithdrawalRetention, withdrawalRetentionTasks } from '../../core-svc/src/withdrawal-retention.js';
import { DrizzleCatalogRepository } from '../../core-svc/src/modules/catalog/adapters/db/drizzle-catalog-repository.js';
import { DrizzleReviewStore } from '../../core-svc/src/modules/review/adapters/db/drizzle-review-store.js';
import { DrizzleInquiryRetentionStore } from '../../core-svc/src/modules/support/index.js';
import { migrateIdentity } from '../../identity-svc/scripts/migrate.mjs';
import { DrizzleSessionStore } from '../../identity-svc/src/modules/session/adapters/db/drizzle-session-store.js';
import { completeWithdrawal } from '../../identity-svc/src/modules/session/application/withdraw-account.js';
import { accountRecordRetentionTasks } from '../../identity-svc/src/modules/session/index.js';
import { DrizzleVerificationStore } from '../../identity-svc/src/modules/verification/adapters/db/drizzle-verification-store.js';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { paymentRetentionTasks } from '../../payment-svc/src/maintenance-tasks.js';
import { migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { DrizzleOrderBuyerRetention, orderBuyerRetentionTasks } from '../../purchase-svc/src/modules/booking/adapters/db/drizzle-order-buyer-retention.js';
import { boxOfficeStaffRetentionTask } from '../../purchase-svc/src/modules/box-office/index.js';
import { DrizzleSeatHoldRetention, seatHoldPurgeTask } from '../../purchase-svc/src/modules/inventory/index.js';
import { migrateTicket } from '../../ticket-svc/scripts/migrate.mjs';
import { DrizzleTransferStore } from '../../ticket-svc/src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { entryRecordRetentionTasks } from '../../ticket-svc/src/entry-record-retention.js';
import { scanPartitionTasks } from '../../ticket-svc/src/scan-partitions.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { AGENCY_ORIGINALS, MemoryComplianceDocumentBlobs, ProvisionLedgerPurger, RequestFilePurger, RequestSubjectPurger, RetentionHoldPurger, SUBMISSION_FILES } from '../src/modules/compliance/index.js';
import { DrizzleFraudEvidenceStore, FraudRetention, fraudRetentionTasks } from '../src/modules/investigations/index.js';
import { DataErasedEventsHandler } from '../src/consumers/data-erased-events.js';
import { DirObjectFolder, DrizzleErasureRecordStore, ERASURE_REFS_KEEP_MS, ErasureCopies, ErasureReapply, erasureRefsPurgeTask, ErasureRefused } from '../src/modules/erasure/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
/** 오늘 04:30(한국 시각). 정비 시간 안의 일도 함께 돈다. 마이그레이션이 만든 Outbox 파티션이 오늘 날짜라 오늘을 쓴다 */
const NOW = Math.floor((Date.now() + 9 * 3_600_000) / DAY) * DAY - 9 * 3_600_000 + 4.5 * 3_600_000;
const clock = fakeClock({ now: NOW });
const RESTORED_TO = new Date(NOW - 60_000).toISOString();
const ago = (days: number) => new Date(NOW - days * DAY);

const GONE = randomUUID();
const KEPT = randomUUID();
const ENDED_EVENT = randomUUID();
/** 6년 전에 만든 회차. months는 그 달에서 옮긴 달 수 */
const oldEvent = (months: number) => {
  const d = new Date(NOW);
  d.setUTCFullYear(d.getUTCFullYear() - 6, d.getUTCMonth() + months, 15);
  return uuidv7(fakeClock({ now: d.getTime() }));
};
/** 입장 기록: 조각째 뗄 회차, 보전 표시가 있는 회차와 같은 달의 지울 회차, 백업 뒤에 조각을 만드는 회차, UUIDv7이 아닌 회차, 남을 회차 */
const SCANS = { dropped: oldEvent(-3), held: oldEvent(-2), mixed: oldEvent(-2), late: oldEvent(-1), odd: '00000000-0000-4000-8000-0000000000e1', fresh: uuidv7(clock) };
/** 스캔 기록은 남고 그 안의 스태프 계정 ID만 비우는 회차(끝난 지 1년이 지났다) */
const STAFFED = '00000000-0000-4000-8000-0000000000e2';
/** 매표소에서 판 회차(끝난 지 1년이 지났다). 판매는 남고 직원 계정 ID만 비운다 */
const BOX_OFFICE_SOLD = randomUUID();
/** 홀드 원장이 있는 회차: 판매가 끝난 지 90일이 지난 것과 아직인 것 */
const HELD_SEATS = { ended: uuidv7(fakeClock({ now: NOW - 120 * DAY })), selling: uuidv7(fakeClock({ now: NOW - 119 * DAY })) };
const EMAIL = 'gone-person@example.com';
const APPROVED = { requestedBy: randomUUID(), approvedBy: randomUUID() };

const SERVICES = { 'identity-svc': migrateIdentity, 'core-svc': migrateCore, 'payment-svc': migratePayment, 'purchase-svc': migratePurchase, 'ticket-svc': migrateTicket, 'ops-svc': migrateOps };
type Service = keyof typeof SERVICES;
const services = Object.keys(SERVICES) as Service[];
const dbName = (s: Service) => s.replace('-svc', '');

let pg: PostgresContainer;
let ops: Database;
let dir: string;
let copies: ErasureCopies;
let records: ErasureRecord[];
const live = {} as Record<Service, Database>;
const restored = {} as Record<Service, Database>;

const urlOf = (name: string) => pg.url.replace(/\/peaket$/, `/${name}`);
const open = (name: string) => createDatabase({ url: urlOf(name), applicationName: `erasure-it-${name}`, max: 4 });

/** 주문과 그 상태의 이력은 한 트랜잭션이어야 한다(order_status_has_event) */
async function seedOrder(db: Database, o: { id: string; account_id: string; status: string; created_at: Date }): Promise<void> {
  const client = await db.pool.connect();
  try {
    await client.query('begin');
    await seedRow({ pool: client }, 'purchase_order', { ...o, event_seq: 1, buyer_name: '홍길동', buyer_phone: '+821000000003' });
    await seedRow({ pool: client }, 'order_event', { order_id: o.id, seq: 1, to_status: o.status, occurred_at: o.created_at });
    await client.query('commit');
  } finally {
    client.release();
  }
}

async function seedPerson(accountId: string, email: string): Promise<void> {
  const i = live['identity-svc'];
  const sessionId = uuidv7(clock);
  await seedRow(i, 'account', { id: accountId, status: 'ACTIVE', email, email_verified: true, nickname: email.slice(0, 5), nickname_key: email, phone: '+821000000000', member_code: email.slice(0, 8), saved_booker_name: '홍길동', saved_booker_phone: '+821000000001' });
  await seedRow(i, 'account_provider', { account_id: accountId, provider: 'kakao' });
  const deviceId = randomUUID();
  await seedRow(i, 'device', { id: deviceId, account_id: accountId });
  await seedRow(i, 'session', { id: sessionId, account_id: accountId, device_id: deviceId, device_label: 'Chrome · Windows' });
  await seedRow(i, 'refresh_token_hash', { session_id: sessionId });
  await seedRow(i, 'consent', { account_id: accountId, kind: 'TERMS' });
  await seedRow(i, 'account_merge', { primary_account_id: accountId, merged_account_id: accountId });
  await seedRow(i, 'identity_verification', { account_id: accountId, verified_at: ago(100) });
  await seedRow(i, 'verification_attempt', { account_id: accountId, purpose: 'FIRST', status: 'VERIFIED' });
  await seedRow(i, 'verification_attempt', { account_id: accountId, purpose: 'FIRST', status: 'UNDER_14' });

  const c = live['core-svc'];
  const reviewId = randomUUID();
  await seedRow(c, 'review', { id: reviewId, account_id: accountId, body: `${email} 후기`, rating: 5, content_fingerprint: 'f', author_display: '홍**' });
  await seedRow(c, 'review_image', { account_id: accountId, status: 'READY' });
  await seedRow(c, 'push_subscription', { account_id: accountId });
  await seedRow(c, 'notification_subscription', { account_id: accountId });
  await seedRow(c, 'notification_inbox', { account_id: accountId });
  await seedRow(c, 'notification_inbox', { id: uuidv7(fakeClock({ now: NOW - 400 * DAY })), created_at: ago(400) });
  for (const years of [1, 6]) {
    const inquiryId = randomUUID();
    await seedRow(c, 'inquiry', { id: inquiryId, account_id: accountId, number: `Q-26${years}${accountId === GONE ? 0 : 1}-0001`, title: '홍길동 환불 문의', status: 'CLOSED', closed_at: ago(years * 366), purge_at: ago((years - 5) * 366) });
    await seedRow(c, 'inquiry_message', { inquiry_id: inquiryId, author_kind: 'FAN', kind: 'MESSAGE', body: `${email} 문의 내용` });
  }
  const recipient = { status: 'PAID', fulfillment: 'DELIVERY', recipient_name: '홍길동', recipient_phone: '+821000000002', delivery_address: '서울시 어딘가 1' };
  for (const years of [1, 6]) {
    const orderId = uuidv7(clock);
    await seedRow(c, 'merch_order', { id: orderId, account_id: accountId, ordered_at: ago(years * 366), ...recipient });
    await seedRow(c, 'merch_order_item', { order_id: orderId, status: 'DELIVERED', fulfillment: 'DELIVERY', shipped_at: ago(years * 366 - 1), delivered_at: ago(years * 366 - 2), statement_id: randomUUID() });
    await seedRow(c, 'appeal', { account_id: accountId, body: `${email} 소명`, status: 'DECIDED', decided_at: ago(years * 366) });
  }
  await seedRow(c, 'fraud_appeal_notice', { account_id: accountId, case_ended: true, purge_after: ago(accountId === GONE ? 1 : -1) });
  for (const years of [1, 6]) {
    const at = ago(years * 366);
    const orderId = uuidv7(fakeClock({ now: at.getTime() }));
    await seedOrder(live['purchase-svc'], { id: orderId, account_id: accountId, status: 'CONFIRMED', created_at: at });
  }
}

/** 회차 하나의 스캔 기록과 변경분을 그때 받은 것으로 넣는다 */
async function seedScans(eventId: string, days: number): Promise<void> {
  await seedRow(live['ticket-svc'], 'scan_event', { event_id: eventId, received_at: ago(days) });
  await seedRow(live['ticket-svc'], 'scanner_change', { event_id: eventId, seq: 1, created_at: ago(days) });
}

/** 목록에 있는 표 전체. 되살린 뒤 다시 지운 DB와 살아 있는 DB를 견준다 */
async function contentOf(db: Database, service: Service): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  const tables = new Set(Object.values(ERASURE_TARGETS[service]!).flatMap((t) => t.steps.map((s) => s.table)));
  const kept = await db.pool.query<{ name: string }>(`select 'retention.' || relname as name from pg_class where relnamespace = to_regnamespace('retention') and relkind = 'r' and relname not in ('withdrawn_account', 'record_hold', 'order_hold')`);
  for (const r of kept.rows) tables.add(r.name);
  for (const t of [...tables].sort()) out[t] = (await db.pool.query<{ j: unknown }>(`select to_jsonb(t) as j from ${t} t order by to_jsonb(t)::text`)).rows.map((r) => r.j);
  return out;
}

const partitions = async (db: Database) => (await db.pool.query<{ name: string }>(`select c.relname as name from pg_class c where c.relname ~ '^(notification_delivery|scan_event|scanner_change)_p' and c.relkind = 'r' order by 1`)).rows.map((r) => r.name);
const job = (service: Service, sources = [copies, new DrizzleErasureRecordStore(ops)] as ConstructorParameters<typeof ErasureReapply>[1], target = restored[service]) => new ErasureReapply(target, sources, () => clock.now());

beforeAll(async () => {
  pg = await startPostgres();
  dir = await mkdtemp(join(tmpdir(), 'peaket-erasure-'));
  await migrateOps(pg.url);
  ops = createDatabase({ url: pg.url, applicationName: 'erasure-it-ops', max: 4 });
  copies = new ErasureCopies(new DirObjectFolder(dir), () => clock.now());
  for (const s of services) {
    await ops.pool.query(`create database ${dbName(s)}`);
    await SERVICES[s](urlOf(dbName(s)));
    live[s] = open(dbName(s));
    await ensureOutboxPartitions(live[s], clock);
  }

  // 1) 개인정보를 넣는다: 탈퇴할 사람과 남을 사람, 보존이 끝난 것과 남은 것
  await seedPerson(GONE, EMAIL);
  await seedPerson(KEPT, 'kept-person@example.com');
  await seedRow(live['identity-svc'], 'retention.verification_record', { account_id: randomUUID(), delete_at: ago(1) });
  await seedRow(live['identity-svc'], 'retention.verification_record', { account_id: randomUUID(), delete_at: ago(-1) });
  for (const purgeAt of [ago(1), ago(-1)]) await seedRow(live['core-svc'], 'content_report', { status: 'RESOLVED', category: 'SPAM', detail: '신고 내용', purge_at: purgeAt });
  await ensureMonthlyPartitions(live['core-svc'], fakeClock({ now: NOW - 200 * DAY }), { table: 'notification_delivery', key: 'timestamptz' });
  const oldPayment = uuidv7(fakeClock({ now: NOW - 6 * 366 * DAY }));
  for (const id of [oldPayment, uuidv7(clock)]) {
    await seedRow(live['payment-svc'], 'payment', { id, event_id: randomUUID(), pg: 'SIMULATOR', status: 'APPROVED', approved_at: ago(1), attempt_no: 1 });
    await seedRow(live['payment-svc'], 'payment_event', { payment_id: id, type: 'APPROVED' });
  }
  for (const [accountId, days] of [[GONE, 40], [GONE, 35], [KEPT, 1]] as const) await seedRow(live['ticket-svc'], 'transfer_withdrawal_run', { account_id: accountId, state: 'DONE', created_at: ago(days) });
  for (const [accountId, revokedAt] of [[GONE, null], [GONE, ago(3)], [KEPT, null]] as const) await seedRow(live['ticket-svc'], 'account_admission_device', { account_id: accountId, key_id: randomBytes(8), public_key: randomBytes(33), name: '홍길동의 휴대폰', platform: 'mobile', revoked_at: revokedAt });
  for (const days of [8, 1]) await seedRow(live['ticket-svc'], 'transfer_notice', { type: 'TRANSFER_OFFERED', party: 'SENDER', sent_at: ago(days) });

  // 입장 기록: 정비가 조각을 만든 뒤에 백업하고, late 회차는 백업 때 아직 기본 파티션에 있다
  const ticketTasks = (names: RegExp) => scanPartitionTasks(live['ticket-svc'], clock).filter((t) => names.test(t.name));
  for (const e of [SCANS.dropped, SCANS.held, SCANS.mixed]) await seedScans(e, 6 * 366 - 120);
  await seedScans(SCANS.fresh, 0);
  for (const t of ticketTasks(/-ensure$/)) await t.run();
  for (const e of [SCANS.late, SCANS.odd]) await seedScans(e, 6 * 366 - 120);
  await seedRow(live['ticket-svc'], 'entry_record_hold', { event_id: SCANS.held, reason: 'INVESTIGATION' });

  await seedRow(live['ticket-svc'], 'scan_event', { event_id: STAFFED, staff_account_id: randomUUID(), received_at: ago(400) });
  const exchangedTicketId = randomUUID();
  await seedRow(live['ticket-svc'], 'ticket', { id: exchangedTicketId, event_id: STAFFED, account_id: KEPT, payer_account_id: KEPT, status: 'ISSUED', created_at: ago(400) });
  await seedRow(live['ticket-svc'], 'paper_exchange_log', { ticket_id: exchangedTicketId, event_id: STAFFED, action: 'EXCHANGED', staff_account_id: randomUUID(), created_at: ago(400) });
  await seedRow(live['purchase-svc'], 'walkup_sale', { event_id: BOX_OFFICE_SOLD, status: 'SOLD', seller_account_id: randomUUID(), sold_at: ago(400), created_at: ago(400) });
  await seedRow(live['purchase-svc'], 'walkup_sale_event', { event_id: BOX_OFFICE_SOLD, kind: 'PRINTED', actor_account_id: randomUUID(), device_id: 'device-1', occurred_at: ago(400) });
  await seedRow(live['purchase-svc'], 'seat_reservation_event', { event_id: BOX_OFFICE_SOLD, kind: 'PRINTED', reservation_ids: [], actor_account_id: randomUUID(), device_id: 'device-1', occurred_at: ago(400) });
  for (const locked of [false, true]) await seedRow(live['ticket-svc'], 'fraud_transfer_lock', { locked, expires_at: ago(40) });

  // 현장 스태프 배정과 부스 대조: 1년이 지난 것, 아직인 것
  for (const days of [400, 1]) {
    const assignmentId = randomUUID();
    await seedRow(live['identity-svc'], 'staff_assignment', { id: assignmentId, account_id: KEPT, role: 'gate_staff', status: 'ENDED', valid_from: ago(days + 1), valid_until: ago(days) });
    await seedRow(live['identity-svc'], 'scanner_session', { staff_assignment_id: assignmentId, role: 'gate_staff', terminated_at: ago(days) });
    await seedRow(live['identity-svc'], 'booth_reverification', { account_id: KEPT, created_at: ago(days) });
  }
  // 홀드 원장: 마이그레이션은 지난달 앞의 파티션을 만들지 않는다
  await live['purchase-svc'].pool.query(`create table seat_hold_old partition of seat_hold for values from ('${uuidLowerBound(NOW - 125 * DAY)}') to ('${uuidLowerBound(NOW - 115 * DAY)}')`);
  for (const eventId of Object.values(HELD_SEATS)) await seedRow(live['purchase-svc'], 'seat_hold', { event_id: eventId, status: 'RELEASED' });

  // 기관 제공 대장: 기한이 지난 것, 지났지만 보류한 것, 남은 것(파기 역할 권한은 provision-ledger-purge 시험이 본다)
  const hold = (id: string, o: Record<string, unknown> = {}) => seedRow(live['ops-svc'], 'retention_hold', { target_kind: 'DATA_REQUEST', target_id: id, reason: 'DISPUTE', document_ref: 'a', note: 'b', status: 'ACTIVE', release_requested_by: randomUUID(), release_confirmed_by: randomUUID(), ...o });
  for (const [days, held] of [[1, false], [1, true], [-1, false]] as const) {
    const requestId = randomUUID();
    await seedRow(live['ops-svc'], 'provision_ledger', { request_id: requestId, retain_until: ago(days) });
    if (held) await hold(requestId);
  }
  // 끝난 보전 표시: 3년이 지난 것, 아직인 것
  for (const days of [4 * 366, 1]) await hold(randomUUID(), { status: 'RELEASED', ended_at: ago(days) });
  // 기관에 낸 제출 파일: 기한이 지난 것, 지났지만 보류한 것, 남은 것
  for (const [days, held] of [[1, false], [1, true], [-1, false]] as const) {
    const requestId = randomUUID();
    await seedRow(live['ops-svc'], 'data_request', { id: requestId, kind: 'SUBSCRIBER', subjects: '[{"kind":"ACCOUNT_ID","value":"a"}]', data_items: '["BOOKINGS"]', retain_until: ago(days), status: 'SUBMITTED' });
    for (const kind of ['SUBMISSION_FILE', 'OFFICIAL_LETTER']) await seedRow(live['ops-svc'], 'compliance_document', { owner_kind: 'DATA_REQUEST', owner_id: requestId, kind });
    if (held) await hold(requestId);
  }

  // 부정 예매: 닫힌 지 3년 지난 사건과 이력, 사건 없는 회차의 고정 기록, 끝난 지 3년 지난 제한. 하나씩은 남는다
  for (const days of [4 * 366, 1]) {
    const [caseId, clusterId] = [randomUUID(), randomUUID()];
    const o = live['ops-svc'];
    await seedRow(o, 'fraud_cluster', { id: clusterId });
    await seedRow(o, 'fraud_cluster_member', { cluster_id: clusterId });
    await seedRow(o, 'fraud_case', { id: caseId, cluster_id: clusterId, status: 'ACTIONED', closed_at: ago(days) });
    await seedRow(o, 'fraud_case_event', { case_id: caseId, seq: 1 });
    await seedRow(o, 'booking_restriction', { status: 'LIFTED', ends_at: ago(days) });
    await seedRow(o, 'fraud_snapshot', { event_id: days > 1 ? ENDED_EVENT : randomUUID(), version: 1 });
  }
  // 규칙 돌려 보기의 걸린 목록: 90일이 지난 시험의 것은 지우고 아직인 것은 남는다
  for (const days of [91, 1]) {
    const trialId = randomUUID();
    await seedRow(live['ops-svc'], 'fraud_rule_trial', { id: trialId, status: 'DONE', result: '{}', reason: '기준을 바꿔 본다', requested_at: ago(days), finished_at: ago(days) });
    await seedRow(live['ops-svc'], 'fraud_rule_trial_cluster', { trial_id: trialId, position: 0 });
  }
  // 사건에 쓰이지 않은 외부 게시물 수집본: 끝난 회차의 것은 지우고 다른 회차의 것은 남는다
  for (const eventId of [ENDED_EVENT, randomUUID()]) await seedRow(live['ops-svc'], 'external_post', { event_id: eventId, source: 'MANUAL', scan_status: 'CLEAN' });
  for (const days of [4 * 366, 1]) await seedRow(live['core-svc'], 'takedown_action', { hidden_at: ago(days), restored_at: ago(days) });
  for (const days of [4 * 366, 1]) {
    await seedRow(live['core-svc'], 'production_image_takedown', { taken_down_at: ago(days), restored_at: ago(days), restored_by: randomUUID(), restore_reason: '문제 없음' });
    await seedRow(live['core-svc'], 'production_image_view', { viewed_at: ago(days) });
  }

  // 2) 백업: 파기 전 사본. 템플릿으로 쓰려면 붙은 연결이 없어야 한다
  for (const s of services) {
    await live[s].close();
    await ops.pool.query(`create database ${dbName(s)}_restored template ${dbName(s)}`);
    live[s] = open(dbName(s));
    restored[s] = open(`${dbName(s)}_restored`);
  }

  // 3) 서비스의 실제 파기 코드로 지운다
  const sessions = new DrizzleSessionStore(live['identity-svc'], clock);
  const verifications = new DrizzleVerificationStore(live['identity-svc']);
  await sessions.transaction((tx) => completeWithdrawal(tx, GONE, NOW));
  await verifications.eraseAccount(GONE, NOW);
  await verifications.purgeVerificationRecords(NOW);
  for (const t of accountRecordRetentionTasks(live['identity-svc'], clock)) await t.run();
  const core = live['core-svc'];
  const reviews = new DrizzleReviewStore(core);
  await reviews.purgeWithdrawnAccount(GONE, { nowMs: NOW, recheckAtMs: NOW + 960_000 });
  await new DrizzleCatalogRepository(core, core, clock).purgeWishes(GONE);
  await reviews.purgeExpiredReports(NOW, 100);
  await coreMaintenanceTasks(core, clock, { PEAKET_ENV: 'local' }).tasks.find((t) => t.name === 'notification-delivery-purge')!.run();
  const leaving = new WithdrawalRetention(core, clock);
  await leaving.handle(GONE);
  for (const t of withdrawalRetentionTasks(core, clock)) await t.run();
  await purgeFraudAppealNotices(core, clock, 100);
  await new DrizzleInquiryRetentionStore(core).purgeExpired(NOW, 100);
  await reviews.purgeTakedowns(NOW, 100);
  await purgeImageTakedowns(core, NOW, 100);
  await purgeImageViews(core, NOW, 100);
  await new DrizzleOrderBuyerRetention(live['purchase-svc'], clock).add(GONE);
  for (const t of orderBuyerRetentionTasks(live['purchase-svc'], clock)) await t.run();
  await boxOfficeStaffRetentionTask(live['purchase-svc'], clock).run();
  const saleEnds: Record<string, number> = { [HELD_SEATS.ended]: NOW - 91 * DAY, [HELD_SEATS.selling]: NOW };
  // type-escape: 정비는 판매 종료만 읽는다 V-T32
  const seatMap = { config: async (eventId: string) => ({ saleEndsAtMs: saleEnds[eventId] }) as never };
  await seatHoldPurgeTask({ store: new DrizzleSeatHoldRetention(live['purchase-svc'], clock), seatMap, clock, logger: { warn: () => undefined } }).run();
  await paymentRetentionTasks(live['payment-svc'], clock, maintenanceMetrics(new PlatformMetrics('t').registry, 'payment-svc'))[0]!.run();
  const transfers = new DrizzleTransferStore({ database: live['ticket-svc'], clock });
  await transfers.processAccountWithdrawal({ accountId: GONE, nowMs: NOW });
  // 백업보다 뒤에 생긴 처리 기록은 되살린 DB에 없다. 아래의 표 견주기에서 빼려고 지운다
  await live['ticket-svc'].pool.query('delete from transfer_withdrawal_run where account_id = $1 and created_at = $2', [GONE, new Date(NOW)]);
  await transfers.purgeWithdrawalRuns(NOW - 30 * DAY);
  await transfers.purgeSent(NOW - 7 * DAY);
  for (const t of [...ticketTasks(/./), ...entryRecordRetentionTasks(live['ticket-svc'], clock)]) await t.run();
  for (const files of [SUBMISSION_FILES, AGENCY_ORIGINALS]) await new RequestFilePurger(live['ops-svc'], new MemoryComplianceDocumentBlobs(), files, { clock }).run({ nowMs: NOW, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
  await new RequestSubjectPurger(live['ops-svc'], { clock }).run({ nowMs: NOW, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
  await new RetentionHoldPurger(live['ops-svc'], { clock }).run({ nowMs: NOW, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
  await new ProvisionLedgerPurger(live['ops-svc'], { clock }).run({ nowMs: NOW, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
  for (const t of fraudRetentionTasks(live['ops-svc'], clock)) await t.run();
  const fraud = new FraudRetention(live['ops-svc'], clock);
  await fraud.purgeEvents([ENDED_EVENT]);
  await fraud.purgeTrialLists(100);
  // 게시물 파기(ExternalPosts.disposeDue)의 DB 몫. 기한과 캡처 파일은 fraud-evidence-http·external-post-retention 시험이 본다
  const posts = new DrizzleFraudEvidenceStore(live['ops-svc']);
  for (const p of await posts.listDisposablePosts(ENDED_EVENT, 10)) await posts.erasePost(p.postId, NOW);

  // 4) Outbox의 사건을 소비자 처리기로 보낸다(두 번 받아도 같다)
  const handler = new DataErasedEventsHandler(new DrizzleErasureRecordStore(ops), copies, clock);
  records = [];
  for (const s of services) {
    const { rows } = await live[s].pool.query<{ msg_key: string; payload: Buffer }>('select msg_key, payload from outbox where topic = $1 order by id', [DATA_ERASED_TOPIC]);
    for (const [i, r] of [...rows, ...rows].entries()) {
      const event = handler.decode({ topic: DATA_ERASED_TOPIC, partition: 0, offset: String(i), key: r.msg_key, value: r.payload, headers: {} } as never);
      await handler.handle(event);
      if (i < rows.length && event.kind === 'record') records.push(event.record);
    }
  }
}, 300_000);

afterAll(async () => {
  await Promise.allSettled([ops, ...Object.values(live), ...Object.values(restored)].map((d) => d?.close()));
  pg?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('V-T32 파기 기록과 다시 지우기(실제 DB)', () => {
  test('V-T32 ① 목록의 모든 대상이 기록되고, 기록은 한 번씩이며 개인정보 원문이 없다', async () => {
    const expected = services.flatMap((s) => Object.keys(ERASURE_TARGETS[s]!).map((t) => `${s} ${t}`)).sort();
    expect([...new Set(records.map((r) => `${r.service} ${r.target}`))].sort()).toEqual(expected);
    expect(services.length).toBe(Object.keys(ERASURE_TARGETS).length);
    const { rows } = await ops.pool.query<{ n: number; text: string }>('select count(*)::int as n, jsonb_agg(to_jsonb(e))::text as text from erasure_record e');
    expect(rows[0]!.n).toBe(records.length);
    expect(rows[0]!.text).not.toMatch(/example\.com|홍|\+82/);
    expect(rows[0]!.text).toContain(GONE);
    expect(rows[0]!.text).not.toContain(KEPT);
  });

  test('V-T32 ② 되살린 DB에는 개인정보가 다시 보이고, 미리 보기는 아무것도 바꾸지 않는다', async () => {
    const emailOf = async () => (await restored['identity-svc'].pool.query('select email from account where id = $1', [GONE])).rows;
    expect(await emailOf()).toEqual([{ email: EMAIL }]);
    const before = await contentOf(restored['identity-svc'], 'identity-svc');
    const plan = await job('identity-svc').preview('identity-svc', RESTORED_TO);
    expect(plan.pending).toBeGreaterThan(0);
    expect(plan).toMatchObject({ records: 5, refs: 5, targets: { account: 1, 'booth-reverification': 1, 'staff-assignment': 1, verification: 1, 'verification-record': 1 } });
    expect(await contentOf(restored['identity-svc'], 'identity-svc')).toEqual(before);
  });

  test('V-T32 ②-2 입장 기록은 조각째 뗀 것과 회차의 행을 지운 것이 따로 기록되고, 되살린 DB에는 다시 보인다', async () => {
    const refsOf = (target: string) => records.filter((r) => r.target === target).flatMap((r) => r.refs).sort();
    const monthOf = (eventId: string) => new Date(Number.parseInt(eventId.replaceAll('-', '').slice(0, 12), 16) + 9 * 3_600_000).toISOString().slice(0, 7).replace('-', '');
    for (const [target, table] of [['scan-event', 'scan_event'], ['scanner-change', 'scanner_change']]) {
      expect(refsOf(target!)).toEqual([SCANS.dropped, SCANS.late].map((e) => `${table}_p${monthOf(e)}`).sort());
      expect(refsOf(`${target}-rows`)).toEqual([SCANS.mixed, SCANS.odd].sort());
      const { rows } = await restored['ticket-svc'].pool.query<{ e: string; p: string }>(`select event_id::text as e, tableoid::regclass::text as p from ${table}`);
      expect(rows.map((r) => r.e).filter((e) => e !== STAFFED).sort()).toEqual(Object.values(SCANS).sort());
      expect(rows.find((r) => r.e === SCANS.late)!.p).toBe(`${table}_default`);
    }
  });

  test('V-T32 ⑤ 승인이 모자라거나 계획·DB·시점이 다르면 아무것도 지우지 않는다', async () => {
    const run = job('identity-svc');
    const { plan } = await run.preview('identity-svc', RESTORED_TO);
    const before = await contentOf(restored['identity-svc'], 'identity-svc');
    const one = APPROVED.requestedBy;
    await expect(run.execute('identity-svc', RESTORED_TO, { plan, requestedBy: one, approvedBy: one.toUpperCase() })).rejects.toThrow(/두 사람/);
    await expect(run.execute('identity-svc', RESTORED_TO, { plan, requestedBy: one, approvedBy: '' })).rejects.toThrow(ErasureRefused);
    await expect(run.execute('identity-svc', RESTORED_TO, { plan: '0'.repeat(64), ...APPROVED })).rejects.toThrow(/미리 보기부터/);
    await expect(run.execute('core-svc', RESTORED_TO, { plan, ...APPROVED })).rejects.toThrow(/의 것이 아니다/);
    await expect(run.preview('trust-svc', RESTORED_TO)).rejects.toThrow(RangeError);
    await expect(run.preview('identity-svc', new Date(NOW + DAY).toISOString())).rejects.toThrow(/지난 시각/);
    expect(await contentOf(restored['identity-svc'], 'identity-svc')).toEqual(before);
    expect((await ops.pool.query('select 1 from erasure_reapply_run')).rowCount).toBe(0);
  });

  test('V-T32 ③ 다시 지우면 살아 있는 DB와 같아지고, 한 번 더 돌려도 그대로다', async () => {
    for (const s of services) {
      const run = job(s);
      const plan = await run.preview(s, RESTORED_TO);
      expect(plan.pending, s).toBeGreaterThan(0);
      const done = await run.execute(s, RESTORED_TO, { plan: plan.plan, ...APPROVED });
      expect(done, s).toMatchObject({ result: 'SUCCESS', records: plan.records, applied: plan.records, remaining: 0 });
      expect(done.changed, s).toBeGreaterThan(0);
      expect(await contentOf(restored[s], s), s).toEqual(await contentOf(live[s], s));
      expect(await run.execute(s, RESTORED_TO, { plan: plan.plan, ...APPROVED }), s).toMatchObject({ result: 'SUCCESS', changed: 0, remaining: 0 });
    }
    // 처리 기록은 지우지 않고 보존 전용 표로 옮긴다
    expect((await restored['identity-svc'].pool.query('select 1 from retention.verification_record where account_id = $1', [GONE])).rowCount).toBe(1);
    for (const s of ['core-svc', 'ticket-svc'] as const) expect(await partitions(restored[s]), s).toEqual(await partitions(live[s]));
    // 입장 기록: 보전 표시가 있는 회차와 기한 안의 회차만 남는다
    for (const t of ['scan_event', 'scanner_change']) expect((await restored['ticket-svc'].pool.query<{ e: string }>(`select event_id::text as e from ${t} where event_id <> $1 order by 1`, [STAFFED])).rows.map((r) => r.e), t).toEqual([SCANS.held, SCANS.fresh].sort());
    // 스태프 계정 ID는 스캔 기록을 남기고 그 칸만 비운다
    expect((await restored['ticket-svc'].pool.query('select staff_account_id from scan_event where event_id = $1', [STAFFED])).rows).toEqual([{ staff_account_id: null }]);
    expect((await restored['ticket-svc'].pool.query('select staff_account_id from paper_exchange_log where event_id = $1', [STAFFED])).rows).toEqual([{ staff_account_id: null }]);
    const boxOfficeStaff = await restored['purchase-svc'].pool.query('select seller_account_id as who from walkup_sale where event_id = $1 union all select actor_account_id from walkup_sale_event where event_id = $1 union all select actor_account_id from seat_reservation_event where event_id = $1', [BOX_OFFICE_SOLD]);
    expect(boxOfficeStaff.rows).toEqual([{ who: null }, { who: null }, { who: null }]);
    const { rows } = await ops.pool.query<{ result: string; n: number }>('select result, count(*)::int as n from erasure_reapply_run group by result');
    expect(rows).toEqual([{ result: 'SUCCESS', n: services.length * 2 }]);
  });

  test('V-T32 ⑥ ops DB가 옛날로 돌아가 기록을 잃어도 사본만으로 같은 계획이 나오고, 읽지 못한 사본이 있으면 멈춘다', async () => {
    const both = await job('identity-svc').preview('identity-svc', RESTORED_TO);
    expect(await job('identity-svc', [copies]).preview('identity-svc', RESTORED_TO)).toEqual(both);
    expect(() => job('identity-svc', [])).toThrow(ErasureRefused);
    const day = join(dir, 'erasures/v1', (await readdir(join(dir, 'erasures/v1')))[0]!);
    await writeFile(join(day, 'broken.json'), '{"eventKey":');
    await expect(job('identity-svc', [copies]).preview('identity-svc', RESTORED_TO)).rejects.toThrow(/사본을 읽지 못했다/);
    await rm(join(day, 'broken.json'));
  });

  test('V-T32 ⑦ 견주기는 지우고 적지 않은 것과 적고 지우지 못한 것을 찾는다', async () => {
    const db = live['identity-svc'];
    const later = fakeClock({ now: NOW + 2 * 3_600_000 });
    const from = new Date(NOW - 3_600_000).toISOString();
    const check = (sources: ConstructorParameters<typeof ErasureReapply>[1]) => new ErasureReapply(db, sources, () => later.now()).reconcile('identity-svc', from);
    const store = new DrizzleErasureRecordStore(ops);
    expect(await check([store])).toEqual({ notErased: [], notRecorded: [] });

    const verification = records.find((r) => r.target === 'verification')!;
    await seedRow(db, 'identity_verification', { account_id: GONE });
    expect(await check([store])).toEqual({ notErased: [verification.eventKey], notRecorded: [] });
    await db.pool.query('delete from identity_verification where account_id = $1', [GONE]);

    await db.pool.query(`update account set status = 'DELETED', deleted_at = $2 where id = $1`, [KEPT, new Date(NOW)]);
    expect(await check([store])).toEqual({ notErased: [], notRecorded: [KEPT] });
    const lost = { list: async (s: string, at: number) => (await store.list(s, at)).filter((r) => r.eventKey !== verification.eventKey), saveRun: async () => {} };
    expect((await check([lost])).notRecorded.sort()).toEqual([KEPT, verification.eventKey].sort());
  });

  test('V-T32 ⑧ API 역할은 넣기만 하고, 40일이 지나면 정비 역할이 ID만 비운다. 비운 기록으로는 다시 지우지 않는다', async () => {
    const asRole = async (role: string, text: string) => {
      const c = await ops.pool.connect();
      try {
        await c.query('begin');
        await c.query(`set local role ${role}`);
        return await c.query(text);
      } finally {
        await c.query('rollback');
        c.release();
      }
    };
    for (const role of ['ops_app', 'ops_purge_writer']) {
      for (const text of ['select refs from erasure_record', 'delete from erasure_record', 'update erasure_record set refs = null', 'select 1 from erasure_reapply_run']) await expect(asRole(role, text), `${role} ${text}`).rejects.toThrow(/permission denied/);
      const insert = `insert into erasure_record (event_key, service, target, basis, ref_kind, refs, ref_count, tables, erased_at, recorded_at)
        values ('${randomUUID()}', 'identity-svc', 'account', 'WITHDRAWAL', 'ACCOUNT', '{${randomUUID()}}', 1, '[]', now(), now()) on conflict (event_key) do nothing`;
      expect((await asRole(role, insert)).rowCount).toBe(1);
    }
    await expect(asRole('ops_maintenance', 'delete from erasure_record')).rejects.toThrow(/permission denied/);
    expect((await asRole('ops_maintenance', "update erasure_record set refs = null where erased_at < now() + interval '1 day' and refs is not null")).rowCount).toBe(records.length);

    const task = (now: number) => erasureRefsPurgeTask(ops, fakeClock({ now })).run();
    expect(await task(NOW + ERASURE_REFS_KEEP_MS)).toEqual({ purged: 0 });
    expect(await task(NOW + ERASURE_REFS_KEEP_MS + 1_000)).toEqual({ purged: records.length });
    const { rows } = await ops.pool.query<{ n: number }>('select sum(ref_count)::int as n from erasure_record where refs is null');
    expect(rows[0]!.n).toBe(records.reduce((n, r) => n + r.refs.length, 0));
    await expect(job('identity-svc', [new DrizzleErasureRecordStore(ops)]).preview('identity-svc', RESTORED_TO)).rejects.toThrow(/이미 비운/);
  });
});
