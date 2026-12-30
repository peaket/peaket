// 초대권의 상태와 규칙(ADR-0712, docs/features/reserved-seats.md §5·§6).
import type { ReservationActor, ReservedSeatEvent, SeatSpot } from './reserved-seat.js';

/** ISSUING은 표를 만드는 중이다. 뒤의 둘은 끝난 상태다 */
export type InvitationStatus = 'ISSUING' | 'ISSUED' | 'RECLAIMED' | 'EVENT_CANCELLED';

/** 한 회차에 살아 있을 수 있는 초대권의 비율 [가정] */
const INVITATION_RATIO = 0.1;
/** 작은 공연장도 한 장은 발행할 수 있게 한다 */
export const invitationLimitOf = (sellableSeats: number): number => (sellableSeats === 0 ? 0 : Math.max(1, Math.floor(sellableSeats * INVITATION_RATIO)));

/** 받는 사람. 이 둘 말고는 받지 않는다(POL-023) */
export interface Recipient {
  readonly name: string;
  readonly phoneLast4?: string;
}

export interface Invitation {
  /** 티켓 서비스에는 주문 번호로 넘긴다 */
  readonly invitationId: string;
  readonly reservationId: string;
  readonly eventId: string;
  readonly spot: SeatSpot;
  /** 회차가 끝나고 1개월 뒤 비운다 */
  readonly recipient?: Recipient;
  readonly status: InvitationStatus;
  /** 다시 뽑을 때마다 1 오른다 */
  readonly issueGeneration: number;
  readonly ticketId?: string;
  readonly checkAttempts: number;
  readonly createdAtMs: number;
  readonly printedAtMs?: number;
  readonly endedAtMs?: number;
}

/** 입장이 시작되면 끊긴 스캐너를 지나 앉은 사람이 있을 수 있어 거두지 않는다 */
export const canReclaim = (invitation: Invitation, event: ReservedSeatEvent, nowMs: number): boolean => invitation.status === 'ISSUED' && nowMs < event.entryOpensAtMs;

/** 현장에서 초대권을 다루는 사람 */
export interface InvitationStaff extends Required<ReservationActor> {
  readonly eventId: string;
}

/** 표 발권을 다시 하는 간격: 1초에서 두 배로, 최대 1분 [가정] */
export const issueRetryDelayMs = (attempts: number): number => Math.min(60_000, 1_000 * 2 ** Math.min(attempts, 6));

/** 회차 종료에서 1개월(31일) 뒤. 예매자 명단을 닫는 기한과 같다(POL-023) */
export const personalDataKeptUntil = (eventEndsAtMs: number): number => eventEndsAtMs + 31 * 24 * 3_600_000;

/** 이름의 가운데를 가린다. 두 글자면 끝 글자를 가린다(예매자 명단과 같은 규칙) */
export function maskedName(name: string): string {
  const chars = [...name.trim()];
  const [first = '', ...rest] = chars;
  if (rest.length <= 1) return first + '*'.repeat(rest.length);
  return first + '*'.repeat(rest.length - 1) + rest.at(-1);
}
