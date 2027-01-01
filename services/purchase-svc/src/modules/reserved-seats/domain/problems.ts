// 유보석과 초대권이 거절하는 까닭(openapi 문제 유형 이름 그대로). 받는 층이 상태 코드와 제목을 붙인다.
export type ReservedSeatProblemType =
  | 'not-found'
  | 'reserved-seats-closed'
  | 'seat-not-reservable'
  | 'reserved-seat-invited'
  | 'restricted-view-not-marked'
  | 'reserved-seat-state-conflict'
  | 'reserved-seat-schedule-invalid'
  | 'invitation-not-allowed'
  | 'invitation-limit-exceeded'
  | 'invitation-not-reclaimable'
  | 'invitation-state-conflict'
  | 'seat-store-unavailable'
  | 'dependency-unavailable';

export class ReservedSeatProblem extends Error {
  constructor(
    readonly type: ReservedSeatProblemType,
    readonly detail?: string,
  ) {
    super(detail ? `${type}: ${detail}` : type);
    this.name = 'ReservedSeatProblem';
  }
}
