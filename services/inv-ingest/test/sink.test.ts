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
      retention: 'split',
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
      retention: 'split',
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

// docs/data.md '적재 진행 표', ADR-0464 결정 3. 시각은 Kafka 레코드 시각이고 작업자 시계(T)와 다르게 고른다.
describe('진행 행의 읽은 시각', () => {
  const TOPIC = 'trade.orders';
  /** 작업자 시계보다 앞선 Kafka 시각. 밀린 작업자가 옛 기록을 싣는 때다 */
  const early = T - 3_600_000;
  const iso = (ms: number) => new Date(ms).toISOString();

  const orderAt = (eventId: string, timestamp: string, n: number, over: Record<string, unknown> = {}) => {
    const base = order(eventId, `acct-${n}`, `aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa${n}`);
    return { topic: TOPIC, partition: 3, offset: String(n), timestamp, value: { ...base, value: { ...base.value, ...over } } };
  };
  const rejectedAt = (kafkaTs: string, n: number) => ({ topic: TOPIC, partition: 3, offset: String(n), kafkaTs, schemaId: null, reason: 'DESERIALIZE' as const });

  type Read = ReturnType<typeof orderAt>;
  type Unread = ReturnType<typeof rejectedAt>;
  const batchOf = (records: Read[], rejected: Unread[]) => ({ topic: TOPIC, partition: 3, firstOffset: '0', lastOffset: String(records.length + rejected.length - 1), dedupToken: 'tok', records, rejected });
  const harness = (clock: () => number = () => T) => {
    const progress: Record<string, unknown>[] = [];
    const sink = new InvSink({
      clickhouse: {
        async insert(table, rows) {
          if (table === 'inv.inv_ingest_progress') progress.push(...rows.map((r) => ({ ...r })));
        },
      },
      clock,
      eventDates: new Map([
        [EVENT, '2030-01-01'],
        [EVENT2, '2030-01-01'],
      ]),
      retention: 'split',
      asnTable: { version: 0, hosting: [], proxy: [] },
    });
    return { sink, progress };
  };
  const progressOf = async (records: Read[], rejected: Unread[]) => {
    const h = harness();
    await h.sink.write(batchOf(records, rejected));
    return h.progress;
  };

  test('ST-T21 ⑭-2 진행 행에 묶음에서 읽은 가장 늦은 Kafka 시각을 쓴다', async () => {
    // 시각이 뒤섞여도 최댓값이고, 회차 행과 파티션 전체 행이 같은 값을 쓴다. 쓴 시각은 작업자 시계 그대로다
    const mixed = await progressOf([orderAt(EVENT, String(early + 5), 0), orderAt(EVENT2, String(early + 90), 1), orderAt(EVENT, String(early + 40), 2)], []);
    expect(mixed.map((r) => [r.event_id, r.read_to, r.ingested_at])).toEqual([
      [EVENT, iso(early + 90), iso(T)],
      [EVENT2, iso(early + 90), iso(T)],
      ['', iso(early + 90), iso(T)],
    ]);

    // 읽지 못한 레코드도 지나간 자리다. 그것이 가장 늦으면 그 시각이고, 아니면 바꾸지 않는다
    const rejectedLast = await progressOf([orderAt(EVENT, String(early + 10), 0)], [rejectedAt(String(early + 20), 1)]);
    expect(rejectedLast.map((r) => r.read_to)).toEqual([iso(early + 20), iso(early + 20)]);
    const rejectedFirst = await progressOf([orderAt(EVENT, String(early + 20), 1)], [rejectedAt(String(early + 10), 0)]);
    expect(rejectedFirst.map((r) => r.read_to)).toEqual([iso(early + 20), iso(early + 20)]);

    // 표에 실리지 않는 레코드(공연일을 모르는 회차라 거절)도 읽은 것이다
    const unmapped = await progressOf([orderAt(EVENT, String(early + 10), 0), orderAt('44444444-4444-7444-8444-444444444444', String(early + 30), 1)], []);
    expect(unmapped.map((r) => r.read_to)).toEqual([iso(early + 30), iso(early + 30), iso(early + 30)]);

    // 전부 읽지 못한 묶음도 파티션 전체 행에 쓴다
    const allRejected = await progressOf([], [rejectedAt(String(early + 7), 0), rejectedAt(String(early + 3), 1)]);
    expect(allRejected.map((r) => [r.event_id, r.read_to])).toEqual([['', iso(early + 7)]]);
  });

  test('ST-T21 ⑭-2 Kafka 시각을 모르면 칸을 빼고 아는 시각이 하나라도 있으면 그것을 쓴다', async () => {
    // '0'은 실행기가 빈 시각을 바꾼 값이고 '-1'은 Kafka가 시각 없음을 뜻하는 값이다
    const unknown = await progressOf([orderAt(EVENT, '0', 0), orderAt(EVENT, '', 1), orderAt(EVENT, '-1', 2)], [rejectedAt('0', 3), rejectedAt('', 4)]);
    expect(unknown).toHaveLength(2);
    for (const row of unknown) {
      expect(Object.keys(row)).not.toContain('read_to');
      expect(row.ingested_at).toBe(iso(T));
    }
    const some = await progressOf([orderAt(EVENT, '', 0), orderAt(EVENT, String(early), 1)], [rejectedAt('0', 2)]);
    expect(some.map((r) => r.read_to)).toEqual([iso(early), iso(early)]);
  });

  // docs/streaming.md §6.4 '적재 진행의 시각'. Kafka 시각은 보낸 쪽 시계의 값이라 작업자 시계보다 늦은 것은 믿지 않는다.
  test('ST-T21 ⑭-2 작업자 시계보다 늦은 시각은 모르는 시각으로 보고 잘라 쓰지 않는다', async () => {
    const DAY = 86_400_000;
    const past = T - 2 * 3_600_000;
    /** 시각마다 레코드를 하나씩 만들어, 읽은 레코드로도 읽지 못한 레코드로도 같은 묶음을 쓴다. 칸이 없으면 '없음'이다 */
    const bothWays = async (times: string[]) => {
      const seen = (rows: Record<string, unknown>[]) => rows.map((row) => ('read_to' in row ? row.read_to : '없음'));
      return {
        read: seen(await progressOf(times.map((t, n) => orderAt(EVENT, t, n)), [])),
        unread: seen(await progressOf([], times.map((t, n) => rejectedAt(t, n)))),
      };
    };
    /** 읽은 레코드는 회차 행과 전체 행 둘, 읽지 못한 레코드만이면 전체 행 하나다 */
    const all = (value: string) => ({ read: [value, value], unread: [value] });

    // 경계: 작업자 시계와 같은 시각까지 쓴다
    expect(await bothWays([String(T)])).toEqual(all(iso(T)));
    expect(await bothWays([String(T + 1)])).toEqual(all('없음'));
    expect(await bothWays([String(past), String(T + 1)])).toEqual(all(iso(past)));
    // 하루 앞선 레코드가 섞여도 작업자 시계로 자르지 않고 남은 시각을 쓴다
    expect(await bothWays([String(T + DAY), String(past)])).toEqual(all(iso(past)));

    // 전부 미래면 칸만 빠지고 나머지 진행은 그대로 쓴다
    const future = await progressOf([orderAt(EVENT, String(T + DAY), 0), orderAt(EVENT2, String(T + 5), 1)], [rejectedAt(String(T + 1), 2)]);
    expect(future).toEqual([EVENT, EVENT2, ''].map((event_id) => ({ topic: TOPIC, partition: 3, event_id, offset: '3', ingested_at: iso(T) })));

    // 단위를 잘못 적었거나 수가 아닌 값에도 던지지 않는다. 던지면 실행기가 같은 묶음을 되풀이해 파티션이 멈춘다
    for (const odd of [`${past}000`, `${past}000000`, '-1', `-${past}000000`, 'Infinity', 'not-a-time']) {
      expect(await bothWays([odd, String(past)]), odd).toEqual(all(iso(past)));
      expect(await bothWays([odd]), odd).toEqual(all('없음'));
    }

    // 한쪽은 읽고 한쪽은 읽지 못한 묶음
    const mixed = await progressOf([orderAt(EVENT, String(past), 0)], [rejectedAt(String(T + DAY), 1)]);
    expect(mixed.map((r) => r.read_to)).toEqual([iso(past), iso(past)]);

    // 싣지 않고 건너뛰는 레코드도 같은 규칙으로 센다
    const pulse = (timestamp: string, n: number) => ({ ...orderAt(EVENT, timestamp, n), value: { record: 'PipelinePulse', key: null, schemaId: 1, value: {} } });
    const skippedFuture = await progressOf([orderAt(EVENT, String(past), 0), pulse(String(T + 1), 1)], []);
    expect(skippedFuture.map((r) => r.read_to)).toEqual([iso(past), iso(past)]);
    const skippedPast = await progressOf([orderAt(EVENT, String(past), 0), pulse(String(past + 60_000), 1)], []);
    expect(skippedPast.map((r) => r.read_to)).toEqual([iso(past + 60_000), iso(past + 60_000)]);

    // 모르는 묶음 다음에 바른 시각의 묶음이 오면 그 묶음의 행이 채운다
    const h = harness();
    await h.sink.write(batchOf([], [rejectedAt(String(T + DAY), 0)]));
    await h.sink.write(batchOf([], [rejectedAt(String(past), 0)]));
    expect(h.progress.map((r) => ['read_to' in r, r.read_to])).toEqual([
      [false, undefined],
      [true, iso(past)],
    ]);

    // 견주는 시각은 그 묶음의 ingested_at 하나다. 시계를 다시 읽으면 그사이 지난 시각이 들어온다
    let reads = 0;
    const moving = harness(() => T + reads++ * 1_000);
    await moving.sink.write(batchOf([], [rejectedAt(String(past), 0), rejectedAt(String(T + 500), 1)]));
    expect(moving.progress.map((r) => [r.ingested_at, r.read_to])).toEqual([[iso(T), iso(past)]]);
  });
});
