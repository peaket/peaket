// F-05-6 입장 기록 마감 저장소·배경 작업 통합 시험 — 실제 PostgreSQL 18(BUILD_ORDER GAT-180, O-T29 ①②④⑥).
// 정본: docs/features/offline-gate.md §7.3 'GAT-180 마감 규칙'(한 번만·업로드와 겹칠 때 회차 잠금 배타/공유·마감 뒤 도착은 받은 시각과 마감 행 기준·
// 마감 행과 미보고 건 행은 한 트랜잭션), docs/data.md entry_close·scanner_unreported_case·scanner_queue_report, 계획 docs/review/plans/F-05-6.md §4·§6.
// 1) 같은 저장소 계약(test/entry-close-store-contract.ts)을 실제 어댑터(DrizzleEntryCloseStore)에 돌린다(메모리 짝과 같은 시험).
// 2) 두 파드 흉내: DB 연결 풀이 다른 두 저장소 인스턴스·두 EntryCloseTick이 같은 회차를 동시에 판단한다(마감 행 하나·미보고 건 기기 수만큼).
// 3) 마감과 늦은 업로드 겹침: 진짜 시계로 Promise.all([tick.run(), acceptScans]) 20회.
// 4) 되돌림: 시험 트리거로 미보고 건 행 넣기를 한 번 실패시키면 마감 행도 남지 않는다(트리거가 실제로 돌았는지 시퀀스로 본다).
// 바깥 경계(core 판매 설정·core 알림·ops CS 건)는 포트를 implements한 대역이다. start() 조립과 실제 HTTP는 entry-close-start.int.test.ts가 본다.
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createDatabase, type Clock, type Database, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleScannerShiftStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-shift-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { DrizzleEntryTimeStore } from '../src/modules/ticket/adapters/db/event-entry-time.js';
import type { EntryCloseCoreSink, EntryCloseStore, ScannerCaseSink, ScannerEventPolicy, ScannerEventPolicyProvider } from '../src/modules/scanner/domain/ports.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { entryCloseStoreContract } from '../test/entry-close-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

type DrizzleModule = typeof import('../src/modules/scanner/adapters/db/drizzle-entry-close-store.js');
type TickModule = typeof import('../src/modules/scanner/application/entry-close.js');
const loadDrizzle = (): Promise<DrizzleModule> => import('../src/modules/scanner/adapters/db/drizzle-entry-close-store.js');
const loadTick = (): Promise<TickModule> => import('../src/modules/scanner/application/entry-close.js');

/** 정본 '역할 유효 끝은 ends_at + 2시간' */
const ROLE_END_AFTER_ENDS_MS = 7_200_000;
/** 정본 '24시간 [가정]' */
const UNREPORTED_WAIT_MS = 86_400_000;
const PROMOTER = '0190f3a1-7c2e-7a00-8000-0000000f0651';
const STAFF = '0190f3a1-7c2e-7a00-8000-0000000f0652';
const SESSION = '0190f3a1-7c2e-7a00-8000-0000000f0653';

const unreportedKey = (eventId: string, deviceId: string): string => {
  const h = createHash('sha256').update(`scanner-unreported:${eventId}:${deviceId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${'89ab'[Number.parseInt(h[16]!, 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

let pg: PostgresContainer;
let database: Database;
/** 두 번째 파드 흉내용 연결 풀 */
let database2: Database;

/** 회차의 티켓 하나(발권 때 받은 회차 시작). 티켓 ID를 돌려준다 */
async function seedEvent(eventId: string, startsAtMs: number): Promise<string> {
  const ticketId = randomUUID();
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, event_starts_at, created_at)
     values ($1, $2, $2, $3, $4, $5, '동문', 'ACTIVE', 1, 'qr', 'hash', $6, now())`,
    [ticketId, randomUUID(), randomUUID(), eventId, randomUUID(), new Date(startsAtMs)],
  );
  return ticketId;
}

async function loggedIn(eventId: string, devices: number, atMs: number): Promise<string[]> {
  const shifts = new DrizzleScannerShiftStore(database);
  const ids: string[] = [];
  for (let n = 0; n < devices; n++) {
    const deviceId = randomUUID();
    await shifts.putPlacement({ eventId, deviceId, gateZone: '동문', mode: 'IN', setBy: STAFF, atMs, expectedVersion: 0 });
    await shifts.reportReadiness({ eventId, deviceId, packageSeq: 1, clockOffsetMs: 0, pendingUploads: 0, reportedBy: STAFF, atMs });
    ids.push(deviceId);
  }
  return ids;
}

