// inv-ingest 조립의 읽기·쓰기 시험(F-04-10-unknown-fields ⑬-9, docs/streaming.md §2.4 '읽지 못한 레코드'·§2.7 reason·§6.4).
// Kafka에 붙는 실행기(runBatchWorker)만 경계로 바꿔 startInvIngest가 넘긴 decode와 싱크를 받는다. Avro 리더·묶음 규칙(BatchPartition)·싱크는 진짜다.
// 실행기의 커밋·다시 시도는 packages/platform/test-int/batch-worker.int.test.ts가, 같은 본문을 실제 Kafka로 보내는 것은 test-int의 ST-T21 ⑬-9가 본다.
import { BatchPartition, type ClosedBatch, type ConsumedMessage } from '@peaket/platform';
import type { BatchWorkerOptions, DecodeOutcome } from '@peaket/platform/stream-worker';
import { inspect } from 'node:util';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { DecodedInvEvent } from '../src/sink.js';
import { localSchemaSource, startInvIngest } from '../src/worker.js';

const captured = vi.hoisted(() => ({ options: [] as unknown[] }));

vi.mock(import('@peaket/platform/stream-worker'), async (importOriginal) => {
  const actual = await importOriginal();
  const runBatchWorker: typeof actual.runBatchWorker = (o) => {
    captured.options.push(o);
    return { started: Promise.resolve(), stop: async () => undefined };
  };
  return { ...actual, runBatchWorker };
});

const TOPIC = 'investigation.requests';
const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const EVENT = '11111111-1111-7111-8111-111111111111';
const FIRST_OFFSET = 10;

const body = (requestId: string) =>
  JSON.stringify({ ts: '2026-12-01T09:00:00.000Z', requestId, gateway: 'GW_QUEUE', routeKind: 'QUEUE_ENTRY', status: 200, ip: '203.0.113.7', eventId: EVENT, accountId: 'acct-1', pid: 'pid-1' });

beforeEach(() => {
  captured.options.length = 0;
});

function assemble() {
  const inserts: { table: string; rows: readonly Record<string, unknown>[] }[] = [];
  const logged: unknown[][] = [];
  startInvIngest({
    env: 'ci',
    pod: 'inv-ingest-0',
    tradeBrokers: ['trade.test:9092'],
    telemetryBrokers: ['telemetry.test:9092'],
    schemas: localSchemaSource(),
    clickhouse: { insert: async (table, rows) => void inserts.push({ table, rows }) },
    retention: 'split',
    eventDates: new Map([[EVENT, '2026-12-01']]),
    asnTable: { version: 0, hosting: [], proxy: [] },
    clock: () => NOW,
    logger: { warn: (...args: unknown[]) => void logged.push(args) },
  });
  // 토픽은 자기 클러스터의 실행기만 읽는다(asyncapi servers)
  expect((captured.options as BatchWorkerOptions<DecodedInvEvent>[]).map((x) => [x.brokers, x.topics])).toEqual([
    [['trade.test:9092'], ['trade.purchase-sessions', 'trade.seats', 'trade.orders', 'trade.payments', 'trade.tickets']],
    [['telemetry.test:9092'], ['telemetry.queue', 'telemetry.purchase', 'telemetry.behavior', 'telemetry.trust-verdicts', 'investigation.requests']],
  ]);
  const { decode, sink } = captured.options[1] as BatchWorkerOptions<DecodedInvEvent>;

  /** 본문들을 실행기와 같은 차례로 읽어 묶음 하나로 닫는다 */
  const read = async (bodies: string[]): Promise<{ outcomes: DecodeOutcome[]; batch: ClosedBatch<DecodedInvEvent> }> => {
    const part = new BatchPartition<DecodedInvEvent>({ topic: TOPIC, partition: 0, maxRecords: bodies.length, maxWaitMs: 60_000, now: () => 0 });
    const outcomes: DecodeOutcome[] = [];
    let batch: ClosedBatch<DecodedInvEvent> | undefined;
    for (const [i, text] of bodies.entries()) {
      const at = { topic: TOPIC, partition: 0, offset: String(FIRST_OFFSET + i) };
      const message: ConsumedMessage = { topic: TOPIC, partition: 0, offset: BigInt(at.offset), key: null, value: Buffer.from(text), headers: {}, timestamp: NOW };
      const out = await decode(message);
      outcomes.push(out);
      batch = part.push(out.kind === 'record' ? { ...at, timestamp: String(NOW), value: out.value as DecodedInvEvent } : { ...at, kafkaTs: String(NOW), schemaId: out.schemaId, reason: out.reason });
    }
    if (!batch) throw new Error('묶음이 닫히지 않았다');
    return { outcomes, batch };
  };
  return { read, sink, inserts, logged };
}

