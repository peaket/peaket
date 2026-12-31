// Q-T74 차례 임박 웹 푸시(ADR-0533, docs/features/queue-admission.md §4 '차례 임박 웹 푸시'): 임박 범위 셈, 일꾼, 신청 경로, core 호출.
// 진짜 Redis와 진입 기록으로 보는 것은 test-int/turn-alert.int.test.ts다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createService, type FakeClock, fakeClock, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryEventSchedules } from '../src/modules/entry/index.js';
import { MemoryStateSnapshots, turnHorizon } from '../src/modules/state/index.js';
import { GrpcTurnAlertSender, MemoryTurnAlertStore, type TurnAlert, TurnAlertWorker } from '../src/modules/turn-alert/index.js';
import { ACCOUNT, newEvent, openSchedule, PID, recordingRisk, tokens } from './support.js';

const NOW = Date.parse('2026-12-24T11:00:00.000Z');
const SEC = NOW / 1000;
const MIN = 60_000;
const REQUEST = '0190f3a1-7c2e-7a00-8000-0000000000b1';
/** 최근 10초 동안 1초에 10명씩 serving 100까지 온 줄 */
const steady = (seq: number) => ({ seq, serving: 100, servingLog: Array.from({ length: 11 }, (_, i) => ({ slot: SEC - 11 + i, serving: 10 * i })), calls: [], skipped: [], removed: new Uint8Array(0) });

describe('Q-T74 임박 범위', () => {
  test('Q-T74 ① 앞 인원 ÷ 속도가 60초 안인 마지막 번호다. 속도가 0이면 지금 serving이다', () => {
    // 속도 10명/초: 앞 인원 600명까지 = 번호 701
    expect(turnHorizon(steady(5_000), NOW, 60)).toBe(701);
    expect(turnHorizon(steady(300), NOW, 60)).toBe(300);
    expect(turnHorizon({ ...steady(5_000), servingLog: [{ slot: SEC - 60, serving: 100 }] }, NOW, 60)).toBe(100);
  });

  test('Q-T74 ② 빠진 번호와 건너뛴 번호는 앞 인원으로 세지 않는다', () => {
    const removed = new Uint8Array(1_000);
    for (let n = 201; n <= 250; n++) removed[n >> 3]! |= 0x80 >> (n & 7);
    expect(turnHorizon({ ...steady(5_000), removed, skipped: [{ start: 301, end: 400 }] }, NOW, 60)).toBe(701 + 150);
  });
});