const rowsOf = async (table: 'entry_close' | 'scanner_unreported_case', eventId: string): Promise<number> =>
  Number((await database.pool.query(`select count(*)::int as n from ${table} where event_id = $1`, [eventId])).rows[0].n);

class Policy implements ScannerEventPolicyProvider {
  readonly ends = new Map<string, number>();
  async get(eventId: string): Promise<ScannerEventPolicy | undefined> {
    const endsAtMs = this.ends.get(eventId);
    return endsAtMs === undefined ? undefined : { promoterId: PROMOTER, reentryAllowed: false, endsAtMs };
  }
}
class Core implements EntryCloseCoreSink {
  async notify(_eventId: string, closedAtMs: number): Promise<{ ok: true; storedAtMs: number }> {
    return { ok: true, storedAtMs: closedAtMs };
  }
}
type CaseBody = Parameters<ScannerCaseSink['open']>[0];
class Cases implements ScannerCaseSink {
  readonly bodies: CaseBody[] = [];
  async open(c: CaseBody): Promise<boolean> {
    this.bodies.push(c);
    return true;
  }
}

async function tickOf(store: EntryCloseStore, policy: Policy, cases: Cases, clock: Clock) {
  const { EntryCloseTick } = await loadTick();
  return new EntryCloseTick({ store, policy, core: new Core(), cases, clock });
}

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-entry-close-int', max: 8 });
  database2 = createDatabase({ url: pg.url, applicationName: 'ticket-svc-entry-close-int-2', max: 8 });
}, 180_000);

afterAll(async () => {
  await database2?.close().catch(() => {});
  await database?.close().catch(() => {});
  pg?.stop();
});

entryCloseStoreContract('PostgreSQL', async () => {
  const { DrizzleEntryCloseStore } = await loadDrizzle();
  return {
    store: new DrizzleEntryCloseStore(database),
    shifts: new DrizzleScannerShiftStore(database),
    seedEvent: async (eventId, startsAtMs) => void (await seedEvent(eventId, startsAtMs)),
  };
});

describe('두 파드의 동시 판단(O-T29 ④)', () => {
  test('O-T29 ④ 연결 풀이 다른 두 저장소·두 배경 작업이 같은 회차를 20번 동시에 판단해도 회차마다 마감 행 1·미보고 건 행 3이고, ops가 받은 서로 다른 eventKey는 3이다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const ends = Date.parse('2026-11-20T12:17:43.219Z');
    const clock = fakeClock({ now: ends + ROLE_END_AFTER_ENDS_MS + UNREPORTED_WAIT_MS + 1 });
    const policy = new Policy();
    const cases = new Cases();
    const podA = await tickOf(new DrizzleEntryCloseStore(database), policy, cases, clock);
    const podB = await tickOf(new DrizzleEntryCloseStore(database2), policy, cases, clock);
    for (let round = 0; round < 20; round++) {
      const eventId = randomUUID();
      await seedEvent(eventId, ends - 3 * 3_600_000);
      const devices = await loggedIn(eventId, 3, ends - 3_600_000);
      policy.ends.set(eventId, ends);
      const [a, b] = await Promise.all([podA.run(), podB.run()]);
      expect(a.closed + b.closed, `회차 ${round}`).toBe(1);
      expect(await rowsOf('entry_close', eventId), `회차 ${round}`).toBe(1);
      expect(await rowsOf('scanner_unreported_case', eventId), `회차 ${round}`).toBe(3);
      const keys = new Set(cases.bodies.filter((c) => c.sourceId.startsWith(`${eventId}/`)).map((c) => c.eventKey));
      expect(keys, `회차 ${round}`).toEqual(new Set(devices.map((d) => unreportedKey(eventId, d))));
    }
  }, 120_000);
});

