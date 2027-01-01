// 입장 일시정지(명령 2)를 끝날 시각에 여는 규칙(ADR-0719 결정 2, ADR-0721, control-tower §3 명령 2, 시험 C-T81).
// 가짜: 저장소·경보·판정은 포트를 구현한 memory 어댑터, 입장 제어는 ControlTransport 대역, 지표 창고는 CoreMetrics 대역이다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  ComputeDryRun,
  ControlAwareExecutor,
  ControlDispatcher,
  ControlFanout,
  type ControlTransport,
  type CoreMetricKey,
  ExtendCommand,
  MaintainCommands,
  MemoryCommandStore,
  type NoGoCheck,
  PAUSE_HELD_ALERT,
  PrometheusCommandMetrics,
  ReleaseDuePauses,
  RevertCommand,
} from '../src/modules/commands/index.js';
import { baseViewOf } from '../src/modules/commands/inbound/command-view.js';
import { MemoryJudgementStore, NoGoRecheck, type ReadinessItem } from '../src/modules/readiness/index.js';

const T = Date.parse('2027-01-01T03:00:00.000Z');
const MIN = 60_000;
const ACTOR = { accountId: '0193a000-0000-7000-8000-0000000000f1', sessionId: 's1', role: 'operator' };
const CORE: readonly CoreMetricKey[] = ['SERVERS', 'DATASTORES', 'PAYMENT_PROVIDER', 'ERROR_RATE', 'INCIDENTS'];
const readings = (changed: Partial<Record<CoreMetricKey, boolean | undefined>> = {}): Map<CoreMetricKey, boolean> =>
  new Map(CORE.flatMap((key) => {
    const healthy = key in changed ? changed[key] : true;
    return healthy === undefined ? [] : [[key, healthy] as const];
  }));

function harness() {
  const state = { now: T, reachable: true, read: (): Map<CoreMetricKey, boolean> => readings(), whileSending: async (): Promise<unknown> => undefined };
  const sent: { paused: boolean; scope: string }[] = [];
  const held: string[][] = [];
  const clock = { now: () => state.now, monotonicMs: () => state.now };
  const audit = new MemoryAuditChain();
  const store = new MemoryCommandStore(audit);
  const alerts = new MemoryOpsAlertStore();
  const transport: ControlTransport = {
    apply: async (_service, _address, req) => {
      if (!state.reachable) throw new Error('unreachable');
      sent.push({ paused: (JSON.parse(req.desiredStateJson) as { paused: boolean }).paused, scope: req.scope });
      await state.whileSending();
      return { appliedVersion: req.version, podName: 'admission-ctrl-0' };
    },
  };
  const fanout = new ControlFanout({ targets: { resolve: async () => ['10.1.0.1:50061'] }, transport, clock, sleep: async (ms) => void (state.now += ms) });
  const dispatcher = new ControlDispatcher({ store, fanout, clock });
  const executor = new ControlAwareExecutor(undefined, dispatcher);
  const maintainWith = (noGo?: NoGoCheck) =>
    new MaintainCommands(store, new ComputeDryRun({ fallback: { count: async () => ({ counted: [], unavailable: [] }) } }), {}, {
      control: dispatcher,
      pauses: new ReleaseDuePauses({
        store,
        send: (c, onlyIf) => dispatcher.sendNew(c, 'EXPIRE', { onlyIf }),
        metrics: { healthy: async () => state.read() },
        ...(noGo ? { noGo } : {}),
        alerts,
        signals: { pausesHeld: (ids) => void held.push([...ids]) },
      }),
    });
  const pause = async (eventId: string = randomUUID()) => {
    const c = await store.create({ commandId: randomUUID(), type: 'ADMISSION_PAUSE', reason: '대응', params: { eventId }, requestedBy: ACTOR.accountId, requestedRole: 'operator', nowMs: state.now, eventId });
    await store.markDispatched(c.commandId, state.now);
    await dispatcher.resume(c.commandId);
    return { commandId: c.commandId, eventId };
  };
  const at = (ms: number, maintain = maintainWith()) => {
    state.now = ms;
    return maintain.runOnce(ms);
  };
  return { state, sent, held, store, alerts, audit, maintainWith, pause, at, extend: new ExtendCommand(store, executor), revert: new RevertCommand(store, executor) };
}

