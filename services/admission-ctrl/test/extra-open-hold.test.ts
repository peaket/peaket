// 추가 오픈 앞의 입장 멈춤(ADR-0707, XO-T6). 리더 루프는 진짜이고 저장소는 포트의 짝 가짜다.
// 실제 Valkey에서 차례가 멈췄다 나아가는지는 test-int/extra-open-hold.int.test.ts가 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AdmissionLeader, RedisLeaderStore } from '../src/modules/leader/index.js';
import type { Control, EventPlan, LeaderStore, TickInput, TickResult } from '../src/modules/leader/domain/ports.js';

const MIN = 60_000;
const DAY = 86_400_000;
const EXTRA = Date.UTC(2026, 11, 13, 11, 0, 0);
const HOLD_FROM = EXTRA - 45 * MIN;
const OK: TickResult = { kind: 'OK', serving: 0, advanced: 0, slots: 0, soon: 0, inFlight: 0, waiting: 1_000, dropped: 0, lobbyMarked: 1, batchMarked: 1, batchPublished: 1, repair: 0, ratio: 1, saleState: 'ON_SALE' };

function world(o: { extraOpen?: EventPlan['extraOpen']; now: number; ctl?: Control }) {
  const clock = fakeClock({ now: o.now });
  const ticks: TickInput[] = [];
  const base: EventPlan = { opensAtMs: EXTRA - 5 * DAY, startsAtMs: EXTRA + 10 * DAY, lobbyShuffle: false, openBatch: true };
  const plans: Record<string, EventPlan> = { held: { ...base, ...(o.extraOpen ? { extraOpen: o.extraOpen } : {}) }, other: base };
  const store: LeaderStore = {
    activeEvents: async () => ['held', 'other'],
    schedule: async (id) => plans[id]!,
    control: async () => o.ctl ?? { paused: false },
    platformControl: async () => ({ autoStopped: false }),
    bump: async () => 'OK',
    tick: async (i) => (ticks.push(i), OK),
    close: async () => 'OK',
    closeArrivalSlots: async () => ({ kind: 'NONE', slots: 0, returned: 0 }),
    rb05: async () => ({ kind: 'DONE' }),
    confirmRb05: async () => 'CONFIRMED',
  };
  const leader = new AdmissionLeader(store, { run: async () => ({ status: 'PUBLISHED' }) }, { generation: () => 4 }, clock);
  const tick = async () => {
    ticks.length = 0;
    await leader.tick();
    return Object.fromEntries(ticks.map((t) => [t.eventId, t]));
  };
  return { clock, plans, tick };
}
const extraOpen = { holdFromMs: HOLD_FROM, opensAtMs: EXTRA };

describe('추가 오픈 앞의 입장 멈춤', () => {
  test('XO-T6 ① 멈추는 동안 그 회차만 차례가 나아가지 않고 동시 입장 목표가 0이다. 이미 불린 사람도 새로 들어가지 못한다', async () => {
    const w = world({ now: HOLD_FROM, extraOpen });
    const t = await w.tick();
    expect(t.held).toMatchObject({ maxAdvance: 0, target: 0 });
    expect(t.other!.maxAdvance).toBeGreaterThan(0);
    expect(t.other!.target).toBeGreaterThan(0);
  });

  test('XO-T6 ② 멈추기 1밀리초 전까지는 들어가고, 정각부터 다시 들어간다', async () => {
    const before = world({ now: HOLD_FROM - 1, extraOpen });
    expect((await before.tick()).held!.maxAdvance).toBeGreaterThan(0);
    const w = world({ now: EXTRA - 1, extraOpen });
    expect((await w.tick()).held).toMatchObject({ maxAdvance: 0, target: 0 });
    w.clock.advance(1);
    const open = (await w.tick()).held!;
    expect(open.maxAdvance).toBeGreaterThan(0);
    expect(open.target).toBeGreaterThan(0);
  });

  test('XO-T6 ③ 멈춘 동안 취소하면 일정 사본을 다시 읽는 때부터 들어간다', async () => {
    const w = world({ now: HOLD_FROM + MIN, extraOpen });
    expect((await w.tick()).held!.maxAdvance).toBe(0);
    delete w.plans.held!.extraOpen;
    w.plans.held = { ...w.plans.held! };
    w.clock.advance(5_000);
    expect((await w.tick()).held!.maxAdvance).toBeGreaterThan(0);
  });

  test('XO-T6 ④ 정각이 지나도 판매 일시정지는 그대로 멈춘다', async () => {
    const w = world({ now: EXTRA, extraOpen, ctl: { paused: true } });
    expect((await w.tick()).held!.maxAdvance).toBe(0);
  });

  test('XO-T6 ⑤ 일정 사본의 두 시각이 모두 맞을 때만 멈춤으로 읽는다. 0은 예정이 없다는 뜻이다', async () => {
    const read = async (fields: Record<string, string>) => {
      const cfg = { opensAtMs: '1', startsAtMs: '2', lobbyShuffle: '0', openBatch: '1', ...fields };
      const redis = { command: async (a: string[]) => (a[0] === 'HGETALL' ? cfg : [null, null]) };
      return (await new RedisLeaderStore(redis as never, redis as never).schedule('e'))!.extraOpen;
    };
    expect(await read({ extraOpenAtMs: String(EXTRA), extraOpenHoldFromMs: String(HOLD_FROM) })).toEqual(extraOpen);
    const broken: Record<string, string>[] = [{}, { extraOpenAtMs: '0', extraOpenHoldFromMs: '0' }, { extraOpenAtMs: String(EXTRA) }, { extraOpenAtMs: 'x', extraOpenHoldFromMs: String(HOLD_FROM) }, { extraOpenAtMs: String(HOLD_FROM), extraOpenHoldFromMs: String(EXTRA) }];
    for (const f of broken) expect(await read(f), JSON.stringify(f)).toBeUndefined();
  });
});