describe('연기한 회차의 마감(O-T29, R-T25, ADR-0543)', () => {
  test('O-T29 연기한 회차는 옛 날짜로 마감하지 않고, core 사본이 따라온 뒤 바뀐 끝 시각으로 마감한다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const HOUR = 3_600_000;
    const oldStart = Date.parse('2026-11-10T10:00:00.000Z');
    const newStart = oldStart + 168 * HOUR;
    const eventId = randomUUID();
    await seedEvent(eventId, oldStart);
    const transfers = new DrizzleTransferStore({ database, clock: fakeClock({ now: oldStart - HOUR }) });
    await transfers.withdrawForEvent({ eventId, reason: 'EVENT_POSTPONED', postponedToMs: newStart, nowMs: oldStart - HOUR });
    const clock = fakeClock({ now: oldStart + 5 * HOUR });
    const policy = new Policy();
    const tick = await tickOf(new DrizzleEntryCloseStore(database), policy, new Cases(), clock);
    const times = new DrizzleEntryTimeStore(database);

    policy.ends.set(eventId, oldStart + 2 * HOUR); // core 사본이 아직 옛 끝 시각이다
    await tick.run();
    expect(await rowsOf('entry_close', eventId), '옛 날짜가 지난 뒤').toBe(0);
    clock.advance(168 * HOUR);
    await tick.run();
    expect(await rowsOf('entry_close', eventId), '바뀐 날짜가 지났지만 사본은 옛 시각').toBe(0);

    policy.ends.set(eventId, newStart + 2 * HOUR);
    await times.refresh(eventId, { eventStartsAtMs: newStart });
    await tick.run();
    expect((await database.pool.query('select role_ends_at from entry_close where event_id = $1', [eventId])).rows).toEqual([{ role_ends_at: new Date(newStart + 2 * HOUR + ROLE_END_AFTER_ENDS_MS) }]);
  });
});

describe('마감과 늦은 업로드(O-T29 ④)', () => {
  const scanOf = (eventId: string, ticketId: string, atMs: number): ScanEventInput => ({
    id: randomUUID(),
    eventId,
    ticketId,
    scannerSessionId: SESSION,
    direction: 'IN',
    method: 'QR',
    result: 'PASS',
    gateZone: '동문',
    scannedAtDevice: new Date(atMs).toISOString(),
    knownSeq: 0,
    deviceSeq: 1,
  });
  const upload = (eventId: string, ticketId: string, scannedAtMs: number) =>
    new DrizzleScannerGateStore(database).acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scanOf(eventId, ticketId, scannedAtMs)], nowMs: Date.now() });
  const afterCloseFlags = async (eventId: string): Promise<number> =>
    Number((await database.pool.query(`select count(*)::int as n from gate_flag where event_id = $1 and kind = 'AFTER_CLOSE'`, [eventId])).rows[0].n);

  test('O-T29 ④ 마감 행이 생긴 뒤 올라온 기록은 저장되고 AFTER_CLOSE가 붙는다(보정 시각이 마감보다 10분 일러도 받은 시각이 기준)', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const eventId = randomUUID();
    const ticketId = await seedEvent(eventId, Date.now() - 5 * 3_600_000);
    const ends = Date.now() - ROLE_END_AFTER_ENDS_MS - 60_000;
    const store = new DrizzleEntryCloseStore(database);
    expect((await store.close({ eventId, nowMs: Date.now(), endsAtMs: ends, clockNow: () => Date.now() })).closed).toBe(true);
    const closedAt = (await store.closedAt(eventId))!;
    const res = await upload(eventId, ticketId, closedAt - 600_000);
    expect(res.acceptedIds).toHaveLength(1);
    expect(res.flags.map((f) => f.kind)).toContain('AFTER_CLOSE');
    expect(await afterCloseFlags(eventId)).toBe(1);
  });

  test('O-T29 ④ 마감 행이 없으면 core 사본의 마감 시각보다 보정 시각이 늦어도 AFTER_CLOSE가 붙지 않는다(ticket-svc 마감 행이 먼저)', async () => {
    const eventId = randomUUID();
    const ticketId = await seedEvent(eventId, Date.now() - 5 * 3_600_000);
    const scan = scanOf(eventId, ticketId, Date.now() - 1_000);
    const res = await new DrizzleScannerGateStore(database).acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: Date.now() });
    expect(res.acceptedIds).toEqual([scan.id]);
    expect(res.flags.map((f) => f.kind)).not.toContain('AFTER_CLOSE');
    expect(await afterCloseFlags(eventId)).toBe(0);
  });

  test('O-T29 ④ 진짜 시계로 마감 판단과 업로드를 20번 겹쳐도 기록은 늘 저장되고, AFTER_CLOSE가 없는 기록은 모두 받은 시각 ≤ 마감 시각이며 마감 행은 하나다', async () => {
    const policy = new Policy();
    const cases = new Cases();
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const tick = await tickOf(new DrizzleEntryCloseStore(database), policy, cases, systemClock);
    let afterClose = 0;
    for (let round = 0; round < 20; round++) {
      const eventId = randomUUID();
      const ticketId = await seedEvent(eventId, Date.now() - 5 * 3_600_000);
      policy.ends.set(eventId, Date.now() - ROLE_END_AFTER_ENDS_MS - 60_000);
      const scannedAt = Date.now() - 120_000;
      const [, res] = await Promise.all([tick.run(), upload(eventId, ticketId, scannedAt)]);
      expect(res.acceptedIds, `회차 ${round}`).toHaveLength(1);
      expect(await rowsOf('entry_close', eventId), `회차 ${round}`).toBe(1);
      const row = (
        await database.pool.query<{ received_at: Date; closed_at: Date }>(
          `select s.received_at, c.closed_at from scan_event s join entry_close c on c.event_id = s.event_id where s.event_id = $1`,
          [eventId],
        )
      ).rows;
      expect(row, `회차 ${round}`).toHaveLength(1);
      const flagged = await afterCloseFlags(eventId);
      afterClose += flagged;
      const ok = flagged === 1 || row[0]!.received_at.getTime() <= row[0]!.closed_at.getTime();
      expect({ round, ok, flagged, receivedAt: row[0]!.received_at.toISOString(), closedAt: row[0]!.closed_at.toISOString() }).toMatchObject({ ok: true });
    }
    // 겹침 결과는 두 갈래 가운데 무엇이든 될 수 있다. 표시 수는 기록 수를 넘지 않는다
    expect(afterClose).toBeLessThanOrEqual(20);
  }, 120_000);
});

