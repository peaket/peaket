// FX-T11·FX-T14 판 범위·연결 시각·적재 진행 읽기. 동결 로컬 F-04-11.
// ClickHouse가 없는 곳에서도 고정 질의의 경계와 값 변환을 보려고 가짜 읽기 원천을 쓴다. 실제 질의는 test-int가 본다.
import { describe, expect, test } from 'vitest';
import { ClickHouseReader, ingestProgressAt, INV_PROGRESS_TOPICS, loadClusterInput, type ClickHouseRows } from '../src/clickhouse.js';
import { buildSnapshot, snapshotRangeOf } from '../src/snapshot.js';

const EVENT = '11111111-1111-7111-8111-111111111111';

interface Call {
  sql: string;
  params: Record<string, string>;
}

class FakeReader implements ClickHouseRows {
  readonly calls: Call[] = [];

  constructor(private readonly answer: (sql: string) => unknown[] = () => []) {}

  async rows<T>(sql: string, params: Readonly<Record<string, string>> = {}): Promise<T[]> {
    this.calls.push({ sql, params: { ...params } });
    return this.answer(sql) as T[];
  }
}

const base = (o: Partial<Parameters<typeof loadClusterInput>[1]> = {}) => ({
  eventId: EVENT,
  frozenAtMs: 1_000,
  rangeFromMs: null as number | null,
  saleStartMs: 0,
  limitPerPerson: 4,
  snapshotVersion: 1,
  ...o,
});

/** 판 범위를 거는 질의. 어느 요청 표를 읽을지 고르는 질의는 회차만 본다 */
const rangedCalls = (reader: FakeReader) => reader.calls.filter((c) => c.sql.includes('ingested_at'));

describe('판 범위와 연결 시각 읽기', () => {
  test('FX-T11 ⑭ inv_link는 키의 처음·마지막 시각을 모아 읽고 행동 규칙은 FINAL로 접지 않는다', async () => {
    const reader = new FakeReader((sql) =>
      sql.includes('FROM inv.inv_link')
        ? [{ kind: 'DEVICE', value: 'k1.device-a', account_id: 'acct-a', journey_id: 'j-a', first_seen_at: 100, last_seen_at: 900 }]
        : [],
    );
    const input = await loadClusterInput(reader, base());
    expect(input.links).toContainEqual({
      kind: 'DEVICE',
      value: 'k1.device-a',
      accountId: 'acct-a',
      journeyId: 'j-a',
      firstSeenAt: 100,
      lastSeenAt: 900,
    });
    const link = reader.calls.find((c) => c.sql.includes('FROM inv.inv_link'))!;
    // 같은 (회차, 종류, 값, 계정, pid, 여정) 행이 ReplacingMergeTree로 하나만 남아도
    // min/max로 모든 사건의 관측 시각을 모은다. 그래서 늦게 적재된 더 이른 사건도 first_seen_at을 당긴다.
    expect(link.sql).toContain('min(first_seen_at)');
    expect(link.sql).toContain('max(last_seen_at)');
    expect(link.sql).toContain('GROUP BY kind, value, account_id, journey_id');
    expect(link.sql).not.toContain('inv_link FINAL');
    expect(link.params).toMatchObject({ eventId: EVENT, frozenMs: '1000' });
  });

  test('FX-T27 ② 요청이 많은 쪽 표를 읽는다. 줄인 회차는 바꾼 IP로 읽는다', async () => {
    const readFrom = async (raw: number, reduced: number) => {
      const reader = new FakeReader((sql) => (sql.includes('count()') ? [{ n: String(sql.includes('_reduced') ? reduced : raw) }] : []));
      await loadClusterInput(reader, base());
      return rangedCalls(reader).find((c) => c.sql.includes('inv_request'))!.sql;
    };
    expect(await readFrom(5, 5)).toMatch(/IPv6NumToString\(ip\) AS ip[\s\S]*FROM inv\.inv_request FINAL/);
    expect(await readFrom(1, 5)).toMatch(/ip_ref AS ip[\s\S]*FROM inv\.inv_request_reduced FINAL/);
  });

  test('FX-T11 ⑮ 판 범위는 range_from < ingested_at <= frozen_at이고 두 값이 없으면 그 경계가 없다', async () => {
    const reader = new FakeReader();
    await loadClusterInput(reader, base({ frozenAtMs: 300, rangeFromMs: 100 }));
    const ranged = rangedCalls(reader);
    expect(ranged).toHaveLength(3);
    for (const call of ranged) {
      expect(call.params).toMatchObject({ eventId: EVENT, frozenMs: '300', fromMs: '100' });
      expect(call.sql).toContain('ingested_at <= fromUnixTimestamp64Milli({frozenMs:Int64})');
    }
    const link = reader.calls.find((c) => c.sql.includes('FROM inv.inv_link'))!;
    // 키의 판 소유는 가장 이른 적재 행(min(ingested_at))으로 가른다
    expect(link.sql).toContain('HAVING max(ingested_at) > fromUnixTimestamp64Milli({fromMs:Int64})');
    for (const call of ranged.filter((c) => !c.sql.includes('FROM inv.inv_link'))) {
      expect(call.sql).toContain('ingested_at > fromUnixTimestamp64Milli({fromMs:Int64})');
    }

    const first = new FakeReader();
    await loadClusterInput(first, base({ frozenAtMs: 300 }));
    for (const call of first.calls) {
      expect(call.params.fromMs).toBeUndefined();
      expect(call.sql).not.toContain('{fromMs:Int64}');
    }

    await expect(loadClusterInput(new FakeReader(), base({ frozenAtMs: 300, rangeFromMs: 300 }))).rejects.toThrow(/rangeFromMs/);
    await expect(loadClusterInput(new FakeReader(), base({ frozenAtMs: Number.NaN }))).rejects.toThrow(/frozenAtMs/);
  });

  test('FX-T14 ⑥ F-04-12가 보관한 스냅샷 경계를 같은 밀리초로 넘긴다', async () => {
    const v1 = buildSnapshot({ eventId: EVENT, version: 1, frozenAt: 100, prevHash: null, rangeFrom: null, late: false, tables: {} });
    const v2 = buildSnapshot({ eventId: EVENT, version: 2, frozenAt: 200, prevHash: v1.invHash, rangeFrom: 100, late: false, tables: {} });
    const range = snapshotRangeOf(v2);
    expect(range).toEqual({ frozenAtMs: 200, rangeFromMs: 100 });
    expect(snapshotRangeOf(v1)).toEqual({ frozenAtMs: 100, rangeFromMs: null });
    // F-04-12의 FraudSnapshotRecord는 같은 ISO 문자열을 Date.parse해 frozenAtMs·rangeFromMs로 보관한다(snapshotFromForensics)
    expect({ frozenAtMs: Date.parse(v2.frozenAt), rangeFromMs: Date.parse(v2.rangeFrom!) }).toEqual(range);

    const reader = new FakeReader();
    await loadClusterInput(reader, base({ frozenAtMs: range.frozenAtMs, rangeFromMs: range.rangeFromMs }));
    for (const call of rangedCalls(reader)) expect(call.params).toMatchObject({ frozenMs: '200', fromMs: '100' });
    expect(() => snapshotRangeOf({ frozenAt: '틀린 시각', rangeFrom: null })).toThrow(/스냅샷/);
  });
});

