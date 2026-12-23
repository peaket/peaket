// FIX-accept-after-scan-2026-12-24(GAT-050) 입장 스캔과 양도가 한 티켓에서 겹칠 때 하나만 성공한다. 실제 PostgreSQL 18과 Drizzle 저장소를 쓴다.
// 정본: docs/features/transfer-refund.md §3.1(행 잠금 안에서 하나만 성공)·§9 4번(스캔이 먼저면 수락 409), docs/features/offline-gate.md §5·§7.1·O-T18.
// 공연 시작 전에 들어간 보유자의 표를 받은 사람이 수락하면 한 장으로 두 명이 들어간다. 단위 짝은 test/accept-after-scan.test.ts다.
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-24T01:00:00.000Z');
const HOUR = 3_600_000;
const APP = 'ticket-svc-accept-after-scan';
const SESSION = '0193f2c0-0000-7000-8000-00000000a501';
const ZONE = '동문';

let pg: PostgresContainer;
let database: Database;
let gate: DrizzleScannerGateStore;
let transfers: DrizzleTransferStore;
let tickets: DrizzleTicketStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: APP, max: 12, connectionTimeoutMillis: 10_000 });
  const clock = fakeClock({ now: NOW });
  await ensureOutboxPartitions(database, clock, { daysAhead: 3 });
  gate = new DrizzleScannerGateStore(database);
  const deviceKeys = new DrizzleDeviceKeyStore({ database, changes: gate });
  transfers = new DrizzleTransferStore({ database, deviceKeys, clock });
  tickets = new DrizzleTicketStore({ database, deviceKeys, changes: gate });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => undefined);
  pg?.stop();
});

const q = async <T>(text: string, params: unknown[] = []): Promise<T[]> => (await database.pool.query(text, params)).rows as T[];