describe('회차 잠금의 차례(O-T29 ④, 시험 리뷰 RV-01)', () => {
  // 시험 트리거가 그 회차의 entry_close(가)·scan_event(나) 넣기를(표마다 따로 고른다) 시험이 쥔 권고 잠금에서 기다리게 해, 한쪽 트랜잭션이 회차 잠금을 쥔 채 멈추게 한다.
  // 그동안 다른 쪽을 시작해 pg_stat_activity에서 그 연결이 잠금(Lock)을 기다리는지 조건으로 본다. 회차 잠금이 없으면 다른 쪽이 기다리지 않고 끝나 실패한다.
  const HOLD_CLOSE = 560_601;
  const HOLD_UPLOAD = 560_602;
  let closeDb: Database;
  let uploadDb: Database;
  let installed = false;

  /** 파티션 표의 트리거는 조각에서 돌아 TG_TABLE_NAME이 조각 이름이다(ADR-0588). 부모 이름으로 되돌려 견준다 */
  async function installHold(): Promise<void> {
    if (installed) return;
    await database.pool.query(`
      create table f056_hold_target (event_id uuid not null, tbl text not null, lock_key bigint not null, primary key (event_id, tbl));
      create function f056_hold() returns trigger language plpgsql as $$
      declare k bigint;
      begin
        select lock_key into k from f056_hold_target where event_id = new.event_id and tbl = regexp_replace(TG_TABLE_NAME, '_(p[0-9]{6}|default)$', '');
        if k is not null then
          perform pg_advisory_lock(k);
          perform pg_advisory_unlock(k);
        end if;
        return new;
      end $$;
      create trigger f056_hold_close before insert on entry_close for each row execute function f056_hold();
      create trigger f056_hold_scan before insert on scan_event for each row execute function f056_hold();
    `);
    installed = true;
  }

  /** 권고 잠금을 시험 연결이 쥔다. 돌려준 함수를 부르면 놓는다 */
  async function hold(key: number): Promise<() => Promise<void>> {
    const client = await database.pool.connect();
    await client.query('select pg_advisory_lock($1)', [key]);
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      await client.query('select pg_advisory_unlock($1)', [key]);
      client.release();
    };
  }

  const waitingOnLock = async (applicationName: string): Promise<number> =>
    Number((await database.pool.query(`select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'`, [applicationName])).rows[0].n);

  const scanOf = (eventId: string, ticketId: string, atMs: number): ScanEventInput => ({
    id: randomUUID(),
    eventId,
    ticketId,
    scannerSessionId: SESSION,
    direction: 'IN',
    method: 'QR',
    result: 'PASS',
    gateZone: '동문',
    scannedAtDevice: new Date(atMs).toISOString(),
    knownSeq: 0,
    deviceSeq: 1,
  });

  beforeAll(() => {
    closeDb = createDatabase({ url: pg.url, applicationName: 'f056-close', max: 2 });
    uploadDb = createDatabase({ url: pg.url, applicationName: 'f056-upload', max: 2 });
  });
  afterAll(async () => {
    await closeDb?.close().catch(() => {});
    await uploadDb?.close().catch(() => {});
  });

  test('O-T29 ④ (가) 마감 트랜잭션이 회차 잠금을 쥔 동안 올라온 업로드는 잠금을 기다리고, 마감이 커밋된 뒤 받아 AFTER_CLOSE가 붙는다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    await installHold();
    const eventId = randomUUID();
    const ticketId = await seedEvent(eventId, Date.now() - 5 * 3_600_000);
    await database.pool.query(`insert into f056_hold_target values ($1, 'entry_close', $2)`, [eventId, HOLD_CLOSE]);
    const release = await hold(HOLD_CLOSE);
    let closing: Promise<{ closed: boolean }> | undefined;
    let uploading: ReturnType<DrizzleScannerGateStore['acceptScans']> | undefined;
    // 단언이 떨어져도 권고 잠금을 풀고 멈춘 트랜잭션이 끝나게 한다(열린 자원 남기지 않기, 시험 리뷰 RV-16)
    try {
      const ends = Date.now() - ROLE_END_AFTER_ENDS_MS - 60_000;
      closing = new DrizzleEntryCloseStore(closeDb).close({ eventId, nowMs: Date.now(), endsAtMs: ends, clockNow: () => Date.now() });
      // 마감이 entry_close 넣기에서 멈췄다(회차 잠금은 이미 쥐었다)
      await expect.poll(() => waitingOnLock('f056-close'), { timeout: 10_000, interval: 50 }).toBe(1);
      uploading = new DrizzleScannerGateStore(uploadDb).acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scanOf(eventId, ticketId, Date.now() - 120_000)], nowMs: Date.now() });
      // 업로드는 회차 잠금(공유)을 기다린다. 잠금이 없으면 여기서 기다리지 않고 끝나 이 조건이 오지 않는다
      await expect.poll(() => waitingOnLock('f056-upload'), { timeout: 10_000, interval: 50 }).toBe(1);
      expect(await rowsOf('entry_close', eventId)).toBe(0);
      await release();
      expect((await closing).closed).toBe(true);
      const res = await uploading;
      expect(res.acceptedIds).toHaveLength(1);
      expect(res.flags.map((f) => f.kind)).toContain('AFTER_CLOSE');
    } finally {
      await release();
      await Promise.allSettled([closing, uploading]);
    }
  });

  test('O-T29 ④ (나) 업로드가 회차 잠금을 쥔 동안 시작한 마감은 잠금을 기다리고, 업로드가 먼저 커밋돼 그 기록은 표시 없이 받은 시각 ≤ 마감 시각이다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    await installHold();
    const eventId = randomUUID();
    const ticketId = await seedEvent(eventId, Date.now() - 5 * 3_600_000);
    await database.pool.query(`insert into f056_hold_target values ($1, 'scan_event', $2)`, [eventId, HOLD_UPLOAD]);
    const release = await hold(HOLD_UPLOAD);
    const scan = scanOf(eventId, ticketId, Date.now() - 120_000);
    let closing: Promise<{ closed: boolean }> | undefined;
    let uploading: ReturnType<DrizzleScannerGateStore['acceptScans']> | undefined;
    // 단언이 떨어져도 권고 잠금을 풀고 멈춘 트랜잭션이 끝나게 한다(시험 리뷰 RV-16)
    try {
      uploading = new DrizzleScannerGateStore(uploadDb).acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: Date.now() });
      await expect.poll(() => waitingOnLock('f056-upload'), { timeout: 10_000, interval: 50 }).toBe(1);
      const ends = Date.now() - ROLE_END_AFTER_ENDS_MS - 60_000;
      closing = new DrizzleEntryCloseStore(closeDb).close({ eventId, nowMs: Date.now(), endsAtMs: ends, clockNow: () => Date.now() });
      // 마감은 회차 잠금(배타)을 기다린다. 잠금이 없으면 바로 마감해 버린다
      await expect.poll(() => waitingOnLock('f056-close'), { timeout: 10_000, interval: 50 }).toBe(1);
      expect(await rowsOf('entry_close', eventId)).toBe(0);
      await release();
      const res = await uploading;
      expect(res.flags.map((f) => f.kind)).not.toContain('AFTER_CLOSE');
      expect((await closing).closed).toBe(true);
    } finally {
      await release();
      await Promise.allSettled([closing, uploading]);
    }
    const row = (await database.pool.query<{ received_at: Date; closed_at: Date }>('select s.received_at, c.closed_at from scan_event s join entry_close c on c.event_id = s.event_id where s.event_id = $1 and s.id = $2', [eventId, scan.id])).rows;
    expect(row).toHaveLength(1);
    expect(row[0]!.received_at.getTime()).toBeLessThanOrEqual(row[0]!.closed_at.getTime());
    expect(Number((await database.pool.query(`select count(*)::int as n from gate_flag where event_id = $1 and kind = 'AFTER_CLOSE'`, [eventId])).rows[0].n)).toBe(0);
  });
});

