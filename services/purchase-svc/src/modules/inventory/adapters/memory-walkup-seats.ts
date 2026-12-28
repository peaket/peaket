// 매표소 좌석 저장소의 메모리 구현(시험용). 좌석 Redis 구현과 같은 시험 묶음(test/walkup-seats-contract.ts)을 지난다.
import type { SeatRef } from '../domain/hold.js';
import type { WalkupSeatHold, WalkupSeatHoldResult, WalkupSeats } from '../domain/ports.js';

/** 좌석을 쥔 쪽. holdId가 없으면 다시 만들기가 비트만 되살린 좌석이다 */
interface Taken {
  readonly holdId?: string;
}

export class MemoryWalkupSeats implements WalkupSeats {
  /** 회차/색인 → 쥔 쪽(온라인 홀드·우선 구매 보류·팔린 좌석도 여기 둔다) */
  readonly taken = new Map<string, Taken>();
  readonly holds = new Map<string, number>();
  stopped = false;

  constructor(private readonly now: () => number) {}

  async hold(q: WalkupSeatHold): Promise<WalkupSeatHoldResult> {
    const keys = q.seats.map((s) => keyOf(q.eventId, s));
    if (keys.every((k) => this.taken.get(k)?.holdId === q.saleId)) return 'OK';
    if (q.keepUntilMs <= this.now() || q.expiresAtMs <= this.now()) return 'EXPIRED';
    if (this.stopped) return 'PAUSED';
    if (keys.some((k) => this.taken.has(k))) return 'CONFLICT';
    for (const k of keys) this.taken.set(k, { holdId: q.saleId });
    return 'OK';
  }

  async release(q: { eventId: string; saleId: string; seats: readonly SeatRef[]; hadSaleRows: boolean }): Promise<void> {
    for (const s of q.seats) {
      const key = keyOf(q.eventId, s);
      const taken = this.taken.get(key);
      if (taken && (taken.holdId === q.saleId || (taken.holdId === undefined && q.hadSaleRows))) this.taken.delete(key);
    }
  }

  async onlineHolds(eventId: string): Promise<number> {
    return this.holds.get(eventId) ?? 0;
  }
}

const keyOf = (eventId: string, s: Pick<SeatRef, 'index'>): string => `${eventId}/${s.index}`;
