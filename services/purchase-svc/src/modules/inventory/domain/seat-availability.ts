/** 회차마다 좌석 저장소를 쓸 수 있는지 알리는 곳(ADR-0121 결정 2) */
export interface SeatAvailabilitySignals {
  set(eventId: string, unavailable: boolean): void;
  /** 더 보지 않는 회차의 값을 지운다. 남기면 라벨이 쌓인다 */
  forget(eventId: string): void;
}