describe('같은 기기 보고 겹침의 행 수(O-T29 ⑤, 시험 리뷰 RV-05)', () => {
  test('O-T29 ⑤ 같은 (회차, 기기) 보고 둘을 10번 겹쳐 보내도 scanner_queue_report 그 기기 행은 늘 하나다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const ends = Date.parse('2026-11-22T12:17:43.219Z');
    for (let round = 0; round < 10; round++) {
      const eventId = randomUUID();
      await seedEvent(eventId, ends - 3 * 3_600_000);
      const [deviceId] = (await loggedIn(eventId, 1, ends - 3_600_000)) as [string];
      const a = new DrizzleEntryCloseStore(database);
      const b = new DrizzleEntryCloseStore(database2);
      const at = ends + ROLE_END_AFTER_ENDS_MS + 1;
      expect(await Promise.all([a.putQueueReport({ eventId, deviceId, pendingUploads: 0, nowMs: at }), b.putQueueReport({ eventId, deviceId, pendingUploads: 2, nowMs: at })]), `회차 ${round}`).toEqual(['stored', 'stored']);
      const n = Number((await database.pool.query('select count(*)::int as n from scanner_queue_report where event_id = $1 and scanner_device_id = $2', [eventId, deviceId])).rows[0].n);
      expect(n, `회차 ${round}`).toBe(1);
    }
  });
});

