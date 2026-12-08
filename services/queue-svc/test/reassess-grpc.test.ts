// queue-svc IsolateWaiting gRPC 시험(F-04-21-consume, OPS-250, 계획 §4.1·§6.2).
// 실제 gRPC 서버·클라이언트로 네 결과 enum, INVALID_ARGUMENT, 저장소 장애 UNAVAILABLE, 예상 밖 INTERNAL을 본다.
// 재평가 지표 queue_reassess_isolations_total{result}의 네 결과도 같은 파일에서 센다.
// real-time: 실제 gRPC 서버·클라이언트로 enum·오류 코드를 본다(기존 priority-grant-grpc.test.ts와 같은 꼴, 계획 §6.2). F-04-21-consume
import { readFileSync } from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { queuePackage } from '../src/grpc-package.js';
import { startGrpcServer } from '../src/grpc-server.js';
import { QueueStoreUnavailable } from '../src/modules/entry/domain/queue.js';
import { load, member, need } from './support-load.js';

type Unary = (r: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => void;

interface QueuePkg {
  QueueService?: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition };
}

interface FakeIsolate {
  result: string;
  failure: Error | undefined;
  run(i: unknown): Promise<{ result: string }>;
}

const fake: FakeIsolate = {
  result: 'ISOLATED',
  failure: undefined,
  async run() {
    if (fake.failure) throw fake.failure;
    return { result: fake.result };
  },
};

let handlers: unknown;
let signalsMod: Record<string, unknown> | null = null;
let server: { port: number; close(): Promise<void> } | undefined;
let client: (grpc.Client & { IsolateWaiting: Unary }) | undefined;
const errors: string[] = [];

beforeAll(async () => {
  signalsMod = await load<Record<string, unknown>>('../src/modules/reassess/adapters/prom-reassess-signals.js');
  const inbound = await load<Record<string, unknown>>('../src/modules/reassess/inbound/isolate-waiting.grpc.js');
  if (inbound === null) return;
  const make = member<(u: FakeIsolate, log: (m: string) => void) => object>(inbound, 'isolateWaitingHandlers', 'isolate-waiting.grpc.ts');
  handlers = make(fake, (m) => void errors.push(m));
  // type-escape: queuePackage 타입에 QueueService가 아직 없어 시험 쪽 모양으로 읽는다(계획 §4.6).
  const pkg = queuePackage() as unknown as QueuePkg;
  if (!pkg.QueueService) return;
  server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: pkg.QueueService.service, handlers: handlers as never }] });
  // type-escape: 클라이언트 생성자는 서비스 정의에서 오고 타입이 느슨해 시험 쪽 Unary 모양으로 읽는다
  const Client = pkg.QueueService as unknown as new (address: string, credentials: grpc.ChannelCredentials) => grpc.Client & { IsolateWaiting: Unary };
  client = new Client(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
  // 한도 120초: 위 두 load()가 reassess 모듈 그래프를 처음 평가하는 비용이다. 부하 실행에서 기본 한도(10초)를 넘은 기록이 있다
  // (docs/review/plans/FIX-flaky-2026-12-09.md 2절 ①·3절 ① 5). FIX-flaky-2026-12-09
}, 120_000);

afterAll(async () => {
  client?.close();
  await server?.close();
});

const call = (r: object) =>
  new Promise<Record<string, unknown>>((res, rej) => {
    const c = need(client, 'IsolateWaiting 클라이언트');
    c.IsolateWaiting(r, new grpc.Metadata(), { deadline: Date.now() + 5_000 }, (e, v) => (e ? rej(e) : res(v ?? {})));
  });
const statusOf = (p: Promise<unknown>) =>
  p.then(
    () => 'OK',
    (e: grpc.ServiceError) => e.code,
  );

const request = (over: Record<string, unknown> = {}) => ({
  event_id: 'ev-f0421-grpc',
  pid: 'pid-f0421-grpc',
  event_key: crypto.randomUUID(),
  pattern: 'REASSESS_PATTERN_DEVICE_SHARE',
  ...over,
});

