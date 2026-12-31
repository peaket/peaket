// 예매 취소 모듈 조립(GAT-070·GAT-080·GAT-120·GAT-130). 운영은 purchase DB·ticket-svc·payment-svc 어댑터를, 시험은 같은 포트의 대역을 넘긴다.
// BAT-425: 지연 환급 계좌 다시 받기(RequestRefundAccount)와 배상 목록·계좌 입력(CompensationService)은 그 포트가 꽂혔을 때만 경로를 연다.
import type { AccountGroups } from './domain/order-owner.js';
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, InternalTokenGuard } from '@peaket/platform';
import { CancelTicket } from './application/cancel-ticket.js';
import { CancelTickets } from './application/cancel-tickets.js';
import { ApprovalRefunds } from './application/approval-refund.js';
import { ApprovalCancellationVoid } from './application/approval-cancellation-void.js';
import { Compensations, RequestCompensationAccount } from './application/compensations.js';
import { EventRefundService } from './application/event-refund-service.js';
import { QuoteCancellation } from './application/quote-cancellation.js';
import { RequestRefundAccount } from './application/request-refund-account.js';
import { GetCancellationDetail } from './application/get-cancellation-detail.js';
import { RefundOps } from './application/refund-ops.js';
import { REAUTH_GATE, type ApprovalCompensations, type CancellationOrders, type CancellationWrites, type CompensationCaseNotice, type CompensationStore, type CompensationPromoters, CompensationTransfer, type ApprovalEntryRecords, ApprovalRefundWrites, type EntryRecords, type EventCancellationLookup, type PaymentCancellations, type PaymentMethodLookup, type PostponementRefunds, type ReauthGate, type RefundAccountWrites, type RefundOpsStore, type SeatReturns, type TicketCancellations } from './domain/ports.js';
import type { BusinessCalendar } from './domain/refund-policy.js';
import { CancellationAccountController, CompensationController } from './inbound/compensation.controller.js';
import { EventRefundController } from './inbound/event-refund.controller.js';
import { ApprovalCancellationVoidController, ApprovalRefundController } from './inbound/approval-refund.controller.js';
import { InternalRefundOpsController } from './inbound/internal-refund-ops.controller.js';
import { TicketCancellationController, unavailableReauth } from './inbound/ticket-cancellation.controller.js';
import { TicketCancellationsController } from './inbound/ticket-cancellations.controller.js';
import { CancellationDetailController } from './inbound/cancellation-detail.controller.js';

export interface RefundModuleDeps {
  orders: CancellationOrders;
  writes: CancellationWrites;
  tickets: TicketCancellations;
  payments: PaymentCancellations;
  seats?: SeatReturns;
  calendar: BusinessCalendar;
  reauth?: ReauthGate;
  /** 회차 취소 일괄 환불(BAT-425). 없으면 내부 HTTP 경로를 열지 않는다 */
  eventRefund?: EventRefundService;
  /** 확정된 회차의 팬 취소·견적은 409 event-cancelled(BAT-420 리뷰 D5). 없으면 확인하지 않는다 */
  eventCancellations?: EventCancellationLookup;
  /** 연기 환급 신청(ADR-0671). 없으면 보통의 취소로만 본다 */
  postponements?: PostponementRefunds;
  /** 연기된 공연에 이미 입장한 표를 가리는 입장 기록 조회(ADR-0671 결정 7) */
  entries?: EntryRecords;
  /** 견적·팬 취소의 가상계좌 판정(BUILD_ORDER GAT-090). 없으면 판정하지 않는다(시험 조립). 시작 조립은 payment-svc gRPC 어댑터를 꽂는다 */
  paymentMethods?: PaymentMethodLookup;
  /** 지연 환급 계좌 다시 받기(BAT-425, ADR-0316). 운영은 같은 DrizzleCancellationWrites다. 없으면 그 경로를 열지 않는다 */
  refundAccountWrites?: RefundAccountWrites;
  /** 배상 행 저장소(compensation 표). 없으면 배상 경로를 열지 않는다 */
  compensationStore?: CompensationStore;
  /** payment-svc 배상 송금(ADR-0317). compensationStore와 함께 있어야 배상 경로를 연다 */
  compensationTransfer?: CompensationTransfer;
  /** 배상금을 돌려받을 파트너를 회차에서 읽는다. 없으면 계좌 입력이 503이다 */
  compensationPromoters?: CompensationPromoters;
  /** 송금 FAILED일 때 CS '배상 대기' 건. 없으면 건을 열지 않는다(로그 대역) */
  compensationNotice?: CompensationCaseNotice;
  /** purchase_refund_account_total{result} */
  refundAccountSignals?: { readonly inc: (result: 'accepted' | 'refunded' | 'pending' | 'rejected' | 'invalid') => void };
  /** purchase_compensation_total{result} */
  compensationSignals?: { readonly inc: (result: 'account_pending' | 'requested' | 'paid' | 'failed' | 'unavailable') => void };
  /** 입장 기록 확인(F-06-3 미성년 계약 취소). 없으면 확인하지 않는다 */
  entryRecords?: ApprovalEntryRecords;
  /**
   * 발권 전(APPROVED) 주문의 시스템 잘못 환불이 시작하는 보상(ADR-0423 결정 7). 운영은 booking DrizzleCompensation이다.
   * 없으면 그 주문의 승인 환급 실행은 409다
   */
  approvalCompensations?: ApprovalCompensations;
  /** 승인 환불의 행 쓰기(ADR-0473). 운영은 writes와 같은 DrizzleCancellationWrites다. 없으면 승인 환불 실행은 409다 */
  approvalWrites?: ApprovalRefundWrites;
  /** 계정 묶음(병합 대응표). 운영은 DrizzleMergedAccounts다. 없으면 같은 계정의 주문만 취소한다(ADR-0566) */
  accounts?: AccountGroups;
  /** 운영 결제 도구 2·3의 티켓 환불 저장소(ADR-0477). 있으면 내부 경로를 연다 */
  refundOpsStore?: RefundOpsStore;
}