describe('되돌림(O-T29 ⑥)', () => {
  test('O-T29 ⑥ 미보고 건 행 넣기가 한 번 실패하면 같은 트랜잭션의 마감 행도 남지 않고(트리거 1회 실행), 다음 판단에서 마감 행·건 행이 함께 생긴다', async () => {
    const { DrizzleEntryCloseStore } = await loadDrizzle();
    const ends = Date.parse('2026-11-21T12:17:43.219Z');
    const now = ends + ROLE_END_AFTER_ENDS_MS + UNREPORTED_WAIT_MS;
    const eventId = randomUUID();
    await seedEvent(eventId, ends - 3 * 3_600_000);
    await loggedIn(eventId, 2, ends - 3_600_000);
    // 시퀀스는 거래 되돌림과 상관없이 오르므로 '한 번만'과 '실제로 돌았다'를 함께 본다
    await database.pool.query(`
      create table f056_fault_target (event_id uuid primary key);
      create sequence f056_fault_seq;
      create function f056_fail_case() returns trigger language plpgsql as $$
      begin
        if new.event_id in (select event_id from f056_fault_target) and nextval('f056_fault_seq') <= 1 then
          raise exception 'f056 fault: 미보고 건 행 넣기 실패';
        end if;
        return new;
      end $$;
      create trigger f056_fail_case before insert on scanner_unreported_case for each row execute function f056_fail_case();
    `);
    await database.pool.query('insert into f056_fault_target values ($1)', [eventId]);
    const store = new DrizzleEntryCloseStore(database);
    await expect(store.close({ eventId, nowMs: now, endsAtMs: ends, clockNow: () => now })).rejects.toThrow();
    const seq = (await database.pool.query<{ last_value: string; is_called: boolean }>('select last_value, is_called from f056_fault_seq')).rows[0]!;
    expect({ lastValue: Number(seq.last_value), isCalled: seq.is_called }).toEqual({ lastValue: 1, isCalled: true });
    expect(await rowsOf('entry_close', eventId)).toBe(0);
    expect(await rowsOf('scanner_unreported_case', eventId)).toBe(0);
    expect(await store.closedAt(eventId)).toBeUndefined();
    expect(await store.close({ eventId, nowMs: now + 60_000, endsAtMs: ends, clockNow: () => now + 60_000 })).toEqual({ closed: true, reason: 'TIMEOUT', closedAtMs: now + 60_000, unreported: 2 });
    expect(await rowsOf('entry_close', eventId)).toBe(1);
    expect(await rowsOf('scanner_unreported_case', eventId)).toBe(2);
  });
});

