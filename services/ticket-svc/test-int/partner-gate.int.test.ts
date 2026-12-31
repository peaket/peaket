// FR-066·FR-067 파트너 현장 운영 현황의 회차 요약 — 실제 PostgreSQL 18(DrizzleScannerGateStore.gateSummary).
// 메모리 짝은 test/partner-gate-http.test.ts다. 이 파일은 운영 어댑터의 SQL(구역별 입장·거부 사유·미처리 이상 표시·부스·예외 통과·마감)을 본다.
// 관제 입장 탭만 보는 집계(gateInsights, SCR-029, ADR-0653·0655)는 시간 창의 처음과 끝, 다른 회차가 섞이지 않는지를 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const SESSION = '0190f3a1-7c2e-7a00-8000-00000000b001';
const DEVICE = '0190f3a1-7c2e-7a00-8000-00000000b002';
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-00000000b003';

let pg: PostgresContainer;
let database: Database;
let store: DrizzleScannerGateStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-partner-gate-int', max: 4 });
  store = new DrizzleScannerGateStore(database);
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

async function ticket(eventId: string, gateZone: string): Promise<string> {
  const id = randomUUID();
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, $6, 'ACTIVE', 1, 'qr', 'hash', now())`,
    [id, randomUUID(), randomUUID(), eventId, randomUUID(), gateZone],
  );
  return id;
}

let deviceSeq = 0;
const scanOf = (eventId: string, ticketId: string, gateZone: string, atMs: number, over: Partial<ScanEventInput> = {}): ScanEventInput => ({
  id: randomUUID(),
  eventId,
  ticketId,
  scannerSessionId: SESSION,
  direction: 'IN',
  method: 'QR',
  result: 'PASS',
  gateZone,
  scannedAtDevice: new Date(atMs).toISOString(),
  knownSeq: 0,
  deviceSeq: ++deviceSeq,
  ...over,
});

describe('파트너 현장 운영 회차 요약(실제 PostgreSQL)', () => {
  test('구역별 입장·거부 사유·미처리 이상 표시·부스 재발급·예외 통과·마감을 센다', async () => {
    const eventId = randomUUID();
    const otherEvent = randomUUID();
    // 입장: 동문 2, 서문 1, 확인(VERIFY)은 입장 수에서 빠진다
    await store.acceptScans({
      eventId,
      deviceId: DEVICE,
      sessionId: SESSION,
      staffAccountId: ACCOUNT,
      scans: [
        scanOf(eventId, await ticket(eventId, '동문'), '동문', NOW - 8_000),
        scanOf(eventId, await ticket(eventId, '동문'), '동문', NOW - 7_900),
        scanOf(eventId, await ticket(eventId, '서문'), '서문', NOW - 7_800),
        scanOf(eventId, await ticket(eventId, '동문'), '동문', NOW - 7_700, { method: 'VERIFY' }),
      ],
      nowMs: NOW - 7_000,
    });
    // 같은 티켓 두 번 → ALREADY_IN 거부와 DUPLICATE 표시
    const dupTicket = await ticket(eventId, '동문');
    const dup = await store.acceptScans({
      eventId,
      deviceId: DEVICE,
      sessionId: SESSION,
      scans: [scanOf(eventId, dupTicket, '동문', NOW - 6_000), scanOf(eventId, dupTicket, '동문', NOW - 5_900)],
      nowMs: NOW - 5_000,
    });
    const duplicateFlag = dup.flags.find((f) => f.kind === 'DUPLICATE')!;
    // 예외 통과 → OVERRIDE_REVIEW와 overrideCount
    await store.acceptScans({
      eventId,
      deviceId: DEVICE,
      sessionId: SESSION,
      staffAccountId: ACCOUNT,
      scans: [scanOf(eventId, await ticket(eventId, '동문'), '동문', NOW - 4_000, { method: 'OVERRIDE', overrideNote: '액정 파손' })],
      nowMs: NOW - 3_000,
    });
    await store.resolveFlag({ eventId, flagId: duplicateFlag.flagId, status: 'OK', note: '정상 확인', resolvedBy: ACCOUNT, nowMs: NOW - 2_000 });

    const usedTicket = await ticket(eventId, '동문');
    await database.pool.query(
      `insert into booth_authorization (id, ticket_id, event_id, booth_code_hash, status, day_key, requested_at, code_expires_at, used_at)
       values ($1, $2, $3, 'hash', 'USED', '2026-12-01', now(), now(), now())`,
      [randomUUID(), usedTicket, eventId],
    );
    await database.pool.query(
      `insert into booth_authorization (id, ticket_id, event_id, booth_code_hash, status, day_key, requested_at, code_expires_at)
       values ($1, $2, $3, 'hash', 'PENDING', '2026-12-01', now(), now())`,
      [randomUUID(), usedTicket, eventId],
    );
    await database.pool.query(`insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'ALL_REPORTED', $2)`, [eventId, new Date(NOW - 1_500)]);
    // 다른 회차의 표시·부스·마감은 이 회차 집계에 섞이지 않는다
    const other = await store.acceptScans({
      eventId: otherEvent,
      deviceId: DEVICE,
      sessionId: SESSION,
      scans: [scanOf(otherEvent, await ticket(otherEvent, '동문'), '동문', NOW - 1_000)],
      nowMs: NOW - 900,
    });
    expect(other.flags).toHaveLength(0);

    const summary = await store.gateSummary(eventId);
    expect(summary.entriesByZone).toEqual({ 동문: 4, 서문: 1 });
    // 취소 접수·환불·무효 티켓은 입장할 수 없어 구역별 티켓 수에서 뺀다
    await database.pool.query(`update ticket set status = 'REFUNDED' where id = $1`, [dupTicket]);
    expect((await store.gateSummary(eventId)).ticketsByZone).toEqual({ 동문: 5, 서문: 1 });
    expect(summary.rejectsByReason).toEqual({ ALREADY_IN: 1 });
    expect(summary.openFlags).toBe(1);
    expect(summary.overrideCount).toBe(1);
    expect(summary.boothCount).toBe(1);
    expect(summary.entryClosedAtMs).toBe(NOW - 1_500);
    // I-T102 ③ 스태프마다 센다. 확인 스캔과 스태프를 모르는 기록(계정 없음)과 다른 회차는 넣지 않는다
    expect(await store.staffScanCounts({ eventId, accountIds: [ACCOUNT, randomUUID()] })).toEqual([{ accountId: ACCOUNT, scans: 3, overrides: 1 }]);
    expect(await store.staffScanCounts({ eventId: otherEvent, accountIds: [ACCOUNT] })).toEqual([]);
    expect(await store.gateSummary(otherEvent)).toEqual({ entriesByZone: { 동문: 1 }, ticketsByZone: { 동문: 1 }, rejectsByReason: {}, checksByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0 });
  });

  test('나갔다 다시 들어온 티켓은 한 번만 세고, 퇴장 기록 없는 재입장은 확인 필요로 센다', async () => {
    const eventId = randomUUID();
    const ticketId = await ticket(eventId, '동문');
    for (const [direction, atMs] of [
      ['IN', NOW - 4_000],
      ['OUT', NOW - 3_000],
      ['IN', NOW - 2_000],
      ['IN', NOW - 1_000],
    ] as const) {
      await store.acceptScans({ eventId, deviceId: DEVICE, sessionId: SESSION, reentryAllowed: true, scans: [scanOf(eventId, ticketId, '동문', atMs, { direction })], nowMs: atMs });
    }
    expect(await store.gateSummary(eventId)).toMatchObject({ entriesByZone: { 동문: 1 }, checksByReason: { NO_EXIT_RECORD: 1 }, rejectsByReason: {} });
  });
});

const MINUTE = 60_000;
/** 1분이 반쯤 지난 때. 추이의 마지막 점은 아직 차는 중인 이 1분이다 */
const NOW_INSIGHT = NOW + 30_000;

interface ScanRow {
  eventId: string;
  atMs: number;
  ticketId?: string;
  gateZone?: string;
  direction?: 'IN' | 'OUT';
  method?: 'QR' | 'OVERRIDE' | 'VERIFY';
  result?: 'PASS' | 'REJECT';
  staffAccountId?: string;
  receivedAtMs?: number;
}

/** 이미 판정이 끝난 기록 한 줄. 시간 경계를 1ms까지 맞추려고 판정을 거치지 않고 적는다 */
async function scanRow(o: ScanRow): Promise<void> {
  await database.pool.query(
    `insert into scan_event (id, event_id, ticket_id, scanner_device_id, staff_account_id, direction, method, result, reason, gate_zone, scanned_at_device, known_seq, device_seq, received_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $13)`,
    [
      randomUUID(),
      o.eventId,
      o.ticketId ?? randomUUID(),
      DEVICE,
      o.staffAccountId ?? null,
      o.direction ?? 'IN',
      o.method ?? 'QR',
      o.result ?? 'PASS',
      o.result === 'REJECT' ? 'ALREADY_IN' : null,
      o.gateZone ?? '동문',
      new Date(o.atMs),
      ++deviceSeq,
      new Date(o.receivedAtMs ?? o.atMs),
    ],
  );
}

describe('관제 입장 탭의 집계(실제 PostgreSQL)', () => {
  test('ADR-0653 최근 5분은 정확히 5분 전 기록을 빼고 지금 이 순간까지 세며, 다른 회차와 표 확인·나감은 세지 않는다', async () => {
    const [eventId, otherEvent] = [randomUUID(), randomUUID()];
    await scanRow({ eventId, atMs: NOW_INSIGHT - 5 * MINUTE });
    await scanRow({ eventId, atMs: NOW_INSIGHT - 5 * MINUTE + 1 });
    await scanRow({ eventId, atMs: NOW_INSIGHT });
    await scanRow({ eventId, atMs: NOW_INSIGHT + 1 });
    await scanRow({ eventId, atMs: NOW_INSIGHT - MINUTE, gateZone: '서문' });
    await scanRow({ eventId, atMs: NOW_INSIGHT - MINUTE, gateZone: '' });
    await scanRow({ eventId, atMs: NOW_INSIGHT - MINUTE, method: 'VERIFY' });
    await scanRow({ eventId, atMs: NOW_INSIGHT - MINUTE, direction: 'OUT' });
    await scanRow({ eventId, atMs: NOW_INSIGHT - MINUTE, result: 'REJECT' });
    await scanRow({ eventId: otherEvent, atMs: NOW_INSIGHT - MINUTE });

    expect((await store.gateInsights({ eventId, nowMs: NOW_INSIGHT })).recentEntriesByZone).toEqual({ 동문: 2, 서문: 1 });
    expect((await store.gateInsights({ eventId: otherEvent, nowMs: NOW_INSIGHT })).recentEntriesByZone).toEqual({ 동문: 1 });
  });

  test('ADR-0653 거부 뒤 정확히 10분까지 같은 표가 같은 방향의 QR로 통과한 거부만 오거부 후보다', async () => {
    const [eventId, otherEvent] = [randomUUID(), randomUUID()];
    const rejectedAt = NOW - 20 * MINUTE;
    const rejectThen = async (pass: Partial<ScanRow> & { atMs: number }) => {
      const ticketId = randomUUID();
      await scanRow({ eventId, ticketId, atMs: rejectedAt, result: 'REJECT' });
      await scanRow({ eventId, ticketId, ...pass });
    };
    await rejectThen({ atMs: rejectedAt + 10 * MINUTE });
    await rejectThen({ atMs: rejectedAt + 1 });
    await rejectThen({ atMs: rejectedAt + 10 * MINUTE + 1 });
    await rejectThen({ atMs: rejectedAt });
    await rejectThen({ atMs: rejectedAt + MINUTE, method: 'OVERRIDE' });
    await rejectThen({ atMs: rejectedAt + MINUTE, direction: 'OUT' });
    await rejectThen({ atMs: rejectedAt + MINUTE, eventId: otherEvent });

    expect((await store.gateInsights({ eventId, nowMs: NOW_INSIGHT })).falseRejectCandidates).toBe(2);
  });

  test('ADR-0655 구역별 1분 입장은 30칸이고 첫 순간과 1분이 바뀌는 순간을 제 칸에 넣는다. 다시 들어온 것은 통과마다 세고 다른 회차는 섞지 않는다', async () => {
    const [eventId, otherEvent, returning] = [randomUUID(), randomUUID(), randomUUID()];
    const from = NOW - 29 * MINUTE;
    await scanRow({ eventId, atMs: from - 1 });
    await scanRow({ eventId, atMs: from });
    await scanRow({ eventId, atMs: from + MINUTE - 1 });
    await scanRow({ eventId, atMs: from + MINUTE });
    await scanRow({ eventId, atMs: NOW_INSIGHT });
    await scanRow({ eventId, atMs: NOW_INSIGHT + 1 });
    await scanRow({ eventId, atMs: from + 5 * MINUTE, gateZone: '서문', ticketId: returning });
    await scanRow({ eventId, atMs: from + 6 * MINUTE, gateZone: '서문', ticketId: returning, direction: 'OUT' });
    await scanRow({ eventId, atMs: from + 7 * MINUTE, gateZone: '서문', ticketId: returning });
    await scanRow({ eventId: otherEvent, atMs: from + 2 * MINUTE });

    const line = (counts: Record<number, number>) => Array.from({ length: 30 }, (_, minute) => counts[minute] ?? 0);
    expect((await store.gateInsights({ eventId, nowMs: NOW_INSIGHT })).entryTrend).toEqual({
      fromMs: from,
      stepSeconds: 60,
      zones: { 동문: line({ 0: 2, 1: 1, 29: 1 }), 서문: line({ 5: 1, 7: 1 }) },
    });
    expect((await store.gateInsights({ eventId: otherEvent, nowMs: NOW_INSIGHT })).entryTrend.zones).toEqual({ 동문: line({ 2: 1 }) });
  });

  test('ADR-0653 예외 통과는 처음 올린 차례로 책임자마다, 늦은 첫 키는 입장 시작 순간부터, 미보고 기기는 마감 뒤 보고가 없는 것만 센다', async () => {
    const [eventId, otherEvent, first, second] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    // 서버가 받은 차례가 기준이다. 기기가 찍은 시각은 거꾸로다
    await scanRow({ eventId, atMs: NOW - 1_000, receivedAtMs: NOW - 900, method: 'OVERRIDE', staffAccountId: first });
    await scanRow({ eventId, atMs: NOW - 5_000, receivedAtMs: NOW - 800, method: 'OVERRIDE', staffAccountId: second });
    await scanRow({ eventId, atMs: NOW - 4_000, receivedAtMs: NOW - 700, method: 'OVERRIDE', staffAccountId: second });
    await scanRow({ eventId: otherEvent, atMs: NOW - 4_000, method: 'OVERRIDE', staffAccountId: first });

    const entryOpensAtMs = NOW - 60 * MINUTE;
    const key = async (ticketId: string, atMs: number, revoked = false) =>
      database.pool.query(`insert into device_key (id, ticket_id, key_id, public_key, reason, registered_at, revoked_at) values ($1, $2, $3, $4, 'ISSUE', $5, $6)`, [
        randomUUID(),
        ticketId,
        Buffer.from(randomUUID().replaceAll('-', '').slice(0, 16), 'hex'),
        Buffer.alloc(33, 2),
        new Date(atMs),
        revoked ? new Date(atMs + 1) : null,
      ]);
    await key(await ticket(eventId, '동문'), entryOpensAtMs - 1);
    await key(await ticket(eventId, '동문'), entryOpensAtMs);
    // 시작 전에 첫 키를 받고 시작 뒤 다시 받은 표는 늦은 것이 아니다
    const reissued = await ticket(eventId, '동문');
    await key(reissued, entryOpensAtMs - MINUTE, true);
    await key(reissued, entryOpensAtMs + MINUTE);
    await ticket(eventId, '동문');
    const refunded = await ticket(eventId, '동문');
    await key(refunded, entryOpensAtMs + MINUTE);
    await database.pool.query(`update ticket set status = 'REFUNDED' where id = $1`, [refunded]);
    await key(await ticket(otherEvent, '동문'), entryOpensAtMs + MINUTE);

    const closedAt = NOW - 10 * MINUTE;
    const unreported = async (event: string, report?: { atMs: number; pending: number }) => {
      const deviceId = randomUUID();
      await database.pool.query('insert into scanner_unreported_case (event_id, scanner_device_id, event_key, created_at) values ($1, $2, $3, $4)', [event, deviceId, randomUUID(), new Date(closedAt)]);
      if (report) await database.pool.query('insert into scanner_queue_report (event_id, scanner_device_id, pending_uploads, reported_at) values ($1, $2, $3, $4)', [event, deviceId, report.pending, new Date(report.atMs)]);
    };
    await unreported(eventId);
    await unreported(eventId, { atMs: closedAt - 1, pending: 0 });
    await unreported(eventId, { atMs: closedAt, pending: 1 });
    await unreported(eventId, { atMs: closedAt, pending: 0 });
    await unreported(otherEvent);

    const seen = await store.gateInsights({ eventId, nowMs: NOW_INSIGHT, entryOpensAtMs });
    expect(seen.overridesByLead).toEqual([1, 2]);
    expect(seen.lateFirstKeys).toEqual({ count: 1, tickets: 4 });
    expect(seen.unreportedDevices).toBe(3);
    expect(await store.gateInsights({ eventId, nowMs: NOW_INSIGHT })).not.toHaveProperty('lateFirstKeys');
  });
});
