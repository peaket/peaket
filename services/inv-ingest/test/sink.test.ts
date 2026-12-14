// inv 싱크의 진행 표 기록 시험(F-04-10 §14.4 5·F-04-11 §15.4 2, F-04-11 ingestProgressAt).
import { describe, expect, test } from 'vitest';
import { InvSink, type DecodedInvEvent, type InvSignals } from '../src/sink.js';

const T = Date.parse('2026-12-01T10:00:00.000Z');
const EVENT = '11111111-1111-7111-8111-111111111111';
const EVENT2 = '22222222-2222-7222-8222-222222222222';
const JOURNEY = '33333333-3333-7333-8333-333333333333';

const order = (eventId: string, accountId: string, eventKey: string): DecodedInvEvent => ({
  record: 'OrderEvent',
  key: null,
  schemaId: null,
  value: {
    eventId,
    accountId,
    type: 'CREATED',
    orderId: `order-${accountId}`,
    journeyId: JOURNEY,
    seatIds: ['seat-1'],
    occurredAt: T,
    eventKey,
  },
});

describe('진행 표', () => {
  test('ST-T21 ⑩ 묶음의 토픽·파티션 전체 행과 회차별 행을 함께 쓴다', async () => {
    const inserts: { table: string; rows: Record<string, unknown>[] }[] = [];
    const sink = new InvSink({
      clickhouse: {
        async insert(table, rows) {
          inserts.push({ table, rows: rows.map((r) => ({ ...r })) });
        },
      },
      clock: () => T,
      eventDates: new Map([
        [EVENT, '2030-01-01'],
        [EVENT2, '2030-01-01'],
      ]),
      asnTable: { version: 0, hosting: [], proxy: [] },
    });
    const record = (value: DecodedInvEvent, offset: string) => ({ topic: 'trade.orders', partition: 2, offset, timestamp: String(T), value });
    await sink.write({
      topic: 'trade.orders',
      partition: 2,
      firstOffset: '10',
      lastOffset: '12',
      dedupToken: 'tok',
      records: [record(order(EVENT, 'acct-a', 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa'), '10'), record(order(EVENT2, 'acct-b', 'bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb'), '11')],
      rejected: [],
    });

    const progress = inserts.find((i) => i.table === 'inv.inv_ingest_progress')!;
    expect(progress.rows.map((r) => r.event_id).sort()).toEqual(['', EVENT, EVENT2]);
    for (const row of progress.rows) {
      expect(row).toMatchObject({ topic: 'trade.orders', partition: 2, offset: '13', ingested_at: new Date(T).toISOString() });
    }
    // 표 넷 INSERT도 그대로 한 번씩이다
    expect(inserts.map((i) => i.table).sort()).toEqual(['inv.inv_ingest_progress', 'inv.inv_link', 'inv.inv_step']);
  });
});

// docs/streaming.md §6.4 '정해 두지 않은 칸'(F-04-10-unknown-fields). 수는 묶음마다 합으로 한 번만 알리고, 이름과 값은 어디에도 쓰지 않는다.
describe('정해 두지 않은 칸의 수', () => {
  const TOPIC = 'investigation.requests';
  type Insert = { table: string; rows: readonly Record<string, unknown>[]; token: string };

  const requestOf = (requestId: string, over: Record<string, unknown> = {}): DecodedInvEvent => ({
    record: 'InvestigationRequest',
    key: null,
    schemaId: null,
    value: { ts: new Date(T).toISOString(), requestId, gateway: 'GW_QUEUE', routeKind: 'QUEUE_ENTRY', status: 200, ip: '203.0.113.7', eventId: EVENT, pid: 'pid-1', ...over },
  });
  const batchOf = (values: DecodedInvEvent[]) => ({
    topic: TOPIC,
    partition: 0,
    firstOffset: '0',
    lastOffset: String(values.length - 1),
    dedupToken: `${TOPIC}:0:0:${values.length - 1}`,
    records: values.map((value, i) => ({ topic: TOPIC, partition: 0, offset: String(i), timestamp: String(T), value })),
    rejected: [],
  });
  /** 모르는 칸이 2·0·1인 요청 셋. 마지막은 ip가 없어 거절되지만 그 칸도 센다 */
  const mixed = () =>
    batchOf([
      requestOf('req-1', { leakNameOne: 'leak-value-one', leakNameTwo: { deep: 'leak-value-two' } }),
      requestOf('req-2'),
      requestOf('req-3', { ip: undefined, leakNameThree: 'leak-value-three' }),
    ]);

  /** failOn이 가리키는 표의 첫 INSERT만 한 번 실패한다 */
  function harness(failOn?: string) {
    const inserts: Insert[] = [];
    const unknown: number[] = [];
    const others: unknown[] = [];
    let armed = failOn !== undefined;
    const signals: InvSignals = {
      loaded: (table, n) => void others.push(['loaded', table, n]),
      skipped: (reason) => void others.push(['skipped', reason]),
      rejected: (reason) => void others.push(['rejected', reason]),
      eventDateMissing: (n) => void others.push(['eventDateMissing', n]),
      unknownRequestFields: (n) => void unknown.push(n),
    };
    const sink = new InvSink({
      clickhouse: {
        async insert(table, rows, token) {
          if (armed && table === failOn) {
            armed = false;
            throw new Error('ClickHouse 503');
          }
          inserts.push({ table, rows, token });
        },
      },
      clock: () => T,
      eventDates: new Map([[EVENT, '2030-01-01']]),
      asnTable: { version: 0, hosting: [], proxy: [] },
      signals,
    });
    return { sink, inserts, unknown, others };
  }

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-6 묶음마다 합을 한 번 알리고 이름과 값은 어디에도 쓰지 않는다', async () => {
    const h = harness();
    await h.sink.write(mixed());
    expect(h.unknown).toEqual([3]);
    const stored = h.inserts.filter((i) => i.table === 'inv.inv_request').flatMap((i) => i.rows.map((r) => r.request_id));
    expect(stored).toEqual(['req-1', 'req-2']);
    // 표에 쓴 행·중복 표시와 다른 신호의 인자 어디에도 그 칸의 이름과 값이 없다
    const written = JSON.stringify({ inserts: h.inserts, others: h.others });
    expect(written).toContain('req-1');
    expect(written).not.toMatch(/leakName|leak-value/);

    const clean = harness();
    await clean.sink.write(batchOf([requestOf('req-1'), requestOf('req-2')]));
    expect(clean.inserts.map((i) => i.table)).toContain('inv.inv_request');
    expect(clean.unknown).toEqual([]);
  });

  test.each(['inv.inv_request', 'inv.inv_ingest_progress'])('ST-T21 ⑬-7 쓰기가 실패하면 세지 않고 다시 쓴 뒤 한 번만 센다(%s 실패)', async (table) => {
    const h = harness(table);
    // 실행기는 실패한 묶음을 같은 레코드 그대로 다시 보낸다(§2.4 '묶음 세부')
    const batch = mixed();
    await expect(h.sink.write(batch)).rejects.toThrow('ClickHouse 503');
    expect(h.unknown).toEqual([]);
    await h.sink.write(batch);
    expect(h.unknown).toEqual([3]);
  });
});
