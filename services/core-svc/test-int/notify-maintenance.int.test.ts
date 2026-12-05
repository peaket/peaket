// F-01-11-s2 OPS-140: 실제 core DB에서 notification_delivery 파티션 수와 core_maintenance 역할의 monthlyPartitionsAhead를 본다(Docker 필요).
// 정본: docs/observability.md §5, docs/data.md §2 '파티션 표 규칙', 계획 docs/review/plans/F-01-11-s2.md §3.3·§5(OPS-140-S2-7).
// 실행: pnpm --filter @peaket/core-svc test:integration test-int/notify-maintenance.int.test.ts (Docker 엔진 필요, 계획·시험 단계에서는 돌리지 않는다).
import 'reflect-metadata';
import { createDatabase, addKstMonths, dropMonthlyPartitions, ensureMonthlyPartitions, fakeClock, kstMonthStart, monthlyPartitionsAhead, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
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
