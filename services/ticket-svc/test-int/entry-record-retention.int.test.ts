// V-T32 입장에 딸린 계정 ID의 보존 기한(docs/data.md §6, ADR-0051·0173·0586)을 실제 PostgreSQL 18에서 정비 역할로 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { kst } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateTicket } from '../scripts/migrate.mjs';
import { entryRecordRetentionTasks } from '../src/entry-record-retention.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenance: Database;
let clock: ReturnType<typeof fakeClock>;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'ticket', migrate: migrateTicket });
  maintenance = createDatabase({ url: s.maintenanceUrl, applicationName: 'entry-retention-maintenance', max: 2 });
  clock = fakeClock({ now: kst(s.today, '04:30:00') });
}, 300_000);
afterAll(async () => {
  await maintenance?.close();
  await s?.close();
  container?.stop();
});
beforeEach(async () => {
  await s.admin.query('delete from ticket; delete from scan_event; delete from entry_close; delete from entry_record_hold; delete from fraud_transfer_lock; delete from event_entry_time; delete from outbox');
});

const run = (name: string) => entryRecordRetentionTasks(maintenance, clock).find((t) => t.name === name)!.run();
const records = async () =>
  (await s.admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq")).rows
    .map((r) => JSON.parse(r.payload.toString('utf8')) as { target: string; refs: string[] })
    .map((r) => [r.target, [...r.refs].sort()]);
const hold = (eventId: string) => s.admin.query("insert into entry_record_hold (event_id, reason) values ($1, 'DISPUTE')", [eventId]);

async function scannedEvent(o: { closedDaysAgo?: number; receivedDaysAgo: number }): Promise<string> {
  const eventId = randomUUID();
  const at = new Date(clock.now() - o.receivedDaysAgo * DAY);
  await s.admin.query(
    `insert into scan_event (id, event_id, ticket_id, scanner_device_id, staff_account_id, direction, method, result, scanned_at_device, known_seq, device_seq, received_at)
     values ($1, $2, $3, $4, $5, 'IN', 'QR', 'PASS', $6, 0, 1, $6)`,
    [randomUUID(), eventId, randomUUID(), randomUUID(), randomUUID(), at],
  );
  if (o.closedDaysAgo !== undefined) {
    await s.admin.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'TIMEOUT', $2)", [eventId, new Date(clock.now() - o.closedDaysAgo * DAY)]);
  }
  return eventId;
}

test('V-T32 스캔 속 스태프 ID ① 입장 마감(없으면 마지막 스캔) 뒤 1년이 지난 회차만 비우고, 보전 표시가 있으면 남기며, 스캔 기록은 지우지 않고 파기 기록을 남긴다', async () => {
  const closed = await scannedEvent({ closedDaysAgo: 367, receivedDaysAgo: 367 });
  const neverClosed = await scannedEvent({ receivedDaysAgo: 367 });
  const recent = await scannedEvent({ closedDaysAgo: 360, receivedDaysAgo: 367 });
  const held = await scannedEvent({ closedDaysAgo: 400, receivedDaysAgo: 400 });
  await hold(held);
  await run('scan-staff-retention');
  const left = (await s.admin.query<{ event_id: string; staff: boolean }>('select event_id, staff_account_id is not null as staff from scan_event')).rows;
  expect(Object.fromEntries(left.map((r) => [r.event_id, r.staff]))).toEqual({ [closed]: false, [neverClosed]: false, [recent]: true, [held]: true });
  expect(await records()).toEqual([['scan-event-staff', [closed, neverClosed].sort()]]);
  // 이미 비운 회차는 다시 적지 않는다
  await run('scan-staff-retention');
  expect(await records()).toHaveLength(1);
});

async function fraudLock(o: { startedDaysAgo?: number; expiredDaysAgo?: number; locked?: boolean }): Promise<string> {
  const [caseId, eventId] = [randomUUID(), randomUUID()];
  const ago = (days: number) => new Date(clock.now() - days * DAY);
  await s.admin.query('insert into fraud_transfer_lock (case_id, event_id, account_id, locked, version, expires_at, changed_at) values ($1, $2, $3, $4, 1, $5, $5)', [caseId, eventId, randomUUID(), o.locked ?? false, ago(o.expiredDaysAgo ?? 100)]);
  if (o.startedDaysAgo !== undefined) await s.admin.query('insert into event_entry_time (event_id, starts_at) values ($1, $2)', [eventId, ago(o.startedDaysAgo)]);
  return `${caseId}:${eventId}`;
}

