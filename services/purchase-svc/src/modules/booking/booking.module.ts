// 모듈 조립 파일: booking 포트에 어댑터를 묶는다(층 규칙의 밖. 모든 층을 가져온다, BUILD_ORDER PRF-161·PRF-162).
// 주문 생성 POST /v1/orders와 결제 접수 POST /v1/orders/{orderId}/payment-acceptance다. purchase DB가 없이 뜬 파드는 이 모듈을 넣지 않는다
// (주문 경로를 열지 않는다, payment §2 '넘긴 것').
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, type HotPathMetrics, INTERNAL_TOKEN, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { LoggerOrderLog } from './adapters/order-log.js';
import { type AcceptFunnel, AcceptPayment } from './application/accept-payment.js';
import { CreateOrder } from './application/create-order.js';
import { GetOrder } from './application/get-order.js';
import { GetPaymentStatus } from './application/get-payment-status.js';
import { ListOrders } from './application/list-orders.js';
import { StartPayment } from './application/start-payment.js';
import type {
  AcceptLog,
  BehaviorSignalPublisher,
  BookingNoticeReader,
  BookingNumbers,
  BookingRestrictions,
  AccountContacts,
  ContactRefs,
  IdentityRecheck,
  OrderAcceptReads,
  OrderAcceptWrites,
  MergedAccounts,
  OrderHoldExpiries,
  OrderHoldMarks, OrderHolds,
  OrderHistoryReads,
  OrderLog,
  OrderLookupReader,
  OrderSeatLabels,
  OrderSessions,
  OrderSignals,
  OrderWrites,
  PaymentCheckouts,
  PaymentDepositReader,
  PaymentStatusReads,
  PaymentStatusWaiters,
  PriorityGrants,
  PrioritySeatSales,
  SaleConfigs,
  SeatSlotReads,
  StartPaymentLog,
  StartPaymentReads,
  StartPaymentSignals,
  StartPaymentWrites,
  TicketIssueRequeue,
} from './domain/ports.js';
import { BOOKING_NOTICE_READER, NoticeViewController, NoticeViewTokenGuard } from './inbound/notice-view.controller.js';
import { ORDER_LOOKUP_CONFIGS, ORDER_LOOKUP_READER, OrderLookupController, OrderLookupTokenGuard } from './inbound/order-lookup.controller.js';
import { CONSENT_VERSION_PATTERN, OrdersController } from './inbound/orders.controller.js';
import { ApprovalBasisOrders } from './application/approval-basis.js';
import { InternalApprovalBasisController } from './inbound/internal-approval-basis.controller.js';
import { InternalTicketIssueRequeueController, TICKET_ISSUE_REQUEUE } from './inbound/internal-ticket-issue-requeue.controller.js';
import type { CancellationOrders } from '../refund/index.js';

/**
 * 조립 값. 운영(main.ts)은 writes = DrizzleOrderWrites(purchase DB), holds = inventory RedisOrderHolds, saleConfigs = SeatMapSaleConfigs(LayoutSeatMap),
 * sessions = InventoryOrderSessions(StoredPurchaseSessions·RedisPurchaseSessionStore), identity·contactRefs = identityClientsFromEnv,
 * restrictions = RedisBookingRestrictions(좌석 Redis), signals = PromOrderSignals, log = LoggerOrderLog(서비스 로거)를 넘긴다.
 * 결제 접수(PRF-162)는 accepts = DrizzleOrderAccepts(purchase DB), slots = InventorySeatSlots(inventory RedisSeatSlots)를 더 넘긴다(sessions는 같이 쓴다).
 * 시험은 같은 포트의 대역을 넘긴다
 */
