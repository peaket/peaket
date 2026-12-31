// 예매 취소 Saga(POST /v1/tickets/{ticketId}/cancellation, docs/features/payment.md §4.1, docs/features/transfer-refund.md §3.1, POL-032·POL-038, BUILD_ORDER GAT-080).
// 차례: 주문·결제자 확인 → 견적(공제) → ticket-svc 키 폐기·취소표·양도 확인 → order_cancellation → payment-svc 부분 취소 → 상태.
// ticket-svc가 멈추면 아무것도 쓰지 않는다. 결제사가 결과 모름이면 REFUND_PENDING으로 두고 재시도 큐가 이어 간다.
// 회원 탈퇴(ACCOUNT_WITHDRAWAL)도 이 Saga를 쓴다: 공제는 POL-032, 취소 ID는 표마다 고정 UUID(탈퇴 참여자는 refund/application/account-withdrawal-tickets.ts).
// 환불 계좌 규칙(docs/features/payment.md §6 'purchase-svc 예매 취소', BUILD_ORDER GAT-090): 팬 취소(USER)이고 지금 환급할 취소(입장 시작 전)면 견적 뒤·티켓 단계 앞에서
// 결제 수단을 읽는다. 가상계좌인데 계좌가 없으면 REFUND_ACCOUNT_REQUIRED(422), 읽지 못하면 DEPENDENCY_UNAVAILABLE(503)이고 둘 다 아무것도 쓰지 않는다.
// 입장 시작 뒤 취소·가상계좌가 아닌 결제에 온 계좌는 버리고 접수한다(재시도 큐·Outbox에 계좌가 들어가지 않는다). payment가 REFUND_ACCOUNT_REQUIRED로 답하면
// 행을 계좌 대기(refund_account_required_at, next_refund_at 빔, 재시도 횟수 그대로)로 두고 REFUND_PENDING·refundAccountRequired로 답한다.
import { type AccountGroups, ownsOrder } from '../domain/order-owner.js';
import { REFUND_RETRY_MAX_ATTEMPTS, refundRetryDelayMs, type CancellationOrderView, type CancellationReason, type CancellationRecord, type CancellationStatus, type CancelTicketResult, type PaymentCancelOutcome, type RefundAccount, type TicketCancelAnswer } from '../domain/cancellation.js';
import { type CancellationOrders, type CancellationWrites, type EntryRecords, type EventCancellationLookup, PAYMENT_METHOD_LOOKUP_DEADLINE_MS, type PaymentCancellations, type PaymentMethodLookup, type PostponementRefunds, type SeatReturns, type TicketCancellations } from '../domain/ports.js';
import type { BusinessCalendar, RefundQuote, RefundQuoteResult } from '../domain/refund-policy.js';
import { eventStartsAtOf, ENTRY_CLOSE_SAFE_MS, quoteRefund } from '../domain/refund-policy.js';
import { fixedCancellationId } from '../domain/cancellation-id.js';
import { postponementPathOf } from './postponement-path.js';

export interface CancelTicketInput {
  readonly accountId: string;
  readonly ticketId: string;
  /** 클라이언트 Idempotency-Key(소문자 UUID v4). order_cancellation.id와 결제사 멱등키 재료가 된다 */
  readonly cancellationId: string;
  readonly reason: CancellationReason;
  readonly nowMs: number;
  readonly deadlineMs: number;
  readonly refundAccount?: RefundAccount;
  /** 화면이 견적에서 보여 준 환급액. 지금 금액과 다르면 취소하지 않는다. 없으면 보지 않는다 */
  readonly expectedRefundAmount?: number;
  /** 회차 취소 일괄 환불 요청 ID(BAT-425) */
  readonly eventCancellationRequestId?: string;
}

