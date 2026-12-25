// O-T56 입장 스캔 기록·스캐너 변경분의 월 파티션(ADR-0588, docs/data.md §2 '파티션 표 규칙')을 실제 PostgreSQL 18에서 본다.
// 저장은 실제 저장소를 앱 역할(ticket_app)로, 정비는 릴레이가 넘기는 일을 정비 역할(ticket_maintenance)로 돌린다. 무대는 packages/platform/test-int/partition-service-stage.ts다.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database, fakeClock, maintenanceMetrics, uuidv7 } from '@peaket/platform';
import { runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { kst, urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleEntryRecordHolds } from '../src/modules/scanner/adapters/db/drizzle-entry-record-holds.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { scanPartitionTasks } from '../src/scan-partitions.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (text: string): number => Date.parse(`${text}+09:00`);
/** 그 시각에 만든 회차 ID(UUIDv7) */
const eventAt = (ms: number): string => uuidv7(fakeClock({ now: ms }));
const DEVICE = randomUUID();
const SESSION = randomUUID();

let container: PostgresContainer | undefined;
let s: ServiceStage;
let app: Database;
let maintenance: Database;
let store: DrizzleScannerGateStore;
/** 정비 시간 안의 오늘(DB 시계) */
let clock: ReturnType<typeof fakeClock>;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'ticket', migrate: migrateTicket });
  app = createDatabase({ url: urlOf(container.url, 'partition_functions', s.logins.app), applicationName: 'scan-partitions-app', max: 8 });
  maintenance = createDatabase({ url: s.maintenanceUrl, applicationName: 'scan-partitions-maintenance', max: 2 });
  store = new DrizzleScannerGateStore(app);
  clock = fakeClock({ now: kst(s.today, '04:30:00') });
}, 300_000);
afterAll(async () => {
  await app?.close();
  await maintenance?.close();
  await s?.close();
  container?.stop();
});