describe('Q-T74 일꾼', () => {
  let eventId: string;
  let clock: FakeClock;
  let store: MemoryTurnAlertStore;
  let snapshots: MemoryStateSnapshots;
  let sent: { eventId: string; alerts: readonly TurnAlert[] }[];
  let failSend: boolean;
  let worker: TurnAlertWorker;
  let schedules: MemoryEventSchedules;
  const counts = new Map<string, number>();

  const ask = async (pid: string, number: number | null) => {
    store.people.set(pid, { state: 'WAITING', requestId: REQUEST, number });
    await store.add({ eventId, entry: { accountId: ACCOUNT, pid, requestId: REQUEST }, number });
  };
  const handed = () => sent.flatMap((s) => s.alerts).length;

  beforeEach(async () => {
    eventId = newEvent();
    clock = fakeClock({ now: NOW });
    store = new MemoryTurnAlertStore();
    snapshots = new MemoryStateSnapshots();
    snapshots.set(eventId, steady(5_000));
    sent = [];
    failSend = false;
    counts.clear();
    schedules = new MemoryEventSchedules();
    await schedules.set(eventId, openSchedule(NOW));
    worker = new TurnAlertWorker({
      store,
      snapshots,
      schedules,
      clock,
      events: { activeEvents: async () => [eventId] },
      sender: {
        send: async (e, alerts) => {
          if (failSend) throw new Error('core down');
          sent.push({ eventId: e, alerts });
        },
      },
      signals: { count: (r, n) => counts.set(r, (counts.get(r) ?? 0) + n) },
    });
  });

  test('Q-T74 ③ 60초 안의 사람만 한 번 넘기고, 다음 바퀴에는 다시 넘기지 않는다', async () => {
    await ask('near', 701);
    await ask('far', 702);
    await worker.run();
    await worker.run();
    expect(handed()).toBe(1);
    expect(sent[0]).toMatchObject({ eventId, alerts: [{ accountId: ACCOUNT, validUntilMs: NOW + 15 * MIN }] });
    expect(await store.size(eventId)).toBe(1);
  });

  test('XO-T8 ② 추가 오픈 앞에서 멈춘 줄에는 곧 차례라고 알리지 않고, 정각이 되면 알린다(ADR-0707)', async () => {
    await schedules.set(eventId, { ...openSchedule(NOW), extraOpen: { holdFromMs: NOW - MIN, opensAtMs: NOW + 1_000 } });
    await ask('near', 600);
    await worker.run();
    expect(handed()).toBe(0);
    clock.advance(1_000);
    await worker.run();
    expect(handed()).toBe(1);
  });

  test('Q-T74 ④ 이미 입장했거나 떠났거나 다시 줄을 선 옛 신청은 넘기지 않고 지운다', async () => {
    await ask('admitted', 150);
    await ask('left', 151);
    await ask('rejoined', 152);
    store.people.set('admitted', { state: 'ADMITTED' });
    store.people.set('left', { state: 'GONE' });
    store.people.set('rejoined', { state: 'WAITING', requestId: 'another-request', number: 4_000 });
    await worker.run();
    expect(handed()).toBe(0);
    expect(await store.size(eventId)).toBe(0);
    expect(counts.get('gone')).toBe(3);
  });

  test('Q-T74 ⑤ 차례가 이미 왔으면 유예의 남은 시간만 주고, 15분이 되면 버린다', async () => {
    await ask('late', 50);
    await ask('still', 60);
    store.turns.set(50, NOW - 15 * MIN);
    store.turns.set(60, NOW - 15 * MIN + 1);
    await worker.run();
    expect(sent.flatMap((s) => s.alerts).map((a) => a.validUntilMs)).toEqual([NOW + 1]);
    expect(counts.get('late')).toBe(1);
    expect(await store.size(eventId)).toBe(0);
  });

  test('Q-T74 ⑥ core가 받지 못하면 신청을 남겨 다음 바퀴가 다시 넘긴다', async () => {
    await ask('near', 200);
    failSend = true;
    await worker.run();
    expect(await store.size(eventId)).toBe(1);
    expect(counts.get('failed')).toBe(1);
    failSend = false;
    await worker.run();
    expect(handed()).toBe(1);
  });

  test('Q-T74 ⑦ 로비에서 신청한 사람은 결과가 나온 뒤 번호를 달고, 추가 검증 중이면 통과할 때까지 둔다', async () => {
    await ask('lobby', null);
    store.isPublished = false;
    await worker.run();
    expect(handed()).toBe(0);
    store.isPublished = true;
    store.people.set('lobby', { state: 'HOLD', requestId: REQUEST, number: 120 });
    await worker.run();
    expect(handed()).toBe(0);
    expect(await store.size(eventId)).toBe(1);
    store.people.set('lobby', { state: 'WAITING', requestId: REQUEST, number: 120, passedAtMs: NOW });
    await worker.run();
    expect(handed()).toBe(1);
  });

  test('Q-T74 ⑧ 판매나 입장이 멈추면 아직 차례가 아닌 사람에게 보내지 않고, 매진이면 신청을 모두 지운다', async () => {
    await ask('next', 200);
    snapshots.set(eventId, { notice: { paused: true } });
    await worker.run();
    snapshots.set(eventId, { notice: {}, admit: { paused: true, untilMs: null } });
    await worker.run();
    expect(handed()).toBe(0);
    expect(await store.size(eventId)).toBe(1);
    snapshots.set(eventId, { admit: { paused: false, untilMs: null }, notice: { saleState: 'SOLD_OUT' } });
    await worker.run();
    expect(handed()).toBe(0);
    expect(await store.size(eventId)).toBe(0);
  });

  test('Q-T74 ⑨ 한 쪽(500)을 넘어도 모두 한 번씩, 100개씩 나눠 넘긴다', async () => {
    for (let i = 0; i < 601; i++) await ask(`p${i}`, 101 + i);
    await worker.run();
    expect(handed()).toBe(601);
    expect(new Set(sent.flatMap((s) => s.alerts).map((a) => a.queueEntryId)).size).toBe(601);
    expect(Math.max(...sent.map((s) => s.alerts.length))).toBe(100);
  });
});