/**
 * 공제하지 않는 사유(회차 취소·부정 예매·미성년자 계약 취소는 POL-032·POL-038·POL-046).
 * 회원 탈퇴(ACCOUNT_WITHDRAWAL)는 여기 없다: POL-032 공제율을 그대로 쓴다(공제 0원이 아니다, docs/planning/03 §1.5 ①, payment §4.1 '회원 탈퇴 연동', BAT-013)
 */
export function zeroDeductionFor(reason: CancellationReason): boolean {
  return reason === 'FRAUD' || reason === 'EVENT_CANCELLED' || reason === 'EVENT_POSTPONED' || reason === 'MINOR_CONTRACT_CANCEL' || reason === 'EXCEPTION';
}

/** 연기 환급을 입장 기록 확인 뒤로 미룬 취소의 ID. 연기 항목의 ID를 쓰면 나중의 회차 취소가 이 취소를 넘겨받을 때 부딪힌다 */
const deferredCancellationId = (itemCancellationId: string): string => fixedCancellationId(`PostponementRefundAfterEntryClose:${itemCancellationId}`);

/** 티켓 단계 뒤: 이어 갈 취소이거나 여기서 끝난 결과 */
type TicketStep =
  | { readonly kind: 'CONTINUE'; readonly run: CancelTicketInput; readonly quote: RefundQuote; readonly ticketResult: 'REFUND_NOW' | 'REFUND_AFTER_CLOSE' }
  | { readonly kind: 'DONE'; readonly result: CancelTicketResult };

const done = (result: CancelTicketResult): TicketStep => ({ kind: 'DONE', result });

export class CancelTicket {
  constructor(
    private readonly o: {
      readonly orders: CancellationOrders;
      readonly calendar: BusinessCalendar;
      readonly tickets: TicketCancellations;
      readonly payments: PaymentCancellations;
      readonly writes: CancellationWrites;
      readonly seats?: SeatReturns;
      /** 팬 취소(USER)는 주문을 찾은 뒤·티켓 단계 앞에서 확정된 회차면 EVENT_CANCELLED(BAT-420 리뷰 D5). 없으면 확인하지 않는다 */
      readonly eventCancellations?: EventCancellationLookup;
      /** 연기 환급 신청(ADR-0671). 있으면 신청 기간의 팬 취소를 공제 없이 처리한다 */
      readonly postponements?: PostponementRefunds;
      /** 연기된 공연에 이미 입장한 표를 가린다. 없으면 가리지 않는다(환급 전 확인은 환급 실행기가 한다) */
      readonly entries?: EntryRecords;
      /** 팬 취소의 가상계좌 판정. 없으면 판정하지 않고 본문의 계좌를 전처럼 넘긴다(시험·옛 조립) */
      readonly paymentMethods?: PaymentMethodLookup;
      /** 병합한 계정의 옛 주문도 내 주문으로 본다(ADR-0566). 없으면 같은 계정만 본다 */
      readonly accounts?: AccountGroups;
    },
  ) {}

