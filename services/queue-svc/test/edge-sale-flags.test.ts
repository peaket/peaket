// 엣지 매진 표시 켜고 끄기(docs/features/queue-admission.md §4 '엣지 매진 표시와 좌석 수 칸의 첫 구현', docs/infra.md §4.1 '엣지 매진 응답', ADR-0219, Q-T63).
// 포트의 시험 대역(MemoryEdgeSaleFlags)과 메모리 판매 상태 저장소로 본다. ①~⑤·⑦ 사례는 test/edge-sale-flags-cases.ts에 있고,
// 실제 어댑터(흉내 Lambda·저장소)로는 test/edge-writer.test.ts가 같은 사례를 돈다(Q-T71 ⑩).
// 판매 상태 Lua가 돌려주는 notice의 지금 판으로 되돌리는 사례(Q-T63 ③)는 test/sale-state-cases.ts에서 실제 Valkey로도 돈다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import * as sale from '../src/modules/sale/index.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { saleEndOf } from '../src/modules/entry/domain/queue.js';
import { ApplySaleChange, EDGE_FLAG_RESYNC_MS, type EdgeFlagEntry, EdgeFlagsUnavailable, edgeSyncPausedFromEnv, EventSaleChangedHandler, MemoryEdgeSaleFlags, MemorySaleStates } from '../src/modules/sale/index.js';
import { edgeSaleFlagsCases, type EdgeStore, edgeWorld, EXPIRY_CAP_AT_NOW, NOW, rejection, type RejectReason } from './edge-sale-flags-cases.js';
import { saleEvent } from './sale-state-cases.js';
import { seatsEventReaderFromEnv } from '../src/modules/sale/inbound/sale-events-reader.js';

/** 회차를 골라 거절하는 대역. 실제 쓰기 함수의 REJECTED처럼 저장하지 않고 까닭을 올린다 */
class RejectingEdgeSaleFlags extends MemoryEdgeSaleFlags implements EdgeStore {
  readonly #rejects = new Map<string, RejectReason>();
  rejectFor(eventId: string, reason: RejectReason | null): void {
    if (reason) this.#rejects.set(`sale:${eventId}`, reason);
    else this.#rejects.delete(`sale:${eventId}`);
  }
  override async put(e: EdgeFlagEntry): Promise<'WRITTEN' | 'NEWER_STORED'> {
    const reason = this.#rejects.get(e.key);
    if (!reason) return super.put(e);
    this.onPut?.(e);
    throw rejection(reason);
  }
}

edgeSaleFlagsCases('엣지 매진 표시(HOT-011, ADR-0219)', '', { make: async () => new RejectingEdgeSaleFlags(), shortDeadlineMs: 30 });

describe('엣지 매진 표시의 멈춤 스위치와 처리기(HOT-011, ADR-0219)', () => {
  test('Q-T63⑥_엣지맞추기멈춤스위치가켜지면_엣지를쓰지않고(손으로끈값을되돌리지않게)_셈도0이며_풀면다시맞춘다', async () => {
    const w = await edgeWorld(new RejectingEdgeSaleFlags());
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
    const w = await edgeWorld(new RejectingEdgeSaleFlags());
    w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
    const handler = new EventSaleChangedHandler(w.apply, seatsEventReaderFromEnv({ PEAKET_ENV: 'local' }));
    const value = Buffer.from(JSON.stringify(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 })));
    const r = await handler.decode({ topic: 'trade.seats', partition: 0, offset: 1n, key: w.eventId, value, headers: {}, timestamp: 0 });
    await expect(handler.handle(r)).resolves.toBeUndefined();
  });
});

describe('엣지에 쓰는 만료(Q-T71 ⑫, ADR-0456 결정 10)', () => {
  const DAY = 86_400_000;
  const expiryOf = (untilMs: number, nowMs: number): number => {
    // type-escape: 구현 전에는 이 이름이 없어 시험 파일이 타입 검사를 지나지 못한다 HOT-012
    const f = (sale as unknown as { edgeExpiryOf?: (untilMs: number, nowMs: number) => number }).edgeExpiryOf;
    if (!f) throw new Error('구현 없음: src/modules/sale/index.ts가 edgeExpiryOf를 내놓지 않는다');
    return f(untilMs, nowMs);
  };
  const MIDNIGHT = Date.UTC(2026, 10, 6);
  test.each([
    ['한도보다 1ms 이르면 판매 종료 그대로', EXPIRY_CAP_AT_NOW - 1, NOW, EXPIRY_CAP_AT_NOW - 1],
    ['한도와 같으면 그대로', EXPIRY_CAP_AT_NOW, NOW, EXPIRY_CAP_AT_NOW],
    ['1ms 넘으면 한도', EXPIRY_CAP_AT_NOW + 1, NOW, EXPIRY_CAP_AT_NOW],
    ['하루 뒤', NOW + DAY, NOW, NOW + DAY],
    ['이미 지난 판매 종료', NOW - 1, NOW, NOW - 1],
    ['날의 첫 순간', Number.MAX_SAFE_INTEGER, MIDNIGHT, EXPIRY_CAP_AT_NOW],
    ['날의 마지막 순간', Number.MAX_SAFE_INTEGER, MIDNIGHT + DAY - 1, EXPIRY_CAP_AT_NOW],
    ['다음 날의 첫 순간', Number.MAX_SAFE_INTEGER, MIDNIGHT + DAY, EXPIRY_CAP_AT_NOW + DAY],
  ])('Q-T71⑫_만료는판매종료와지금+399일[가정]이든날의0시(UTC)가운데이른쪽이다: %s', (_name, untilMs, nowMs, want) => {
    expect(expiryOf(untilMs, nowMs)).toBe(want);
  });
});
