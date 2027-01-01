// purchase-svc 릴레이가 실제로 넘긴 정비 일 가운데 정비 연결로 도는 것을 실제 정비 로그인으로 한 바퀴 돌린다(F-09-2, BAS-060 FMT ⑤, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한'(멱등 기록은 order_idempotency), docs/features/payment.md §3 '매일 주문 상태·이력 검사'.
// 릴레이 프로세스 띄우기만 대역으로 바꿔 넘긴 정비 일을 받는다. 정비 일과 DB는 진짜다.
import { type Clock, createDatabase, type Database, fakeClock, MaintenanceRunner, maintenanceMetrics, type MaintenanceMetrics, type MaintenanceTask, type OutboxRelayProcess, PlatformMetrics, startOutboxRelayProcess } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { idempotencyKeys, insertIdempotency, insertSnapshot, recorded, SNAPSHOT_PRIVILEGES, snapshotFacts, tablePrivileges } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { addDays, expectedLogins, kst, loginFacts, sqlstate, urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { startPurchaseRelay } from '../src/relay-app.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

vi.mock(import('@peaket/platform'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    // 진짜 프로세스처럼 리더 반복 조립을 한 번 부른다(정비 일의 로거가 거기서 생긴다, packages/platform/src/relay-process.ts). 반복은 켜지 않는다
    startOutboxRelayProcess: vi.fn<typeof startOutboxRelayProcess>(async (o) => {
      const registry = new real.PlatformMetrics(o.service).registry;
      const logger = real.createPlatformLogger({ service: o.service, env: 'ci', version: 'fmt', clock: o.clock ?? real.systemClock, level: 'fatal' });
      o.leaderLoops?.({ leader: { isLeader: () => true }, registry, logger, clock: o.clock ?? real.systemClock });
      // type-escape: 시험은 돌려준 프로세스의 stop만 쓰고, 진짜 프로세스는 Lease·Kafka가 있어야 뜬다(test-int/relay-app.int.test.ts가 띄운다) F-09-2
      return { registry, stop: async () => undefined } as unknown as OutboxRelayProcess;
    }),
  };
});

/** 서비스 역할 연결이나 좌석 Redis로 도는 일. 나머지는 모두 정비 연결로 돌려 본다(새 일이 조용히 빠지지 않게) */
const SERVICE_ROLE_TASKS = ['retire-seat-events', 'order-expiry-stale', 'order-buyer-separate', 'order-buyer-retention', 'withdrawn-buyer-purge', 'seat-hold-purge'];
const MAINTENANCE_TASKS = ['outbox-partitions-ensure', 'outbox-partitions-drop', 'idempotency-records-delete', 'held-events-delete', 'stat-snapshot', 'seat_hold-partitions-ensure', 'order-history-check', 'box-office-staff-retention'];

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDatabase: Database;
let serviceDatabase: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'purchase', migrate: migratePurchase });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('purchase'));
  maintenanceDatabase = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
  serviceDatabase = createDatabase({ url: urlOf(s.ownerUrl, new URL(s.ownerUrl).pathname.slice(1), s.logins.app), applicationName: 'maintenance-round-it-service', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDatabase?.close();
  await serviceDatabase?.close();
  await s?.close();
  container?.stop();
});

/** 어제 정오(한국 시각)에 만든 주문과 그 번호의 이력 한 줄. 번호가 1이 아니면 앞 이력이 빠진 것이라 검사가 어긋난 주문으로 센다 */
async function insertOrder(eventSeq: number): Promise<string> {
  const id = randomUUID();
  const at = new Date(kst(addDays(s.today, -1), '12:00:00'));
  // 주문과 이력은 한 트랜잭션이다(커밋 때 order_status_has_event가 상태에 맞는 이력이 있는지 본다)
  await s.owner.query('begin');
  await s.owner.query(
    `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, hold_id, purchase_session_id, created_at)
     values ($1, $2, $3, 'CREATED', 1000, $4, 'fmt', 'fmt', $5, 'v1', 'PICK', $6, 'fmt', $7)`,
    [id, randomUUID(), randomUUID(), eventSeq, randomUUID(), randomUUID(), at],
  );
  await s.owner.query(`insert into order_event (order_id, seq, to_status, cause, actor, occurred_at) values ($1, $2, 'CREATED', 'fmt', 'system:fmt', $3)`, [id, eventSeq, at]);
  await s.owner.query('commit');
  return id;
}

// type-escape: 조립은 이 연결들을 쓰지 않고 넘기기만 한다. 정비 일이 쓰면 TypeError로 실패한다 F-09-2
const unused = {} as never;

