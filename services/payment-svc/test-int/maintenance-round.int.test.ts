// payment-svc 릴레이가 실제로 넘긴 정비 일 가운데 정비 연결로 도는 것을 실제 정비 로그인으로 한 바퀴 돌린다(F-09-2, BAS-060 FMT ④, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한'. 웹훅 수신 기록의 보관은 7일 [가정](docs/data.md webhook_receipt).
// 릴레이 프로세스 띄우기만 대역으로 바꿔 넘긴 정비 일을 받는다. 정비 일과 DB는 진짜다.
import { createDatabase, type Database, fakeClock, MaintenanceRunner, maintenanceMetrics, type MaintenanceMetrics, type MaintenanceTask, type OutboxRelayProcess, PlatformMetrics, startOutboxRelayProcess } from '@peaket/platform';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { recorded, tablePrivileges } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { expectedLogins, kst, loginFacts, sqlstate } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePayment } from '../scripts/migrate.mjs';
import { startPaymentRelay } from '../src/relay-app.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

vi.mock(import('@peaket/platform'), async (importOriginal) => ({
  ...(await importOriginal()),
  // type-escape: 조립이 돌려준 프로세스를 쓰지 않는다. 진짜 프로세스는 Lease·Kafka가 있어야 뜬다(test-int/payment-relay.int.test.ts가 띄운다) F-09-2
  startOutboxRelayProcess: vi.fn<typeof startOutboxRelayProcess>(async () => ({}) as unknown as OutboxRelayProcess),
}));

/** 서비스 역할 연결로 도는 일. 나머지는 모두 정비 연결로 돌려 본다(새 일이 조용히 빠지지 않게) */
const SERVICE_ROLE_TASKS = ['deposit-secret-hash-delete', 'reconciliation-seen-delete', 'payment-entry-trial-delete'];
const MAINTENANCE_TASKS = ['outbox-partitions-ensure', 'outbox-partitions-drop', 'payment-retention', 'webhook-receipts-delete'];

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDatabase: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'payment', migrate: migratePayment });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('payment'));
  maintenanceDatabase = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDatabase?.close();
  await s?.close();
  container?.stop();
});

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ④ payment: 릴레이가 넘긴 정비 연결의 일 넷이 정비 로그인으로 실패 없이 돌아 기한 지난 웹훅 수신 기록만 지우고, 정비 로그인은 그 표의 결제 칸을 읽지 못한다', async () => {
  for (const [key, ago] of [['fmt-old', '9 days'], ['fmt-kept', '5 days']] as const) {
    await s.owner.query(`insert into webhook_receipt (pg, dedup_key, received_at) values ('SIMULATOR', $1, now() - $2::interval)`, [key, ago]);
  }
  const clock = fakeClock({ now: kst(s.today, '04:30:00') });
  // type-escape: 조립은 이 연결들을 쓰지 않고 넘기기만 한다. 정비 일이 쓰면 TypeError로 실패한다 F-09-2
  const unused = {} as never;
  await startPaymentRelay({ env: { PEAKET_ENV: 'ci' }, clock, database: unused, maintenanceDatabase, serviceDatabase: unused, outboxPublisher: unused, leaseApi: unused });
  const given = vi.mocked(startOutboxRelayProcess).mock.calls[0]![0].maintenanceTasks as (m: MaintenanceMetrics) => MaintenanceTask[];
  const tasks = given(maintenanceMetrics(new PlatformMetrics('payment-svc').registry, 'payment-svc'));
  const round = recorded(tasks.filter((t) => !SERVICE_ROLE_TASKS.includes(t.name)));
  const { ran, failed } = await new MaintenanceRunner({ service: 'payment-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
  expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: [...MAINTENANCE_TASKS].sort(), failed: [], failures: {} });
  expect((await s.owner.query<{ k: string }>('select dedup_key as k from webhook_receipt')).rows).toEqual([{ k: 'fmt-kept' }]);
  expect(await sqlstate(s.maintenance, 'select payment_id from webhook_receipt')).toBe('42501');
}, 60_000);

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ④ payment: 정비 로그인이 webhook_receipt에 가진 권한은 정비 일이 쓰는 칸뿐이다(모든 칸의 읽기·넣기·고치기와 지우기를 견준다)', async () => {
  expect(await tablePrivileges(s.admin, s.logins.maintenance.user, 'webhook_receipt')).toEqual({ select: ['dedup_key', 'pg', 'received_at'], insert: [], update: [], delete: true, truncate: false });
});
