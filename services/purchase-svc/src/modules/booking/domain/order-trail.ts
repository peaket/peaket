// 주문 하나가 겪은 일(control-tower §7 '주문 이벤트 이력 역추적', SCR-031 ③, ADR-0679). 읽기 전용이다.
import { isBookingNo } from './booking-number.js';
import { ORDER_ID_PATTERN } from './order-history.js';

export interface OrderTrailSeat {
  readonly seatId: string;
  readonly sectionId: string;
  readonly tierId: string;
  readonly unitPrice: number;
  readonly ticketId: string | null;
}

export interface OrderTrailOrder {
  readonly orderId: string;
  readonly bookingNo: string | null;
  readonly accountId: string;
  readonly eventId: string;
  readonly status: string;
  readonly amount: number;
  readonly createdAt: Date;
  readonly failureReason: string | null;
  readonly seats: readonly OrderTrailSeat[];
}

export interface OrderTrailStatusChange {
  readonly seq: number;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly cause: string;
  /** account:<계정 ID> | admin:<관리 계정 ID> | system:<작업 이름> */
  readonly actor: string;
  readonly occurredAt: Date;
}

export interface OrderTrailPaymentAttempt {
  readonly pg: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly acceptedAt: Date | null;
}

export interface OrderTrailCancellation {
  readonly ticketId: string;
  readonly status: string;
  readonly reason: string;
  readonly deductionAmount: number;
  readonly refundAmount: number;
  readonly requestedAt: Date;
  readonly statusChangedAt: Date;
}

/** 이 주문의 좌석을 잡거나 산 일 한 번. 다른 주문의 것도 든다(같은 좌석을 누가 먼저 잡았는지 견준다) */
export interface OrderTrailSeatUse {
  readonly seatId: string;
  readonly kind: 'HOLD' | 'SALE';
  readonly status: string;
  readonly accountId: string | null;
  readonly orderId: string | null;
  readonly at: Date;
  readonly expiresAt: Date | null;
}

export interface OrderTrail {
  readonly order: OrderTrailOrder;
  readonly statusChanges: readonly OrderTrailStatusChange[];
  readonly paymentAttempts: readonly OrderTrailPaymentAttempt[];
  readonly cancellations: readonly OrderTrailCancellation[];
  readonly seatUses: readonly OrderTrailSeatUse[];
}

export type OrderTrailRef = { readonly bookingNo: string } | { readonly orderId: string };

export interface OrderTrailReader {
  find(ref: OrderTrailRef): Promise<OrderTrail | undefined>;
}

/** 예매번호나 주문 ID로 읽는다. 둘 다 아니면 undefined */
export function orderTrailRefOf(raw: unknown): OrderTrailRef | undefined {
  if (isBookingNo(raw)) return { bookingNo: raw };
  const id = typeof raw === 'string' ? raw.toLowerCase() : '';
  return ORDER_ID_PATTERN.test(id) ? { orderId: id } : undefined;
}

const ACTOR_KINDS: Readonly<Record<string, 'FAN' | 'ADMIN'>> = { account: 'FAN', admin: 'ADMIN' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 이력의 행위자 글을 종류와 계정으로 가른다. 계정이 아닌 글(작업 이름 등)은 밖으로 내지 않고 시스템으로 본다 */
export function orderTrailActorOf(actor: string): { kind: 'FAN' | 'ADMIN' | 'SYSTEM'; id: string | null } {
  const at = actor.indexOf(':');
  const kind = ACTOR_KINDS[actor.slice(0, at)];
  const id = actor.slice(at + 1);
  return kind && UUID.test(id) ? { kind, id } : { kind: 'SYSTEM', id: null };
}