@Module({})
export class RefundModule {
  static register(deps: RefundModuleDeps): DynamicModule {
    const providers: Provider[] = [
      {
        provide: QuoteCancellation,
        useFactory: () =>
          new QuoteCancellation({
            orders: deps.orders,
            calendar: deps.calendar,
            ...(deps.eventCancellations ? { eventCancellations: deps.eventCancellations } : {}),
            ...(deps.postponements ? { postponements: deps.postponements } : {}),
            ...(deps.entries ? { entries: deps.entries } : {}),
            ...(deps.paymentMethods ? { paymentMethods: deps.paymentMethods } : {}),
            ...(deps.accounts ? { accounts: deps.accounts } : {}),
          }),
      },
      {
        provide: CancelTicket,
        useFactory: () =>
          new CancelTicket({
            orders: deps.orders,
            calendar: deps.calendar,
            tickets: deps.tickets,
            payments: deps.payments,
            writes: deps.writes,
            ...(deps.seats ? { seats: deps.seats } : {}),
            ...(deps.eventCancellations ? { eventCancellations: deps.eventCancellations } : {}),
            ...(deps.postponements ? { postponements: deps.postponements } : {}),
            ...(deps.entries ? { entries: deps.entries } : {}),
            ...(deps.paymentMethods ? { paymentMethods: deps.paymentMethods } : {}),
            ...(deps.accounts ? { accounts: deps.accounts } : {}),
          }),
      },
      {
        provide: CancelTickets,
        useFactory: (cancel: CancelTicket, clock: Clock) => new CancelTickets({ cancel, now: () => clock.now() }),
        inject: [CancelTicket, CLOCK],
      },
      { provide: REAUTH_GATE, useValue: deps.reauth ?? unavailableReauth },
      InternalTokenGuard,
      {
        provide: ApprovalCancellationVoid,
        useFactory: (clock: Clock) => new ApprovalCancellationVoid({ writes: deps.writes, clock }),
        inject: [CLOCK],
      },
      {
        provide: ApprovalRefunds,
        useFactory: (clock: Clock) => new ApprovalRefunds({
            orders: deps.orders,
            writes: deps.writes,
            tickets: deps.tickets,
            payments: deps.payments,
            clock,
            ...(deps.entryRecords ? { entryRecords: deps.entryRecords } : {}),
            ...(deps.approvalCompensations ? { compensations: deps.approvalCompensations } : {}),
            ...(deps.approvalWrites ? { approvalWrites: deps.approvalWrites } : {}),
          }),
        inject: [CLOCK],
      },
      ...(deps.eventRefund ? [{ provide: EventRefundService, useValue: deps.eventRefund }] : []),
      ...(deps.refundAccountWrites
        ? [
            {
              provide: RequestRefundAccount,
              useFactory: () =>
                new RequestRefundAccount({
                  orders: deps.orders,
                  writes: deps.refundAccountWrites!,
                  payments: deps.payments,
                  ...(deps.accounts ? { accounts: deps.accounts } : {}),
                  ...(deps.reauth ? { reauth: deps.reauth } : {}),
                  ...(deps.refundAccountSignals ? { signals: deps.refundAccountSignals } : {}),
                }),
            },
          ]
        : []),
      ...(deps.compensationStore && deps.compensationTransfer
        ? [
            { provide: Compensations, useFactory: () => new Compensations(deps.compensationStore!) },
            {
              provide: RequestCompensationAccount,
              useFactory: () =>
                new RequestCompensationAccount({
                  store: deps.compensationStore!,
                  transfer: deps.compensationTransfer!,
                  promoters: deps.compensationPromoters ?? { promoterOf: async () => undefined },
                  ...(deps.compensationNotice ? { notice: deps.compensationNotice } : {}),
                  ...(deps.reauth ? { reauth: deps.reauth } : {}),
                  ...(deps.compensationSignals ? { signals: deps.compensationSignals } : {}),
                }),
            },
          ]
        : []),
      {
        provide: GetCancellationDetail,
        useFactory: () => new GetCancellationDetail({ orders: deps.orders, ...(deps.accounts ? { accounts: deps.accounts } : {}) }),
      },
      ...(deps.refundOpsStore
        ? [
            {
              provide: RefundOps,
              useFactory: (clock: Clock) => new RefundOps({ store: deps.refundOpsStore!, clock }),
              inject: [CLOCK],
            },
          ]
        : []),
    ];
    const controllers = [
      TicketCancellationController,
      TicketCancellationsController,
      CancellationDetailController,
      ApprovalRefundController,
      ApprovalCancellationVoidController,
      ...(deps.eventRefund ? [EventRefundController] : []),
      ...(deps.refundAccountWrites ? [CancellationAccountController] : []),
      ...(deps.compensationStore && deps.compensationTransfer ? [CompensationController] : []),
      ...(deps.refundOpsStore ? [InternalRefundOpsController] : []),
    ];
    return { module: RefundModule, controllers, providers };
  }
}