test('V-T32 양도 잠금 ① 공연일 뒤 30일이 지난 풀린 잠금만 지운다. 잠긴 것, 30일 안, 보전 표시가 있는 회차는 남긴다', async () => {
  const due = await fraudLock({ startedDaysAgo: 31 });
  const unknownStart = await fraudLock({ expiredDaysAgo: 31 });
  const kept = [await fraudLock({ startedDaysAgo: 29 }), await fraudLock({ startedDaysAgo: 31, locked: true }), await fraudLock({ startedDaysAgo: 31 })];
  await hold(kept[2]!.split(':')[1]!);
  await run('fraud-transfer-lock-purge');
  const left = (await s.admin.query<{ id: string }>("select case_id::text || ':' || event_id::text as id from fraud_transfer_lock")).rows.map((r) => r.id);
  expect(left.sort()).toEqual([...kept].sort());
  expect(await records()).toEqual([['fraud-transfer-lock', [due, unknownStart].sort()]]);
});

test('[ASVS v5.0.0-13.2.2] V-T32 정비 역할은 스태프·잠긴 계정의 ID를 읽지 못하고, 기한 안의 회차는 함수가 비우지 않는다', async () => {
  const code = (text: string, values: unknown[] = []) => s.maintenance.query(text, values).then(() => 'ok', (e: { code?: string }) => e.code);
  expect(await code('select staff_account_id from scan_event')).toBe('42501');
  expect(await code('update scan_event set staff_account_id = null')).toBe('42501');
  expect(await code('select account_id from fraud_transfer_lock')).toBe('42501');
  const recent = await scannedEvent({ closedDaysAgo: 10, receivedDaysAgo: 10 });
  expect((await s.maintenance.query('select public.peaket_scan_staff_clear($1::uuid[])', [[recent]])).rows).toEqual([]);
  const appCode = await s.app.query('select public.peaket_scan_staff_due()').then(() => 'ok', (e: { code?: string }) => e.code);
  expect(appCode).toBe('42501');
  expect(await erasureFunctionAttempts(s.maintenance, { clock, service: 'ticket-svc', target: 'scan-event-staff', ref: anyRef() })).toEqual(EXPECTED_ERASURE_ATTEMPTS);
  expect(await erasureFunctionAttempts(s.maintenance, { clock, service: 'ticket-svc', target: 'fraud-transfer-lock', ref: `${anyRef()}:${anyRef()}` })).toEqual(EXPECTED_ERASURE_ATTEMPTS);
});

/** 종이로 바꿔 기록 한 줄이 있는 표. 회차를 돌려준다 */
async function exchangedEvent(loggedDaysAgo: number, eventId: string = randomUUID()): Promise<string> {
  const at = new Date(clock.now() - loggedDaysAgo * DAY);
  const ticketId = randomUUID();
  await s.admin.query(
    `insert into ticket (id, order_id, event_id, account_id, payer_account_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, transfer_pending, version, created_at, paper_issued_at)
     values ($1, $2, $3, $4, $4, $5, '동문', 'ISSUED', 0, 'q', 'k', false, 1, $6, $6)`,
    [ticketId, randomUUID(), eventId, randomUUID(), randomUUID(), at],
  );
  await s.app.query("insert into paper_exchange_log (id, ticket_id, event_id, action, staff_account_id, scanner_device_id, created_at) values ($1, $2, $3, 'EXCHANGED', $4, $5, $6)", [randomUUID(), ticketId, eventId, randomUUID(), randomUUID(), at]);
  return eventId;
}
const closeEvent = (eventId: string, daysAgo: number) => s.admin.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'TIMEOUT', $2)", [eventId, new Date(clock.now() - daysAgo * DAY)]);
const exchangeLogs = async () => (await s.admin.query('select event_id, action, scanner_device_id, created_at, ticket_id, staff_account_id from paper_exchange_log order by event_id')).rows as { event_id: string; staff_account_id: string | null }[];

