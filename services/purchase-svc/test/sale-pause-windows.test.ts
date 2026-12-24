// 판매 일시정지 구간: 저장소 기록(메모리)과 파드 메모리가 회차·전체 범위를 합치는 규칙(ADR-0546, S-T46).
import { describe, expect, test } from 'vitest';
import { MemorySaleControlStore, SaleControlMemory, SetSalePause } from '../src/modules/sale-control/index.js';
import { salePauseWindowCases } from './sale-pause-window-cases.js';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const MIN = 60_000;
const E = '0193a000-0000-7000-8000-0000000000e1';
const OTHER = '0193a000-0000-7000-8000-0000000000e2';

describe('MemorySaleControlStore 정지 구간', () => {
  salePauseWindowCases(() => new MemorySaleControlStore());
});

describe('SaleControlMemory 정지 구간 합치기', () => {
  const world = () => {
    let now = NOW;
    const store = new MemorySaleControlStore();
    const memory = new SaleControlMemory(() => now);
    const set = new SetSalePause(store, undefined, memory);
    let version = 0;
    const cmd = (eventId: string | undefined, paused: boolean) =>
      set.run({ scope: eventId === undefined ? { kind: 'PLATFORM' } : { kind: 'EVENT', eventId }, paused, commandId: 'c', version: ++version, nowMs: now });
    return { store, memory, cmd, at: (min: number) => (now = NOW + min * MIN), clock: () => now };
  };

  test('S-T46 ⑭ 회차 정지와 전체 정지가 겹치면 한 구간으로 합쳐 같은 시간을 한 번만 센다. 다른 회차에는 전체 구간만 있다', async () => {
    const w = world();
    expect(w.memory.any()).toBe(false);
    await w.cmd(E, true);
    w.at(2);
    await w.cmd(undefined, true);
    w.at(5);
    await w.cmd(E, false);
    // 회차는 풀렸지만 전체가 아직 정지다
    expect(w.memory.windowsOf(E)).toEqual([{ startMs: NOW }]);
    w.at(7);
    await w.cmd(undefined, false);
    expect(w.memory.windowsOf(E)).toEqual([{ startMs: NOW, endMs: NOW + 7 * MIN }]);
    expect(w.memory.windowsOf(OTHER)).toEqual([{ startMs: NOW + 2 * MIN, endMs: NOW + 7 * MIN }]);
    expect(w.memory.any()).toBe(true);
    w.at(7 + 60);
    expect(w.memory.any()).toBe(false);
    expect(w.memory.windowsOf(E)).toEqual([]);
  });

  test('S-T46 ⑮ 다시 시작한 파드와 명령을 받지 못한 파드는 원본에서 같은 구간을 읽는다', async () => {
    const w = world();
    await w.cmd(E, true);
    w.at(1);
    await w.cmd(E, false);
    w.at(3);
    await w.cmd(E, true);
    const restarted = new SaleControlMemory(w.clock);
    restarted.load(await w.store.snapshot());
    expect(restarted.windowsOf(E)).toEqual([{ startMs: NOW, endMs: NOW + MIN }, { startMs: NOW + 3 * MIN }]);
    expect(restarted.windowsOf(E)).toEqual(w.memory.windowsOf(E));
    w.at(4);
    await w.cmd(E, false);
    // 풀림을 놓친 파드는 다음 다시 맞춤에서 고친다
    restarted.load(await w.store.snapshot());
    expect(restarted.windowsOf(E)).toEqual(w.memory.windowsOf(E));
  });
});