interface World {
  a: string;
  b: string;
  event: string;
  ticket: string;
  keyId: string;
}
/** 보유자 A의 유효한 입장 키가 있는 표 한 장(공연 시작은 10일 뒤) */
async function world(event: string = randomUUID()): Promise<World> {
  const key = Buffer.from(randomUUID().replaceAll('-', '').slice(0, 16), 'hex');
  const w = { a: randomUUID(), b: randomUUID(), event, ticket: randomUUID(), keyId: key.toString('base64url') };
  await q(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, event_starts_at, created_at)
     values ($1, $2, $2, $3, $4, $5, $6, 'ACTIVE', 1, 'qr', 'hash', $7, $8)`,
    [w.ticket, w.a, randomUUID(), event, randomUUID(), ZONE, new Date(NOW + 240 * HOUR), new Date(NOW)],
  );
  await q("insert into device_key (id, ticket_id, key_id, public_key, account_id, reason, registered_at) values ($1, $2, $3, $4, $5, 'ISSUE', $6)", [randomUUID(), w.ticket, key, Buffer.alloc(33, 2), w.a, new Date(NOW)]);
  return w;
}
let seq = 0;
const scanOf = (w: World): ScanEventInput => ({
  id: randomUUID(),
  eventId: w.event,
  ticketId: w.ticket,
  scannerSessionId: SESSION,
  direction: 'IN',
  method: 'QR',
  result: 'PASS',
  gateZone: ZONE,
  keyId: w.keyId,
  scannedAtDevice: new Date(NOW).toISOString(),
  knownSeq: 0,
  deviceSeq: ++seq,
});
const upload = (event: string, scans: ScanEventInput[]) => gate.acceptScans({ eventId: event, deviceId: randomUUID(), sessionId: SESSION, scans, nowMs: NOW });
const create = (w: World, offerId: string = randomUUID()) =>
  transfers.createOffer({ offerId, ticketId: w.ticket, fromAccountId: w.a, toAccountId: w.b, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW);
async function offer(w: World): Promise<string> {
  const offerId = randomUUID();
  expect((await create(w, offerId)).kind).toBe('CREATED');
  return offerId;
}
const accept = (w: World, offerId: string) => transfers.accept({ offerId, accountId: w.b, nowMs: NOW });
/** 표·요청·유효 키·스캔 판정을 한 번에 본다 */
async function stateOf(w: World, offerId?: string) {
  const [t] = await q<{ account_id: string; transfer_pending: boolean; version: number }>('select account_id, transfer_pending, version from ticket where id = $1', [w.ticket]);
  const [o] = await q<{ status: string }>('select status from transfer_offer where id = $1', [offerId ?? null]);
  const [k] = await q<{ n: number }>('select count(*)::int as n from device_key where ticket_id = $1 and revoked_at is null', [w.ticket]);
  const scans = await q<{ result: string; reason: string | null; flag: string }>('select result, reason, flag from scan_event where ticket_id = $1 order by device_seq', [w.ticket]);
  return { holder: t!.account_id === w.a ? 'A' : t!.account_id === w.b ? 'B' : t!.account_id, pending: t!.transfer_pending, version: Number(t!.version), offer: o?.status, activeKeys: k!.n, scans };
}

describe('입장 스캔과 양도(PostgreSQL)', () => {
  test('O-T18 R-T5 ① 스캔이 먼저면 수락은 ENTRY_STARTED이고 보유자·키·요청이 그대로다', async () => {
    const w = await world();
    const id = await offer(w);
    await upload(w.event, [scanOf(w)]);
    const before = await stateOf(w, id);
    expect(before).toMatchObject({ holder: 'A', pending: true, offer: 'OFFERED', activeKeys: 1, scans: [{ result: 'PASS', reason: null }] });
    expect(await accept(w, id)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(await stateOf(w, id)).toEqual(before);
  });

  test('O-T18 R-T5 ② 수락이 먼저면 그 뒤에 옛 보유자의 QR을 들여보낸 기록에 표시가 붙는다', async () => {
    const w = await world();
    const id = await offer(w);
    expect((await accept(w, id)).kind).toBe('OK');
    await upload(w.event, [scanOf(w)]);
    expect(await stateOf(w, id)).toMatchObject({ holder: 'B', offer: 'ACCEPTED', activeKeys: 0, scans: [{ result: 'PASS', reason: null, flag: 'STALE_VERSION' }] });
    // 처음 결과의 재생은 뒤에 온 스캔과 상관없다
    expect(await accept(w, id)).toMatchObject({ kind: 'OK', replayed: true });
  });

  test('O-T18 R-T5 ③ 둘을 동시에 60번 겹쳐도 둘 다 표시 없이 성공하지 않는다', async () => {
    for (let i = 0; i < 60; i += 1) {
      const w = await world();
      const id = await offer(w);
      // 먼저 보내는 쪽을 번갈아 바꾼다
      const scanFirst = i % 2 === 1 ? upload(w.event, [scanOf(w)]) : undefined;
      const accepting = accept(w, id);
      await (scanFirst ?? upload(w.event, [scanOf(w)]));
      const accepted = (await accepting).kind === 'OK';
      const s = await stateOf(w, id);
      const passed = s.scans[0]!.flag === 'NONE';
      expect({ accepted, passed }, `${i}번째`).toEqual({ accepted, passed: !accepted });
      expect(s.holder).toBe(accepted ? 'B' : 'A');
    }
  }, 60_000);

  test('O-T18 R-T5 ④ 수락이 커밋되기 전에 온 스캔은 표 잠금을 기다렸다가 폐기된 키의 기록으로 표시한다', async () => {
    const w = await world();
    const id = await offer(w);
    const other = await database.pool.connect();
    try {
      await other.query('begin');
      await other.query('select id from ticket where id = $1 for update', [w.ticket]);
      const uploading = upload(w.event, [scanOf(w)]);
      // 스캔이 이 표를 기다리는 것을 DB에서 본 뒤에 수락과 같은 변경을 커밋한다
      const waiting = async () => (await q<{ n: number }>("select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [APP]))[0]!.n;
      await expect.poll(waiting, { timeout: 5_000 }).toBe(1);
      await other.query('update device_key set revoked_at = $2 where ticket_id = $1', [w.ticket, new Date(NOW)]);
      await other.query("update ticket set account_id = $2, status = 'ACTIVE', transfer_pending = false where id = $1", [w.ticket, w.b]);
      await other.query("update transfer_offer set status = 'ACCEPTED', decided_at = $2 where id = $1", [id, new Date(NOW)]);
      await other.query('commit');
      await uploading;
    } finally {
      await other.query('rollback').catch(() => undefined);
      other.release();
    }
    expect((await stateOf(w, id)).scans).toEqual([{ result: 'PASS', reason: null, flag: 'STALE_VERSION' }]);
  });

  test('O-T18 R-T5 ⑤ 입장 기록이 있으면 새 양도 요청도 ENTRY_STARTED이고, 거부된 스캔과 나감 기록은 막지 않는다', async () => {
    const w = await world();
    await upload(w.event, [scanOf(w)]);
    expect(await create(w)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(await stateOf(w)).toMatchObject({ holder: 'A', pending: false });
    const other = await world();
    await upload(other.event, [{ ...scanOf(other), keyId: 'AAAAAAAAAAA' }, { ...scanOf(other), direction: 'OUT' }]);
    expect((await stateOf(other)).scans.map((s) => s.result)).toEqual(['REJECT', 'CHECK']);
    expect((await create(other)).kind).toBe('CREATED');
  });

  test('O-T18 R-T5 ⑥ 여러 표를 엇갈린 차례로 올리는 스캔이 회차 취소·탈퇴·연기 철회·만료 정비와 겹쳐도 교착이 없다', async () => {
    for (let round = 0; round < 15; round += 1) {
      const event = randomUUID();
      const account = randomUUID();
      const worlds: World[] = [];
      const ids: string[] = [];
      // 받은 요청이 모두 한 계정으로 모인다. 표 차례와 요청 차례는 서로 다르다(둘 다 무작위 ID)
      for (let k = 0; k < 8; k += 1) {
        const w = { ...(await world(event)), b: account };
        worlds.push(w);
        ids.push(await offer(w));
      }
      const jobs: Promise<unknown>[] = [
        upload(event, worlds.map(scanOf)),
        upload(event, [...worlds].reverse().map(scanOf)),
        transfers.processAccountWithdrawal({ accountId: account, nowMs: NOW }),
        transfers.withdrawForEvent({ eventId: event, reason: 'EVENT_POSTPONED', nowMs: NOW }),
        transfers.expireOffers(NOW + 49 * HOUR, 100),
        tickets.eventCancel({ eventId: event, cancellationRequestId: randomUUID(), nowMs: NOW, targets: worlds.map((w) => ({ ticketId: w.ticket, cancellationId: randomUUID() })) }),
        accept(worlds[round % 8]!, ids[round % 8]!),
      ];
      const failed = (await Promise.allSettled(jobs)).flatMap((s, k) => (s.status === 'rejected' ? [`${k}: ${String((s.reason as { cause?: unknown }).cause ?? s.reason)}`] : []));
      expect(failed, `${round}번째`).toEqual([]);
    }
  }, 120_000);
});
