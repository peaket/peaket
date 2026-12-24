// 좌석 저장소 상태 지표(ADR-0121 결정 2·3, docs/features/seat-hold.md §9, S-T9, G-02).
// 마지막 시험은 이 서비스가 내는 글을 admission-ctrl의 실제 읽기 코드에 넣어, 이름·라벨이 어긋나 신호가 조용히 끊기는 일을 막는다.
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CONTROL_QUERIES, PrometheusControlInputs } from '../../admission-ctrl/src/modules/leader/adapters/prometheus-control-inputs.js';
import { MemorySeatStore, PromSeatAvailability, SEAT_UNAVAILABLE_MIN_MS, SeatAvailability, SeatStoreUnavailable } from '../src/modules/inventory/index.js';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const A = '0190f3a1-7c2e-7a00-8000-0000000000a1';
const B = '0190f3a1-7c2e-7a00-8000-0000000000b2';
const DOWN = new SeatStoreUnavailable(new Error('끊김'));

function world(events = [A, B]) {
  const clock = fakeClock({ now: NOW });
  const registry = new PlatformMetrics('t').registry;
  const state = { events, list: true, down: new Set<string>(), notReady: new Set<string>(), hold: undefined as Error | undefined };
  const store = {
    saleEvents: async () => { if (!state.list) throw DOWN; return state.events; },
    isReady: async (id: string) => { if (state.down.has(id)) throw DOWN; return !state.notReady.has(id); },
    hold: async (_i: { eventId: string }) => { if (state.hold) throw state.hold; return 'OK'; },
  };
  const availability = new SeatAvailability({ store, signals: new PromSeatAvailability().register(registry), clock });
  availability.listen(store as unknown as MemorySeatStore);
  const values = async () => Object.fromEntries([...(await registry.metrics()).matchAll(/^seat_store_unavailable\{event_id="([^"]+)"\} (\d)/gm)].map((m) => [m[1]!, Number(m[2])]));
  return { clock, registry, state, store, availability, values };
}

describe('S-T9 seat_store_unavailable{event_id}', () => {
  test('S-T9 멀쩡한 회차도 0을 낸다(값이 없으면 입장 제어가 입력 없음으로 멈춘다)', async () => {
    const w = world();
    await w.availability.tick();
    expect(await w.values()).toEqual({ [A]: 0, [B]: 0 });
  });

  test('S-T9 저장소가 끊긴 회차만 1이고 돌아오면 0이다', async () => {
    const w = world();
    w.state.down.add(A);
    await w.availability.tick();
    expect(await w.values()).toEqual({ [A]: 1, [B]: 0 });
    w.state.down.clear();
    await w.availability.tick();
    expect(await w.values()).toEqual({ [A]: 0, [B]: 0 });
  });

  test('S-T9 세대 칸이 없는 회차(다시 만들기 전)도 홀드가 503이라 1이다', async () => {
    const w = world();
    w.state.notReady.add(B);
    await w.availability.tick();
    expect(await w.values()).toEqual({ [A]: 0, [B]: 1 });
  });

  test('S-T9 회차 목록을 못 읽어도 알던 회차는 계속 본다', async () => {
    const w = world();
    await w.availability.tick();
    w.state.list = false;
    w.state.down.add(A);
    await w.availability.tick();
    expect(await w.values()).toEqual({ [A]: 1, [B]: 0 });
  });

  test('S-T9 읽기는 되고 홀드만 실패해도(메모리 가득) 바로 1이고, 긁기 간격만큼 지킨 뒤 0이다', async () => {
    const w = world();
    await w.availability.tick();
    w.state.hold = new SeatStoreUnavailable(new Error('OOM'), 'oom');
    await expect(w.store.hold({ eventId: A })).rejects.toBe(w.state.hold);
    expect(await w.values()).toEqual({ [A]: 1, [B]: 0 });
    w.clock.advance(SEAT_UNAVAILABLE_MIN_MS - 1);
    await w.availability.tick();
    expect((await w.values())[A]).toBe(1);
    w.clock.advance(1);
    await w.availability.tick();
    expect((await w.values())[A]).toBe(0);
  });

  test('S-T9 저장소 장애가 아닌 홀드 오류와 결과는 그대로 넘기고 1로 올리지 않는다', async () => {
    const w = world();
    await w.availability.tick();
    expect(await w.store.hold({ eventId: A })).toBe('OK');
    w.state.hold = new Error('버그');
    await expect(w.store.hold({ eventId: A })).rejects.toThrow('버그');
    expect(await w.values()).toEqual({ [A]: 0, [B]: 0 });
  });

  test('S-T9 목록에서 빠진 회차의 행은 지우고, 목록에 없는 회차는 라벨로 만들지 않는다', async () => {
    const w = world();
    await w.availability.tick();
    w.state.events = [B];
    await w.availability.tick();
    w.state.hold = DOWN;
    await expect(w.store.hold({ eventId: A })).rejects.toBe(DOWN);
    expect(await w.values()).toEqual({ [B]: 0 });
  });

  test('S-T9 G-02 admission-ctrl의 읽기 코드가 이 지표를 회차별 값으로 읽는다', async () => {
    const w = world();
    w.state.down.add(A);
    await w.availability.tick();
    const text = await w.registry.metrics();
    const seconds = NOW / 1000;
    /** Prometheus 대신 `max by (event_id) (이름)` 꼴만 푼다. 이름이 다르면 빈 결과다 */
    const fetchImpl = async (url: string | URL | Request) => {
      const expr = new URL(url instanceof Request ? url.url : url).searchParams.get('query')!;
      const m = /^max by \(event_id\) \((timestamp\()?([a-z_]+)\)?\)$/.exec(expr);
      const rows = m ? [...text.matchAll(new RegExp(`^${m[2]}\\{event_id="([^"]+)"\\} (\\S+)`, 'gm'))] : [];
      const result = rows.map((r) => ({ metric: { event_id: r[1]! }, value: [seconds, m![1] ? String(seconds) : r[2]!] }));
      return new Response(JSON.stringify({ status: 'success', data: { result } }));
    };
    expect(CONTROL_QUERIES.seatStore.value).toContain('seat_store_unavailable');
    const snapshot = await new PrometheusControlInputs({ baseUrl: 'http://prometheus:9090', fetchImpl: fetchImpl as typeof fetch }).read();
    expect(snapshot.forEvent(A).seatStore).toMatchObject({ ok: true, value: 1 });
    expect(snapshot.forEvent(B).seatStore).toMatchObject({ ok: true, value: 0 });
  });
});