/** 릴레이를 조립해 넘긴 정비 일을 받는다. 정비 일이 쓸 DB 연결만 진짜로 준다 */
async function relayTasks(clock: Clock, databases: { maintenanceDatabase: Database; serviceDatabase: Database }) {
  const relay = await startPurchaseRelay({
    env: { PEAKET_ENV: 'ci' },
    clock,
    database: unused,
    ...databases,
    redis: unused,
    seatMap: unused,
    catalog: unused,
    outboxPublisher: unused,
    tradePublisher: unused,
    leaseApi: unused,
    holder: 'maintenance-round',
  });
  const given = vi.mocked(startOutboxRelayProcess).mock.lastCall![0].maintenanceTasks as (m: MaintenanceMetrics) => MaintenanceTask[];
  return { relay, tasks: given(maintenanceMetrics(new PlatformMetrics('purchase-svc').registry, 'purchase-svc')) };
}

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ⑤ purchase: 릴레이가 넘긴 정비 연결의 일 여덟이 정비 로그인으로 실패 없이 돌아 기한 지난 주문 멱등 기록·통계 스냅샷을 지우고, 어제 이력이 어긋난 주문 하나를 찾으며, 정비 로그인은 예매자 칸을 읽지 못한다', async () => {
  await insertIdempotency(s.owner, 'order_idempotency', 'CREATE_ORDER', '3 days');
  const keptKey = await insertIdempotency(s.owner, 'order_idempotency', 'CREATE_ORDER', '1 hour');
  await insertSnapshot(s.owner, 'fmt_old', '91 days');
  await insertSnapshot(s.owner, 'fmt_kept', '89 days');
  await insertOrder(1);
  const broken = await insertOrder(2);

  const now = kst(s.today, '04:30:00');
  const clock = fakeClock({ now });
  const { relay, tasks } = await relayTasks(clock, { maintenanceDatabase, serviceDatabase: unused });
  try {
    const round = recorded(tasks.filter((t) => !SERVICE_ROLE_TASKS.includes(t.name)));
    const { ran, failed } = await new MaintenanceRunner({ service: 'purchase-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
    expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: [...MAINTENANCE_TASKS].sort(), failed: [], failures: {} });
    expect(await idempotencyKeys(s.owner, 'order_idempotency')).toEqual([keptKey]);
    expect(await snapshotFacts(s.owner, ['fmt_old', 'fmt_kept'], now)).toEqual({ left: ['fmt_kept'], taken: ['index', 'table'] });
    expect(round.reports['order-history-check']).toMatchObject({ checked: 2, mismatched: [{ orderId: broken, lastSeq: 2, rows: 1 }] });
    const denied: Record<string, string> = {};
    for (const column of ['buyer_name', 'buyer_phone', 'account_id']) denied[column] = await sqlstate(s.maintenance, `select ${column} from purchase_order`);
    expect(denied).toEqual({ buyer_name: '42501', buyer_phone: '42501', account_id: '42501' });
  } finally {
    await relay.stop();
  }
}, 60_000);

test('[ASVS v5.0.0-13.2.2] S-T47 ⑨ 릴레이가 넘긴 탈퇴자 연결 지우기는 서비스 로그인으로 돌아 판매가 끝난 연결만 지우고, 정비 로그인은 그 표를 읽지도 지우지도 못한다', async () => {
  const now = kst(s.today, '04:30:00');
  const eventId = randomUUID();
  const [ended, kept] = [randomUUID(), randomUUID()];
  for (const [accountId, deleteAt] of [[ended, now], [kept, now + 1_000]] as const) {
    await s.owner.query('insert into purchase_quota (account_id, event_id, used, limit_count) values ($1, $2, 1, 4)', [accountId, eventId]);
    await s.owner.query('insert into withdrawn_buyer (event_id, pid, account_id, delete_at) values ($1, $2, $3, $4)', [eventId, `pid-${accountId}`, accountId, new Date(deleteAt)]);
  }
  const clock = fakeClock({ now });
  const { relay, tasks } = await relayTasks(clock, { maintenanceDatabase: unused, serviceDatabase });
  try {
    const round = recorded(tasks.filter((t) => t.name === 'withdrawn-buyer-purge'));
    const { ran, failed } = await new MaintenanceRunner({ service: 'purchase-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
    expect({ ran, failed, failures: round.failures }).toEqual({ ran: ['withdrawn-buyer-purge'], failed: [], failures: {} });
    expect((await s.owner.query('select account_id::text as id from withdrawn_buyer where event_id = $1', [eventId])).rows).toEqual([{ id: kept }]);
    expect([await sqlstate(s.maintenance, 'select pid from withdrawn_buyer'), await sqlstate(s.maintenance, 'delete from withdrawn_buyer')]).toEqual(['42501', '42501']);
  } finally {
    await relay.stop();
  }
}, 60_000);

test.each([
  ['order_event', { select: ['occurred_at', 'order_id', 'seq', 'to_status'], insert: [], update: [], delete: true, truncate: false }],
  ['purchase_order', { select: ['event_seq', 'id', 'status'], insert: [], update: [], delete: true, truncate: false }],
  ['stat_snapshot', SNAPSHOT_PRIVILEGES],
])('[ASVS v5.0.0-13.2.2] BAS-060 FMT ⑤ purchase: 정비 로그인이 %s에 가진 권한은 정비 일이 쓰는 칸뿐이다(모든 칸의 읽기·넣기·고치기와 지우기를 견준다)', async (table, want) => {
  expect(await tablePrivileges(s.admin, s.logins.maintenance.user, table)).toEqual(want);
});