describe('C-T81 입장 일시정지는 정상일 때만 저절로 풀린다', () => {
  test('C-T81 ① 끝날 시각 앞에서는 건드리지 않고, 끝날 시각에 지표가 모두 정상이면 풀기를 보낸 뒤 AUTO_EXPIRED로 적는다', async () => {
    const h = harness();
    const { commandId, eventId } = await h.pause();
    await h.at(T + 10 * MIN - 1);
    expect(h.sent).toEqual([{ paused: true, scope: eventId }]);
    expect(await h.at(T + 10 * MIN)).toMatchObject({ pausesReleased: 1 });
    expect(h.sent.at(-1)).toEqual({ paused: false, scope: eventId });
    expect((await h.store.find(commandId))?.state).toBe('AUTO_EXPIRED');
    expect(await h.alerts.openKeys(PAUSE_HELD_ALERT)).toEqual([]);
  });

  test('C-T81 ② 나쁜 지표와 읽지 못한 지표를 갈라 까닭으로 남기고 멈춘 채 둔다. 사건과 감사는 처음 한 번만 남는다', async () => {
    const h = harness();
    const { commandId, eventId } = await h.pause();
    h.state.read = () => readings({ PAYMENT_PROVIDER: false, ERROR_RATE: undefined });
    for (const ms of [0, 30_000]) expect(await h.at(T + 10 * MIN + ms)).toMatchObject({ pausesHeld: 1 });
    expect(h.sent).toHaveLength(1);
    const c = (await h.store.find(commandId))!;
    expect(c.state).toBe('ACKED');
    expect(baseViewOf(c).releaseHold).toEqual({ since: new Date(T + 10 * MIN).toISOString(), problems: [{ key: 'PAYMENT_PROVIDER', status: 'BAD' }, { key: 'ERROR_RATE', status: 'UNKNOWN' }] });
    expect(h.store.eventsOf(commandId).filter((e) => e.type === 'RELEASE_HELD')).toHaveLength(1);
    expect(h.audit.entries.filter((e) => e.recordType === 'COMMAND_RELEASE_HELD')).toHaveLength(1);
    expect(await h.alerts.openKeys(PAUSE_HELD_ALERT)).toEqual([eventId]);
    expect(h.held.at(-1)).toEqual([eventId]);
  });

  test('C-T81 ③ 지표 창고에 닿지 못하면 멈춘 채 두고, 다시 정상으로 읽히면 연다. 경보도 함께 풀린다', async () => {
    const h = harness();
    const { commandId } = await h.pause();
    h.state.read = () => {
      throw new Error('prometheus down');
    };
    await h.at(T + 10 * MIN);
    expect((await h.store.find(commandId))?.releaseHold?.problems).toEqual(CORE.map((key) => ({ key, status: 'UNKNOWN' })));
    h.state.read = () => readings();
    await h.at(T + 11 * MIN);
    expect((await h.store.find(commandId))?.state).toBe('AUTO_EXPIRED');
    expect(await h.alerts.openKeys(PAUSE_HELD_ALERT)).toEqual([]);
    expect(h.held.at(-1)).toEqual([]);
  });

  test('C-T81 ④ 풀기가 입장 제어에 닿지 않으면 AUTO_EXPIRED로 적지 않고, 다음 바퀴에 다시 보낸다', async () => {
    const h = harness();
    const { commandId } = await h.pause();
    h.state.reachable = false;
    await h.at(T + 10 * MIN);
    expect(await h.store.find(commandId)).toMatchObject({ state: 'ACKED', releaseHold: { problems: [{ key: 'SENDING', status: 'UNKNOWN' }] } });
    h.state.reachable = true;
    await h.at(T + 11 * MIN);
    expect((await h.store.find(commandId))?.state).toBe('AUTO_EXPIRED');
  });

  test('C-T81 ⑤ 멈춘 채 둔 동안 사람이 바로 풀거나 10분 더 늘릴 수 있다. 늘리면 까닭과 경보가 사라진다', async () => {
    const h = harness();
    h.state.read = () => readings({ SERVERS: false });
    const resumed = await h.pause();
    const extended = await h.pause();
    await h.at(T + 10 * MIN);
    h.state.now = T + 12 * MIN;
    expect((await h.revert.execute({ commandId: resumed.commandId, reason: '확인함', actor: ACTOR, nowMs: h.state.now })).command.state).toBe('REVERTED');
    expect(h.sent.at(-1)).toEqual({ paused: false, scope: resumed.eventId });
    const after = await h.extend.execute({ commandId: extended.commandId, reason: '고치는 중', actor: ACTOR, nowMs: h.state.now });
    expect(after).toMatchObject({ state: 'ACKED', expiresAtMs: T + 22 * MIN });
    expect(after.releaseHold).toBeUndefined();
    await h.at(T + 12 * MIN + 30_000);
    expect(await h.alerts.openKeys(PAUSE_HELD_ALERT)).toEqual([]);
  });

  test('C-T81 ⑥ 여는 것과 겹쳐 사람이 늘리면 늘린 쪽이 남는다', async () => {
    const h = harness();
    const { commandId } = await h.pause();
    let asked = false;
    h.state.whileSending = async () => {
      if (asked) return;
      asked = true;
      await h.extend.execute({ commandId, reason: '더 본다', actor: ACTOR, nowMs: h.state.now });
    };
    await h.at(T + 10 * MIN);
    expect(h.sent.map((s) => s.paused)).toEqual([true, false, true]);
    expect(await h.store.find(commandId)).toMatchObject({ state: 'ACKED', expiresAtMs: T + 20 * MIN });
  });

  test('C-T81 ⑦ 같은 회차를 나중에 또 멈췄으면 앞 명령이 끝나도 풀지 않는다', async () => {
    const h = harness();
    const first = await h.pause();
    h.state.now = T + 5 * MIN;
    const second = await h.pause(first.eventId);
    await h.at(T + 10 * MIN);
    expect(h.sent.map((s) => s.paused)).toEqual([true, true]);
    expect([(await h.store.find(first.commandId))?.state, (await h.store.find(second.commandId))?.state]).toEqual(['AUTO_EXPIRED', 'ACKED']);
  });
});

