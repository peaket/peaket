// 엣지 매진 표시 켜고 끄기(docs/features/queue-admission.md §4 '엣지 매진 표시와 좌석 수 칸의 첫 구현', docs/infra.md §4.1 '엣지 매진 응답', ADR-0219, Q-T63).
// 포트의 시험 대역(MemoryEdgeSaleFlags)과 메모리 판매 상태 저장소로 본다. ①~⑤·⑦ 사례는 test/edge-sale-flags-cases.ts에 있고,
// 실제 어댑터(흉내 Lambda·저장소)로는 test/edge-writer.test.ts가 같은 사례를 돈다(Q-T71 ⑩).
// 판매 상태 Lua가 돌려주는 notice의 지금 판으로 되돌리는 사례(Q-T63 ③)는 test/sale-state-cases.ts에서 실제 Valkey로도 돈다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { saleEndOf } from '../src/modules/entry/domain/queue.js';
import { ApplySaleChange, EDGE_FLAG_RESYNC_MS, EdgeFlagsUnavailable, edgeSyncPausedFromEnv, EventSaleChangedHandler, MemoryEdgeSaleFlags, MemorySaleStates } from '../src/modules/sale/index.js';
import { edgeSaleFlagsCases, edgeWorld, NOW } from './edge-sale-flags-cases.js';
import { saleEvent } from './sale-state-cases.js';

edgeSaleFlagsCases('엣지 매진 표시(HOT-011, ADR-0219)', '', { make: async () => new MemoryEdgeSaleFlags(), shortDeadlineMs: 30 });

describe('엣지 매진 표시의 멈춤 스위치와 처리기(HOT-011, ADR-0219)', () => {
  test('Q-T63⑥_엣지맞추기멈춤스위치가켜지면_엣지를쓰지않고(손으로끈값을되돌리지않게)_셈도0이며_풀면다시맞춘다', async () => {
    const w = await edgeWorld(new MemoryEdgeSaleFlags());
    await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
    w.switches.paused = true;
    // 운영자가 엣지 값을 손으로 껐다
    w.edge.overwriteForTest(w.eventId, { soldOut: false, version: 1, expireAtMs: saleEndOf(w.schedule) });
    w.clock.advance(EDGE_FLAG_RESYNC_MS + 1);
    await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
    await w.apply.edgeSync!.tick();
    expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false });
    expect(w.unsynced).toEqual({ on: 0, off: 0 });
    w.switches.paused = false;
    await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
    expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1 });
  });

  test('Q-T63⑥_멈춤스위치환경값PEAKET_EDGE_SYNC는앞뒤공백·대소문자를무시하고_off·false·0이면멈춤_on·true·1·없음·빈칸이면켬_그밖은시작실패', () => {
    for (const v of ['off', ' OFF ', 'False', '0']) expect(edgeSyncPausedFromEnv({ PEAKET_EDGE_SYNC: v }), v).toBe(true);
    for (const v of [undefined, '', '  ', 'on', 'ON', 'true', '1']) expect(edgeSyncPausedFromEnv({ PEAKET_EDGE_SYNC: v }), String(v)).toBe(false);
    for (const v of ['of', 'disable', 'no', '2']) expect(() => edgeSyncPausedFromEnv({ PEAKET_EDGE_SYNC: v }), v).toThrow(/PEAKET_EDGE_SYNC/);
  });

  test('엣지포트가없으면(HOT-012전)_판매상태만쓰고엣지는건드리지않는다', async () => {
    const states = new MemorySaleStates();
    const apply = new ApplySaleChange(states, new MemoryEventSchedules(), fakeClock({ now: NOW }));
    expect(await apply.run(saleEvent('ev-1', { status: 'SOLD_OUT', version: 1 }))).toEqual({ kind: 'APPLIED', soldOutLastSeq: 0 });
    expect(apply.edgeSync).toBeUndefined();
  });

  test('Q-T63_처리기는엣지가실패해도_일시실패로던지지않는다(파티션의다른회차사건을막지않게)', async () => {
    const w = await edgeWorld(new MemoryEdgeSaleFlags());
    w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
    const handler = new EventSaleChangedHandler(w.apply);
    const value = Buffer.from(JSON.stringify(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 })));
    const r = handler.decode({ topic: 'trade.seats', partition: 0, offset: 1n, key: w.eventId, value, headers: {}, timestamp: 0 });
    await expect(handler.handle(r)).resolves.toBeUndefined();
  });
});
