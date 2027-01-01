// 로비가 오픈 때 받은 번호를 관제 대기 집계의 진입으로 세기(F-04-20). 로비 번호는 진입 요청 없이 정해져 따로 세지 않으면 '지금 대기'가 그만큼 적다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { LobbyEntryCounter } from '../src/lobby-entry-counter.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { QueueAggregator } from '../src/queue-aggregate.js';
import { newEvent, openSchedule } from './support.js';

const NOW = Date.parse('2027-01-01T00:00:10.400Z');

interface Sent {
  key: string;
  value: { entries: number; second: string; eventKey: string };
}

/** 파드 하나. marks는 회차마다 로비가 받은 번호 수다 */
function pod(name: string, schedules: MemoryEventSchedules, active: string[], marks: Map<string, number>, clock = fakeClock({ now: NOW })) {
  const sent: Sent[] = [];
  const state = { kafkaDown: false, reads: 0 };
  const aggregator = new QueueAggregator({
    pod: name,
    now: () => clock.now(),
    encode: (m) => Buffer.from(JSON.stringify(m)),
    offer: (_topic, m) => {
      if (state.kafkaDown) throw new Error('kafka down');
      sent.push({ key: m.key, value: JSON.parse(m.value.toString()) as Sent['value'] });
    },
  });
  const counter = new LobbyEntryCounter({
    events: { activeEvents: async () => active },
    schedules,
    marks: {
      numbered: async (eventId) => {
        state.reads += 1;
        return marks.get(eventId) ?? null;
      },
    },
    report: (i) => aggregator.lobbyNumbered(i),
    clock,
  });
  return { counter, sent, state, clock };
}

describe('F-04-20 로비가 받은 번호 세기', () => {
  test('F-04-20 번호가 정해지면 로비 인원을 오픈 시각의 진입으로 한 번만 내고, 다른 파드가 내도 eventKey가 같다', async () => {
    const schedules = new MemoryEventSchedules();
    const eventId = newEvent();
    await schedules.set(eventId, openSchedule(NOW));
    const marks = new Map<string, number>();
    const a = pod('pod-a', schedules, [eventId], marks);
    const b = pod('pod-b', schedules, [eventId], marks);

    await a.counter.run();
    expect(a.sent).toEqual([]);

    marks.set(eventId, 1_200);
    await a.counter.run();
    await a.counter.run();
    await b.counter.run();
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.key).toBe(`${eventId}:lobby`);
    expect(a.sent[0]!.value).toMatchObject({ entries: 1_200, second: '2026-12-31T23:59:10.000Z' });
    expect(b.sent).toEqual(a.sent);
  });

  test('F-04-20 오픈 전 회차와 로비를 끈 회차는 표시를 읽지 않고, 로비에 아무도 없었으면 내지 않는다', async () => {
    const schedules = new MemoryEventSchedules();
    const [before, noLobby, empty] = [newEvent(), newEvent(), newEvent()];
    await schedules.set(before, openSchedule(NOW, { opensAtMs: NOW + 1 }));
    await schedules.set(noLobby, openSchedule(NOW, { lobbyShuffle: false }));
    await schedules.set(empty, openSchedule(NOW));
    const p = pod('pod-a', schedules, [before, noLobby, empty], new Map([[before, 5], [noLobby, 5], [empty, 0]]));
    await p.counter.run();
    await p.counter.run();
    expect(p.sent).toEqual([]);
    expect(p.state.reads).toBe(1);
  });

  test('F-04-20 내지 못했으면 다음 주기에 다시 내고, 한 회차의 일정 읽기가 실패해도 다른 회차는 센다', async () => {
    const good = newEvent();
    const broken = newEvent();
    const schedules = new MemoryEventSchedules();
    await schedules.set(good, openSchedule(NOW));
    const get = schedules.get.bind(schedules);
    schedules.get = async (id) => {
      if (id === broken) throw new Error('valkey down');
      return get(id);
    };
    const p = pod('pod-a', schedules, [broken, good], new Map([[good, 3]]));
    p.state.kafkaDown = true;
    await p.counter.run();
    expect(p.sent).toEqual([]);
    p.state.kafkaDown = false;
    await p.counter.run();
    expect(p.sent.map((s) => s.value.entries)).toEqual([3]);
  });
});
