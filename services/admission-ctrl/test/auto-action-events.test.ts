// 자동 감축의 운영 명령 기록(ops.command-events AUTO_ACTION, control-tower §4 5번, ADR-0340 결정 6, ADR-0572). C-T79.
// 짝: 생산자만 가짜다. 보낸 글은 받는 쪽(ops-svc)이 쓰는 계약 스키마로 읽는다. 실제 Kafka 왕복은 test-int/auto-action-events.int.test.ts가 본다.
import { OpsCommandAutoAction, OpsCommandResult } from '@peaket/contracts/asyncapi';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AdmissionLeader } from '../src/modules/leader/application/admission-leader.js';
import { AutoActionEvents, autoActionMessages, type AutoActionProducer, type AutoActionResult, commandIdOfEventKey } from '../src/modules/leader/application/auto-action-events.js';
import { LeaderMetrics } from '../src/modules/leader/application/leader-metrics.js';
import type { Decrease } from '../src/modules/leader/domain/aimd.js';
import { PrometheusControlInputs } from '../src/modules/leader/adapters/prometheus-control-inputs.js';
import type { Control, EventPlan, LeaderStore, TickResult } from '../src/modules/leader/domain/ports.js';

const EVENT = '0190f3a1-7c2e-7a00-8000-0000000000e1';
const AT = Date.UTC(2026, 11, 25, 3, 0, 0);
const applied = (decrease: Partial<Decrease> = {}, more: { generation?: number; atMs?: number } = {}) => ({ eventId: EVENT, generation: 7, atMs: AT, ...more, decrease: { reason: 'aimd', from: 6000, to: 4200, ...decrease } as Decrease });

type Sent = { topic: string; messages: { key: string; value: Buffer }[] };
/** failures번 실패한 뒤 받는 생산자들. 객체마다 연결을 센다 */
function broker(failures = 0) {
  const sent: Sent[] = [];
  const state = { made: 0, disconnected: 0, left: failures };
  const make = (): AutoActionProducer => {
    state.made += 1;
    return {
      connect: async () => {},
      send: async (r) => {
        if (state.left > 0) {
          state.left -= 1;
          throw new Error('broker down');
        }
        sent.push(r);
      },
      disconnect: async () => void (state.disconnected += 1),
    };
  };
  return { make, sent, state };
}
const settle = () => new Promise((r) => setImmediate(r));

describe('보내는 글', () => {
  test('C-T79 ① 감축 하나는 AUTO_ACTION과 ACKED 결과 두 건이고, 계약 모양이며, 같은 명령 ID를 열쇠로 쓴다', () => {
    const m = autoActionMessages(applied());
    if (typeof m === 'string') throw new Error(m);
    const [action, result] = m.map((x) => JSON.parse(x.value.toString('utf8')) as Record<string, unknown>);
    expect(OpsCommandAutoAction.parse(action)).toMatchObject({ kind: 'AUTO_ACTION', type: 'ADMISSION_TARGET', params: { eventId: EVENT, target: 4200, fromTarget: 6000 }, occurredAt: '2026-12-25T03:00:00.000Z' });
    const commandId = commandIdOfEventKey(action!.eventKey as string);
    expect(OpsCommandResult.parse(result)).toMatchObject({ kind: 'COMMAND_RESULT', commandId, status: 'ACKED', ackedAt: '2026-12-25T03:00:00.000Z' });
    expect(result!.eventKey).not.toBe(action!.eventKey);
    expect(m.map((x) => x.key)).toEqual([commandId, commandId]);
  });

  test('C-T79 ② 같은 감축은 늘 같은 열쇠이고, 세대·시각·까닭·여정이 다르면 다른 열쇠다', () => {
    const keyOf = (a: ReturnType<typeof applied>) => {
      const m = autoActionMessages(a);
      if (typeof m === 'string') throw new Error(m);
      return m[0]!.key;
    };
    expect(keyOf(applied())).toBe(keyOf(applied()));
    const others = [applied({}, { generation: 8 }), applied({}, { atMs: AT + 200 }), applied({ reason: 'seat_store' }), applied({ reason: 'budget_alert', journey: 'pay_accept' as never })];
    expect(new Set([applied(), ...others].map(keyOf)).size).toBe(5);
  });

  test('C-T79 ③ 운영자가 한 감축과 받는 쪽 범위 밖(1,000 아래)은 보내지 않는다. 결제사 문제의 감축은 노출 줄이기라고 적는다', () => {
    expect(autoActionMessages(applied({ reason: 'operator' }))).toBe('operator');
    expect(autoActionMessages(applied({ from: 1200, to: 900 }))).toBe('out_of_range');
    const m = autoActionMessages(applied({ reason: 'budget_alert', journey: 'pay_accept' as never, exposure: true }));
    if (typeof m === 'string') throw new Error(m);
    expect((JSON.parse(m[0]!.value.toString('utf8')) as { reason: string }).reason).toMatch(/소진 경보.*pay_accept.*노출 줄이기/);
  });
});

