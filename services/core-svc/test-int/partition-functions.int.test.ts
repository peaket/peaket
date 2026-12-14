// core-svc 정비 로그인이 파티션 함수로 실제 표를 정비하는지 PostgreSQL 18에서 본다(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §5.3 ⑮~⑲).
// 단언 값의 출처: docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458. 실제 migrateCore만 돌린 DB에서 주인도 정비 로그인도 슈퍼유저가 아니다(무대 packages/platform/test-int/partition-stage.ts).
import { type Clock, createDatabase, type Database, fakeClock, MaintenanceRunner, type MaintenanceTask, platformMaintenanceTasks } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  bothFunctions,
  EXPECTED_MONTH_RANGE,
  EXPECTED_PERMISSIONS,
  expectedFunctions,
  expectedOutbox,
  monthBound,
  monthRangeFacts,
  openToPublic,
  outboxFacts,
  ownerAttachMonth,
  parentOwners,
  permissionFacts,
  prepareOutbox,
  refusedTables,
  serviceStage,
  type ServiceStage,
} from '../../../packages/platform/test-int/partition-service-stage.js';
import { addDays, attached, boundOf, callFunction, expectedLogins, kst, loginFacts, monthOf, monthPartition } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DB = 'core';
/** 이 DB의 허용 표(docs/data.md §2) */
const PARENTS = ['outbox', 'notification_delivery'];
const TABLE = 'notification_delivery';
/** 끝이 90일보다 앞인 가장 늦은 달과 그다음 달(아직 90일 안쪽) */
function retentionMonths(): { expired: string; kept: string } {
  // 달의 끝은 늘 0시라 'DB 시계의 지금 − 90일'과 견주는 것은 '오늘 − 90일의 0시'와 견주는 것과 같다
  const limit = kst(addDays(s.today, -90));
  let n = -1;
  while (kst(monthOf(s.today, n + 1)) > limit) n -= 1;
  return { expired: monthOf(s.today, n), kept: monthOf(s.today, n + 1) };
}

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDb: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: DB, migrate: migrateCore });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins(DB));
  maintenanceDb = createDatabase({ url: s.maintenanceUrl, applicationName: 'partition-functions-it', max: 2 });
}, 300_000);

afterAll(async () => {
  await maintenanceDb?.close();
  await s?.close();
  container?.stop();
});

/** 정비 시간(한국 시각 04:30)에 깨어난 리더가 정비 로그인으로 이 일들을 돈다 */
const runTasks = (tasks: MaintenanceTask[], clock: Clock) => new MaintenanceRunner({ service: 'core-svc', clock, leader: { isLeader: () => true }, tasks }).tick();
const windowClock = () => fakeClock({ now: kst(s.today, '04:30:00') });

describe('core-svc 파티션 함수(F-09-2-maintenance-functions)', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑮ core: 정비 로그인만 두 함수를 부를 수 있고 앱·릴레이·역할 없는 로그인은 42501이며, 정비 로그인의 직접 DDL·함수 바꾸기·Outbox 읽기·지우기도 42501이다', async () => {
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s));
    expect(await parentOwners(s, PARENTS)).toEqual(Object.fromEntries(PARENTS.map((p) => [p, s.logins.owner.user])));
    expect(await permissionFacts(s)).toEqual(EXPECTED_PERMISSIONS);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑯ core: 정비 로그인으로 도는 실제 Outbox 정비 일이 실패 없이 빠진 앞날 파티션을 다시 만들고, 다 보낸 지난 파티션은 지우고 보내지 않은 행이 든 파티션은 남긴다', async () => {
    const names = await prepareOutbox(s);
    const clock = windowClock();
    const tasks = platformMaintenanceTasks(maintenanceDb, clock).filter((t) => t.name.startsWith('outbox-partitions-'));
    expect(await runTasks(tasks, clock)).toEqual({ ran: ['outbox-partitions-ensure', 'outbox-partitions-drop'], failed: [] });
    expect(await outboxFacts(s, names)).toEqual(expectedOutbox(s, names));
  }, 60_000);

  test('BAS-060 F092F ⑱ core: 정비 로그인은 발송 기록을 지난달부터 6개월 뒤까지 1일로만 붙이고, 끝이 90일보다 앞인 달만 지우며 90일 안쪽인 달과 1일이 아닌 날은 22023이다', async () => {
    expect(await monthRangeFacts(s, TABLE)).toEqual(EXPECTED_MONTH_RANGE);
    const ahead = monthOf(s.today, 6);
    expect(await s.state(monthPartition(TABLE, ahead))).toEqual(attached(monthPartition(TABLE, ahead), TABLE, s.logins.owner));
    await s.admin.query(`set timezone = 'UTC'`);
    expect(await boundOf(s.admin, monthPartition(TABLE, ahead))).toBe(monthBound('timestamptz', ahead));

    const { expired, kept } = retentionMonths();
    const expiredName = await ownerAttachMonth(s, TABLE, 'timestamptz', expired);
    const keptName = await ownerAttachMonth(s, TABLE, 'timestamptz', kept);
    expect(await callFunction(s.maintenance, 'drop', TABLE, addDays(expired, 1))).toBe('22023');
    expect(await callFunction(s.maintenance, 'drop', TABLE, kept)).toBe('22023');
    expect(await s.state(keptName)).toEqual(attached(keptName, TABLE, s.logins.owner));
    expect(await s.state(expiredName)).toEqual(attached(expiredName, TABLE, s.logins.owner));
    expect(await callFunction(s.maintenance, 'drop', TABLE, expired)).toBe('dropped');
    expect(await s.state(expiredName)).toBeUndefined();
  }, 60_000);

  test('BAS-060 F092F ⑱ core: 정비 로그인으로 도는 notification-delivery-partitions·notification-delivery-purge가 실패 없이 빠진 달을 다시 만들고 기한이 지난 달을 지운다', async () => {
    const aheadName = monthPartition(TABLE, monthOf(s.today, 3));
    await s.owner.query(`drop table public.${aheadName}`);
    const expiredName = await ownerAttachMonth(s, TABLE, 'timestamptz', monthOf(retentionMonths().expired, -1));
    const clock = windowClock();
    const tasks = coreMaintenanceTasks(maintenanceDb, clock, {}).tasks.filter((t) => ['notification-delivery-partitions', 'notification-delivery-purge'].includes(t.name));
    expect(await runTasks(tasks, clock)).toEqual({ ran: ['notification-delivery-partitions', 'notification-delivery-purge'], failed: [] });
    expect(await s.state(aheadName)).toEqual(attached(aheadName, TABLE, s.logins.owner));
    expect(await s.state(expiredName)).toBeUndefined();
  }, 60_000);

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑲ core: 다른 서비스의 파티션 표(seat_hold)는 두 함수 모두 22023이다', async () => {
    expect(await refusedTables(s, ['seat_hold'])).toEqual({
      'seat_hold 붙이기': '22023',
      'seat_hold 지우기': '22023',
    });
  });

  // 이 DB의 권한을 바꿨다 되돌리므로 마지막에 둔다
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑰ core: 손으로 넓힌 실행 권한(정비에서 거두고 모두에게 줌)은 대기 파일이 없는 다음 마이그레이션이 되돌린다', async () => {
    await openToPublic(s);
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s, [s.logins.owner.user, 'PUBLIC']));
    expect((await migrateCore(s.ownerUrl)).applied).toEqual([]);
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s));
    expect(await permissionFacts(s)).toEqual(EXPECTED_PERMISSIONS);
  }, 120_000);
});