  async execute(i: CancelTicketInput): Promise<CancelTicketResult> {
    const order = await this.o.orders.findByTicket(i.ticketId);
    if (!order) return { status: 'NOT_FOUND' };
    if (!(await ownsOrder(order.payerAccountId, i.accountId, this.o.accounts))) return { status: 'NOT_PAYER' };
    // 같은 취소 ID의 재요청은 견적·티켓 취소·좌석 되돌리기를 다시 하지 않는다. 주문이 이미 REFUNDED여도 처음 결과를 준다
    const existing = await this.o.orders.findCancellation(i.cancellationId);
    if (existing) return this.#replayExisting(existing, order, i);
    // 연기된 회차의 신청 기간이면 같은 절차를 연기 사유로 돈다: 공제 0원이고, 취소 ID는 연기 확정 때 그 표에 정해 둔 것이다(ADR-0671).
    // 바뀐 공연의 입장이 시작된 뒤에는 공제만 없앤 보통의 취소라, 환급은 입장 기록을 확인하는 실행기가 한다(결정 7)
    if (i.reason === 'USER') {
      const path = await postponementPathOf(this.o, order, i);
      if (path?.kind === 'ENTERED') return { status: 'TICKET_ENTERED' };
      if (path?.kind === 'REFUND_NOW') return this.execute({ ...i, reason: 'EVENT_POSTPONED', cancellationId: path.refund.cancellationId, eventCancellationRequestId: path.refund.requestId });
    }
    const zeroDeduction = zeroDeductionFor(i.reason) || (await this.#isPostponementRefund(order, i, i.nowMs));
    // 회차 취소 일괄 환불이 확정된 회차(CANCEL RUNNING·PAUSED·COMPLETED)의 팬 취소는 키를 폐기하기 전에 막는다. 일괄 환불이 공제 없이 돌려주고,
    // 티켓을 끝낸 뒤에 거절하면 키는 폐기됐는데 환급할 행이 없는 표가 생긴다(BAT-420 리뷰 D5, transfer-refund §5 '확정 뒤 팬 취소').
    // 같은 취소 ID의 다시 보냄은 위에서 처음 결과를 준다. 연기 신청 환급 등 팬 취소가 아닌 사유는 막지 않는다
    if (i.reason === 'USER' && this.o.eventCancellations && (await this.o.eventCancellations.confirmed(order.eventId))) return { status: 'EVENT_CANCELLED' };
    if (order.orderStatus !== 'CONFIRMED' && order.orderStatus !== 'PARTIALLY_REFUNDED') return { status: 'ALREADY_ENDED' };
    const q = this.#quoteAt(order, i.nowMs, zeroDeduction);
    if (q.status === 'INVALID_AMOUNT') return { status: 'ALREADY_ENDED' };
    // 견적을 본 뒤 공제가 달라졌으면(날짜가 넘어감, 연기 신청 기간이 끝남) 취소하지 않고 다시 묻게 한다
    if (q.status === 'OK' && i.expectedRefundAmount !== undefined && q.quote.refundAmount !== i.expectedRefundAmount) return { status: 'REFUND_AMOUNT_CHANGED' };
    // 환불 계좌 규칙(Saga 앞): 이 판정이 끝나기 전에는 티켓·좌석·취소 행·결제사를 부르지 않는다
    const checked = await this.#refundAccountFor(i, order, q);
    if (checked.status !== 'OK') return checked;
    const { account } = checked;
    const { refundAccount: _given, ...base } = i;
    const withAccount: CancelTicketInput = account === undefined ? base : { ...base, refundAccount: account };
    // 지금 시각으로 공연이 시작됐으면 새 취소는 없다. 다만 앞 시도가 공연 전에 키만 폐기했을 수 있어, ticket-svc를 행을 바꾸지 않는 확인(replayOnly)으로 불러
    // 팬 취소 기록이 있으면 그 첫 취소로 잇는다(리뷰 B2 보충, docs/features/payment.md §4.1 '공연이 시작된 뒤 다시 누른 경우')
    const replayOnly = q.status === 'EVENT_STARTED';

    // ticket-svc가 행 잠금 안에서 결제자·보유자·진행 중 양도·공연 시작을 다시 본다. 거절이면 아무것도 쓰지 않는다.
    const ticket = await this.o.tickets.cancel({
      orderId: order.orderId,
      ticketIds: [i.ticketId],
      // 표와 좌석에는 산 계정이 적혀 있다(병합해도 고치지 않는다)
      requestedByAccountId: order.payerAccountId,
      cancellationId: i.cancellationId,
      deadlineMs: i.deadlineMs,
      // 취소 사유를 싣는다. ticket-svc는 첫 기록에 남기고, 다른 취소 ID에 첫 팬 취소로 이어 주는 것은 사유 USER 기록뿐이다(다시 보기 R1)
      reason: i.reason,
      ...(replayOnly ? { replayOnly: true } : {}),
    });
    // 확인에서 첫 팬 취소가 없으면(유효한 표·다른 길로 끝난 표·남이 보유) 지금처럼 공연 시작이고 아무것도 쓰지 않는다
    if (replayOnly && typeof ticket !== 'object') return { status: 'EVENT_STARTED' };
    const step = await this.#planAfterTicket(ticket, q, order, withAccount);
    if (step.kind === 'DONE') return step.result;
    const { run, quote, ticketResult } = step;

    // 취소표: 티켓 키를 폐기한 뒤 좌석을 RETURNED로 되돌린다. 이 단계가 실패하면 취소 행을 만들지 않아
    // 같은 취소 ID의 재시도가 티켓 취소(멱등)와 좌석 되돌리기를 다시 한다
    if (this.o.seats) await this.o.seats.returnSold({ eventId: order.eventId, orderId: order.orderId, seatId: order.seatId, accountId: order.payerAccountId, saleEndsAtMs: order.saleEndsAtMs });

    // ticket-svc와 견적이 저마다 아는 입장 시작으로 가르고, 하나라도 입장 뒤라고 하면 미룬다(ADR-0543).
    // 입장이 시작됐지만 공연 시작 전인 취소도 키만 폐기하고 환급은 입장 기록 마감 뒤로 미룬다(ADR-0051 결정 13)
    // 회차 취소는 모두에게 돌려주므로 입장 여부와 관계없이 바로 환급한다(transfer-refund §5).
    // 연기 신청은 키를 폐기한 때가 입장 전이었는지만 본다. 뒤에 이어서 끝내는 동안 입장이 시작됐어도 이 표로는 들어갈 수 없었다
    const postponed = i.reason === 'EVENT_POSTPONED';
    const afterClose = i.reason !== 'EVENT_CANCELLED' && (ticketResult === 'REFUND_AFTER_CLOSE' || (!postponed && quote.refundAfterEntryClose));
    const cancellationId = afterClose && postponed ? deferredCancellationId(run.cancellationId) : run.cancellationId;
    const write = await this.o.writes.create({
      cancellationId,
      orderId: order.orderId,
      ticketId: i.ticketId,
      reason: i.reason,
      daysBefore: quote.daysBefore,
      within24h: quote.within24h,
      deductionBp: quote.deductionBp,
      deductionAmount: quote.deductionAmount,
      refundAmount: quote.refundAmount,
      status: afterClose ? 'REQUESTED' : 'REFUND_PENDING',
      nowMs: i.nowMs,
      ...(afterClose ? { refundDueAtMs: eventStartsAtOf(order.saleEndsAtMs) + ENTRY_CLOSE_SAFE_MS } : {}),
      actor: `account:${i.accountId}`,
      // 미룬 환급은 회차 요청의 실행기가 아니라 입장 기록을 보는 환급 실행기가 맡는다
      ...(i.eventCancellationRequestId !== undefined && !afterClose ? { eventCancellationRequestId: i.eventCancellationRequestId } : {}),
    });
    if (write.status === 'CONFLICT') return { status: 'CONFLICT' };
    if (write.status === 'REPLAYED') return this.#replay(write.state, write.refundAmount, write.refundAttempts, 0, order.orderId, run);

    // 입장 시작 뒤 취소는 키만 폐기하고 환급은 입장 기록 마감 뒤에 한다(ADR-0051 결정 13).
    if (afterClose) return { status: 'ACCEPTED', cancellationId, refundAmount: quote.refundAmount, refundAfterEntryClose: true };

    const payment = await this.o.payments.cancel({
      cancellationId: run.cancellationId,
      orderId: order.orderId,
      amount: quote.refundAmount,
      reason: i.reason,
      ...(run.refundAccount !== undefined ? { refundAccount: run.refundAccount } : {}),
      refundAttempt: 0,
      deadlineMs: i.deadlineMs,
    });
    return this.#settlePayment(run, quote.refundAmount, payment, 1);
  }

  /** 연기 환급을 신청할 수 있는 표를 팬이나 탈퇴가 취소하는가(공제하지 않는다, ADR-0671) */
  async #isPostponementRefund(order: CancellationOrderView, i: CancelTicketInput, atMs: number): Promise<boolean> {
    if (i.reason !== 'USER' && i.reason !== 'ACCOUNT_WITHDRAWAL') return false;
    return (await this.o.postponements?.find({ eventId: order.eventId, ticketId: i.ticketId, nowMs: atMs })) !== undefined;
  }

