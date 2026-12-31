// purchase-svc 릴레이가 seat_hold 월 파티션 만들기를 매일 정비 일로 돌리는지 본다(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §3.5·§5.1 ⑥).
// 정본: docs/data.md §2 seat_hold 줄(릴레이의 매일 일 `seat_hold-partitions-ensure`가 3개월 앞까지 만들고 partitions_ahead{table="seat_hold"}를 낸다, 지우기는 하지 않는다).
// 릴레이 프로세스 띄우기만 대역으로 바꿔 넘긴 정비 일을 받는다(payment-svc relay-app.test.ts와 같은 꼴). 정비 일은 진짜를 돌린다.
// 정비 로그인으로 실제 표에 만드는 것은 test-int/partition-functions.int.test.ts ⑲가 본다.
import { fakeClock, maintenanceMetrics, PlatformMetrics, startOutboxRelayProcess, type MaintenanceMetrics, type MaintenanceTask, type OutboxRelayProcess } from '@peaket/platform';
import { afterEach, expect, test, vi } from 'vitest';
import { scriptedDatabase, type Script, type ScriptedDatabase } from '../../../packages/platform/test/scripted-postgres.js';
import { startPurchaseRelay, type PurchaseRelayOptions } from '../src/relay-app.js';

vi.mock(import('@peaket/platform'), async (importOriginal) => ({
  ...(await importOriginal()),
  // type-escape: 조립은 돌려준 프로세스의 stop만 쓰고, 진짜 프로세스는 Lease·Kafka가 있어야 뜬다(test-int/relay-app.int.test.ts가 띄운다) F-09-2
  startOutboxRelayProcess: vi.fn<typeof startOutboxRelayProcess>(async () => ({ stop: async () => undefined }) as unknown as OutboxRelayProcess),
}));

const opened: { database: ScriptedDatabase; relay: OutboxRelayProcess }[] = [];
afterEach(async () => {
  for (const { database, relay } of opened.splice(0)) {
    await relay.stop();
    await database.close();
  }
});

/** 릴레이를 띄우며 넘긴 정비 일(배열이거나 프로세스의 정비 지표를 받는 공장) */
async function relayTasks(script: Script): Promise<{ tasks: MaintenanceTask[]; database: ScriptedDatabase; gauges: () => Promise<string> }> {
  vi.mocked(startOutboxRelayProcess).mockClear();
  const database = scriptedDatabase(script);
  // type-escape: 정비 일 목록을 만드는 동안 쓰이지 않는 연결들이다. 쓰이면 TypeError로 실패한다 F-09-2
  const unused = {} as never;
  const options: PurchaseRelayOptions = {
    env: { PEAKET_ENV: 'ci' },
    // 한국 시각 12월 1일 0시 5분(UTC로는 11월)
    clock: fakeClock({ now: Date.parse('2026-12-01T00:05:00+09:00') }),
    database: unused,
    maintenanceDatabase: database,
    serviceDatabase: unused,
    redis: unused,
    seatMap: unused,
    catalog: unused,
    outboxPublisher: unused,
    tradePublisher: unused,
    leaseApi: unused,
    holder: 'wiring-test',
  };
  opened.push({ database, relay: await startPurchaseRelay(options) });
  const given = vi.mocked(startOutboxRelayProcess).mock.calls[0]![0].maintenanceTasks as MaintenanceTask[] | ((metrics: MaintenanceMetrics) => MaintenanceTask[]);
  const registry = new PlatformMetrics('purchase-svc').registry;
  const tasks = typeof given === 'function' ? given(maintenanceMetrics(registry, 'purchase-svc')) : given;
  return { tasks, database, gauges: () => registry.metrics() };
}

const run = async (tasks: MaintenanceTask[], name: string): Promise<void> => {
  const task = tasks.find((t) => t.name === name);
  if (!task) throw new Error(`릴레이의 정비 일에 ${name}이 없다`);
  await task.run();
};

test('BAS-060 F092F ⑥ 릴레이의 정비 일에 seat_hold-partitions-ensure가 매일 일로 하나 있고 파티션을 떼는 일은 없으며(행은 seat-hold-purge가 회차마다 지운다), 있던 정비 일은 그대로다', async () => {
  const { tasks } = await relayTasks({ owns: false });
  expect(tasks.filter((t) => t.name.startsWith('seat_hold')).map((t) => [t.name, t.when])).toEqual([['seat_hold-partitions-ensure', 'daily']]);
  expect(tasks.map((t) => t.name)).toEqual(expect.arrayContaining(['seat-hold-purge', 'outbox-partitions-ensure', 'outbox-partitions-drop', 'idempotency-records-delete', 'held-events-delete', 'stat-snapshot']));
  expect(new Set(tasks.map((t) => t.name)).size).toBe(tasks.length);
});

test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑥ 그 일은 정비 연결로 이번 달(한국 시각)부터 3개월 앞까지 빠진 달만 함수로 만들고 미리 만든 달 수를 프로세스의 정비 지표로 낸다', async () => {
  const months = ['202612', '202701', '202702', '202703'].map((m) => ({ name: `seat_hold_p${m}` }));
  const missing = await relayTasks({ owns: false, partitions: months.slice(0, 2) });
  await run(missing.tasks, 'seat_hold-partitions-ensure');
  expect(missing.database.functionCalls()).toEqual([
    ['attach', 'seat_hold', '2027-02-01'],
    ['attach', 'seat_hold', '2027-03-01'],
  ]);
  expect(missing.database.directStatements()).toEqual([]);
  const full = await relayTasks({ owns: false, partitions: months });
  await run(full.tasks, 'seat_hold-partitions-ensure');
  expect(full.database.functionCalls()).toEqual([]);
  expect(await full.gauges()).toContain('partitions_ahead{service="purchase-svc",table="seat_hold"} 3');
});