async function ticketOf(eventId: string, status = 'ACTIVE'): Promise<string> {
  const id = randomUUID();
  await s.admin.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, 'A', $6, 0, 'qr', 'hash', now())`,
    [id, randomUUID(), randomUUID(), eventId, randomUUID(), status],
  );
  return id;
}
let deviceSeq = 0;
const scanOf = (eventId: string, ticketId: string, at: number, more: Partial<ScanEventInput> = {}): ScanEventInput =>
  ({ id: randomUUID(), eventId, ticketId, scannerSessionId: SESSION, direction: 'IN', method: 'QR', result: 'PASS', scannedAtDevice: new Date(at).toISOString(), knownSeq: 0, deviceSeq: ++deviceSeq, gateZone: 'A', ...more }) as ScanEventInput;
const upload = (eventId: string, scans: ScanEventInput[], nowMs = Date.now()) => store.acceptScans({ eventId, deviceId: DEVICE, sessionId: SESSION, scans, nowMs });
const partitionOf = async (scanId: string): Promise<string[]> => (await s.admin.query<{ p: string }>('select tableoid::regclass::text as p from scan_event where id = $1', [scanId])).rows.map((r) => r.p);
const childrenOf = async (parent: string): Promise<string[]> =>
  (await s.admin.query<{ name: string }>('select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid where i.inhparent = $1::regclass order by 1', [parent])).rows.map((r) => r.name);
const run = async (names: RegExp) => {
  const gauges = new Map<string, { get(): Promise<{ values: { labels: Record<string, string>; value: number }[] }> }>();
  // type-escape: 지표를 이름으로 읽으려고 등록만 받는다 O-T56
  const metrics = maintenanceMetrics({ registerMetric: (m: { name: string }) => gauges.set(m.name, m as never) } as never, 'ticket-svc');
  const reports: Record<string, unknown> = {};
  for (const t of scanPartitionTasks(maintenance, clock, metrics)) if (names.test(t.name)) reports[t.name] = await t.run();
  const read = async (name: string) => Object.fromEntries((await gauges.get(name)!.get()).values.map((v) => [v.labels.table, v.value]));
  return { reports, read };
};

describe('저장은 파티션이 없어도 실패하지 않는다', () => {
  test('O-T56 ① 이번 달 회차는 그 달 파티션에, 만들지 않은 달과 UUIDv7이 아닌 회차는 기본 파티션에 저장된다', async () => {
    const month = `scan_event_p${s.today.slice(0, 7).replace('-', '')}`;
    const cases = [
      [eventAt(kst(s.today, '12:00:00')), month],
      [eventAt(KST('2022-05-10T12:00:00')), 'scan_event_default'],
      [eventAt(Date.now() + 400 * 86_400_000), 'scan_event_default'],
      [randomUUID(), 'scan_event_default'],
    ] as const;
    for (const [eventId, where] of cases) {
      const scan = scanOf(eventId, await ticketOf(eventId), Date.now());
      expect(await upload(eventId, [scan])).toMatchObject({ acceptedIds: [scan.id], duplicateIds: [], flags: [] });
      expect(await partitionOf(scan.id)).toEqual([where]);
      expect((await s.admin.query('select 1 from scanner_change where event_id = $1', [eventId])).rowCount).toBe(1);
    }
    expect(await childrenOf('scan_event')).toContain('scan_event_default');
    // 지난 12개월, 이번 달, 앞 3개월과 기본 파티션
    expect((await childrenOf('scan_event')).length).toBe(17);
    expect((await childrenOf('scanner_change')).length).toBe(17);
  });

  test('O-T56 ② 같은 스캔을 다시 올리거나 두 연결이 함께 올려도 한 번만 세고, 그사이 달 파티션으로 옮겨져도 그대로다', async () => {
    const eventId = eventAt(KST('2021-12-31T23:59:59.900'));
    const scan = scanOf(eventId, await ticketOf(eventId), Date.now());
    const both = await Promise.all([upload(eventId, [scan]), upload(eventId, [scan]), upload(eventId, [scan])]);
    expect(both.map((r) => r.acceptedIds)).toEqual([[scan.id], [scan.id], [scan.id]]);
    expect(both.flatMap((r) => r.duplicateIds)).toEqual([scan.id, scan.id]);
    expect(await partitionOf(scan.id)).toEqual(['scan_event_default']);
    await s.maintenance.query("select public.peaket_scan_partition_attach('scan_event', '2021-12-01')");
    expect(await partitionOf(scan.id)).toEqual(['scan_event_p202112']);
    expect(await upload(eventId, [scan])).toMatchObject({ acceptedIds: [scan.id], duplicateIds: [scan.id], flags: [] });
    expect((await s.admin.query('select 1 from scan_event where id = $1', [scan.id])).rowCount).toBe(1);
    expect((await s.admin.query('select 1 from scan_event_default where id = $1', [scan.id])).rowCount).toBe(0);
  });

  test('O-T56 ③ 달이 바뀌는 자정을 사이에 둔 두 입장은 늦게 올라와도 앞선 하나만 통과이고 뒤의 것이 중복이다', async () => {
    for (const eventId of [eventAt(kst(s.today, '01:00:00')), eventAt(KST('2022-05-11T00:00:00')), randomUUID()]) {
      const ticketId = await ticketOf(eventId);
      const before = scanOf(eventId, ticketId, KST('2026-11-30T23:59:58'));
      const after = scanOf(eventId, ticketId, KST('2026-12-01T00:00:03'));
      // 자정 뒤의 기록이 먼저 올라오고, 오프라인이던 기기의 자정 앞 기록이 나중에 온다
      expect((await upload(eventId, [after])).flags).toEqual([]);
      expect((await upload(eventId, [before])).flags.map((f) => f.kind)).toEqual(['DUPLICATE']);
      const rows = (await s.admin.query('select id, result, reason, flag from scan_event where event_id = $1 order by scanned_at_device', [eventId])).rows;
      expect(rows).toEqual([
        { id: before.id, result: 'PASS', reason: null, flag: 'NONE' },
        { id: after.id, result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' },
      ]);
    }
  });

  test('O-T56 ④ 달 파티션을 붙이고 행을 옮기는 동안 올린 스캔이 하나도 실패하지 않고 하나도 사라지지 않는다', async () => {
    const eventId = eventAt(KST('2022-08-15T12:00:00'));
    const tickets = await Promise.all(Array.from({ length: 120 }, () => ticketOf(eventId)));
    const scans = tickets.map((t) => scanOf(eventId, t, Date.now()));
    let attached = 0;
    const attach = (async () => {
      for (const parent of ['scan_event', 'scanner_change']) {
        for (;;) {
          try {
            const r = await s.maintenance.query<{ r: string }>('select public.peaket_scan_partition_attach($1, $2) as r', [parent, '2022-08-01']);
            attached += r.rows[0]!.r === 'created' ? 1 : 0;
            break;
          } catch (e) {
            // 저장과 겹치면 정비가 0.3초 만에 물러난다. 다른 오류는 실패다
            expect((e as { code?: string }).code).toBe('55P03');
          }
        }
      }
    })();
    const lanes = Array.from({ length: 6 }, async (_, lane) => {
      for (let i = lane; i < scans.length; i += 6) await upload(eventId, [scans[i]!]);
    });
    await Promise.all([attach, ...lanes]);
    expect(attached).toBe(2);
    const rows = (await s.admin.query<{ p: string; n: number }>('select tableoid::regclass::text as p, count(*)::int as n from scan_event where event_id = $1 group by 1', [eventId])).rows;
    expect(rows).toEqual([{ p: 'scan_event_p202208', n: 120 }]);
    // 변경 번호는 빠짐없이 1~120이다
    expect((await s.admin.query('select count(*)::int as n, min(seq)::int as a, max(seq)::int as b from scanner_change where event_id = $1', [eventId])).rows).toEqual([{ n: 120, a: 1, b: 120 }]);
  }, 60_000);
});

describe('정비', () => {
  test('O-T56 ⑤ 정비가 기본 파티션의 옛 달 행을 그 달로 옮기고, 옮기지 못한 행 수와 미리 만든 달 수를 지표로 낸다', async () => {
    const eventId = eventAt(KST('2022-02-28T23:59:59'));
    const scan = scanOf(eventId, await ticketOf(eventId), Date.now());
    await upload(eventId, [scan]);
    const { read } = await run(/-ensure$/);
    expect(await partitionOf(scan.id)).toEqual(['scan_event_p202202']);
    const left = (await s.admin.query<{ event_id: string }>('select event_id from scan_event_default')).rows;
    expect(left.length).toBeGreaterThan(0);
    expect((await read('partition_default_rows')).scan_event).toBe(left.length);
    expect(await read('partitions_ahead')).toEqual({ scan_event: 3, scanner_change: 3 });
    // 남은 것은 UUIDv7이 아니거나 6개월보다 먼 앞날의 회차뿐이다
    const until = Date.now() + 180 * 86_400_000;
    expect(left.filter((r) => { const ms = Number.parseInt(r.event_id.replaceAll('-', '').slice(0, 12), 16); return ms > Date.UTC(2020, 0, 1) && ms < until; })).toEqual([]);
  });

  test('O-T56 ⑥ 기한이 지난 파티션은 통째로 떼고, 보전 표시나 끝나지 않은 취소가 있는 회차가 섞이면 그 회차만 남기고, 기한 안이면 두며, 파기 기록을 남긴다 [ASVS v5.0.0-14.2.7]', async () => {
    const old = KST('2021-06-20T22:00:00');
    const seed = async (createdAt: number, o: { closedAt?: number; status?: string; hold?: boolean; receivedAt?: number }) => {
      const eventId = typeof createdAt === 'number' && createdAt > 0 ? eventAt(createdAt) : randomUUID();
      const scan = scanOf(eventId, await ticketOf(eventId, o.status), old);
      await upload(eventId, [scan], o.receivedAt ?? old);
      await s.admin.query('update scanner_change set created_at = $2 where event_id = $1', [eventId, new Date(o.receivedAt ?? old)]);
      if (o.closedAt) await s.admin.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'TIMEOUT', $2)", [eventId, new Date(o.closedAt)]);
      if (o.hold) await s.admin.query("insert into entry_record_hold (event_id, reason) values ($1, 'DISPUTE')", [eventId]);
      return { eventId, scanId: scan.id };
    };
    const gone = [await seed(KST('2021-02-03T00:00:00'), { closedAt: old }), await seed(KST('2021-02-27T00:00:00'), {})];
    const mixedGone = await seed(KST('2021-03-05T00:00:00'), { closedAt: old });
    const held = [await seed(KST('2021-03-06T00:00:00'), { closedAt: old, hold: true }), await seed(KST('2021-03-07T00:00:00'), { closedAt: old, status: 'CANCEL_REQUESTED' })];
    // 만든 달은 오래됐지만 입장 마감이 5년 안이다
    const recent = await seed(KST('2021-04-05T00:00:00'), { closedAt: Date.now() - 4 * 365 * 86_400_000 });
    const sameMonth = await seed(KST('2021-04-06T00:00:00'), { closedAt: old });
    const defaultGone = await seed(-1, {});
    await run(/-ensure$/);
    const { reports } = await run(/^scan_event-partitions-drop$/);
    expect(reports['scan_event-partitions-drop']).toMatchObject({ dropped: ['scan_event_p202102'], held: 2 });
    const parts = await childrenOf('scan_event');
    expect(parts).not.toContain('scan_event_p202102');
    expect(parts).toEqual(expect.arrayContaining(['scan_event_p202103', 'scan_event_p202104']));
    const kept = async (list: { scanId: string }[]) => Promise.all(list.map(async (x) => (await partitionOf(x.scanId)).length));
    expect(await kept([...gone, mixedGone, defaultGone])).toEqual([0, 0, 0, 0]);
    expect(await kept([...held, recent, sameMonth])).toEqual([1, 1, 1, 1]);
    const records = (await s.admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq")).rows.map((r) => JSON.parse(r.payload.toString('utf8')) as { target: string; refs: string[]; basis: string });
    expect(records.map((r) => [r.target, r.refs, r.basis])).toEqual([
      ['scan-event', ['scan_event_p202102'], 'RETENTION_EXPIRED'],
      ['scan-event-rows', [mixedGone.eventId], 'RETENTION_EXPIRED'],
      ['scan-event-rows', [defaultGone.eventId], 'RETENTION_EXPIRED'],
    ]);
    // 표시를 풀고 취소가 끝나면 다음 정비가 통째로 뗀다
    await s.admin.query('delete from entry_record_hold');
    await s.admin.query("update ticket set status = 'REFUNDED' where event_id = $1", [held[1]!.eventId]);
    expect((await run(/^scan_event-partitions-drop$/)).reports['scan_event-partitions-drop']).toMatchObject({ dropped: ['scan_event_p202103'], held: 0 });
    // 변경분은 마감 + 1년이다
    expect((await run(/^scanner_change-partitions-drop$/)).reports['scanner_change-partitions-drop']).toMatchObject({ dropped: expect.arrayContaining(['scanner_change_p202102', 'scanner_change_p202103', 'scanner_change_p202104']) });
  }, 60_000);

  test('V-T32 입장 기록 보전 ① 관제가 앱 역할로 건 표시는 기한이 지나도 그 회차의 기록을 남기고, 풀면 다음 정비가 지운다. 지운 뒤에는 걸 수 없다(ADR-0586)', async () => {
    const old = KST('2020-06-20T22:00:00');
    const holds = new DrizzleEntryRecordHolds(app, clock);
    const seed = async (createdAt: number) => {
      const eventId = eventAt(createdAt);
      const scan = scanOf(eventId, await ticketOf(eventId), old);
      await upload(eventId, [scan], old);
      await s.admin.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'TIMEOUT', $2)", [eventId, new Date(old)]);
      return { eventId, scanId: scan.id };
    };
    const [held, other] = [await seed(KST('2020-05-05T00:00:00')), await seed(KST('2020-05-06T00:00:00'))];
    expect(await holds.set('ENTRY_RECORD', held.eventId, 'INVESTIGATION')).toEqual({ state: 'PRESENT', targetId: held.eventId, hold: 'INVESTIGATION' });
    expect(await holds.set('ENTRY_RECORD', held.eventId, 'DISPUTE')).toMatchObject({ hold: 'DISPUTE' });
    await run(/-ensure$/);
    await run(/^scan_event-partitions-drop$/);
    expect([(await partitionOf(held.scanId)).length, (await partitionOf(other.scanId)).length]).toEqual([1, 0]);
    expect(await holds.set('ENTRY_RECORD', other.eventId, 'DISPUTE')).toEqual({ state: 'ERASED', targetId: other.eventId, hold: null });
    expect((await holds.set('ENTRY_RECORD', held.eventId, null)).hold).toBeNull();
    await run(/^scan_event-partitions-drop$/);
    expect(await partitionOf(held.scanId)).toEqual([]);
    expect((await s.admin.query('select 1 from entry_record_hold where event_id = any($1)', [[held.eventId, other.eventId]])).rows).toHaveLength(0);
    // 아직 기록이 없는 앞날의 회차에는 걸리고, 모르는 회차에는 걸리지 않는다
    const future = eventAt(Date.now());
    expect((await holds.find('ENTRY_RECORD', future)).state).toBe('NOT_FOUND');
    await s.admin.query("insert into ticket_event_start (event_id, starts_at) values ($1, now() + interval '30 days')", [future]);
    expect((await holds.set('ENTRY_RECORD', future, 'INVESTIGATION')).state).toBe('PRESENT');
    // 앱 역할은 건 때와 회차를 바꾸지 못한다
    for (const change of ['held_at = now()', 'event_id = gen_random_uuid()']) await expect(s.app.query(`update entry_record_hold set ${change}`), change).rejects.toMatchObject({ code: '42501' });
  }, 60_000);

  test('V-T32 입장 기록 보전 ③ 파티션을 떼기 직전에 표시가 걸리면 떼지 않고, 떼었다는 파기 기록도 남기지 않는다(ADR-0555, ADR-0586)', async () => {
    const old = KST('2020-06-20T22:00:00');
    const eventId = eventAt(KST('2020-04-05T00:00:00'));
    const scan = scanOf(eventId, await ticketOf(eventId), old);
    await upload(eventId, [scan], old);
    await run(/-ensure$/);
    expect(await partitionOf(scan.id)).toEqual(['scan_event_p202004']);
    const recorded = async () => (await s.admin.query("select 1 from outbox where topic = 'audit.data-erased' and convert_from(payload, 'UTF8') like '%scan_event_p202004%'")).rowCount;
    const holder = new pg.Client({ connectionString: s.ownerUrl });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query("select pg_advisory_xact_lock(hashtext('entry-record-hold'))");
      const purging = run(/^scan_event-partitions-drop$/);
      await expect.poll(async () => (await s.admin.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted")).rows[0].n, { timeout: 15_000 }).toBe(1);
      await holder.query("insert into entry_record_hold (event_id, reason) values ($1, 'INVESTIGATION')", [eventId]);
      await holder.query('commit');
      await purging;
    } finally {
      await holder.end();
    }
    expect([await partitionOf(scan.id), await recorded()]).toEqual([['scan_event_p202004'], 0]);
    await s.admin.query('delete from entry_record_hold where event_id = $1', [eventId]);
    await run(/^scan_event-partitions-drop$/);
    expect([await partitionOf(scan.id), await recorded()]).toEqual([[], 1]);
  }, 60_000);

  test('V-T32 입장 기록 보전 ② 정비가 회차를 고른 뒤에 표시가 걸리면 그 회차의 행을 지우지 않는다(ADR-0586)', async () => {
    const old = KST('2020-06-20T22:00:00');
    // UUIDv7이 아닌 회차라 기본 파티션에 남고, 정비는 행을 골라 지운다
    const eventId = randomUUID();
    const scan = scanOf(eventId, await ticketOf(eventId), old);
    await upload(eventId, [scan], old);
    const holder = new pg.Client({ connectionString: s.ownerUrl });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query("select pg_advisory_xact_lock(hashtext('entry-record-hold'))");
      const purging = run(/^scan_event-partitions-drop$/);
      await expect.poll(async () => (await s.admin.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted")).rows[0].n, { timeout: 15_000 }).toBe(1);
      await holder.query("insert into entry_record_hold (event_id, reason) values ($1, 'DISPUTE')", [eventId]);
      await holder.query('commit');
      await purging;
      expect(await partitionOf(scan.id)).toEqual(['scan_event_default']);
    } finally {
      await holder.end();
    }
  }, 60_000);

  test('[ASVS v5.0.0-13.2.2] O-T56 ⑦ 정비 역할은 회차 ID 밖의 칸을 읽지 못하고, 함수는 다른 표·범위 밖 날짜·기한 안의 파티션을 거절한다', async () => {
    const code = async (text: string, values: unknown[] = []) => s.maintenance.query(text, values).then(() => 'ok', (e: { code?: string }) => e.code);
    expect(await code('select ticket_id from scan_event limit 1')).toBe('42501');
    expect(await code('select payload from scanner_change limit 1')).toBe('42501');
    expect(await code('drop table scan_event_default')).toBe('42501');
    const attach = 'select public.peaket_scan_partition_attach($1, $2)';
    const drop = 'select public.peaket_scan_partition_drop($1, $2)';
    expect(await code(attach, ['ticket', '2026-01-01'])).toBe('22023');
    expect(await code(attach, ['scan_event', '2026-01-02'])).toBe('22023');
    expect(await code(attach, ['scan_event', '2019-12-01'])).toBe('22023');
    expect(await code(attach, ['scan_event', '2099-01-01'])).toBe('22023');
    expect(await code(drop, ['ticket', '2020-01-01'])).toBe('22023');
    expect(await code(drop, ['scan_event', `${s.today.slice(0, 7)}-01`])).toBe('22023');
    expect(await code("select * from public.peaket_scan_partition_events('ticket')")).toBe('22023');
    const appCode = await s.app.query(attach, ['scan_event', '2026-01-01']).then(() => 'ok', (e: { code?: string }) => e.code);
    expect(appCode).toBe('42501');
  });
});

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ 정비 역할은 Outbox에 정해 둔 입장 기록의 파기 기록만 적는다', async () => {
  for (const target of ['scan-event-rows', 'scanner-change-rows']) expect(await erasureFunctionAttempts(s.maintenance, { clock, service: 'ticket-svc', target, ref: anyRef() })).toEqual(EXPECTED_ERASURE_ATTEMPTS);
});

test('O-T56 ⑧ 나누기 전의 표에 있던 행은 하나도 잃지 않고 그 달 파티션으로 가며, 역할 SQL을 다시 적용하기 전에도 앱이 저장할 수 있다', async () => {
  const name = 'scan_partitions_upgrade';
  const migrations = fileURLToPath(new URL('../migrations', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'peaket-scan-partitions-'));
  await s.admin.query(`create database ${name}`);
  const url = new URL(container!.url);
  url.pathname = `/${name}`;
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  try {
    const files = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
    const copy = (until: string) => files.filter((f) => f <= until).forEach((f) => copyFileSync(join(migrations, f), join(dir, f)));
    const migrate = () => runMigrations({ client: c, dir, legacy: { table: 'ticket_migration', kind: 'name' }, log: () => undefined });
    copy('0039_zz');
    await migrate();
    const events = [eventAt(KST('2023-07-31T23:59:59.999')), eventAt(KST('2023-08-01T00:00:00')), eventAt(Date.now()), randomUUID()];
    for (const e of events) {
      await c.query(
        `insert into scan_event (id, event_id, ticket_id, scanner_device_id, direction, method, result, scanned_at_device, known_seq, device_seq, received_at, override_note, state_seq)
         select gen_random_uuid(), $1, gen_random_uuid(), gen_random_uuid(), 'IN', 'QR', 'PASS', now(), 0, g, now(), 'n' || g, g from generate_series(1, 50) g`,
        [e],
      );
      await c.query(`insert into scanner_change (event_id, seq, kind, payload, created_at) select $1, g, 'POLICY', jsonb_build_object('n', g), now() from generate_series(1, 50) g`, [e]);
    }
    const all = async (t: string) => (await c.query<{ h: string; n: number }>(`select count(*)::int as n, md5(string_agg(x, '|' order by x)) as h from (select row_to_json(r)::text as x from ${t} r) q`)).rows[0]!;
    const before = [await all('scan_event'), await all('scanner_change')];
    expect(before.map((b) => b.n)).toEqual([200, 200]);
    // 0040까지만 적용한 순간(역할 SQL 전)의 앱 권한
    copy('0040_zz');
    await migrate();
    const can = await c.query("select has_table_privilege('ticket_app', 'scan_event', 'INSERT') and has_table_privilege('ticket_app', 'scan_event', 'UPDATE') and has_table_privilege('ticket_app', 'scanner_change', 'INSERT') as ok");
    expect(can.rows).toEqual([{ ok: true }]);
    await migrateTicket(url.toString());
    expect([await all('scan_event'), await all('scanner_change')]).toEqual(before);
    const where = async () => (await c.query<{ p: string; n: number }>('select tableoid::regclass::text as p, count(*)::int as n from scan_event group by 1 order by 1')).rows;
    // 훅은 지난 12개월까지만 만든다. 더 옛 달과 UUIDv7이 아닌 회차는 기본 파티션에 남아 있다가 정비가 옮긴다
    expect(await where()).toEqual([{ p: 'scan_event_default', n: 150 }, { p: `scan_event_p${s.today.slice(0, 7).replace('-', '')}`, n: 50 }]);
    for (const day of ['2023-07-01', '2023-08-01']) await c.query("select public.peaket_scan_partition_attach('scan_event', $1)", [day]);
    expect((await where()).slice(0, 3)).toEqual([{ p: 'scan_event_default', n: 50 }, { p: 'scan_event_p202307', n: 50 }, { p: 'scan_event_p202308', n: 50 }]);
    expect(await all('scan_event')).toEqual(before[0]);
    expect((await c.query("select to_regclass('scan_event_id_key') as k")).rows).toEqual([{ k: null }]);
  } finally {
    await c.end();
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
