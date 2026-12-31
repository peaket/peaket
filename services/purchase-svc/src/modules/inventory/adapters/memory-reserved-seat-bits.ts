// 유보석 좌석 저장소의 메모리 구현(시험용). 좌석 Redis 구현과 같은 시험 묶음(test/reserved-seat-bits-contract.ts)을 지난다.
import type { ReservedSeatBits, ReservedSeatHold, ReservedSeatHoldResult } from '../domain/ports.js';

export class MemoryReservedSeatBits implements ReservedSeatBits {
  /** 회차/색인 → 쥔 쪽의 holdId(팬의 홀드와 팔린 좌석도 여기 둔다). null이면 나갔는데 누가 쥐었는지의 기록이 사라졌다 */
  readonly taken = new Map<string, string | null>();
  /** 거짓이면 판매를 열기 전이거나 다시 만드는 중이다 */
  ready = true;

  constructor(private readonly now: () => number) {}

  async hold(q: { eventId: string; seats: readonly ReservedSeatHold[]; keepUntilMs: number }): Promise<ReservedSeatHoldResult> {
    if (!this.ready) return { result: 'NOT_READY' };
    if (q.keepUntilMs <= this.now()) return { result: 'EXPIRED' };
    const holdIds = q.seats.filter((s) => this.taken.has(keyOf(q.eventId, s)) && this.taken.get(keyOf(q.eventId, s)) !== s.holdId).map((s) => s.holdId);
    if (holdIds.length > 0) return { result: 'CONFLICT', holdIds };
    for (const s of q.seats) this.taken.set(keyOf(q.eventId, s), s.holdId);
    return { result: 'OK' };
  }

  async release(q: Parameters<ReservedSeatBits['release']>[0]): Promise<'OK' | 'NOT_READY'> {
    if (!this.ready) return 'NOT_READY';
    for (const s of q.seats) {
      const holder = this.taken.get(keyOf(q.eventId, s));
      if (holder === s.holdId || (holder === null && q.unsoldHoldIds?.has(s.holdId))) this.taken.delete(keyOf(q.eventId, s));
    }
    return 'OK';
  }
}

const keyOf = (eventId: string, { seat }: ReservedSeatHold): string => `${eventId}/${seat.index}`;
