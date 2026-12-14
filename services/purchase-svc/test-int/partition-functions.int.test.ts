// purchase-svc 정비 로그인이 파티션 함수로 실제 표를 정비하는지 PostgreSQL 18에서 본다(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §5.3 ⑮~⑰·⑲).
// 단언 값의 출처: docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458. 실제 migratePurchase만 돌린 DB에서 주인도 정비 로그인도 슈퍼유저가 아니다(무대 packages/platform/test-int/partition-stage.ts).
import { type Clock, createDatabase, type Database, fakeClock, maintenanceMetrics, MaintenanceRunner, type MaintenanceTask, monthlyPartitionTasks, platformMaintenanceTasks, PlatformMetrics } from '@peaket/platform';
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
import { attached, boundOf, callFunction, expectedLogins, kst, loginFacts, monthOf, monthPartition, rowCount, uuidAt } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DB = 'purchase';
/** 이 DB의 허용 표(docs/data.md §2) */
const PARENTS = ['outbox', 'seat_hold'];
const TABLE = 'seat_hold';
/** 앞 시험이 6개월 뒤 달을 만들었지만 그 사이가 비어, 이어서 미리 만든 달은 3개다(기본 3개월 앞, docs/data.md §2 '파티션 표 규칙') */
const AHEAD = 3;

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDb: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: DB, migrate: migratePurchase });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins(DB));
  maintenanceDb = createDatabase({ url: s.maintenanceUrl, applicationName: 'partition-functions-it', max: 2 });
}, 300_000);

afterAll(async () => {
  await maintenanceDb?.close();
  await s?.close();
  container?.stop();
});

/** 정비 시간(한국 시각 04:30)에 깨어난 리더가 정비 로그인으로 이 일들을 돈다 */
const runTasks = (tasks: MaintenanceTask[], clock: Clock) => new MaintenanceRunner({ service: 'purchase-svc', clock, leader: { isLeader: () => true }, tasks }).tick();
const windowClock = () => fakeClock({ now: kst(s.today, '04:30:00') });

describe('purchase-svc 파티션 함수(F-09-2-maintenance-functions)', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑮ purchase: 정비 로그인만 두 함수를 부를 수 있고 앱·릴레이·역할 없는 로그인은 42501이며, 정비 로그인의 직접 DDL·함수 바꾸기·Outbox 읽기·지우기도 42501이다', async () => {
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s));
    expect(await parentOwners(s, PARENTS)).toEqual(Object.fromEntries(PARENTS.map((p) => [p, s.logins.owner.user])));
    expect(await permissionFacts(s)).toEqual(EXPECTED_PERMISSIONS);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑯ purchase: 정비 로그인으로 도는 실제 Outbox 정비 일이 실패 없이 빠진 앞날 파티션을 다시 만들고, 다 보낸 지난 파티션은 지우고 보내지 않은 행이 든 파티션은 남긴다', async () => {
    const names = await prepareOutbox(s);
    const clock = windowClock();
    const tasks = platformMaintenanceTasks(maintenanceDb, clock).filter((t) => t.name.startsWith('outbox-partitions-'));
    expect(await runTasks(tasks, clock)).toEqual({ ran: ['outbox-partitions-ensure', 'outbox-partitions-drop'], failed: [] });
    expect(await outboxFacts(s, names)).toEqual(expectedOutbox(s, names));
  }, 60_000);

  test('BAS-060 F092F ⑲ purchase: 정비 로그인은 좌석 홀드를 지난달부터 6개월 뒤까지 1일로만 붙이고 그달 회차의 홀드가 들어가며, 지우기는 1년 전 달도 22023이다', async () => {
    expect(await monthRangeFacts(s, TABLE)).toEqual(EXPECTED_MONTH_RANGE);
    const ahead = monthOf(s.today, 6);
    const name = monthPartition(TABLE, ahead);
    expect(await s.state(name)).toEqual(attached(name, TABLE, s.logins.owner));
    expect(await boundOf(s.admin, name)).toBe(monthBound('uuidv7', ahead));
    await s.owner.query(`insert into public.seat_hold (event_id, seat_id, account_id, fencing_token, status, held_at, expires_at) values ($1, gen_random_uuid(), gen_random_uuid(), 1, 'HELD', now(), now() + interval '7 minutes')`, [uuidAt(kst(ahead, '00:00:00'))]);
    expect(await rowCount(s.admin, `public.${name}`)).toBe(1);

    const old = monthOf(s.today, -12);
    const oldName = await ownerAttachMonth(s, TABLE, 'uuidv7', old);
    expect(await callFunction(s.maintenance, 'drop', TABLE, old)).toBe('22023');
    expect(await s.state(oldName)).toEqual(attached(oldName, TABLE, s.logins.owner));
  }, 60_000);

  test('BAS-060 F092F ⑲ purchase: 정비 로그인으로 도는 seat_hold-partitions-ensure가 실패 없이 빠진 달을 다시 만들고 미리 만든 달 수를 낸다', async () => {
    const aheadName = monthPartition(TABLE, monthOf(s.today, 3));
    await s.owner.query(`drop table public.${aheadName}`);
    const clock = windowClock();
    const metrics = maintenanceMetrics(new PlatformMetrics('purchase-svc').registry, 'purchase-svc');
    const tasks = monthlyPartitionTasks(maintenanceDb, clock, { table: TABLE, key: 'uuidv7' }, async () => false, metrics).filter((t) => t.name === 'seat_hold-partitions-ensure');
    expect(await runTasks(tasks, clock)).toEqual({ ran: ['seat_hold-partitions-ensure'], failed: [] });
    expect(await s.state(aheadName)).toEqual(attached(aheadName, TABLE, s.logins.owner));
    expect((await metrics.partitionsAhead.get()).values).toEqual([{ labels: { service: 'purchase-svc', table: TABLE }, value: AHEAD }]);
  }, 60_000);

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑲ purchase: 다른 서비스의 파티션 표(notification_delivery)는 두 함수 모두 22023이다', async () => {
    expect(await refusedTables(s, ['notification_delivery'])).toEqual({
      'notification_delivery 붙이기': '22023',
      'notification_delivery 지우기': '22023',
    });
  });

  // 이 DB의 권한을 바꿨다 되돌리므로 마지막에 둔다
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑰ purchase: 손으로 넓힌 실행 권한(정비에서 거두고 모두에게 줌)은 대기 파일이 없는 다음 마이그레이션이 되돌린다', async () => {
    await openToPublic(s);
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s, [s.logins.owner.user, 'PUBLIC']));
    expect((await migratePurchase(s.ownerUrl)).applied).toEqual([]);
    expect(await bothFunctions(s)).toEqual(expectedFunctions(s));
    expect(await permissionFacts(s)).toEqual(EXPECTED_PERMISSIONS);
  }, 120_000);
});
