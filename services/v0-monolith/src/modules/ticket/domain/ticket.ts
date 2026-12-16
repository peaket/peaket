// 발권·검표 v0의 규칙 값과 결과 형(docs/features/offline-gate.md §13). 검표는 온라인 전용이다(K10의 v0).
// 티켓 코드는 여기서만 만들고, 저장소는 받은 코드를 그대로 쓴다. 검표 판정의 뜻도 이 파일이 정한다.
import { randomBytes } from 'node:crypto';

/** 검표 본문의 코드(영숫자·-·_ 1~64자, §13 동작 2) */
export const TICKET_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** 티켓 코드의 난수 바이트 수(128비트, ASVS v5.0.0-11.5.1) */
export const TICKET_CODE_BYTES = 16;

/**
 * 티켓 코드를 만든다: CSPRNG 16바이트를 base64url로 쓴 22자(§13 동작 1).
 * 채움 문자('=')가 없어 URL·본문 어디에 넣어도 같은 글자다. 코드가 곧 입장 증표라 추측할 수 없어야 한다.
 */
export function newTicketCode(): string {
  return randomBytes(TICKET_CODE_BYTES).toString('base64url');
}

/** 발권한 티켓(주문 확정 응답·주문 보기에 싣는 모양). code는 검표 요청에 그대로 넣는 값이다 */
export interface IssuedTicket {
  ticketId: string;
  seatId: string;
  code: string;
}

export interface IssueRequest {
  orderId: string;
  eventId: string;
  accountId: string;
  /** 주문의 좌석(1개 이상, 중복 없음) */
  seatIds: string[];
  /** 발권 시각(유닉스 밀리초). 티켓의 issued_at에 쓴다 */
  nowMs: number;
}

/** 발권 함수 묶음(booking 모듈이 부른다) */
export interface TicketIssuer {
  /** 좌석마다 티켓 하나. 같은 주문·좌석으로 다시 부르면 있던 티켓을 준다. 결과는 seatIds 순서다 */
  issue(r: IssueRequest): Promise<IssuedTicket[]>;
  /** 그 주문의 티켓(없으면 빈 배열) */
  ticketsOf(orderId: string): Promise<IssuedTicket[]>;
}

/**
 * 검표 판정(§13 동작 2). 시각은 KST ISO다.
 * INVALID·WRONG_EVENT는 티켓의 다른 값을 싣지 않는다. 어느 회차에 그 코드가 있는지 알려 주지 않기 위해서다.
 */
export type ScanVerdict =
  | { result: 'ADMIT'; ticketId: string; seatId: string; enteredAt: string }
  | { result: 'ALREADY_ENTERED'; ticketId: string; seatId: string; enteredAt: string }
  | { result: 'INVALID' }
  | { result: 'WRONG_EVENT' };
