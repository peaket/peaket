// FR-066·FR-067 파트너 현장 운영 현황의 회차 요약 — 실제 PostgreSQL 18(DrizzleScannerGateStore.gateSummary).
// 메모리 짝은 test/partner-gate-http.test.ts다. 이 파일은 운영 어댑터의 SQL(구역별 입장·거부 사유·미처리 이상 표시·부스·예외 통과·마감)을 본다.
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