test('V-T32 종이 교환 기록의 스태프 ID ① 입장 마감(없으면 마지막 스캔, 그것도 없으면 마지막 기록) 뒤 1년이 지난 회차만 비우고 나머지 칸은 남긴다. 보전 표시가 있으면 남긴다', async () => {
  const closed = await exchangedEvent(367);
  await closeEvent(closed, 367);
  const neverClosed = await exchangedEvent(367);
  const scannedLater = await exchangedEvent(400, await scannedEvent({ receivedDaysAgo: 360 }));
  const recent = await exchangedEvent(367);
  await closeEvent(recent, 360);
  const held = await exchangedEvent(400);
  await hold(held);
  const before = await exchangeLogs();
  await run('paper-exchange-staff-retention');
  const due = new Set([closed, neverClosed]);
  expect(await exchangeLogs()).toEqual(before.map((r) => (due.has(r.event_id) ? { ...r, staff_account_id: null } : r)));
  expect([scannedLater, recent, held].some((id) => due.has(id))).toBe(false);
  expect(await records()).toEqual([['paper-exchange-staff', [...due].sort()]]);
  // 이미 비운 회차는 다시 적지 않는다
  await run('paper-exchange-staff-retention');
  expect(await records()).toHaveLength(1);
});

test('[ASVS v5.0.0-13.2.2] V-T32 종이 교환 기록의 스태프 ID ② 정비 역할은 그 칸을 읽거나 바로 고치지 못하고 함수로 기한이 지난 회차만 비운다. 앱 역할은 함수도 부르지 못한다', async () => {
  const codeOf = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
  const recent = await exchangedEvent(10);
  for (const text of ['select staff_account_id from paper_exchange_log', 'update paper_exchange_log set staff_account_id = null', 'update paper_exchange_log set action = action']) expect(await codeOf(s.maintenance.query(text)), text).toBe('42501');
  expect((await s.maintenance.query('select public.peaket_paper_exchange_staff_clear($1::uuid[])', [[recent]])).rows).toEqual([]);
  for (const text of ['select public.peaket_paper_exchange_staff_due()', `select public.peaket_paper_exchange_staff_clear(array['${recent}']::uuid[])`, 'update paper_exchange_log set staff_account_id = null']) expect(await codeOf(s.app.query(text)), text).toBe('42501');
  expect((await exchangeLogs()).every((r) => r.staff_account_id !== null)).toBe(true);
  expect(await erasureFunctionAttempts(s.maintenance, { clock, service: 'ticket-svc', target: 'paper-exchange-staff', ref: anyRef() })).toEqual(EXPECTED_ERASURE_ATTEMPTS);
});

test('[ASVS v5.0.0-13.2.2] BX-T31 종이로 바꾼 기록은 정비 역할이 그 표를 지울 때만 함께 지워진다. 앱 역할은 기록도 표도 고치거나 지우지 못한다', async () => {
  const [ticketId, eventId, accountId, at] = [randomUUID(), randomUUID(), randomUUID(), new Date(clock.now())];
  await s.admin.query(
    `insert into ticket (id, order_id, event_id, account_id, payer_account_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, transfer_pending, version, created_at, paper_issued_at)
     values ($1, $2, $3, $4, $4, $5, '동문', 'ISSUED', 0, 'q', 'k', false, 1, $6, $6)`,
    [ticketId, randomUUID(), eventId, accountId, randomUUID(), at],
  );
  const addLog = (action: string) => s.app.query('insert into paper_exchange_log (id, ticket_id, event_id, action, staff_account_id, scanner_device_id, created_at) values ($1, $2, $3, $4, $5, $6, $7)', [randomUUID(), ticketId, eventId, action, randomUUID(), randomUUID(), at]);
  await addLog('EXCHANGED');
  await addLog('PRINTED');
  const codeOf = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
  for (const text of ['delete from paper_exchange_log', "update paper_exchange_log set action = 'PRINTED'", 'delete from ticket']) expect(await codeOf(s.app.query(text)), text).toBe('42501');
  expect(await codeOf(s.maintenance.query('delete from paper_exchange_log'))).toBe('42501');
  const logs = async () => (await s.admin.query('select 1 from paper_exchange_log where ticket_id = $1', [ticketId])).rows.length;
  expect(await logs()).toBe(2);
  // 이 무대의 표는 하나뿐이다. 정비 역할은 표의 칸을 읽지 못해 조건을 걸 수 없다
  expect((await s.maintenance.query('delete from ticket')).rowCount).toBe(1);
  expect(await logs()).toBe(0);
});
