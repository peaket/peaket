// 예매 취소 견적(GET /v1/tickets/{ticketId}/cancellation-quote, POL-032, BUILD_ORDER GAT-070).
// 결제자만 견적을 본다. 보유자·양도 상태는 ticket-svc가 취소할 때 다시 보고, 견적은 주문·판매 설정만 읽는다.
// refundAccountRequired는 가상계좌 결제이고 지금 환급할 때(입장 시작 전 취소)만 참이다. payment-svc GetPayment(300ms [가정])로 읽고, 읽지 못하면
// DEPENDENCY_UNAVAILABLE(503 dependency-unavailable)이다(docs/features/payment.md §6 'purchase-svc 견적', BUILD_ORDER GAT-090).
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { type AccountGroups, ownsOrder } from '../domain/order-owner.js';
import { type CancellationOrders, type EntryRecords, type EventCancellationLookup, PAYMENT_METHOD_LOOKUP_DEADLINE_MS, type PaymentMethodLookup, type PostponementRefunds } from '../domain/ports.js';
import type { BusinessCalendar, RefundQuote } from '../domain/refund-policy.js';
import { eventStartsAtOf, quoteRefund } from '../domain/refund-policy.js';
import { postponementPathOf } from './postponement-path.js';

export interface QuoteCancellationInput {
  readonly accountId: string;
  readonly ticketId: string;
  readonly nowMs: number;
}

export interface CancellationQuoteView extends RefundQuote {
  readonly ticketId: string;
  readonly orderId: string;
  readonly ticketPrice: number;
  /** 취소 본문에 환불 계좌를 실어야 하는가(가상계좌 ∧ 입장 시작 전, BUILD_ORDER GAT-090) */
  readonly refundAccountRequired: boolean;
  /** 이 표에 적용되는 판매자의 공제율 구간(화면의 공제표). 빈 목록이면 기본 공제표다 */
  readonly refundFees: readonly RefundFeeBand[];
  /** 연기된 공연이라 신청 기간 동안 공제 없이 환급한다(ADR-0671) */
  readonly postponement?: { readonly postponedToMs: number; readonly refundWindowClosesAtMs: number };
}

/** 견적의 근거 글(연기 환급) */
export const POSTPONEMENT_BASIS = '공연 일정이 바뀌어 공제 없이 전액 환급합니다';

export type QuoteCancellationResult =
  | { readonly status: 'OK'; readonly quote: CancellationQuoteView }
  | { readonly status: 'NOT_FOUND' }
  | { readonly status: 'NOT_PAYER' }
  | { readonly status: 'ALREADY_ENDED' }
  | { readonly status: 'EVENT_STARTED' }
  | { readonly status: 'INVALID_AMOUNT' }
  /** 연기된 공연에 이미 입장한 표(409 ticket-entered, ADR-0671 결정 7) */
  | { readonly status: 'TICKET_ENTERED' }
  /** 그 회차의 회차 취소가 확정됐다(409 event-cancelled, BAT-420 리뷰 D5). 공제 견적을 보여 주지 않는다(일괄 환불이 공제 없이 돌려준다) */
  | { readonly status: 'EVENT_CANCELLED' }
  /** 결제 수단을 읽지 못했다(503 dependency-unavailable, BUILD_ORDER GAT-090) */
  | { readonly status: 'DEPENDENCY_UNAVAILABLE' };

export class QuoteCancellation {
  constructor(
    private readonly o: {
      readonly orders: CancellationOrders;
      readonly calendar: BusinessCalendar;
      /** 확정된 회차면 EVENT_CANCELLED(BAT-420 리뷰 D5, transfer-refund §5 '확정 뒤 팬 취소'). 없으면 확인하지 않는다 */
      readonly eventCancellations?: EventCancellationLookup;
      /** 연기 환급 신청(ADR-0671). 없으면 보통의 취소로만 본다(시험·옛 조립) */
      readonly postponements?: PostponementRefunds;
      /** 연기된 공연에 이미 입장한 표를 가린다. 없으면 가리지 않는다(환급 전 확인은 환급 실행기가 한다) */
      readonly entries?: EntryRecords;
      /** 가상계좌 판정. 없으면 refundAccountRequired는 거짓이다(시험·옛 조립) */
      readonly paymentMethods?: PaymentMethodLookup;
      /** 병합한 계정의 옛 주문도 내 주문으로 본다(ADR-0566). 없으면 같은 계정만 본다 */
      readonly accounts?: AccountGroups;
    },
  ) {}

  async execute(i: QuoteCancellationInput): Promise<QuoteCancellationResult> {
    const order = await this.o.orders.findByTicket(i.ticketId);
    if (!order) return { status: 'NOT_FOUND' };
    if (!(await ownsOrder(order.payerAccountId, i.accountId, this.o.accounts))) return { status: 'NOT_PAYER' };
    // 결제자 확인 뒤에 본다(남의 표로 회차 상태를 알아내지 못한다)
    if (this.o.eventCancellations && (await this.o.eventCancellations.confirmed(order.eventId))) return { status: 'EVENT_CANCELLED' };
    if (order.orderStatus !== 'CONFIRMED' && order.orderStatus !== 'PARTIALLY_REFUNDED') return { status: 'ALREADY_ENDED' };
    const path = await postponementPathOf(this.o, order, i);
    if (path?.kind === 'ENTERED') return { status: 'TICKET_ENTERED' };
    const postponement = path?.refund;
    if (postponement?.applied) return { status: 'ALREADY_ENDED' };
    const q = quoteRefund({
      ticketPrice: order.ticketPrice,
      eventStartsAtMs: eventStartsAtOf(order.saleEndsAtMs),
      bookedAtMs: order.bookedAtMs,
      nowMs: i.nowMs,
      calendar: this.o.calendar,
      refundFees: order.refundFees,
      ...(postponement ? { zeroDeduction: true, zeroDeductionBasis: POSTPONEMENT_BASIS } : {}),
      ...(order.entryOpensAtMs !== undefined ? { entryOpensAtMs: order.entryOpensAtMs } : {}),
    });
    if (q.status !== 'OK') return q;
    // 입장 시작 뒤 취소는 환급을 미루므로 계좌를 받지 않는다(ADR-0050 결정 3). 그때는 결제 수단을 읽지 않는다
    let refundAccountRequired = false;
    if (!q.quote.refundAfterEntryClose && this.o.paymentMethods) {
      try {
        refundAccountRequired = await this.o.paymentMethods.virtualAccountPaid({ orderId: order.orderId, deadlineMs: PAYMENT_METHOD_LOOKUP_DEADLINE_MS });
      } catch {
        return { status: 'DEPENDENCY_UNAVAILABLE' };
      }
    }
    return { status: 'OK', quote: { ...q.quote, ticketId: i.ticketId, orderId: order.orderId, ticketPrice: order.ticketPrice, refundAccountRequired, refundFees: order.refundFees ?? [], ...(postponement ? { postponement: { postponedToMs: postponement.postponedToMs, refundWindowClosesAtMs: postponement.refundWindowClosesAtMs } } : {}) } };
  }
}