describe('QueueService.IsolateWaiting [F-04-21-consume]', () => {
  test('IsolateWaiting gRPC는 입력·결과·오류를 계약대로 답한다', async () => {
    // 네 결과를 각각 계약 enum 이름으로 답한다
    for (const [result, name] of [
      ['ISOLATED', 'ISOLATE_RESULT_ISOLATED'],
      ['NOT_WAITING', 'ISOLATE_RESULT_NOT_WAITING'],
      ['ALREADY_ISOLATED', 'ISOLATE_RESULT_ALREADY_ISOLATED'],
      ['CAP_REACHED', 'ISOLATE_RESULT_CAP_REACHED'],
    ] as const) {
      fake.result = result;
      expect(await call(request())).toEqual({ result: name });
    }

    // 입력 모양: 빈 값·길이 초과·UUID가 아닌 eventKey·UNSPECIFIED 패턴은 INVALID_ARGUMENT
    const invalid = [
      request({ event_id: '' }),
      request({ event_id: 'x'.repeat(65) }),
      request({ pid: '' }),
      request({ pid: 'p'.repeat(201) }),
      request({ event_key: 'not-a-uuid' }),
      request({ pattern: 'REASSESS_PATTERN_UNSPECIFIED' }),
    ];
    for (const r of invalid) expect({ r, status: await statusOf(call(r)) }).toEqual({ r, status: grpc.status.INVALID_ARGUMENT });
    // 경계 안쪽은 받는다
    fake.result = 'ISOLATED';
    expect(await call(request({ event_id: 'e'.repeat(64), pid: 'p'.repeat(200) }))).toEqual({ result: 'ISOLATE_RESULT_ISOLATED' });

    // 저장소 장애는 UNAVAILABLE, 예상 밖 오류는 INTERNAL. 문구에 받은 값을 싣지 않는다
    fake.failure = new QueueStoreUnavailable(new Error('down'));
    const unavailable = await call(request({ pid: 'pid-secret-unavailable' })).catch((e: grpc.ServiceError) => e);
    expect((unavailable as grpc.ServiceError).code).toBe(grpc.status.UNAVAILABLE);
    expect((unavailable as grpc.ServiceError).details).not.toContain('pid-secret-unavailable');

    fake.failure = new Error('boom');
    const internal = await call(request({ event_id: 'ev-secret-internal' })).catch((e: grpc.ServiceError) => e);
    expect((internal as grpc.ServiceError).code).toBe(grpc.status.INTERNAL);
    expect((internal as grpc.ServiceError).details).not.toContain('ev-secret-internal');
    fake.failure = undefined;
  });
});

