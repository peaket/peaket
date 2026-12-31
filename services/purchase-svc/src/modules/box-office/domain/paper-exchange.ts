// 온라인 표를 종이 표로 바꾸기(ADR-0708, docs/features/box-office.md §7.4): 예매자를 견주는 규칙과 포트.

/** 매표 담당이 받아 적은 예매자 정보. 견준 뒤 버리고 저장하거나 로그에 남기지 않는다 */
export interface BookerClaim {
  readonly bookingNumber: string;
  /** 신분증에 적힌 이름 */
  readonly name: string;
  readonly phoneLast4: string;
}

/** 예매번호로 찾은 온라인 주문. 이름과 번호는 견주는 데만 쓴다 */
export interface BookedOrder {
  readonly orderId: string;
  /** 탈퇴한 회원의 주문처럼 지웠으면 없다 */
  readonly buyerName?: string;
  readonly buyerPhone?: string;
  /** 좌석마다 산 값(원) */
  readonly prices: ReadonlyMap<string, number>;
}

export interface BookedOrders {
  /** 그 회차의 주문만. 없으면 undefined */
  find(q: { readonly eventId: string; readonly bookingNumber: string }): Promise<BookedOrder | undefined>;
}

export type ExchangeTicketState = 'READY' | 'PRINTING' | 'ON_PAPER' | 'ENTERED' | 'TRANSFER_PENDING' | 'TRANSFERRED' | 'ENDED';

export interface ExchangeTicket {
  readonly ticketId: string;
  readonly seatLabel: string;
  readonly gateZone: string;
  readonly state: ExchangeTicketState;
}

export interface ExchangedTicket {
  readonly ticketId: string;
  readonly seatId: string;
  readonly seatLabel: string;
  readonly gateZone: string;
  /** QR v2 글자. 저장하거나 로그에 남기지 않는다 */
  readonly qr: string;
}

export type PaperReissueReason = 'LOST' | 'DAMAGED' | 'PRINT_FAILED';

interface StaffAtDevice {
  readonly accountId: string;
  readonly deviceId: string;
}

/** ticket-svc의 종이로 바꾸기(paper_exchange.proto) */
export interface ExchangeTickets {
  /** @throws PaperTicketsUnavailable */
  list(q: { readonly orderId: string; readonly eventId: string }): Promise<readonly ExchangeTicket[]>;
  /** 하나라도 바꿀 수 없으면 아무것도 바꾸지 않고 undefined다. @throws PaperTicketsUnavailable */
  exchange(q: { readonly orderId: string; readonly eventId: string; readonly ticketIds: readonly string[]; readonly actor: StaffAtDevice; readonly reissueReason?: PaperReissueReason }): Promise<readonly ExchangedTicket[] | undefined>;
  /** @throws PaperTicketsUnavailable */
  confirmPrint(q: { readonly eventId: string; readonly ticketIds: readonly string[]; readonly actor: StaffAtDevice }): Promise<void>;
}

/** 틀린 시도를 10분 [가정] 창에서 함께 센다. 저장소가 답하지 않으면 던진다(세지 못하면 견주지 않는다) */
export interface BookerAttempts {
  isAllowed(key: string): Promise<boolean>;
  failed(key: string): Promise<void>;
  succeeded(key: string): Promise<void>;
}
/** 한 스태프가, 또는 한 예매번호에 10분 동안 틀릴 수 있는 수 [가정]. 뒤 네 자리를 차례로 넣어 보는 것을 막는다 */
export const BOOKER_FAILURE_LIMIT = 5;
export const BOOKER_FAILURE_WINDOW_MS = 10 * 60_000;

const normalizedName = (name: string): string => name.normalize('NFC').replace(/\s/gu, '').toLocaleUpperCase('en-US');

/** 이름과 휴대폰 뒤 네 자리가 모두 맞는가. 주문에 이름이나 번호가 없으면 견줄 수 없으므로 맞지 않는 것으로 본다 */
export function isBooker(order: Pick<BookedOrder, 'buyerName' | 'buyerPhone'>, claim: Pick<BookerClaim, 'name' | 'phoneLast4'>): boolean {
  if (!order.buyerName || !order.buyerPhone) return false;
  const claimed = normalizedName(claim.name);
  return claimed !== '' && normalizedName(order.buyerName) === claimed && order.buyerPhone.replace(/\D/g, '').endsWith(claim.phoneLast4);
}