describe('적재 진행', () => {
  test('FX-T14 ⑩ 적재 진행은 회차의 파티션마다 읽은 데까지로 재고 가장 뒤진 것을 따른다', async () => {
    const progress = (rows: { topic: string; partition: number; at: unknown }[]) => new FakeReader((sql) => (sql.includes('FROM inv.inv_ingest_progress') ? rows : []));
    // 정본은 회차의 토픽들을 '모두' 읽었을 때 고정한다. 같은 토픽의 두 파티션도 따로 보고 뒤진 값을 쓴다
    const reader = progress([
      { topic: 'trade.orders', partition: 1, at: 500 },
      { topic: 'trade.orders', partition: 0, at: '900' },
      { topic: 'trade.tickets', partition: 0, at: 700 },
    ]);
    await expect(ingestProgressAt(reader, { eventId: EVENT })).resolves.toBe(500);
    const call = reader.calls[0]!;
    expect(call.params).toEqual({ eventId: EVENT });
    // 회차 ID는 글자로 잇지 않고 매개변수로만 보낸다. 토픽은 정한 목록이 모두 들어간다
    expect(call.sql).not.toContain(EVENT);
    for (const topic of INV_PROGRESS_TOPICS) expect(call.sql).toContain(`'${topic}'`);

    // 값을 모르는 파티션을 빼면 이른 고정이 된다. 아직 못 읽은 것(0)으로 본다
    for (const at of [null, undefined, 'not-a-number', Number.NaN]) {
      const unknown = progress([
        { topic: 'trade.orders', partition: 0, at: 900 },
        { topic: 'trade.orders', partition: 1, at },
      ]);
      await expect(ingestProgressAt(unknown, { eventId: EVENT }), String(at)).resolves.toBe(0);
    }

    await expect(ingestProgressAt(new FakeReader(), { eventId: EVENT })).resolves.toBe(0);
    await expect(ingestProgressAt(new FakeReader(), { eventId: '' })).rejects.toThrow(/회차/);
    await expect(ingestProgressAt(new FakeReader(), { eventId: EVENT, topics: ['trade.unknown'] })).rejects.toThrow(/토픽/);
    expect(INV_PROGRESS_TOPICS).toContain('investigation.requests');
  });
});

describe('읽기 사용자 경계', () => {
  test('FX-T14 ⑦ 읽기 클라이언트는 inv_reader 자격을 머리에 싣고 고정 질의만 보낸다', async () => {
    const seen: { url: string; user: string | null; key: string | null }[] = [];
    const fetchImpl = (async (url: URL | string, init: RequestInit) => {
      const headers = init.headers as Headers;
      seen.push({ url: String(url), user: headers.get('x-clickhouse-user'), key: headers.get('x-clickhouse-key') });
      return new Response(JSON.stringify({ data: [{ at: 1 }] }), { status: 200 });
    }) as unknown as typeof fetch;
    // 실제 클라이언트가 보내는 사용자 머리를 확인한다. 질의 문장은 이 파일의 다른 시험이 고정한다.
    const reader = new ClickHouseReader({ baseUrl: 'http://127.0.0.1:8123', user: 'inv_reader', password: 'secret', fetch: fetchImpl });
    await expect(ingestProgressAt(reader, { eventId: EVENT })).resolves.toBe(1);
    expect(seen[0]!.url).toContain('param_eventId=');
    expect(seen[0]!.user).toBe('inv_reader');
    expect(seen[0]!.key).toBe('secret');
  });
});
