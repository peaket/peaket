// 스트림 작업자 묶음 실행기(runBatchWorker)의 소비 밀림 지표 회귀 시험 F112S ①~⑥(F-11-2-stream-lag-2026-12-16, F-11-2).
// 정본 docs/streaming.md §2.7: 맡은 파티션마다 5초 [가정]마다 브로커의 높은 물표를 물어 stream_consumer_lag_records{worker, topic, partition}를
// 고친다(이름·라벨은 §2.7 그대로). 레코드를 받지 못한 파티션도 배정만 받으면 대상이다.
// 실제 Kafka·Docker 없이 단위 시험으로 본다: control-sync-unknown-offset.test.ts처럼 @confluentinc/kafka-javascript의 KafkaJS.Kafka만
// 가짜 관리·소비자로 바꾸고(허용 목록 '장애 주입'), 5초 주기는 Vitest 가짜 타이머로 돈다. 반환된 Registry에서 실제 지표 글을 읽는다.
import { createRequire } from 'node:module';
import type { KafkaJS } from '@confluentinc/kafka-javascript';
import { Registry } from '@prometheus-io/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BatchSink } from '../src/batch-consumer.js';
import { runBatchWorker, type BatchWorkerOptions, type BatchWorkerRun } from '../src/stream-worker.js';
import { sample } from './fixture.js';

const ASSIGN = -175;
const REVOKE = -174;
const WORKER = 'stream-lag-unit';
const TOPIC = 'trade.orders';
const REFRESH_MS = 5_000;

type Assignment = { topic: string; partition: number; offset?: number };
type Rebalance = (err: { code: number }, assignment: Assignment[], fns: { assignmentLost(): boolean }) => Promise<void>;
interface ConsumerConfig {
  rebalance_cb: Rebalance;
}
interface BatchPayload {
  batch: { topic: string; partition: number; highWatermark: string; messages: { offset: string; key: null; value: Buffer; headers: Record<string, string>; timestamp: string }[] };
  resolveOffset(offset: string): void;
  isStale(): boolean;
}
interface RunConfig {
  eachBatch(payload: BatchPayload): Promise<void>;
}

/** Kafka 클라이언트 경계의 대역: 관리 연결은 정해 둔 물표를 돌려주고 소비자는 rebalance_cb·eachBatch를 시험이 부를 수 있게 보관한다 */
class FakeKafka {
  readonly offsets = new Map<string, Map<number, { low: string; high: string }>>();
  readonly warnings: { o: Record<string, unknown>; msg?: string }[] = [];
  failFetch = false;
  fetchStarted = false;
  adminConnects = 0;
  adminDisconnects = 0;
  #fetchGate: Promise<void> | undefined;
  #releaseFetchGate: (() => void) | undefined;
  #consumerConfig: ConsumerConfig | undefined;
  #runConfig: RunConfig | undefined;

  setOffsets(rows: { partition: number; low: string; high: string }[]): void {
    this.offsets.set(TOPIC, new Map(rows.map((r) => [r.partition, { low: r.low, high: r.high }])));
  }

  holdFetch(): void {
    this.#fetchGate = new Promise<void>((resolve) => {
      this.#releaseFetchGate = resolve;
    });
  }

  releaseFetch(): void {
    const release = this.#releaseFetchGate;
    this.#releaseFetchGate = undefined;
    this.#fetchGate = undefined;
    release?.();
  }

  admin() {
    return {
      connect: async () => {
        this.adminConnects += 1;
      },
      disconnect: async () => {
        this.adminDisconnects += 1;
      },
      fetchTopicOffsets: async (topic: string) => {
        this.fetchStarted = true;
        if (this.failFetch) throw new Error('broker down');
        if (this.#fetchGate) await this.#fetchGate;
        const parts = this.offsets.get(topic);
        if (!parts) return [];
        return [...parts.entries()].map(([partition, o]) => ({ partition, offset: o.high, high: o.high, low: o.low }));
      },
    };
  }

  consumer(config: ConsumerConfig) {
    this.#consumerConfig = config;
    return {
      connect: async () => undefined,
      subscribe: async () => undefined,
      run: async (o: RunConfig) => {
        this.#runConfig = o;
      },
      disconnect: async () => undefined,
      pause: () => undefined,
      resume: () => undefined,
      seek: () => undefined,
      commitOffsets: async () => undefined,
      assignment: () => [],
    };
  }

  async rebalance(code: number, assignment: Assignment[], lost = false): Promise<void> {
    if (!this.#consumerConfig) throw new Error('소비자가 아직 만들어지지 않았다');
    await this.#consumerConfig.rebalance_cb({ code }, assignment, { assignmentLost: () => lost });
  }

  async eachBatch(o: { topic: string; partition: number; highWatermark: string; offset: string }): Promise<void> {
    if (!this.#runConfig) throw new Error('소비자가 아직 시작하지 않았다');
    await this.#runConfig.eachBatch({
      batch: {
        topic: o.topic,
        partition: o.partition,
        highWatermark: o.highWatermark,
        messages: [{ offset: o.offset, key: null, value: Buffer.from([1]), headers: {}, timestamp: '1700000000000' }],
      },
      resolveOffset: () => undefined,
      isStale: () => false,
    });
  }
}

