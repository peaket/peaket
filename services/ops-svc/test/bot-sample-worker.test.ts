// 봇 표본 사본 적재 작업자의 지표·관리 HTTP 조립 F112M ①·② (F-11-2-bot-sample-metrics, BOT-080, FR-049, INT-02).
// 정본: docs/streaming.md §2.3(관리 API 없음, 들어옴은 지표 수집·상태 확인뿐)·§2.4(묶음)·§2.6(그룹 이름)·§2.7(지표 이름·라벨),
// docs/observability.md §5 '스트림 작업자 신호', ADR-0406 결정 2. 실제 Kafka·HTTP 포트로 띄운 것은 test-int/bot-sample-e2e.int.test.ts(F112M ⑦)가 본다.
// 가짜는 바깥 경계 둘(사본 저장소 싱크, 읽기 함수)뿐이고 이 시험에서는 불리지 않는다. 지표는 플랫폼의 진짜 BatchWorkerMetrics다.
import { BatchWorkerMetrics, type BatchSink } from '@peaket/platform';
import { Counter, Registry, register as globalRegistry } from '@prometheus-io/client';
import { afterEach, describe, expect, test } from 'vitest';
import { BOT_SAMPLE_WORKER, botSampleGroupId, botSampleWorkerOptions, createBotSampleAdminApp } from '../src/bot-sample-worker.js';
import type { DecodedBotSampleEvent } from '../src/modules/bot-review/index.js';

const sink: BatchSink<DecodedBotSampleEvent> = { table: 'trust.bot_sample_verdict', write: async () => {} };
const decode: Parameters<typeof botSampleWorkerOptions>[0]['decode'] = async () => ({ kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' });

const apps: ReturnType<typeof createBotSampleAdminApp>[] = [];
function admin(registry: Registry, state: { ready: boolean }) {
  const app = createBotSampleAdminApp({ registry, isReady: () => state.ready });
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('FR-049 BOT-080 봇 표본 적재 작업자의 지표와 관리 HTTP', () => {
  test('F112M ① 실행기에 넘기는 값은 받은 그 Registry와 작업자 이름·그룹·토픽 둘·묶음 5,000건 1초·처음부터 읽기다', () => {
    const registry = new Registry();
    const logger = { warn: () => {} };
    const options = botSampleWorkerOptions({ env: 'staging', pod: 'bot-sample-7', brokers: ['k1:9092', 'k2:9092'], decode, sink, registry, logger });
    expect(options.registry).toBe(registry);
    expect(options).toEqual({
      worker: 'ops-svc-bot-sample',
      env: 'staging',
      pod: 'bot-sample-7',
      groupId: 'peaket.ops-svc-bot-sample.staging',
      brokers: ['k1:9092', 'k2:9092'],
      topics: expect.any(Array),
      decode,
      sink,
      maxRecords: 5_000,
      maxWaitMs: 1_000,
      startAt: 'earliest',
      registry,
      logger,
    });
    expect([...options.topics].sort()).toEqual(['telemetry.queue', 'telemetry.trust-verdicts']);
    expect(BOT_SAMPLE_WORKER).toBe('ops-svc-bot-sample');
    expect(botSampleGroupId('prod')).toBe('peaket.ops-svc-bot-sample.prod');
  });

  test('F112M ① 운영의 Kafka 인증은 받은 그대로 넘긴다', () => {
    const auth: NonNullable<Parameters<typeof botSampleWorkerOptions>[0]['auth']> = {
      mechanism: 'msk-iam',
      tokenProvider: async () => ({ value: 'token', lifetime: 0, principal: 'ops-svc-bot-sample-prod' }),
      sessionName: 'ops-svc-bot-sample-prod',
    };
    expect(botSampleWorkerOptions({ env: 'prod', pod: 'p', brokers: ['k:9098'], decode, sink, registry: new Registry(), auth }).auth).toBe(auth);
  });

  test('F112M ② /ready는 준비된 동안만 200이고 시작 전과 종료 중에는 503이며, /livez는 늘 200이다', async () => {
    const state = { ready: false };
    const app = admin(new Registry(), state);
    const codes = async () => [(await app.inject('/ready')).statusCode, (await app.inject('/livez')).statusCode];
    expect(await codes()).toEqual([503, 200]);
    state.ready = true;
    expect(await codes()).toEqual([200, 200]);
    state.ready = false;
    expect(await codes()).toEqual([503, 200]);
  });

  test('F112M ② /metrics는 받은 Registry의 밀림 지표를 Prometheus 글로 내고, 전역 기본 저장소의 것은 내지 않는다', async () => {
    const registry = new Registry();
    // 파티션 3의 밀림 42건. 같은 프로세스의 전역 저장소에는 다른 지표를 둔다
    BatchWorkerMetrics.for(registry, 'ops-svc-bot-sample').consumerLag.set({ worker: 'ops-svc-bot-sample', topic: 'telemetry.queue', partition: '3' }, 42);
    const stray = new Counter({ name: 'f112m_global_only_total', help: '전역 저장소에만 있는 지표' });
    try {
      const res = await admin(registry, { ready: false }).inject('/metrics');
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(registry.contentType);
      expect(res.body.split('\n')).toContain('stream_consumer_lag_records{worker="ops-svc-bot-sample",topic="telemetry.queue",partition="3"} 42');
      expect(res.body).not.toContain('f112m_global_only_total');
    } finally {
      globalRegistry.removeSingleMetric('f112m_global_only_total');
      void stray;
    }
  });

  test('F112M ② 세 경로 밖은 404다: 작업자에는 관리 API가 없다', async () => {
    const app = admin(new Registry(), { ready: true });
    for (const url of ['/', '/admin', '/healthz', '/metrics/json']) expect((await app.inject(url)).statusCode, `GET ${url}`).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      for (const url of ['/metrics', '/ready', '/livez']) expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(404);
    }
  });
});