describe('Q-T74 신청 경로', () => {
  const quiet = new Writable({ write: (_c, _e, cb) => cb() });
  const fan = (pid: string | null = PID) => ({ 'x-user-id': ACCOUNT, 'x-session-id': 's-1', 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy', ...(pid ? { 'x-user-pid': pid } : {}) });
  type Service = Awaited<ReturnType<typeof createService>>;
  const schedules = new MemoryEventSchedules();
  const store = new MemoryTurnAlertStore();
  let wired: Service;
  let unwired: Service;
  const start = (turnAlerts?: { store: MemoryTurnAlertStore; schedules: MemoryEventSchedules }) =>
    createService({ name: 'queue-svc', module: AppModule.register({ memory: true, schedules, tokens, risk: recordingRisk(), ...(turnAlerts ? { turnAlerts } : {}) }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW }), logDestination: quiet });
  beforeAll(async () => {
    wired = await start({ store, schedules });
    unwired = await start();
  });
  afterAll(async () => {
    await Promise.all([wired?.close(), unwired?.close()]);
  });
  const event = async () => {
    const eventId = newEvent();
    await schedules.set(eventId, openSchedule(NOW));
    return eventId;
  };
  const post = async (svc: Service, eventId: string, headers: Record<string, string> = fan()) => {
    const r = await svc.http.inject({ method: 'POST', url: `/v1/queues/${eventId}/turn-alerts`, headers });
    return { status: r.statusCode, type: r.payload ? (JSON.parse(r.payload).type as string).split('/').pop() : undefined, cache: r.headers['cache-control'] };
  };

  test('Q-T74 ⑩ 줄에 있으면 204이고 두 번 눌러도 신청은 하나다', async () => {
    const eventId = await event();
    store.people.set(PID, { state: 'WAITING', requestId: REQUEST, number: 7 });
    expect(await post(wired, eventId)).toEqual({ status: 204, type: undefined, cache: 'no-store' });
    expect((await post(wired, eventId)).status).toBe(204);
    expect(await store.size(eventId)).toBe(1);
  });

  test('Q-T74 ⑪ 참여 없음 404, 입장함 409, 본인확인 전 403, 없는 회차 404, 알림 서비스 없음 503', async () => {
    const eventId = await event();
    store.people.clear();
    expect(await post(wired, eventId)).toMatchObject({ status: 404, type: 'queue-entry-not-found' });
    store.people.set(PID, { state: 'ADMITTED' });
    expect(await post(wired, eventId)).toMatchObject({ status: 409, type: 'already-admitted' });
    expect(await post(wired, eventId, fan(null))).toMatchObject({ status: 403, type: 'identity-verification-required' });
    expect(await post(wired, newEvent())).toMatchObject({ status: 404, type: 'queue-not-found' });
    expect(await post(unwired, eventId)).toMatchObject({ status: 503, type: 'dependency-unavailable' });
  });
});

describe('Q-T74 core 호출', () => {
  test('Q-T74 ⑫ 계약 모양대로 토큰과 함께 부르고, 거절은 던진다', async () => {
    const pkg = grpc.loadPackageDefinition(protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, defaults: true })) as unknown as { peaket: { core: { v1: { TurnAlertService: grpc.ServiceClientConstructor } } } };
    const seen: { request: unknown; token: unknown }[] = [];
    const server = new grpc.Server();
    server.addService(pkg.peaket.core.v1.TurnAlertService.service, {
      SendTurnAlerts: (call: grpc.ServerUnaryCall<{ event_id: string }, object>, cb: grpc.sendUnaryData<object>) => {
        seen.push({ request: call.request, token: call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0] });
        if (call.request.event_id === 'bad') cb({ code: grpc.status.INVALID_ARGUMENT, details: 'bad' });
        else cb(null, { created: 1 });
      },
    });
    const port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
    const sender = new GrpcTurnAlertSender(`127.0.0.1:${port}`, 'service', { internalToken: 'token-1' });
    try {
      const alert = { accountId: ACCOUNT, queueEntryId: REQUEST, validUntilMs: NOW };
      await sender.send('ev-1', [alert]);
      expect(seen).toEqual([{ request: { event_id: 'ev-1', alerts: [{ account_id: ACCOUNT, queue_entry_id: REQUEST, valid_until_ms: NOW }] }, token: 'token-1' }]);
      await expect(sender.send('bad', [alert])).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    } finally {
      sender.close();
      server.forceShutdown();
    }
  });
});
