// 매표소 좌석 저장소의 계약 시험(ADR-0648, docs/features/box-office.md §4). 메모리 구현(단위)과 좌석 Redis 구현(통합)이 같은 묶음을 지난다.
import { expect, test } from 'vitest';
import type { SeatRef, WalkupSeats } from '../src/modules/inventory/index.js';

export interface WalkupSeatsStage {
  readonly seats: WalkupSeats;
  readonly eventId: string;
  readonly nowMs: number;
  /** 온라인 팬이나 우선 구매 보류가 이미 쥔 좌석으로 만든다 */
  takeOnline(index: number): Promise<void>;
  /** 좌석 저장소를 다시 만든 뒤처럼, 홀드 기록 없이 비트만 켠다 */
  restoreBitOnly(index: number): Promise<void>;
  stopSale(): Promise<void>;
  isTaken(index: number): Promise<boolean>;
}

export const seatAt = (index: number): SeatRef => ({ seatId: `0194f065-0000-7000-8000-${String(index).padStart(12, '0')}`, index, sectionId: 'S1', sectionIndex: 0, seatOffset: index, tierId: 'R' });
const SALE_A = '0194f065-0000-7000-8000-00000000a001';
const SALE_B = '0194f065-0000-7000-8000-00000000b001';
const SELLER = '0194f065-0000-7000-8000-00000000c001';

export function walkupSeatsContract(stage: () => Promise<WalkupSeatsStage>): void {
  const holdOf = (s: WalkupSeatsStage, saleId: string, indexes: readonly number[]) => ({ eventId: s.eventId, saleId, sellerAccountId: SELLER, seats: indexes.map(seatAt), expiresAtMs: s.nowMs + 300_000, keepUntilMs: s.nowMs + 3_600_000 });

  test('BX-T3 ① 두 창구가 겹치는 좌석을 동시에 잡으면 하나만 이기고, 진 쪽은 겹치지 않은 좌석도 잡지 않는다', async () => {
    const s = await stage();
    const results = await Promise.all([s.seats.hold(holdOf(s, SALE_A, [1, 2])), s.seats.hold(holdOf(s, SALE_B, [2, 3]))]);
    expect([...results].sort()).toEqual(['CONFLICT', 'OK']);
    const loserOnly = results[0] === 'OK' ? 3 : 1;
    expect(await s.isTaken(loserOnly)).toBe(false);
    expect(await s.isTaken(2)).toBe(true);
  });

  test('BX-T4 ① 온라인 홀드나 우선 구매 보류가 쥔 좌석은 잡지 못하고, 풀기를 불러도 풀리지 않는다', async () => {
    const s = await stage();
    await s.takeOnline(5);
    expect(await s.seats.hold(holdOf(s, SALE_A, [5]))).toBe('CONFLICT');
    await s.seats.release({ eventId: s.eventId, saleId: SALE_A, seats: [seatAt(5)], hadSaleRows: true });
    expect(await s.isTaken(5)).toBe(true);
  });

  test('BX-T3 ② 같은 판매가 다시 잡으면 그대로 성공하고, 풀면 그 좌석만 다시 비며 다른 판매의 좌석은 그대로다', async () => {
    const s = await stage();
    await s.seats.hold(holdOf(s, SALE_A, [1, 2]));
    await s.seats.hold(holdOf(s, SALE_B, [3]));
    expect(await s.seats.hold(holdOf(s, SALE_A, [1, 2]))).toBe('OK');
    await s.seats.release({ eventId: s.eventId, saleId: SALE_A, seats: [1, 2, 3].map(seatAt), hadSaleRows: false });
    expect(await Promise.all([1, 2, 3].map((i) => s.isTaken(i)))).toEqual([false, false, true]);
  });

  test('BX-T3 ③ 저장소를 다시 만들어 홀드 기록이 없으면, 판매 행이 있던 판매만 그 좌석을 푼다', async () => {
    const s = await stage();
    await s.restoreBitOnly(7);
    await s.seats.release({ eventId: s.eventId, saleId: SALE_A, seats: [seatAt(7)], hadSaleRows: false });
    expect(await s.isTaken(7)).toBe(true);
    await s.seats.release({ eventId: s.eventId, saleId: SALE_A, seats: [seatAt(7)], hadSaleRows: true });
    expect(await s.isTaken(7)).toBe(false);
  });

  test('BX-T14 ① 공연이 시작돼 키를 둘 시각이 지났거나 판매를 멈췄으면 잡지 않는다', async () => {
    const s = await stage();
    expect(await s.seats.hold({ ...holdOf(s, SALE_A, [1]), keepUntilMs: s.nowMs - 1 })).toBe('EXPIRED');
    await s.stopSale();
    expect(await s.seats.hold(holdOf(s, SALE_A, [1]))).toBe('PAUSED');
    expect(await s.isTaken(1)).toBe(false);
  });
}