describe('보내는 줄', () => {
  test('C-T79 ④ 브로커가 두 번 실패하면 새 생산자로 같은 글을 다시 보내고, 순서를 지키며, 결과를 한 번씩만 센다', async () => {
    const b = broker(2);
    const results: AutoActionResult[] = [];
    const errors: unknown[] = [];
    const events = new AutoActionEvents({ make: b.make, onResult: (r) => results.push(r), onError: (e) => errors.push(e), sleep: async () => {} });
    events.offer(applied());
    events.offer(applied({ from: 4200, to: 2940 }, { atMs: AT + 40_000 }));
    for (let i = 0; i < 50 && results.length < 2; i += 1) await settle();
    await events.close(1_000);
    expect(b.sent.map((s) => s.topic)).toEqual(['ops.command-events', 'ops.command-events']);
    expect(b.sent.map((s) => (JSON.parse(s.messages[0]!.value.toString('utf8')) as { params: { target: number } }).params.target)).toEqual([4200, 2940]);
    expect(results).toEqual(['sent', 'sent']);
    expect(errors).toHaveLength(2);
    expect(b.state.made).toBe(3);
    expect(b.state.disconnected).toBe(3);
  });

  test('C-T79 ⑤ 끝내 못 보내거나 브로커가 없으면 dropped로 세고 던지지 않는다', async () => {
    const b = broker(Number.POSITIVE_INFINITY);
    const results: AutoActionResult[] = [];
    const down = new AutoActionEvents({ make: b.make, onResult: (r) => results.push(r), sleep: async () => {} });
    down.offer(applied());
    for (let i = 0; i < 50 && results.length === 0; i += 1) await settle();
    expect(results).toEqual(['dropped']);
    expect(b.sent).toEqual([]);
    new AutoActionEvents({ onResult: (r) => results.push(r) }).offer(applied());
    expect(results).toEqual(['dropped', 'dropped']);
  });

  test('C-T79 ⑥ 종료는 정한 시간 안에 끝나고, 보내지 못한 것은 버린 것으로 센다', async () => {
    const results: AutoActionResult[] = [];
    const events = new AutoActionEvents({ make: () => ({ connect: () => new Promise(() => {}), send: async () => {}, disconnect: async () => {} }), onResult: (r) => results.push(r) });
    events.offer(applied());
    events.offer(applied({}, { atMs: AT + 1 }));
    await events.close(20);
    expect(results).toEqual(['dropped', 'dropped']);
  });
});

/** 처리 지연이 기준을 넘는 입력으로 리더를 한 주기 돌린다 */
async function leaderCycle(tick: TickResult, offer: (a: unknown) => void) {
  const clock = fakeClock({ now: AT });
  const plan: EventPlan = { opensAtMs: AT - 10_000, startsAtMs: AT + 3 * 86_400_000, lobbyShuffle: false, openBatch: false };
  const store = {
    activeEvents: async () => [EVENT],
    schedule: async () => plan,
    // 결제사 승인 상한 20이면 목표 상한이 1,800이라 처음 목표가 그 자리에서 깎인다(queue-admission §5)
    control: async (): Promise<Control> => ({ paused: false, pgKey: 'TOSS', pgTps: 20}) as unknown as Control,
    platformControl: async () => ({ autoStopped: false, allPaused: false }),
    bump: async () => 'OK' as const,
    tick: async () => tick,
    close: async () => 'NONE' as const,
    rb05: async () => ({ kind: 'SAME' }),
    closeArrivalSlots: async () => ({ kind: 'NONE' }),
  } as unknown as LeaderStore;
  // 판단 입력은 진짜 리더에 빈 답(표본 없음)을 물린다. 결제사 상한은 입력이 없어도 지킨다
  const inputs = new PrometheusControlInputs({ baseUrl: 'http://prom.test', fetchImpl: (async () => new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result: [] } }), { status: 200 })) as typeof fetch });
  const leader = new AdmissionLeader(store, { run: async () => ({ status: 'PUBLISHED' }) }, { generation: () => 7 }, clock, undefined, undefined, inputs, undefined, undefined, { offer });
  for (let i = 0; i < 3; i += 1) {
    await leader.tick();
    await settle();
    clock.advance(200);
  }
}

const OK: TickResult = { kind: 'OK', serving: 0, advanced: 0, slots: 0, soon: 0, inFlight: 0, waiting: 10, dropped: 0, lobbyMarked: 1, batchMarked: 1, batchPublished: 1, repair: 0, ratio: 1, saleState: 'ON_SALE' };

describe('리더 잇기', () => {
  test('C-T79 ⑦ 저장소에 적용된 감축만 세대와 함께 넘기고, 다른 리더에게 밀린(FENCED) 감축은 넘기지 않는다', async () => {
    const got: Record<string, unknown>[] = [];
    await leaderCycle(OK, (a) => got.push(a as Record<string, unknown>));
    expect(got.length).toBeGreaterThan(0);
    expect(got[0]).toMatchObject({ eventId: EVENT, generation: 7, decrease: { reason: 'pg_cap', to: 1800 } });
    const fenced: unknown[] = [];
    await leaderCycle({ kind: 'FENCED' } as TickResult, (a) => fenced.push(a));
    expect(fenced).toEqual([]);
  });

  test('C-T79 ⑧ 결과는 지표 admission_auto_action_records_total에 남는다', async () => {
    const byName = new Map<string, { get(): Promise<{ values: { labels: Record<string, string>; value: number }[] }> }>();
    const metrics = new LeaderMetrics().register({ registerMetric: (m: { name: string }) => byName.set(m.name, m as never) } as never);
    metrics.autoActionRecord('sent');
    metrics.autoActionRecord('dropped');
    metrics.autoActionRecord('dropped');
    const m = await byName.get('admission_auto_action_records_total')!.get();
    expect(Object.fromEntries(m.values.map((v) => [v.labels.result, v.value]))).toEqual({ sent: 1, dropped: 2 });
  });
});