let fake: FakeKafka;
const runs: BatchWorkerRun[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  fake = new FakeKafka();
  const { KafkaJS: K } = createRequire(import.meta.url)('@confluentinc/kafka-javascript') as { KafkaJS: typeof KafkaJS };
  vi.spyOn(K, 'Kafka').mockImplementation(function () {
    return { admin: () => fake.admin(), consumer: (c: never) => fake.consumer(c as never) } as never;
  } as never);
});

afterEach(async () => {
  fake.releaseFetch();
  for (const run of runs.splice(0)) await run.stop().catch(() => {});
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

async function startWorker(o: Partial<BatchWorkerOptions<number>> = {}) {
  const registry = new Registry();
  const sink: BatchSink<number> = { table: 'unit.orders', write: async () => undefined };
  const run = runBatchWorker<number>({
    brokers: ['127.0.0.1:1'],
    worker: WORKER,
    env: 'ci',
    pod: 'pod-a',
    groupId: 'stream-lag-unit-group',
    topics: [TOPIC],
    decode: async () => ({ kind: 'record', schemaId: 1, recordName: 'Order', value: 1, unrecognized: [] }),
    sink,
    maxRecords: 10,
    maxWaitMs: 60_000,
    registry,
    logger: { warn: (obj, msg) => void fake.warnings.push({ o: obj as Record<string, unknown>, msg }) },
    ...o,
  });
  runs.push(run);
  await run.started;
  const lag = async (partition: number) =>
    sample(await registry.metrics(), 'stream_consumer_lag_records', { worker: WORKER, topic: TOPIC, partition: String(partition) });
  return { run, registry, lag };
}

describe('F112S 스트림 작업자 소비 밀림 주기 갱신', () => {
  test('F112S ① 배정만 받고 레코드를 받지 못한 파티션도 5초마다 커밋 위치 기준 밀림을 낸다', async () => {
    fake.setOffsets([{ partition: 0, low: '0', high: '42' }]);
    const w = await startWorker();
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0, offset: 10 }]);
    expect(await w.lag(0)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(32);

    fake.setOffsets([{ partition: 0, low: '0', high: '50' }]);
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(40);
  });

  test('F112S ② 커밋 위치가 없으면 earliest 시작 위치인 낮은 물표부터의 차이를 낸다', async () => {
    fake.setOffsets([{ partition: 1, low: '5', high: '42' }]);
    const w = await startWorker();
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 1 }]);

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(1)).toBe(37);
  });

  test('F112S ③ 커밋 위치가 없는 latest 작업자는 첫 조회의 높은 물표에서 시작하고 그 뒤 늘어난 만큼 밀린다', async () => {
    fake.setOffsets([{ partition: 0, low: '5', high: '42' }]);
    const w = await startWorker({ startAt: 'latest' });
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0 }]);

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(0);

    fake.setOffsets([{ partition: 0, low: '5', high: '50' }]);
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(8);
  });

  test('F112S ④ 재조정으로 넘긴 파티션은 레코드를 받은 적 없어도 값을 지우고, 묻는 중 넘겨도 늦은 응답으로 되살리지 않는다', async () => {
    fake.setOffsets([{ partition: 0, low: '0', high: '10' }]);
    const w = await startWorker();
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0 }]);
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(10);

    await fake.rebalance(REVOKE, [{ topic: TOPIC, partition: 0 }]);
    expect(await w.lag(0)).toBeUndefined();

    fake.setOffsets([{ partition: 0, low: '0', high: '20' }]);
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0 }]);
    fake.fetchStarted = false;
    fake.holdFetch();
    try {
      vi.advanceTimersByTime(REFRESH_MS);
      for (let i = 0; i < 50 && !fake.fetchStarted; i += 1) await Promise.resolve();
      expect(fake.fetchStarted).toBe(true);
      await fake.rebalance(REVOKE, [{ topic: TOPIC, partition: 0 }]);
      expect(await w.lag(0)).toBeUndefined();
    } finally {
      fake.releaseFetch();
      await flush();
    }
    expect(await w.lag(0)).toBeUndefined();
  });

  test('F112S ⑤ 레코드를 받은 파티션은 배정 위치가 아니라 마지막으로 받은 다음 오프셋으로 밀림을 고친다', async () => {
    fake.setOffsets([{ partition: 0, low: '0', high: '50' }]);
    const w = await startWorker();
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0, offset: 10 }]);
    await fake.eachBatch({ topic: TOPIC, partition: 0, highWatermark: '20', offset: '15' });

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(34);
  });

  test('F112S ⑥ 높은 물표를 묻지 못하면 경고는 이어지는 실패에 한 번만이고 다음 주기에 다시 물어 값을 고친다', async () => {
    fake.setOffsets([{ partition: 0, low: '0', high: '12' }]);
    fake.failFetch = true;
    const w = await startWorker();
    await fake.rebalance(ASSIGN, [{ topic: TOPIC, partition: 0 }]);
    const warnings = () => fake.warnings.filter((x) => x.o.kind === 'stream-worker' && x.msg === '소비 밀림을 고치려 높은 물표를 묻지 못했다(다음 주기에 다시)').length;

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBeUndefined();
    expect(warnings()).toBe(1);

    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(warnings()).toBe(1);

    fake.failFetch = false;
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    await flush();
    expect(await w.lag(0)).toBe(12);
    expect(warnings()).toBe(1);
  });
});