export interface BookingModuleDeps {
  writes: OrderWrites;
  holds: OrderHolds;
  /** 주문 뒤 표시와 예매 제한 해제(BUILD_ORDER HOT-070). 없으면 하지 않는다 */
  holdMarks?: OrderHoldMarks;
  saleConfigs: SaleConfigs;
  sessions: OrderSessions;
  identity: IdentityRecheck;
  contactRefs: ContactRefs;
  /** 계정에 등록한 휴대폰 번호(ADR-0503). 있으면 예매자 번호를 이 값으로 채운다. 없으면 본문 번호(identity 주소 없는 local·ci) */
  accountContacts?: AccountContacts;
  restrictions: BookingRestrictions;
  /** 우선 구매 보류 주문의 권리 확인(GAT-135). 없으면 PRIORITY 홀드 주문을 409로 거절한다 */
  priorityGrants?: PriorityGrants;
  /** 우선 구매 좌석의 활성 판매 행 대조(GAT-135) */
  prioritySeatSales?: PrioritySeatSales;
  /** 팔린 좌석의 권리를 회수하는 고리(운영은 WithdrawPriorityGrant) */
  priorityWithdraw?: (grantId: string) => Promise<unknown>;
  signals: OrderSignals;
  /** 결제 접수의 purchase DB 읽기·쓰기(운영은 DrizzleOrderAccepts 하나가 둘을 구현한다, PRF-162) */
  accepts: OrderAcceptReads & OrderAcceptWrites;
  /** 결제 접수의 회차 슬롯 읽기(세대 키 gen·판매 정지 사본, PRF-162) */
  slots: SeatSlotReads;
  /** 없으면 플랫폼 서비스 로거(PLATFORM_LOGGER)로 LoggerOrderLog를 만든다 */
  log?: OrderLog;
  /** 결제 접수의 보안 로그. 없으면 log가 AcceptLog도 구현하면 그것을, 아니면 서비스 로거로 만든 LoggerOrderLog를 쓴다(PRF-162) */
  acceptLog?: AcceptLog;
  /** 지금 동의 문안 판(PEAKET_ORDER_CONSENT_VERSION, ^[0-9A-Za-z._-]{1,32}$). 틀리면 register가 던진다(시작 실패) */
  consentVersion: string;
  /** 없으면 플랫폼 CLOCK */
  clock?: Clock;
  /**
   * 결제 접수를 커밋한 직후 부를 것(AcceptPaymentDeps.onAccepted, PRF-165). 운영은 Saga 실행기의 kick(OrderSagaRunner.kick)을 넘긴다.
   * 없으면 부르지 않는다(지금 동작 그대로. 실행기가 켜지면 1초 폴링이 줍는다)
   */
  onAccepted?: (orderId: string) => void;
  /** 퍼널 단계 payment_accepted 셈(AcceptPaymentDeps.funnel, OPS-140). 없으면 세지 않는다 */
  funnel?: AcceptFunnel;
  /**
   * 결제 결과 long polling GET /v1/orders/{orderId}/payment-status(PRF-166). 운영(main.ts)은 reads = DrizzlePaymentStatus(purchase DB 쓰기 인스턴스),
   * waiters = PaymentStatusWaitTable(시작 파일이 만들어 켜고 끈다. Saga 실행기·결제 결과 처리기의 onOrderChanged에도 그 notify를 넘긴다)을 넘긴다.
   * 없으면 GetPaymentStatus를 조립하지 않는다(처리기가 404 not-found로 답한다 [정함])
   */
  paymentStatus?: { reads: PaymentStatusReads; waiters: PaymentStatusWaiters; deposits?: PaymentDepositReader };
  /**
   * 결제 시도 시작 POST /v1/orders/{orderId}/payments(PRF-191). 운영(main.ts)은 starts = DrizzleOrderStarts(purchase DB), checkouts = paymentCheckoutsFromEnv,
   * holdExpiries = InventoryOrderHoldExpiries, behavior = KafkaBehaviorSignals(브로커가 없으면 버리는 대역), signals = PromOrderSignals를 넘긴다.
   * 없으면 StartPayment를 조립하지 않는다(처리기가 404 not-found로 답한다 [정함])
   */
  startPayment?: {
    starts: StartPaymentReads & StartPaymentWrites;
    checkouts: PaymentCheckouts;
    holdExpiries: OrderHoldExpiries;
    behavior: BehaviorSignalPublisher;
    signals: StartPaymentSignals;
    /** 없으면 서비스 로거의 LoggerOrderLog */
    log?: StartPaymentLog;
  };
  /**
   * 주문 내역 목록·상세 GET /v1/orders·GET /v1/orders/{orderId}(F-07-2). 운영(start.ts)은 reads = DrizzleOrderHistory(purchase DB),
   * seats = LayoutSeatMap.resolve를 잇는 얇은 어댑터, configs는 saleConfigs, accounts = DrizzleMergedAccounts(계정 묶음)를 넘긴다.
   * 없으면 두 경로가 404다
   */
  orderHistory?: { reads: OrderHistoryReads; seats?: OrderSeatLabels; configs?: SaleConfigs; accounts?: MergedAccounts };
  /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
  hotPath?: HotPathMetrics;
  /** 승인 근거 내부 조회(F-06-3 IR-03). 없으면 그 경로를 열지 않는다 */
  approvalBasis?: { orders: CancellationOrders };
  /** CS '다시 발권' 내부 경로(F-06-3 T3). 없으면 그 경로를 열지 않는다 */
  ticketReissue?: TicketIssueRequeue;
  /** F-06-8 예매번호 일련번호. 없으면 번호 없이 만든다 */
  bookingNumbers?: BookingNumbers;
  /** F-06-8 내부 notice-view 읽기. 없으면 그 경로가 404를 준다 */
  noticeViews?: BookingNoticeReader;
  /** F-04-15 고객 문의의 관련 주문 확인. 없으면 그 경로가 404를 준다 */
  orderLookup?: OrderLookupReader;
}

