// 좌석 저장소 상태 지표 seat_store_unavailable{event_id}(docs/features/seat-hold.md §9, ADR-0121 결정 2·3, docs/observability.md §5).
// 0: 이 파드가 그 회차의 구매 요청을 받는다. 1: 503 seat-store-unavailable로 미룬다. 행 없음: 모른다(admission-ctrl이 '입력 없음'으로 본다).
// 회차 라벨은 지금 회차 목록에 있는 것만 둔다. 목록에서 빠지면 행을 지워 라벨이 쌓이지 않는다.
import { Gauge, type Registry } from '@peaket/platform';
import type { SeatAvailabilitySignals } from '../domain/seat-availability.js';

export class PromSeatAvailability implements SeatAvailabilitySignals {
  readonly #gauge = new Gauge({ name: 'seat_store_unavailable', help: '좌석 저장소를 쓸 수 없어 그 회차의 구매 요청을 미루는가(1/0)', labelNames: ['event_id'] as const, registers: [] });

  register(registry: Registry): this {
    registry.registerMetric(this.#gauge);
    return this;
  }

  set(eventId: string, unavailable: boolean): void {
    this.#gauge.set({ event_id: eventId }, unavailable ? 1 : 0);
  }

  forget(eventId: string): void {
    this.#gauge.remove({ event_id: eventId });
  }
}
