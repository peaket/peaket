// 회차마다 파는 좌석, 팔린 좌석, 유보석 수(ADR-0713 결정 6). 관제 실시간 표와 파트너 공연 개요가 판매율과 잔여석을 셀 때 쓴다.
import type { EventSeatCounts, ReservedSeatCatalog, ReservedSeatStore } from '../domain/ports.js';

export interface SeatUsage extends EventSeatCounts {
  /** 배치에서 파는 좌석(유보석 포함) */
  readonly totalSeats: number;
}

export class ReadSeatUsage {
  constructor(private readonly d: { readonly reservations: Pick<ReservedSeatStore, 'seatCounts'>; readonly catalog: Pick<ReservedSeatCatalog, 'event' | 'tiers'> }) {}

  /** 좌석맵이 확정되지 않은 회차는 뺀다 */
  async run(eventIds: readonly string[]): Promise<SeatUsage[]> {
    const totals = new Map<string, number>();
    for (const eventId of new Set(eventIds)) {
      if (!(await this.d.catalog.event(eventId))) continue;
      totals.set(eventId, (await this.d.catalog.tiers(eventId)).reduce((sum, t) => sum + t.totalSeats, 0));
    }
    if (totals.size === 0) return [];
    return (await this.d.reservations.seatCounts([...totals.keys()])).map((c) => ({ ...c, totalSeats: totals.get(c.eventId)! }));
  }
}
