// 고른 유보석으로 하는 일(풀기·시각 바꾸기·초대권 발행)의 창이 함께 받는 값.
import type { ReservedSeat, ReservedSeatBoard } from '@peaket/api-client/model';
import type { ReservedSeatWork } from '../model/use-reserved-seat-work';

export interface SeatWorkProps {
  board: ReservedSeatBoard;
  /** 고른 유보석 */
  seats: readonly ReservedSeat[];
  work: ReservedSeatWork;
  onDone: () => void;
  onClose: () => void;
}
