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
});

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

    const appMod = need(await load<Record<string, unknown>>('../src/app.module.js'), 'app.module 모듈');
    const reassessMod = need(await load<Record<string, unknown>>('../src/modules/reassess/reassess.module.js'), 'reassess.module 모듈');
    const memMod = need(await load<Record<string, unknown>>('../src/modules/reassess/adapters/memory-waiting-isolation.js'), 'memory-waiting-isolation 모듈');
    const useMod = need(await load<Record<string, unknown>>('../src/modules/reassess/application/isolate-waiting.js'), 'isolate-waiting 모듈');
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