describe('C-T81 진행 불가로 판정해 멈춘 회차', () => {
  const item = (status: ReadinessItem['status']): ReadinessItem => ({ key: 'synthetic', group: 'required', status });
  const recheck = async (q: { eventId: string; verdict: 'go' | 'no-go'; status: ReadinessItem['status']; judgedAtMs: number }) => {
    const judgements = new MemoryJudgementStore(new MemoryAuditChain());
    await judgements.record({ judgementId: randomUUID(), eventId: q.eventId, verdict: q.verdict, failedRequired: [], failedRecommended: [], recommendedReasons: {}, items: [], judgedAtMs: q.judgedAtMs, judgedByRef: 'r' });
    return new NoGoRecheck({ judgements, probe: { check: async () => [item(q.status)] }, schedules: { get: async () => undefined } });
  };

  test.each([
    ['필수 점검이 아직 실패면 멈춘 채 둔다', 'no-go', 'fail', T - 5 * MIN, [{ key: 'READINESS', status: 'BAD' }]],
    ['필수 점검을 읽지 못해도 멈춘 채 둔다', 'no-go', 'unknown', T - 5 * MIN, [{ key: 'READINESS', status: 'UNKNOWN' }]],
    ['필수 점검이 통과하면 연다', 'no-go', 'pass', T - 5 * MIN, undefined],
    ['다시 판정해 진행이면 점검을 묻지 않는다', 'go', 'fail', T - 5 * MIN, undefined],
    ['그 판정과 상관없이 나중에 건 멈춤에는 점검을 묻지 않는다', 'no-go', 'fail', T - 31 * MIN, undefined],
  ] as const)('C-T81 ⑧ %s', async (_name, verdict, status, judgedAtMs, problems) => {
    const h = harness();
    const { commandId, eventId } = await h.pause();
    await h.at(T + 10 * MIN, h.maintainWith(await recheck({ eventId, verdict, status, judgedAtMs })));
    const c = await h.store.find(commandId);
    expect(c?.state).toBe(problems ? 'ACKED' : 'AUTO_EXPIRED');
    expect(c?.releaseHold?.problems).toEqual(problems);
  });
});

describe('C-T81 핵심 지표 읽기', () => {
  test('C-T81 ⑨ 1은 정상, 0은 나쁨이고 결과에 없는 지표는 빠진다. 지표 창고가 실패를 답하면 던진다', async () => {
    const answer = { ok: true, body: { status: 'success', data: { result: [{ metric: { part: 'SERVERS' }, value: [0, '1'] }, { metric: { part: 'INCIDENTS' }, value: [0, '0'] }, { metric: { part: 'ERROR_RATE' }, value: [0, 'NaN'] }] } } };
    const metrics = new PrometheusCommandMetrics({ request: async () => new Response(JSON.stringify(answer.body), { status: answer.ok ? 200 : 503 }) });
    expect([...(await metrics.healthy(T))]).toEqual([['SERVERS', true], ['INCIDENTS', false]]);
    answer.ok = false;
    await expect(metrics.healthy(T)).rejects.toThrow('prometheus-http-503');
  });
});