@Module({})
export class BookingModule {
  /**
   * 컨트롤러 OrdersController와 쓰임새 CreateOrder·AcceptPayment(useFactory: deps + CLOCK + 로그)를 묶는다. 내보내는 것은 없다.
   * AcceptPayment에는 { sessions, reads = accepts, writes = accepts, slots, log = acceptLog(위 기본값 규칙), clock, onAccepted(있을 때만) }을 넘긴다.
   * Saga 실행기(OrderSagaRunner, PRF-165)는 이 모듈이 만들지 않는다: main.ts가 만들어 시작·정지하고 kick을 onAccepted로 넘긴다(Nest 수명과 따로).
   * 결제 결과 long polling의 GetPaymentStatus(PRF-166)는 paymentStatus가 있을 때만 { reads, waiters, clock }으로 만든다. 기다림 표(PaymentStatusWaitTable)도
   * Saga 실행기처럼 main.ts가 만들어 시작·정지한다.
   * @throws Error consentVersion 모양이 틀림(시작 실패)
   */
  static register(deps: BookingModuleDeps): DynamicModule {
    // 시작 때 막는다: 틀린 판으로 뜨면 모든 주문이 422가 된다(빈 글·빈칸·33자 이상·다른 글자)
    if (typeof deps.consentVersion !== 'string' || !CONSENT_VERSION_PATTERN.test(deps.consentVersion)) {
      throw new Error(`동의 문안 판(${CONSENT_VERSION_ENV})은 1~32자의 영문·숫자·._-여야 한다`);
    }
    const { log, acceptLog, clock, accepts, slots, onAccepted, funnel, paymentStatus, startPayment, orderHistory, hotPath, noticeViews, orderLookup, ...ports } = deps;
    const createOrder: Provider = {
      provide: CreateOrder,
      useFactory: (platformClock: Clock, logger?: PlatformLogger) => {
        const orderLog = log ?? (logger ? new LoggerOrderLog(logger) : silentOrderLog);
        return new CreateOrder({ ...ports, log: orderLog, clock: clock ?? platformClock });
      },
      inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
    };
    // 결제 접수(PRF-162). 보안 로그 기본값: acceptLog → log가 AcceptLog이면 그것 → 서비스 로거의 LoggerOrderLog → 아무것도 남기지 않는 대역
    const acceptPayment: Provider = {
      provide: AcceptPayment,
      useFactory: (platformClock: Clock, logger?: PlatformLogger) => {
        const securityLog = acceptLog ?? (isAcceptLog(log) ? log : logger ? new LoggerOrderLog(logger) : silentAcceptLog);
        return new AcceptPayment({
          sessions: ports.sessions,
          reads: accepts,
          writes: accepts,
          slots,
          log: securityLog,
          clock: clock ?? platformClock,
          ...(onAccepted ? { onAccepted } : {}),
          ...(funnel ? { funnel } : {}),
        });
      },
      inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
    };
    // 결제 결과 long polling(PRF-166). 넘긴 것이 있을 때만 조립한다(처리기는 @Optional로 받는다)
    const getPaymentStatus: Provider[] = paymentStatus
      ? [
          {
            provide: GetPaymentStatus,
            useFactory: (platformClock: Clock) =>
              new GetPaymentStatus({ reads: paymentStatus.reads, waiters: paymentStatus.waiters, clock: clock ?? platformClock, ...(paymentStatus.deposits ? { deposits: paymentStatus.deposits } : {}), ...(hotPath ? { hotPath } : {}) }),
            inject: [CLOCK],
          },
        ]
      : [];
    // 결제 시도 시작(PRF-191). 넘긴 것이 있을 때만 조립한다(처리기는 @Optional로 받는다)
    const startPaymentProvider: Provider[] = startPayment
      ? [
          {
            provide: StartPayment,
            useFactory: (platformClock: Clock, logger?: PlatformLogger) =>
              new StartPayment({
                sessions: ports.sessions,
                reads: startPayment.starts,
                writes: startPayment.starts,
                slots,
                saleConfigs: ports.saleConfigs,
                holdExpiries: startPayment.holdExpiries,
                checkouts: startPayment.checkouts,
                behavior: startPayment.behavior,
                signals: startPayment.signals,
                log: startPayment.log ?? (logger ? new LoggerOrderLog(logger) : silentStartLog),
                clock: clock ?? platformClock,
                ...(ports.holdMarks ? { holdMarks: ports.holdMarks } : {}),
              }),
            inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
          },
        ]
      : [];
    // 주문 내역(F-07-2). 넘긴 것이 있을 때만 조립한다(처리기는 @Optional로 받고, 없으면 404다)
    const orderHistoryProviders: Provider[] = orderHistory
      ? [
          {
            provide: ListOrders,
            useFactory: (platformClock: Clock) =>
              new ListOrders({
                reads: orderHistory.reads,
                ...(orderHistory.accounts ? { accounts: orderHistory.accounts } : {}),
                configs: orderHistory.configs ?? ports.saleConfigs,
                clock: clock ?? platformClock,
              }),
            inject: [CLOCK],
          },
          {
            provide: GetOrder,
            useFactory: (platformClock: Clock) =>
              new GetOrder({
                reads: orderHistory.reads,
                ...(orderHistory.accounts ? { accounts: orderHistory.accounts } : {}),
                configs: orderHistory.configs ?? ports.saleConfigs,
                ...(orderHistory.seats ? { seats: orderHistory.seats } : {}),
                clock: clock ?? platformClock,
              }),
            inject: [CLOCK],
          },
        ]
      : [];
    return {
      module: BookingModule,
      controllers: [OrdersController, NoticeViewController, OrderLookupController, ...(deps.approvalBasis ? [InternalApprovalBasisController] : []), ...(deps.ticketReissue ? [InternalTicketIssueRequeueController] : [])],
      providers: [
        createOrder,
        acceptPayment,
        ...getPaymentStatus,
        ...startPaymentProvider,
        ...orderHistoryProviders,
        ...(deps.approvalBasis ? [{ provide: ApprovalBasisOrders, useValue: new ApprovalBasisOrders(deps.approvalBasis.orders) }] : []),
        ...(deps.ticketReissue ? [{ provide: TICKET_ISSUE_REQUEUE, useValue: deps.ticketReissue }] : []),
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        { provide: BOOKING_NOTICE_READER, useValue: noticeViews },
        ...(orderLookup ? [{ provide: ORDER_LOOKUP_READER, useValue: orderLookup }] : []),
        { provide: ORDER_LOOKUP_CONFIGS, useValue: ports.saleConfigs },
        NoticeViewTokenGuard,
        OrderLookupTokenGuard,
      ],
      exports: [],
    };
  }
}

/** 동의 문안 판 환경 값 이름(main.ts가 읽는다) */
export const CONSENT_VERSION_ENV = 'PEAKET_ORDER_CONSENT_VERSION';

/** 서비스 로거도 없을 때(시험 조립)의 로그 대역: 아무것도 남기지 않는다 */
const silentOrderLog: OrderLog = { identityFallback: () => {}, configError: () => {}, payingMarkFailed: () => {} };
/** 결제 접수 보안 로그의 같은 대역 */
const silentAcceptLog: AcceptLog = { attemptMismatch: () => {} };
/** 결제 시도 시작 로그의 같은 대역 */
const silentStartLog: StartPaymentLog = { attemptsExceeded: () => {}, checkoutMisconfigured: () => {}, holdExpiryUnreadable: () => {} };

/** 넘긴 주문 로그가 결제 접수 보안 로그도 구현하는가(LoggerOrderLog·시험 기록 대역) */
const isAcceptLog = (l: OrderLog | undefined): l is OrderLog & AcceptLog => typeof (l as Partial<AcceptLog> | undefined)?.attemptMismatch === 'function';
