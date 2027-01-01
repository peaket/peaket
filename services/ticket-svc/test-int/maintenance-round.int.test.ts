// ticket-svc 릴레이가 실제로 넘긴 정비 일 한 바퀴를 실제 정비 로그인으로 돌린다(F-09-2, BAS-060 FMT ⑥, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한'(공용 일은 표가 있는 서비스만 돈다). ticket DB에는 멱등 기록·보류·통계 스냅샷 표가 없다.
// 릴레이 프로세스 띄우기만 대역으로 바꿔 넘긴 정비 일을 받는다. 정비 일과 DB는 진짜다.
import { createDatabase, type Database, fakeClock, maintenanceMetrics, MaintenanceRunner, type MaintenanceMetrics, type MaintenanceTask, type OutboxRelayProcess, platformMaintenanceTasks, startOutboxRelayProcess } from '@peaket/platform';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { recorded } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { expectedLogins, kst, loginFacts } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateTicket } from '../scripts/migrate.mjs';
import { startTicketRelay } from '../src/relay-app.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

vi.mock(import('@peaket/platform'), async (importOriginal) => ({
  ...(await importOriginal()),
  // type-escape: 조립이 돌려준 프로세스를 쓰지 않는다. 진짜 프로세스는 Lease·Kafka가 있어야 뜬다(test-int/f0511-relay.int.test.ts가 띄운다) F-09-2
  startOutboxRelayProcess: vi.fn<typeof startOutboxRelayProcess>(async () => ({}) as unknown as OutboxRelayProcess),
}));

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDatabase: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'ticket', migrate: migrateTicket });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('ticket'));
  maintenanceDatabase = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDatabase?.close();
  await s?.close();
  container?.stop();
});

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ⑥ ticket: 릴레이가 넘긴 정비 일은 Outbox 파티션 일 둘, 입장 기록 파티션 일 넷, 계정 ID 보존 기한 일 둘이고 정비 로그인으로 실패 없이 돈다', async () => {
  const clock = fakeClock({ now: kst(s.today, '04:30:00') });
  // type-escape: 조립은 이 연결들을 쓰지 않고 넘기기만 한다. 쓰이면 TypeError로 실패한다 F-09-2
  const unused = {} as never;
  await startTicketRelay({ database: unused, maintenanceDatabase, publisher: unused, leaseApi: unused, env: { PEAKET_ENV: 'ci' }, clock });
  const given = vi.mocked(startOutboxRelayProcess).mock.calls[0]![0].maintenanceTasks as MaintenanceTask[] | ((m: MaintenanceMetrics) => MaintenanceTask[]) | undefined;
  // 넘기지 않으면 릴레이 프로세스가 공용 일 전부를 돈다(packages/platform/src/relay-process.ts의 기본값)
  // type-escape: 등록부를 노출하지 않으므로 받기만 하면 된다 F-09-2
  const metrics = maintenanceMetrics({ registerMetric: () => undefined } as never, 'ticket-svc');
  const tasks = typeof given === 'function' ? given(metrics) : (given ?? platformMaintenanceTasks(maintenanceDatabase, clock));
  const round = recorded(tasks);
  const { ran, failed } = await new MaintenanceRunner({ service: 'ticket-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
  expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: ['fraud-transfer-lock-purge', 'outbox-partitions-drop', 'outbox-partitions-ensure', 'paper-exchange-staff-retention', 'scan-staff-retention', 'scan_event-partitions-drop', 'scan_event-partitions-ensure', 'scanner_change-partitions-drop', 'scanner_change-partitions-ensure'], failed: [], failures: {} });
}, 60_000);
