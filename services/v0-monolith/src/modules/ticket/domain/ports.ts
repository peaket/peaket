// 발권·검표 v0 포트: 저장소(PostgreSQL).
import type { IssueRequest, IssuedTicket } from './ticket.js';

export const TICKET_STORE = Symbol.for('peaket.v0.ticket.store');

/**
 * 저장소가 보는 검표 결과(시각은 유닉스 밀리초).
 * `invalid`와 `wrong-event`는 코드가 어디에 있는지 알려 주지 않으려고 티켓 값을 싣지 않는다.
 * `busy`는 잠금 경합으로 판정을 못 했을 때다.
 */
export type ScanOutcome =
  | { kind: 'not-assigned' }
  | { kind: 'invalid' }
  | { kind: 'wrong-event' }
  | { kind: 'admitted'; ticketId: string; seatId: string; enteredAtMs: number }
  | { kind: 'already-entered'; ticketId: string; seatId: string; enteredAtMs: number }
  | { kind: 'busy' };

export interface TicketStore {
  /** 좌석마다 티켓 하나. 같은 주문·좌석으로 다시 부르면 있던 티켓을 준다 */
  issue(r: IssueRequest, codes: () => string): Promise<IssuedTicket[]>;
  /** 그 주문의 티켓(없으면 빈 배열) */
  ticketsOf(orderId: string): Promise<IssuedTicket[]>;
  /** 요청마다 그 계정이 그 회차의 검표 스태프인지 보고, 맞으면 코드를 판정한다 */
  scan(eventId: string, staffAccountId: string, code: string, nowMs: number): Promise<ScanOutcome>;
  /** 검표 스태프를 더한다(이미 있으면 그대로) */
  assignStaff(eventId: string, accountIds: string[]): Promise<void>;
}
