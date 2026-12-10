// inv 싱크의 진행 표 기록 시험(F-04-10 §14.4 5·F-04-11 §15.4 2, F-04-11 ingestProgressAt).
import { describe, expect, test } from 'vitest';
import { InvSink, type DecodedInvEvent } from '../src/sink.js';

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
