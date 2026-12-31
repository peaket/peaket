// core-svc 릴레이의 정비 일 한 바퀴를 실제 정비 로그인으로 돌린다(F-09-2, BAS-060 FMT ①, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한', ADR-0337 결정 3 보충. 실제 migrateCore만 돌린 DB에서 주인도 정비 로그인도 슈퍼유저가 아니다.
// 씨앗의 나이는 앱 시계(오늘 04:30)와 DB 시계 어느 쪽으로 봐도 답이 같게 고른다.
import { createDatabase, type Database, fakeClock, MaintenanceRunner, platformMaintenanceTasks } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { idempotencyKeys, insertIdempotency, insertSnapshot, recorded, SNAPSHOT_PRIVILEGES, snapshotFacts, tablePrivileges } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { expectedLogins, kst, loginFacts, sqlstate } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TABLE = 'idempotency_record';
/** 정비 연결로 도는 일(관제·서비스 역할 연결과 사진 저장소가 있어야 도는 일은 뺀 것) */
const TASKS = [
  'outbox-partitions-ensure',
  'outbox-partitions-drop',
  'idempotency-records-delete',
  'held-events-delete',
  'stat-snapshot',
  'sale-eligibility-purge',
  'sale-eligibility-copy',
  'review-temp-block-expire',
  'review-report-retention',
  'review-takedown-retention',
  'review-purge-legacy',
  'notification-delivery-partitions',
  'notification-delivery-purge',
  'notification-subscription-expired',
  'notification-dedup-purge',
  'notification-provider-event-purge',
  'notification-direct-address-purge',
  'notification-broadcast-purge',
  'notification-cs-case-purge',
  'partner-notification-purge',
  'partner-inbox-purge',
  'inquiry-retention',
  'display-revision-purge',
  'production-image-record-retention',
  'fraud-appeal-notice-purge',
  'webhook-delivery-purge',
  'partner-draft-purge',
];
/** 세 DB 역할(팬·관제·파트너)의 작업 하나씩 */
const OPERATIONS = ['CREATE_MERCH_ORDER', 'CREATE_OPS_PROMOTER', 'CREATE_PRODUCTION'];

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDb: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'core', migrate: migrateCore });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('core'));
  maintenanceDb = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDb?.close();
  await s?.close();
  container?.stop();
});

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ① core: 정비 로그인으로 도는 정비 일 한 바퀴가 실패 없이 사흘 지난 멱등 기록(팬·관제·파트너)과 91일 된 통계 스냅샷을 지우고, 기한 안의 것은 남기며, 오늘 스냅샷을 남긴다', async () => {
  const kept: string[] = [];
  for (const operation of OPERATIONS) {
    await insertIdempotency(s.owner, TABLE, operation, '3 days');
    kept.push(await insertIdempotency(s.owner, TABLE, operation, '1 hour'));
  }
  await insertSnapshot(s.owner, 'fmt_old', '91 days');
  await insertSnapshot(s.owner, 'fmt_kept', '89 days');
  const now = kst(s.today, '04:30:00');
  const clock = fakeClock({ now });
  const round = recorded([...platformMaintenanceTasks(maintenanceDb, clock), ...coreMaintenanceTasks(maintenanceDb, clock, { PEAKET_ENV: 'ci' }).tasks]);
  const { ran, failed } = await new MaintenanceRunner({ service: 'core-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
  expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: [...TASKS].sort(), failed: [], failures: {} });
  expect(await idempotencyKeys(s.owner, TABLE)).toEqual(kept.sort());
  expect(await snapshotFacts(s.owner, ['fmt_old', 'fmt_kept'], now)).toEqual({ left: ['fmt_kept'], taken: ['index', 'table'] });
}, 60_000);

test('[ASVS v5.0.0-13.2.2] [ASVS v5.0.0-8.4.1] BAS-060 FMT ① core: 정비 로그인은 DB 시계로 24시간이 지난 멱등 기록만 보고 지우며, 결과·지문·테넌트 칸 읽기와 넣기·고치기는 42501이다', async () => {
  await s.owner.query(`delete from ${TABLE}`);
  const old = await insertIdempotency(s.owner, TABLE, OPERATIONS[0]!, '25 hours');
  const fresh = await insertIdempotency(s.owner, TABLE, OPERATIONS[0]!, '23 hours');
  const denied: Record<string, string> = {};
  for (const column of ['result_ref', 'request_hash', 'tenant_id']) denied[`${column} 읽기`] = await sqlstate(s.maintenance, `select ${column} from ${TABLE}`);
  denied['넣기'] = await sqlstate(s.maintenance, `insert into ${TABLE} (account_ref, operation, idempotency_key, request_hash, created_at) values ('a', $1, $2, $3, now())`, [OPERATIONS[0], randomUUID(), randomBytes(32)]);
  denied['고치기'] = await sqlstate(s.maintenance, `update ${TABLE} set created_at = now()`);
  expect(denied).toEqual({ 'result_ref 읽기': '42501', 'request_hash 읽기': '42501', 'tenant_id 읽기': '42501', 넣기: '42501', 고치기: '42501' });
  // 조건 없이 읽고 지워도 24시간 안의 기록은 보이지도 지워지지도 않는다
  expect(await idempotencyKeys(s.maintenance, TABLE)).toEqual([old]);
  expect((await s.maintenance.query(`delete from ${TABLE}`)).rowCount).toBe(1);
  expect(await idempotencyKeys(s.owner, TABLE)).toEqual([fresh]);
});

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ① core: 정비 로그인이 stat_snapshot에 가진 권한은 정비 일이 쓰는 칸뿐이다(모든 칸의 읽기·넣기·고치기와 지우기를 견준다)', async () => {
  expect(await tablePrivileges(s.admin, s.logins.maintenance.user, 'stat_snapshot')).toEqual(SNAPSHOT_PRIVILEGES);
});
