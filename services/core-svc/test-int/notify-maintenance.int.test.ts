// F-01-11-s2 OPS-140: 실제 core DB에서 notification_delivery 파티션 수와 core_maintenance 역할의 monthlyPartitionsAhead를 본다(Docker 필요).
// 정본: docs/observability.md §5, docs/data.md §2 '파티션 표 규칙', 계획 docs/review/plans/F-01-11-s2.md §3.3·§5(OPS-140-S2-7).
// 실행: pnpm --filter @peaket/core-svc test:integration test-int/notify-maintenance.int.test.ts (Docker 엔진 필요, 계획·시험 단계에서는 돌리지 않는다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, addKstMonths, dropMonthlyPartitions, ensureMonthlyPartitions, fakeClock, kstMonthStart, monthlyPartitionsAhead, systemClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { loginFor } from './roles.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const KST = (iso: string) => Date.parse(`${iso}+09:00`);
const NOW = KST('2026-11-10T04:30:00');
const SPEC = { table: 'notification_delivery', key: 'timestamptz' } as const;

let pg: PostgresContainer | undefined;
let admin: Database;
let maintenance: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, profile: 'general', max: 4, applicationName: 'notify-maintenance-it-admin' });
  maintenance = await loginFor(admin, pg, 'core_maintenance_notify_it', 'core_maintenance', 2);
}, 240_000);

afterAll(async () => {
  await Promise.allSettled([maintenance?.close(), admin?.close()]);
  pg?.stop();
});

describe('F-01-11-s2 OPS-140 알림 발송 기록 파티션(실제 DB)', () => {
  test('OPS-140-S2-7 admin이 만든 파티션을 core_maintenance로 재면 2 이상이고, 지난 파티션을 지워도 앞선 달 수가 그대로다', async () => {
    const clock = fakeClock({ now: NOW });
    // 이번 달과 뒤 3달을 admin이 만든다(운영에서는 정비 역할이 아니라 소유자·DDL 권한이 있는 쪽이 만든다).
    // migrateCore의 afterMigrate가 이미 만들었으면 created는 비어 있다
    await dropMonthlyPartitions(admin, clock, SPEC, async () => true, { ignoreWindow: true });
    await ensureMonthlyPartitions(admin, clock, SPEC);

    // core_maintenance 연결은 pg_class만 읽으므로 DDL 권한 없이도 앞선 달 수를 잰다
    const ahead = await monthlyPartitionsAhead(maintenance, clock, SPEC);
    expect(ahead).toBeGreaterThanOrEqual(2);

    // 지난 달 파티션을 만들어도 '앞선 달' 수는 바뀌지 않고, 지운 뒤에도 그대로다
    const oldMonth = addKstMonths(kstMonthStart(clock.now()), -2);
    await ensureMonthlyPartitions(admin, fakeClock({ now: oldMonth }), SPEC);
    expect(await monthlyPartitionsAhead(maintenance, clock, SPEC)).toBe(ahead);
    const dropped = await dropMonthlyPartitions(admin, clock, SPEC, async () => true, { ignoreWindow: true });
    expect(dropped.dropped.length).toBeGreaterThan(0);
    expect(await monthlyPartitionsAhead(maintenance, clock, SPEC)).toBe(ahead);
  }, 60_000);
});

describe('F-06-3 NOTICE N-T38 파트너 알림 원장 지우기(실제 DB)', () => {
  test('F-06-3 NOTICE N-T38 ⑦ C-24 끝난 지 90일 넘은 행만 지우고, 90일 안에 끝난 행과 처리 중인 행은 남긴다', async () => {
    const promoterId = randomUUID();
    await admin.pool.query("insert into promoter (id, legal_name, email) values ($1, '(주)피켓공연', 'owner@seller.example')", [promoterId]);
    const HOUR = 3_600_000;
    const now = Date.now();
    const old = now - 90 * 24 * HOUR - HOUR;
    const recent = now - 90 * 24 * HOUR + HOUR;
    const rows: [key: string, status: string, finishedAt: number | null][] = [
      ['sent-old', 'SENT', old],
      ['dead-old', 'DEAD', old],
      ['expired-old', 'EXPIRED', old],
      ['sent-recent', 'SENT', recent],
      ['dead-recent', 'DEAD', recent],
      // 만든 지 200일이 지났어도 처리 중이면 남는다
      ['pending', 'PENDING', null],
      ['retrying', 'RETRYING', null],
    ];
    const created = new Date(now - 200 * 24 * HOUR);
    for (const [key, status, finishedAt] of rows) {
      await admin.pool.query(
        "insert into partner_notification (dedup_key, kind, promoter_id, vars, status, attempts, next_attempt_at, expires_at, created_at, finished_at) values ($1, 'PAYOUT_POSTPONED', $2, '{\"payoutDate\":\"2026-12-02\"}', $3, 1, $4, $4, $4, $5)",
        [key, promoterId, status, created, finishedAt === null ? null : new Date(finishedAt)],
      );
    }
    // 운영과 같은 정비 역할(core_maintenance)로 돈다. 시각은 앱 시계든 DB 시계든 지금이다
    const task = coreMaintenanceTasks(maintenance, systemClock, {}).tasks.find((t) => t.name === 'partner-notification-purge');
    expect(task, 'partner-notification-purge 정비 일이 없다').toBeDefined();
    await task!.run(new AbortController().signal);
    const left = (await admin.pool.query<{ dedup_key: string }>('select dedup_key from partner_notification order by dedup_key')).rows.map((r) => r.dedup_key);
    expect(left).toEqual(['dead-recent', 'pending', 'retrying', 'sent-recent']);
  });
});

describe('V-T32 알림 제공자 사건 지우기(실제 DB)', () => {
  test('V-T32 받은 지 90일이 지난 제공자 사건만 정비 역할이 지우고, 그 역할은 결과의 내용을 읽지 못한다', async () => {
    const DAY = 86_400_000;
    for (const [id, days] of [['old', 91], ['recent', 89]] as const) {
      await admin.pool.query("insert into notification_provider_event (provider, provider_event_id, event_type, occurred_at, received_at) values ('ses', $1, 'DELIVERED', $2, $2)", [id, new Date(NOW - days * DAY)]);
    }
    const task = coreMaintenanceTasks(maintenance, fakeClock({ now: NOW }), {}).tasks.find((t) => t.name === 'notification-provider-event-purge');
    await task!.run();
    expect((await admin.pool.query('select provider_event_id as id from notification_provider_event')).rows).toEqual([{ id: 'recent' }]);
    await expect(maintenance.pool.query('select result_code from notification_provider_event')).rejects.toMatchObject({ code: '42501' });
  });
});
