// 파기 작업 inv-partition-purge의 설정·지표와 회차를 고르는 규칙(ST-T24, forensic-replay §6.7.1, docs/observability.md §5). 실제 DB는 test-int가 본다.
import { expect, test } from 'vitest';
import { partitionsToPurge, purgeExpired, type PurgeLogLine } from '../src/purge.js';
import { loadPurgeConfig, purgeMetrics } from '../src/purge-job.js';
import { INV_TABLES, type InvTable } from '../src/records.js';

const NOW = Date.parse('2026-12-20T00:00:00.000Z');
const OPS = {
  PEAKET_ENV: 'prod',
  PEAKET_INV_PURGE_CLICKHOUSE_URL: 'https://ch:8443',
  PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD: 'x',
  PEAKET_INV_PURGE_OPS_DATABASE_URL: 'postgres://ops',
  PEAKET_PUSHGATEWAY_URL: 'http://push:9091',
};
/** 표 → 회차 → 기한. DROP은 그 표의 회차를 없앤다 */
const store = (rows: Partial<Record<InvTable, Record<string, number>>>) => ({
  async rows<T>(sql: string): Promise<T[]> {
    const table = INV_TABLES.find((t) => sql.includes(t))!;
    return Object.entries(rows[table] ?? {}).map(([event_id, until_ms]) => ({ event_id, rows: '1', until_ms: String(until_ms) })) as T[];
  },
  async exec(sql: string) {
    const [, table, id] = /ALTER TABLE (\S+) DROP PARTITION '([^']+)'/.exec(sql)!;
    delete rows[table as InvTable]?.[id!];
  },
});

test('ST-T24 ⑮ 표 하나라도 보존이 남았거나 기한을 읽지 못한 회차는 네 표 모두 남긴다', async () => {
  const rows = {
    'inv.inv_request': { moving: NOW - 1, broken: Number.NaN, old: NOW - 1 },
    'inv.inv_step': { moving: NOW + 86_400_000, broken: NOW - 1, old: NOW - 2 },
  };
  const ch = store(rows);
  expect((await partitionsToPurge(ch, NOW)).map((d) => d.eventId)).toEqual(['old']);
  await purgeExpired({ clickhouse: ch, now: NOW });
  expect(Object.keys(rows['inv.inv_request']).sort()).toEqual(['broken', 'moving']);
  expect(Object.keys(rows['inv.inv_step']).sort()).toEqual(['broken', 'moving']);
});

test('ST-T24 ⑯ 파기 기록을 적지 못한 회차는 지우지 않고 FAILED로 남기며, 다른 회차는 지운다', async () => {
  const rows = { 'inv.inv_request': { a: NOW - 1, b: NOW - 1 } };
  const logs: PurgeLogLine[] = [];
  const results = await purgeExpired({
    clickhouse: store(rows),
    now: NOW,
    log: (l) => logs.push(l),
    record: async (d) => {
      if (d.eventId === 'a') throw new Error('ops DB에 닿지 못했다');
    },
  });
  expect(results.map((r) => [r.eventId, r.result])).toEqual([['a', 'FAILED'], ['b', 'DROPPED']]);
  expect(Object.keys(rows['inv.inv_request'])).toEqual(['a']);
  expect(new Set(logs.filter((l) => l.eventId === 'a').map((l) => l.result))).toEqual(new Set(['FAILED']));
});

test('ST-T24 ⑰ 적재 설정(Kafka·공연일) 없이 시작하고, 운영에서는 파기 기록·지표를 보낼 곳이 없으면 시작하지 않는다', () => {
  expect(loadPurgeConfig(OPS)).toMatchObject({ user: 'inv_purger', opsDatabaseUrl: 'postgres://ops' });
  for (const key of Object.keys(OPS)) expect(() => loadPurgeConfig({ ...OPS, [key]: undefined }), key).toThrow(key);
  expect(loadPurgeConfig({ PEAKET_ENV: 'local', PEAKET_INV_CLICKHOUSE_URL: 'http://localhost:8123' }).opsDatabaseUrl).toBeUndefined();
});

test('ST-T24 ⑱ 지표는 표마다 남은 회차 수를 내고, 마지막 성공 시각은 남은 것도 실패도 없을 때만 낸다', () => {
  const overdue = Object.fromEntries(INV_TABLES.map((t) => [t, 0])) as Record<InvTable, number>;
  const ok = purgeMetrics({ failed: 0, left: 0, overdue }, NOW);
  expect(ok).toContain('inv_partition_overdue{table="inv.inv_link"} 0\n');
  expect(ok).toContain(`inv_partition_purge_last_success_timestamp_seconds ${NOW / 1000}\n`);
  for (const bad of [{ failed: 1, left: 0 }, { failed: 0, left: 1 }]) {
    const text = purgeMetrics({ ...bad, overdue: { ...overdue, 'inv.inv_request': 1 } }, NOW);
    expect(text).toContain('inv_partition_overdue{table="inv.inv_request"} 1\n');
    expect(text).not.toContain('last_success');
  }
});
