// 유보석 좌석 저장소의 계약 시험(ADR-0710, docs/features/reserved-seats.md §3.2). 메모리 구현(단위)과 좌석 Redis 구현(통합)이 같은 묶음을 지난다.
import { expect, test } from 'vitest';
import type { ReservedSeatBits, ReservedSeatHold } from '../src/modules/inventory/index.js';

export interface ReservedSeatBitsStage {
  readonly bits: ReservedSeatBits;
  readonly eventId: string;
  readonly nowMs: number;
  /** 팬이 그 좌석을 잡는다. 이미 나간 좌석이면 거짓 */
  fanHolds(index: number): Promise<boolean>;
  isTaken(index: number): Promise<boolean>;
  /** 좌석은 나간 채로 누가 쥐었는지의 기록만 사라진다(연기된 회차의 원래 시작 시각이 지난 모습) */
  loseRecord(index: number): Promise<void>;
}

export const reservedAt = (index: number): ReservedSeatHold => ({ holdId: `0194f065-0000-7000-8000-${String(700_000 + index).padStart(12, '0')}`, seat: { index, sectionIndex: 0, seatOffset: index } });

export function reservedSeatBitsContract(stage: () => Promise<ReservedSeatBitsStage>): void {
  const holdOf = (s: ReservedSeatBitsStage, indexes: readonly number[]) => ({ eventId: s.eventId, seats: indexes.map(reservedAt), keepUntilMs: s.nowMs + 3_600_000 });

  test('RS-T1 ⑩ 팬이 잡은 좌석이 섞이면 막힌 자리를 모두 알리고 하나도 켜지 않는다. 팬의 홀드는 그대로다', async () => {
    const s = await stage();
    expect([await s.fanHolds(2), await s.fanHolds(4)]).toEqual([true, true]);
    expect(await s.bits.hold(holdOf(s, [1, 2, 3, 4]))).toEqual({ result: 'CONFLICT', holdIds: [reservedAt(2).holdId, reservedAt(4).holdId] });
    expect(await Promise.all([1, 2, 3, 4].map((i) => s.isTaken(i)))).toEqual([false, true, false, true]);
  });

  test('RS-T4 ⑩ 같은 유보를 다시 켜면 그대로 성공하고, 일부만 켜져 있어도 나머지를 켠다', async () => {
    const s = await stage();
    expect(await s.bits.hold(holdOf(s, [1]))).toEqual({ result: 'OK' });
    expect(await s.bits.hold(holdOf(s, [1, 2]))).toEqual({ result: 'OK' });
    expect(await Promise.all([1, 2].map((i) => s.isTaken(i)))).toEqual([true, true]);
  });

  test('RS-T3 ⑩ 켠 유보만 끈다. 끈 뒤 팬이 잡은 좌석은 다시 끄라고 해도 그대로다', async () => {
    const s = await stage();
    await s.bits.hold(holdOf(s, [1, 2]));
    expect(await s.fanHolds(1)).toBe(false);
    expect(await s.bits.release(holdOf(s, [1]))).toBe('OK');
    expect(await Promise.all([1, 2].map((i) => s.isTaken(i)))).toEqual([false, true]);
    expect(await s.fanHolds(1)).toBe(true);
    expect(await s.bits.release(holdOf(s, [1]))).toBe('OK');
    expect(await s.isTaken(1)).toBe(true);
  });

  test('RS-T3 ⑭ 누가 쥐었는지의 기록이 사라진 좌석은, 팔린 줄이 없다고 확인한 것만 끈다', async () => {
    const s = await stage();
    await s.bits.hold(holdOf(s, [1, 2]));
    for (const index of [1, 2]) await s.loseRecord(index);
    expect(await s.bits.release({ ...holdOf(s, [1, 2]), unsoldHoldIds: new Set([reservedAt(1).holdId]) })).toBe('OK');
    expect(await Promise.all([1, 2].map((i) => s.isTaken(i)))).toEqual([false, true]);
    // 그 뒤 팬이 잡은 좌석에는 기록이 있어 끄지 않는다
    expect(await s.fanHolds(1)).toBe(true);
    expect(await s.bits.release({ ...holdOf(s, [1]), unsoldHoldIds: new Set([reservedAt(1).holdId]) })).toBe('OK');
    expect(await s.isTaken(1)).toBe(true);
  });

  test('RS-T1 ⑪ 공연이 시작된 회차는 켜지 않는다', async () => {
    const s = await stage();
    expect(await s.bits.hold({ ...holdOf(s, [1]), keepUntilMs: s.nowMs - 1 })).toEqual({ result: 'EXPIRED' });
    expect(await s.isTaken(1)).toBe(false);
  });
}