describe('queue-svc 재평가 조립', () => {
  // 네 모듈의 첫 동적 import(모듈 그래프 전체 첫 평가)는 이 묶음 준비 함수에서 한다. 시험 몸에는 단언만 남긴다.
  // load()는 모듈이 없으면 null을 돌려주므로 준비 함수는 실패하지 않고, 없으면 시험 몸의 need()가 단언으로 실패한다.
  let appLoaded: Record<string, unknown> | null = null;
  let reassessLoaded: Record<string, unknown> | null = null;
  let memLoaded: Record<string, unknown> | null = null;
  let useLoaded: Record<string, unknown> | null = null;
  beforeAll(async () => {
    appLoaded = await load<Record<string, unknown>>('../src/app.module.js');
    reassessLoaded = await load<Record<string, unknown>>('../src/modules/reassess/reassess.module.js');
    memLoaded = await load<Record<string, unknown>>('../src/modules/reassess/adapters/memory-waiting-isolation.js');
    useLoaded = await load<Record<string, unknown>>('../src/modules/reassess/application/isolate-waiting.js');
    // 한도 120초: 모듈 그래프 첫 평가 비용이 로컬 가장 나쁜 회에 네 import 합 약 48.3초였다(docs/review/plans/FIX-flaky-2026-12-09.md 2절 ①).
    // 준비 함수 기본 한도(10초)를 넘을 수 있어 그 측정값의 약 2.5배를 적는다. FIX-flaky-2026-12-09
  }, 120_000);

  test('F-04-21-consume AppModule.register의 reassess 메모리 갈래가 ReassessModule을 import하고 IsolateWaiting을 제공·export한다', async () => {
    interface ProviderLike {
      provide?: unknown;
      useClass?: unknown;
    }
    interface DynModule {
      module?: unknown;
      imports?: unknown[];
      providers?: (ProviderLike | unknown)[];
      exports?: unknown[];
    }

    const appMod = need(appLoaded, 'app.module 모듈');
    const reassessMod = need(reassessLoaded, 'reassess.module 모듈');
    const memMod = need(memLoaded, 'memory-waiting-isolation 모듈');
    const useMod = need(useLoaded, 'isolate-waiting 모듈');
    const AppModule = member<{ register(o: unknown): DynModule }>(appMod, 'AppModule', 'app.module.ts');
    const ReassessModule = member<{ register(o: unknown): DynModule } & object>(reassessMod, 'ReassessModule', 'reassess.module.ts');
    const MemoryWaiting = member<new (c: unknown) => object>(memMod, 'MemoryWaitingIsolation', 'memory-waiting-isolation.ts');
    const IsolateWaiting = member<object>(useMod, 'IsolateWaiting', 'isolate-waiting.ts');
    expect(typeof ReassessModule.register).toBe('function');

    const clock = fakeClock({ now: Date.UTC(2026, 11, 6, 3, 0, 0) });
    const store = new MemoryWaiting(clock);
    const reassess = ReassessModule.register({ storage: 'memory', store, clock });
    const provider = (reassess.providers ?? []).find((p) => p === IsolateWaiting || (typeof p === 'object' && p !== null && ((p as ProviderLike).provide === IsolateWaiting || (p as ProviderLike).useClass === IsolateWaiting)));
    expect(provider).toBeDefined();
    expect(reassess.exports ?? []).toContain(IsolateWaiting);

    // AppModule.register가 같은 메모리 갈래를 import한다(계획 §4.6)
    const app = AppModule.register({ memory: true, reassess: { store, clock } });
    const imports = (app.imports ?? []) as DynModule[];
    expect(imports.some((m) => m?.module === ReassessModule)).toBe(true);
  }, 10_000);
});

describe('queue-svc 재평가 지표', () => {
  test('queue_reassess_isolations_total{result}를 세고 start.ts가 결과·상한 로그를 잇는다', async () => {
    const mod = need(signalsMod, 'prom-reassess-signals 모듈');
    const Prom = member<new () => { register(r: unknown): void; isolation(result: string): void }>(mod, 'PromReassessSignals', 'prom-reassess-signals.ts');
    const registry = new PlatformMetrics('queue-svc').registry;
    const signals = new Prom();
    signals.register(registry);
    for (const result of ['ISOLATED', 'NOT_WAITING', 'ALREADY_ISOLATED', 'CAP_REACHED']) signals.isolation(result);
    const text = await registry.metrics();
    for (const [result, label] of [
      ['ISOLATED', 'isolated'],
      ['NOT_WAITING', 'not_waiting'],
      ['ALREADY_ISOLATED', 'already_isolated'],
      ['CAP_REACHED', 'cap_reached'],
    ] as const) {
      expect(text).toContain(`queue_reassess_isolations_total{result="${label}"} 1`);
      expect(text).not.toContain(result);
    }

    // RV-06: start.ts가 실제로 신호를 붙이고 결과·상한 도달을 남기는지 소스 경계로 본다
    const src = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8');
    const code = src
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    expect(code).toMatch(/queuePackage\(\)\.QueueService\.service/);
    expect(code).toMatch(/isolateWaitingHandlers\(/);
    expect(code).toMatch(/new PromReassessSignals\(/);
    expect(code).toMatch(/reassessSignals\.register\(service\.metrics\.registry\)/);
    expect(code).toMatch(/reassessSignals\.isolation\(/);
    expect(code).toMatch(/queue_reassess_cap_reached/);
  });
});