  /** 견적(공제). atMs = 공제 기준 시각 */
  #quoteAt(order: CancellationOrderView, atMs: number, zeroDeduction: boolean): RefundQuoteResult {
    return quoteRefund({
      ticketPrice: order.ticketPrice,
      eventStartsAtMs: eventStartsAtOf(order.saleEndsAtMs),
      bookedAtMs: order.bookedAtMs,
      nowMs: atMs,
      calendar: this.o.calendar,
      refundFees: order.refundFees,
      zeroDeduction,
      ...(order.entryOpensAtMs !== undefined ? { entryOpensAtMs: order.entryOpensAtMs } : {}),
    });
  }

  /** 환불 계좌 규칙(머리 주석, BUILD_ORDER GAT-090): 결제사로 넘길 계좌를 고른다. 팬 취소가 아니거나 판정 포트가 없으면 본문의 계좌 그대로다 */
  async #refundAccountFor(
    i: CancelTicketInput,
    order: CancellationOrderView,
    q: RefundQuoteResult,
  ): Promise<{ readonly status: 'OK'; readonly account: RefundAccount | undefined } | { readonly status: 'DEPENDENCY_UNAVAILABLE' } | { readonly status: 'REFUND_ACCOUNT_REQUIRED' }> {
    if (i.reason !== 'USER' || !this.o.paymentMethods) return { status: 'OK', account: i.refundAccount };
    const refundNow = q.status === 'OK' && !q.quote.refundAfterEntryClose;
    if (!refundNow) return { status: 'OK', account: undefined };
    let virtualAccount: boolean;
    try {
      virtualAccount = await this.o.paymentMethods.virtualAccountPaid({ orderId: order.orderId, deadlineMs: PAYMENT_METHOD_LOOKUP_DEADLINE_MS });
    } catch {
      return { status: 'DEPENDENCY_UNAVAILABLE' };
    }
    if (!virtualAccount) return { status: 'OK', account: undefined };
    return i.refundAccount === undefined ? { status: 'REFUND_ACCOUNT_REQUIRED' } : { status: 'OK', account: i.refundAccount };
  }

  /**
   * 티켓 단계의 답으로 이어 갈 취소(run)·견적·티켓 단계 결과를 정한다. 여기서 끝나면 DONE이다.
   * 앞 시도가 티켓 단계만 마친 팬 취소를 새 키로 다시 누른 것이면 첫 취소 ID로 잇는다
   */
  async #planAfterTicket(ticket: TicketCancelAnswer, q: RefundQuoteResult, order: CancellationOrderView, i: CancelTicketInput): Promise<TicketStep> {
    if (typeof ticket === 'object') {
      // 리뷰 B2(docs/features/payment.md §4.1 '앞 시도가 티켓 단계만 마친 팬 취소 잇기'): ticket-svc가 그 표의 키를 폐기한 팬 취소(K1)를 알려 왔다.
      // 결제자 확인은 execute가 했다. K2가 아니라 K1로 좌석·취소 행·환급을 마치고, 공제 기준 시각은 K1이 키를 폐기한 시각이다
      const run = { ...i, cancellationId: ticket.firstCancellationId };
      const before = await this.o.orders.findCancellation(run.cancellationId);
      if (before) return done(await this.#replayExisting(before, order, run));
      const atFirst = this.#quoteAt(order, ticket.firstCancelledAtMs, await this.#isPostponementRefund(order, i, ticket.firstCancelledAtMs));
      if (atFirst.status === 'EVENT_STARTED') return done({ status: 'EVENT_STARTED' });
      if (atFirst.status === 'INVALID_AMOUNT') return done({ status: 'ALREADY_ENDED' });
      return { kind: 'CONTINUE', run, quote: atFirst.quote, ticketResult: ticket.firstResult };
    }
    if (q.status !== 'OK') return done({ status: 'EVENT_STARTED' });
    if (ticket === 'NOT_PAYER_HOLDER') return done({ status: 'TICKET_NOT_HELD' });
    if (ticket === 'TRANSFER_PENDING') return done({ status: 'TRANSFER_PENDING' });
    if (ticket === 'EVENT_STARTED') return done({ status: 'EVENT_STARTED' });
    // 팬 취소가 아닌 길(운영자 취소·무효)이 먼저 끝냈다: 좌석 되돌리기·취소 행·결제사 호출을 하지 않는다(같은 취소 ID의 재요청은 ticket-svc가 처음 결과를 준다)
    if (ticket === 'ALREADY_CANCELLED') return done({ status: 'ALREADY_ENDED' });
    return { kind: 'CONTINUE', run: i, quote: q.quote, ticketResult: ticket };
  }

  /** 결제사 답을 취소 행에 적고 결과를 만든다. attempts = 이번까지의 환급 시도 수(실패 표시·다음 재시도의 셈) */
  async #settlePayment(i: CancelTicketInput, refundAmount: number, payment: PaymentCancelOutcome, attempts: number): Promise<CancelTicketResult> {
    if (payment === 'CANCELLED') {
      await this.o.writes.updateStatus({ cancellationId: i.cancellationId, status: 'REFUNDED', nowMs: i.nowMs });
      return { status: 'ACCEPTED', cancellationId: i.cancellationId, refundAmount, refundAfterEntryClose: false };
    }
    if (payment === 'REFUND_ACCOUNT_REQUIRED') return this.#awaitAccount(i, refundAmount);
    // 결과 모름·재시도 대기·업무 거절은 모두 환급 대기다. 업무 거절은 바로, 결과 모름은 재시도 뒤
    // 다 쓰면 CS 처리함 '환급 실패'로 넘긴다(refund_failed_at, transfer-refund §7.1). 회차 취소 요청 행은 표시하지 않는다(아래 #recordUnrefunded)
    await this.#recordUnrefunded(i, attempts, payment);
    return { status: 'REFUND_PENDING', cancellationId: i.cancellationId, refundAmount, payment };
  }

  /**
   * 결제사가 환급하지 않은 시도(결과 모름·재시도 대기·업무 거절)를 행에 적는다. 업무 거절·시도 상한이면 실패 표시(refund_failed_at, CS '환급 실패' 대상)이고
   * 그 밖은 다음 재시도 시각이다. 회차 취소 요청 ID가 달린 행(연기 신청 환급)은 실패 표시를 쓰지 않고 시도 수·마지막 결과만 적는다(다시 보기 2 N7,
   * transfer-refund §5 '주인'): 그 행은 일괄 환불 실행기만 결제사로 보내고, 거절 답을 받은 일괄 환불이 항목을 FAILED로 끝내는 트랜잭션에서 실패를 표시한다.
   * 그 행은 마감 뒤 환급 실행기가 집지 않으므로(K1) 다음 재시도 시각은 쓰이지 않는다
   */
  async #recordUnrefunded(i: CancelTicketInput, attempts: number, payment: 'PENDING' | 'UNKNOWN' | 'REJECTED'): Promise<void> {
    const failed = (payment === 'REJECTED' || attempts >= REFUND_RETRY_MAX_ATTEMPTS) && i.eventCancellationRequestId === undefined;
    if (failed) {
      await this.o.writes.markRefundFailed({ cancellationId: i.cancellationId, attempts, lastError: payment, nowMs: i.nowMs });
      return;
    }
    await this.o.writes.scheduleRefundRetry({ cancellationId: i.cancellationId, attempts, nextRetryAtMs: i.nowMs + refundRetryDelayMs(attempts), lastError: payment, nowMs: i.nowMs });
  }

  /**
   * 계좌 대기(BUILD_ORDER GAT-090, docs/features/payment.md §6 '계좌 대기'): 행에 refund_account_required_at을 쓰고 next_refund_at을 비운다. 재시도 횟수·실패 표시는 그대로다.
   * CS '환불 대기' 건은 마감 뒤 환급 실행기의 틱 끝 다시 열기가 연다. 표시 포트가 없는 대역은 실패 표시(CS 대상)로 대신한다
   */
  async #awaitAccount(i: CancelTicketInput, refundAmount: number): Promise<CancelTicketResult> {
    if (this.o.writes.markRefundAccountRequired) await this.o.writes.markRefundAccountRequired({ cancellationId: i.cancellationId, nowMs: i.nowMs });
    else await this.o.writes.markRefundFailed({ cancellationId: i.cancellationId, attempts: 0, lastError: 'REFUND_ACCOUNT_REQUIRED', nowMs: i.nowMs });
    return { status: 'REFUND_PENDING', cancellationId: i.cancellationId, refundAmount, payment: 'REFUND_ACCOUNT_REQUIRED', refundAccountRequired: true };
  }

  /** 이미 있는 취소 행의 재요청. 다른 주문·티켓의 취소 ID면 CONFLICT다 */
  async #replayExisting(existing: CancellationRecord, order: CancellationOrderView, i: CancelTicketInput): Promise<CancelTicketResult> {
    if (existing.orderId !== order.orderId || existing.ticketId !== i.ticketId) return { status: 'CONFLICT' };
    return this.#replay(existing.state, existing.refundAmount, existing.refundAttempts, existing.refundAttempt ?? 0, order.orderId, i, existing.refundAccountRequired === true);
  }

  /**
   * 같은 취소 ID의 재요청. REFUND_PENDING이면 같은 멱등키로 결제사를 다시 부르고, 끝난 취소는 처음 결과를 준다.
   * 다시 누름은 계좌를 넘기지 않는다(같은 멱등키에는 첫 본문만, docs/features/payment.md §6 '구현에서 정한 것' ⑥, BAT-420-rest 리뷰 반영 RV-02).
   * 계좌 대기 행(refund_account_required_at 있음)은 payment를 부르지 않고 실패 표시 없이 계좌 대기 답을 다시 준다(RV-03, '계좌 대기' 끝). 다른 계좌를 받는 길은 GAT-130이다
   */
  async #replay(state: CancellationStatus, refundAmount: number, refundAttempts: number, refundAttempt: number, orderId: string, i: CancelTicketInput, accountWaiting = false): Promise<CancelTicketResult> {
    // CS가 무효로 끝낸 취소는 되살리지 않는다
    if (state === 'VOIDED') return { status: 'CONFLICT' };
    if (state === 'REFUND_PENDING' && accountWaiting) {
      return { status: 'REFUND_PENDING', cancellationId: i.cancellationId, refundAmount, payment: 'REFUND_ACCOUNT_REQUIRED', refundAccountRequired: true };
    }
    if (state === 'REFUND_PENDING') {
      const payment = await this.o.payments.cancel({
        cancellationId: i.cancellationId,
        orderId,
        amount: refundAmount,
        reason: i.reason,
        refundAttempt,
        deadlineMs: i.deadlineMs,
      });
      return this.#settlePayment(i, refundAmount, payment, refundAttempts + 1);
    }
    return {
      status: 'REPLAYED',
      cancellationId: i.cancellationId,
      refundAmount,
      refundAfterEntryClose: state === 'REQUESTED',
    };
  }
}