describe('마감 후보 고르기와 회차 목록(F-05-6 정리 IR-03)', () => {
  test('IR-03 후보 고르기는 회차 목록 (starts_at, event_id) 색인과 ticket (event_id) 색인을 탄다(EXPLAIN)', async () => {
    // 다른 시험의 회차와 섞이지 않게 아주 이른 시작을 쓴다(계약 시험은 1989·1991년, 여기는 1975년)
    const base = Date.parse('1975-04-05T06:07:08.000Z');
    const eventIds: string[] = [];
    for (let n = 0; n < 200; n++) {
      const eventId = randomUUID();
      eventIds.push(eventId);
      for (let k = 0; k < 3; k++) await seedEvent(eventId, base + n * 1_000);
    }
    // 절반은 이미 마감된 회차다. 후보 질의의 not exists가 entry_close 기본 키로 걸러 내는지 함께 본다
    for (const eventId of eventIds.filter((_, n) => n % 2 === 0)) {
      await database.pool.query(`insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'ALL_REPORTED', $2)`, [eventId, new Date(base + 999_999)]);
    }
    await database.pool.query('analyze ticket');
    await database.pool.query('analyze ticket_event_start');
    await database.pool.query('analyze entry_close');

    const { entryCloseCandidatesQuery } = await loadDrizzle();
    const rows = await database.transaction(async (tx) => {
      // 작은 시험 표에서도 색인을 타는지만 본다(docs/data.md §5.2 가벼운 판과 같은 방식)
      await tx.execute(sql`set local enable_seqscan = off`);
      const r = await tx.execute(sql`explain (format json) ${entryCloseCandidatesQuery({ nowMs: base + 300_000, limit: 50 })}`);
      return r.rows as unknown as Record<string, unknown>[];
    });
    const plan = JSON.stringify(rows[0]?.['QUERY PLAN']);
    expect(plan, '회차 목록 (starts_at, event_id) 색인').toContain('ticket_event_start_order_idx');
    expect(plan, 'ticket (event_id) 색인').toContain('ticket_event_idx');
    expect(plan, '큰 표 순차 스캔 없음').not.toContain('Seq Scan');
  }, 120_000);

  test('IR-03 회차 목록(ticket_event_start)은 발권 INSERT와 event_starts_at 고침을 따라간다', async () => {
    const base = Date.parse('2035-02-03T04:05:06.000Z');
    const eventId = randomUUID();
    const first = await seedEvent(eventId, base);
    await seedEvent(eventId, base + 1_000);
    const startsOf = async (): Promise<number | undefined> => {
      const r = await database.pool.query<{ starts_at: Date }>('select starts_at from ticket_event_start where event_id = $1', [eventId]);
      return r.rows[0]?.starts_at.getTime();
    };
    expect(await startsOf(), '발권 INSERT가 가장 이른 시작을 넣는다').toBe(base);
    // 이른 티켓을 뒤로 미루면 둘째 티켓의 시작이 남는다(트리거가 최솟값을 다시 센다)
    await database.pool.query('update ticket set event_starts_at = $1 where id = $2', [new Date(base + 2_000), first]);
    expect(await startsOf(), 'event_starts_at 고침을 따라간다').toBe(base + 1_000);
    // 다시 앞으로 당기면 요약도 당긴다
    await database.pool.query('update ticket set event_starts_at = $1 where id = $2', [new Date(base - 5_000), first]);
    expect(await startsOf(), '앞으로 당긴 고침도 따라간다').toBe(base - 5_000);
  });
});
