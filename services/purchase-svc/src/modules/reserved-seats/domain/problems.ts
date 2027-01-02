// 유보석과 초대권이 거절하는 까닭(openapi 문제 유형 이름 그대로).
import { NamedProblem } from '@peaket/platform/named-problem';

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

export class ReservedSeatProblem extends NamedProblem<ReservedSeatProblemType> {}
