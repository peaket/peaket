// ops-svc 릴레이의 정비 일 한 바퀴를 실제 정비 로그인으로 돌린다(F-09-2, BAS-060 FMT ③, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한'(멱등 기록·보류 행 지우기는 ops도 돈다, 통계 스냅샷 표는 없다), ops_alert_record 13개월(403일) 보존.
import { createDatabase, type Database, fakeClock, MaintenanceRunner } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { heldIds, idempotencyKeys, insertHeld, insertIdempotency, recorded, tablePrivileges } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { expectedLogins, kst, loginFacts } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { opsMaintenanceTasks } from '../src/relay-app.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TASKS = ['outbox-partitions-ensure', 'outbox-partitions-drop', 'idempotency-records-delete', 'held-events-delete', 'ops_alert_record-retention', 'erasure-refs-purge', 'fraud-case-retention', 'fraud-rule-trial-retention', 'booking-restriction-retention', 'appeal-account-purge', 'analysis-question-retention'];

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDb: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'ops', migrate: migrateOps });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('ops'));
  maintenanceDb = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDb?.close();
  await s?.close();
  container?.stop();
});

const insertAlert = async (ago: string): Promise<string> => {
  const id = randomUUID();
  await s.owner.query(
    `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at) values ($1, $2, 'RESOLVED', 'SEV3', 'hygiene', 'fmt', now() - $3::interval, now() - $3::interval)`,
    [id, id, ago],
  );
  return id;
};

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ③ ops: 정비 로그인으로 도는 정비 일 한 바퀴가 실패 없이 기한 지난 멱등 기록·다시 처리한 보류 행·경보 기록을 지우고, 기한 안의 것과 다시 처리하지 않은 보류 행은 남긴다', async () => {
  await insertIdempotency(s.owner, 'idempotency_record', 'CREATE_OPS_COMMAND', '3 days');
  const keptKey = await insertIdempotency(s.owner, 'idempotency_record', 'CREATE_OPS_COMMAND', '1 hour');
  await insertHeld(s.owner, '9 days');
  const keptHeld = [await insertHeld(s.owner, '5 days'), await insertHeld(s.owner, null)];
  await insertAlert('405 days');
  const keptAlert = await insertAlert('401 days');
  const clock = fakeClock({ now: kst(s.today, '04:30:00') });
  const round = recorded(opsMaintenanceTasks(maintenanceDb, clock));
  const { ran, failed } = await new MaintenanceRunner({ service: 'ops-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
  expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: [...TASKS].sort(), failed: [], failures: {} });
  expect(await idempotencyKeys(s.owner, 'idempotency_record')).toEqual([keptKey]);
  expect(await heldIds(s.owner)).toEqual(keptHeld.sort());
  expect((await s.owner.query<{ id: string }>('select id::text as id from ops_alert_record')).rows).toEqual([{ id: keptAlert }]);
}, 60_000);

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ③ ops: 정비 로그인이 ops_alert_record에 가진 권한은 정비 일이 쓰는 칸뿐이다(모든 칸의 읽기·넣기·고치기와 지우기를 견준다)', async () => {
  expect(await tablePrivileges(s.admin, s.logins.maintenance.user, 'ops_alert_record')).toEqual({ select: ['alert_id', 'id', 'received_at'], insert: [], update: ['id'], delete: true, truncate: false });
});