describe('객체가 아닌 조사 요청 본문', () => {
  test.each([
    ['null', 'null'],
    ['배열', '[{"requestId":"req-x"}]'],
    ['빈 배열', '[]'],
    ['숫자', '42'],
    ['문자열', '"abc"'],
    ['참거짓', 'true'],
  ])('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-9 본문이 %s이면 그 건만 DESERIALIZE로 거절하고 나머지는 실으며 묶음이 앞으로 나아간다', async (_name, bad) => {
    const { read, sink, inserts } = assemble();
    const { outcomes, batch } = await read([body('req-1'), bad, body('req-3')]);

    // 쓰기가 던지면 실행기가 같은 묶음을 끝없이 다시 보내 그 파티션이 멈춘다
    await expect(sink.write(batch)).resolves.toBeUndefined();
    const stored = inserts.filter((i) => i.table === 'inv.inv_request').flatMap((i) => i.rows.map((r) => r.request_id));
    expect(stored).toEqual(['req-1', 'req-3']);
    const progress = inserts.filter((i) => i.table === 'inv.inv_ingest_progress').flatMap((i) => i.rows);
    expect(progress.find((r) => r.event_id === '')).toMatchObject({ topic: TOPIC, partition: 0, offset: '13' });

    expect(outcomes.map((o) => o.kind)).toEqual(['record', 'rejected', 'record']);
    expect(outcomes[1]).toEqual({ kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' });
    // 위치만 남기고 원문은 싣지 않는다(§2.4)
    expect(batch.rejected).toEqual([{ topic: TOPIC, partition: 0, offset: '11', kafkaTs: String(NOW), schemaId: null, reason: 'DESERIALIZE' }]);
    expect(batch.records.map((r) => r.offset)).toEqual(['10', '12']);
  });

  test('ST-T21 ⑬-9 객체 본문은 필수 칸이 없어도 읽고, 깨진 JSON은 지금처럼 DESERIALIZE로 거절한다', async () => {
    const { read, sink, inserts } = assemble();
    const { outcomes, batch } = await read(['{}', '{"ts":', body('req-3')]);
    expect(outcomes.map((o) => o.kind)).toEqual(['record', 'rejected', 'record']);
    expect(outcomes[1]).toEqual({ kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' });
    await sink.write(batch);
    expect(inserts.filter((i) => i.table === 'inv.inv_request').flatMap((i) => i.rows.map((r) => r.request_id))).toEqual(['req-3']);
  });

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-9 읽지 못한 본문도, 정해 두지 않은 칸의 이름과 값도 로그에 남기지 않는다', async () => {
    const { read, sink, inserts, logged } = assemble();
    // 깨진 JSON은 JSON.parse의 오류 글에 본문 조각이 섞인다. 그 오류를 그대로 적는 것도 막는다
    const bodies = [`${body('req-1').slice(0, -1)},"leakName":"leak-value-object"}`, '["leak-value-array","203.0.113.7"]', '"leak-value-string"', 'leak-value-broken {'];
    const { outcomes, batch } = await read(bodies);
    expect(outcomes.map((o) => o.kind)).toEqual(['record', 'rejected', 'rejected', 'rejected']);
    await sink.write(batch);
    expect(inserts.filter((i) => i.table === 'inv.inv_request').flatMap((i) => i.rows.map((r) => r.request_id))).toEqual(['req-1']);
    // 위치 로그는 남겨도 된다(§2.4). JSON.stringify는 Error의 글을 빠뜨려 inspect로 편다
    const text = inspect(logged, { depth: null, maxArrayLength: null, maxStringLength: null, showHidden: true });
    expect(['leakName', 'leak-value', 'leak-va', '203.0.113.7', 'acct-1'].filter((v) => text.includes(v))).toEqual([]);
  });
});
