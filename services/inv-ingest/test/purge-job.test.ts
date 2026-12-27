// 파기 작업 inv-partition-purge의 설정·지표와 회차를 고르는 규칙(ST-T24, forensic-replay §6.7.1, docs/observability.md §5). 실제 DB는 test-int가 본다.
import { expect, test } from 'vitest';
import { partitionsToPurge, purgeExpired, type PurgeLogLine } from '../src/purge.js';
import { corePerformanceDates, loadPurgeConfig, purgeMetrics, runPurge } from '../src/purge-job.js';
import { INV_TABLES, type InvTable } from '../src/records.js';

const NOW = Date.parse('2026-12-20T00:00:00.000Z');
const OPS = {
  PEAKET_ENV: 'prod',
  PEAKET_INV_PURGE_CLICKHOUSE_URL: 'https://ch:8443',
  PEAKET_INV_PURGE_CLICKHOUSE_PASSWORD: 'x',
  PEAKET_INV_PURGE_OPS_DATABASE_URL: 'postgres://ops',
  PEAKET_PUSHGATEWAY_URL: 'http://push:9091',
  PEAKET_CORE_HTTP_URL: 'http://core-svc.core:8080',
  PEAKET_INTERNAL_TOKEN: 'local-token',
};
/** 표 → 회차 → 기한. DROP은 그 표의 회차를 없애고 UPDATE는 기한을 바꾼다 */
const store = (rows: Partial<Record<InvTable, Record<string, number>>>) => ({
  async rows<T>(sql: string): Promise<T[]> {
    const table = INV_TABLES.find((t) => sql.includes(t))!;
    return Object.entries(rows[table] ?? {}).map(([event_id, until_ms]) => ({ event_id, rows: '1', from_ms: String(until_ms), until_ms: String(until_ms) })) as T[];
  },
  async exec(sql: string) {
    const update = /ALTER TABLE (\S+) UPDATE retain_until = fromUnixTimestamp64Milli\(toInt64\((\d+)\)\) WHERE event_id = '([^']+)'/.exec(sql);
    if (update) {
      rows[update[1] as InvTable]![update[3]!] = Number(update[2]);
      return;
    }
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

test('ST-T24 ⑱ 지표는 표마다 남은 회차 수를 내고, 마지막 성공 시각은 남은 것도 실패도 공연일을 모르는 회차도 없을 때만 낸다', () => {
  const overdue = Object.fromEntries(INV_TABLES.map((t) => [t, 0])) as Record<InvTable, number>;
  const ok = purgeMetrics({ failed: 0, left: 0, undated: 0, overdue }, NOW);
  expect(ok).toContain('inv_partition_overdue{table="inv.inv_link"} 0\n');
  expect(ok).toContain(`inv_partition_purge_last_success_timestamp_seconds ${NOW / 1000}\n`);
  for (const bad of [{ failed: 1, left: 0, undated: 0 }, { failed: 0, left: 1, undated: 0 }, { failed: 0, left: 0, undated: 1 }]) {
    const text = purgeMetrics({ ...bad, overdue: { ...overdue, 'inv.inv_request': 1 } }, NOW);
    expect(text).toContain('inv_partition_overdue{table="inv.inv_request"} 1\n');
    expect(text).not.toContain('last_success');
  }
});

test('ST-T24 ㉒ 연기된 회차는 새 공연일로 기한을 고쳐 남기고, 앞당긴 회차는 새 기한으로 지우며, core-svc가 모르는 회차는 행의 기한을 따른다', async () => {
  const day = 86_400_000;
  const rows = {
    'inv.inv_request': { postponed: NOW - day, earlier: NOW + 20 * day, gone: NOW - day },
    'inv.inv_link': { postponed: NOW - day },
  };
  const dates: Record<string, string | null> = { postponed: '2027-01-01', earlier: '2026-11-01', gone: null };
  const r = await runPurge({ clickhouse: store(rows), dateOf: async (id) => dates[id]!, now: () => NOW, log: () => {} });
  expect(r).toMatchObject({ events: 2, failed: 0, left: 0, moved: 2, undated: 0 });
  const kept = { postponed: Date.parse('2027-01-31T00:00:00.000Z') };
  expect(rows).toEqual({ 'inv.inv_request': kept, 'inv.inv_link': kept });
});

test('ST-T24 ㉓ 공연일을 읽지 못한 회차는 기한이 지나 보여도 지우지 않고, 나머지는 지운다', async () => {
  const rows = { 'inv.inv_request': { unknown: NOW - 1, old: NOW - 1 } };
  const r = await runPurge({
    clickhouse: store(rows),
    dateOf: async (id) => {
      if (id === 'unknown') throw new Error('core-svc 503');
      return '2026-11-01';
    },
    now: () => NOW,
    log: () => {},
  });
  expect(Object.keys(rows['inv.inv_request'])).toEqual(['unknown']);
  expect(r).toMatchObject({ events: 1, undated: 1, left: 1 });
});

test('ST-T24 ㉔ 공연일은 한국 날짜로 읽고, 404만 모르는 회차이며 다른 실패는 던진다', async () => {
  const answer = (status: number, body: unknown) => corePerformanceDates({ request: async () => new Response(JSON.stringify(body), { status }) })('event');
  // 한국 시각 1월 2일 새벽 1시는 UTC로 1월 1일이다
  await expect(answer(200, { startsAtMs: Date.parse('2027-01-01T16:00:00.000Z') })).resolves.toBe('2027-01-02');
  await expect(answer(404, {})).resolves.toBeNull();
  await expect(answer(503, {})).rejects.toThrow('503');
  await expect(answer(200, {})).rejects.toThrow('공연 시작 시각');
});
