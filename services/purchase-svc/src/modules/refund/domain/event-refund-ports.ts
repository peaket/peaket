// 회차 취소 일괄 환불의 포트(BAT-425 GAT-120·GAT-130, 정본 docs/features/transfer-refund.md §5).
// 도메인은 DB·HTTP·gRPC를 모른다: 바깥과 이야기하는 일은 모두 여기 인터페이스 뒤의 어댑터가 맡는다.
// `?`가 붙은 선택 메서드는 대역이 없으면 그 기능만 하지 않는다(옛 조립·단위 시험이 그대로 돈다).
import type { EventRefundHoldInput, EventRefundHoldState } from './event-refund-hold.js';
import type { CompensationRow } from './compensation.js';
import type { CancellationConfigs } from './ports.js';
import type { PgTokenBuckets } from './pg-token-bucket.js';
import type { OnsaleDeferral, OnsaleOpen, OnsaleWindow } from './onsale-deferral.js';
import type {
  CompensationOrder,
  EventCancellationRequest,
  EventRefundAttempt,
  EventRefundAttemptOutcome,
  EventRefundFault,
  EventRefundItem,
  EventRefundKind,
  EventRefundTarget,
  EventRefundWindowStats,
  RefundPgProvider,
} from './event-refund.js';

/** 환불 대상 읽기 포트. 대상은 결제 완료·부분 환불 주문의 발권된 티켓이다 */
export interface EventRefundTargets {
  /**
   * 그 회차의 환불 대상(결제 완료·부분 환불 주문의 발권된 티켓). 이미 진행 중인 취소는 뺀다. 다만 입장 시작 뒤 보류(REQUESTED)된 취소의 표는
   * 넣고 그 행 ID를 pendingCancellationId로 싣는다(BAT-420 GAT-110 E, 보류 취소 전환). 진행 중 회차 취소 요청이 남긴 환급 대기(REFUND_PENDING) 행의
   * 표도 넣는다(그 요청의 결과 모름 항목을 다시 부를 수 있게)
   */
  list(eventId: string): Promise<readonly EventRefundTarget[]>;
}

/** 요청·항목·진행률 저장소 포트. 쓰기는 조건부여서 겹친 실행기가 남의 상태를 덮지 않는다 */
export interface EventRefundStore {
  find(requestId: string): Promise<EventCancellationRequest | undefined>;
  /**
   * 요청과 대상 항목을 한 트랜잭션에 만든다. 같은 requestId가 있으면 REPLAYED다. 팬 알림 Outbox도 같은 트랜잭션에 넣는다.
   * extra.deductionGaps는 확정 때 찾은 공제 차액 대상 취소 ID다. 같은 트랜잭션에서 그 행에 deduction_gap_at·deduction_gap_request_id를 쓴다
   * (이미 표시한 행은 그대로, 웨이브 끝 리뷰 C2·S1, transfer-refund §5 '그래도 남는 건'). CS 건은 일괄 환불 실행기 틱이 연다.
   * extra.compensations는 확정 때 만드는 배상 행이다(BAT-425, ADR-0317). 같은 요청·주문은 유일 인덱스가 한 행으로 막는다
   */
  create(
    request: EventCancellationRequest,
    items: readonly EventRefundItem[],
    outbox?: readonly EventRefundOutboxMessage[],
    extra?: { readonly deductionGaps?: readonly string[]; readonly compensations?: readonly CompensationRow[] },
  ): Promise<EventCancellationRequest>;
  /** 진행률·상태·일시정지 표시를 통째로 바꾼다. 서비스의 진행률 쓰기는 W9-fix1 N8부터 updateLocked만 쓴다(겹친 쓰기가 남의 멈춤을 지우지 않게) */
  update(request: EventCancellationRequest): Promise<void>;
  /** 실행 중(RUNNING·REFUND_WINDOW)일 때만 진행률을 바꾼다. 그 사이 PAUSED가 됐으면 덮지 않고 false */
  updateActive(request: EventCancellationRequest): Promise<boolean>;
  /**
   * W9-fix1 N8(transfer-refund §5 '멈춤 표시는 합쳐 쓴다'): 요청 행을 FOR NO KEY UPDATE로 잠근 트랜잭션에서 지금 행을 읽어 동기 함수 next를 부르고,
   * 돌려준 값을 쓴다. undefined면 쓰지 않는다. 행이 없으면 undefined. 쓴 값을 돌려준다. 서비스의 진행률 쓰기(실행 끝·멈춤·재개·창 닫기)는 모두 이 길이다
   */
  updateLocked(requestId: string, next: (current: EventCancellationRequest) => EventCancellationRequest | undefined): Promise<EventCancellationRequest | undefined>;
  items(requestId: string): Promise<readonly EventRefundItem[]>;
  /**
   * 항목 상태를 바꾸고, 같은 트랜잭션에 팬 알림 Outbox를 남길 수 있다. 끝난 상태(REFUNDED·FAILED·NOT_APPLIED)와 잡힌 항목은 덮지 않는다(웨이브 끝 리뷰 K2).
   * 쓰지 않았으면 false다(Outbox·행 표시도 남기지 않는다). 대역은 돌려주지 않아도 된다(쓴 것으로 본다)
   */
  updateItem(
    item: EventRefundItem,
    outbox?: readonly EventRefundOutboxMessage[],
    /**
     * cancellationFailure: 항목이 FAILED로 끝나면 같은 트랜잭션에서 그 취소 행(이 요청이 만들거나 전환한 REFUND_PENDING 행만)에 refund_failed_at·refund_last_error를 쓴다(웨이브 끝 리뷰 K1·C1).
     * deductionGap: 전환에서 지거나 겹친 항목의 차액 대상 행에 deduction_gap_at·deduction_gap_request_id를 쓴다(웨이브 끝 리뷰 C2·S1)
     */
    extra?: {
      readonly cancellationFailure?: { readonly lastError: string };
      readonly deductionGap?: { readonly cancellationId: string; readonly requestId: string };
      /** 다시 보기 2 N2: 항목을 FAILED로 끝내는 같은 트랜잭션에서 event_refund_item.failure_case_at(일괄 환불 실패 건을 열 대상)을 쓴다. 차액 건으로 대신한 항목에는 싣지 않는다 */
      readonly failureCase?: true;
      /** 항목을 ACCOUNT_PENDING으로 끝내는 같은 트랜잭션에서 그 취소 행(REFUND_PENDING)에 refund_account_required_at을 쓰고 next_refund_at을 비운다(BUILD_ORDER GAT-090) */
      readonly accountPending?: true;
    },
  ): Promise<boolean | void>;
  /** 연기 신청을 조건부로 넣는다. 이미 신청했거나 창이 닫혀 NOT_APPLIED면 false다(신청·창 닫기 경합을 행 잠금으로 가른다) */
  markApplied(requestId: string, ticketId: string, appliedAtMs: number): Promise<boolean>;
  /** 신청하지 않은 항목만 NOT_APPLIED로 끝낸다. 그 사이 신청이 들어왔으면 false다 */
  markNotApplied(requestId: string, ticketId: string): Promise<boolean>;
  /**
   * 아직 끝나지 않은 요청(실행·멈춤·신청 창)을 요청 ID 차례로 준다. after가 있으면 그 요청 다음부터다.
   * 백그라운드 실행기가 틱마다 이어서 돌려 본다(멈춘 요청은 쓸어 담기만 한다, BAT-420)
   */
  activeRequests(limit: number, after?: string): Promise<readonly EventCancellationRequest[]>;
  /**
   * F-07-8(ADR-0380 결정 2): 정산 알리기 상태(보류 열기·완료를 받은 시각, 다시 부를 시각, 잇따른 실패 수). 행이 없으면 undefined.
   * 선택 메서드다(없는 대역은 정산 알리기를 Start 안에서 한 번만 하고 다시 하지 않는다)
   */
  settlementNotice?(requestId: string): Promise<EventRefundSettlementNotice | undefined>;
  /** 정산 알리기 상태를 통째로 쓴다(요청 행의 settlement_* 칸만, 진행률·updated_at은 건드리지 않는다) */
  markSettlementNotice?(requestId: string, state: EventRefundSettlementNotice): Promise<void>;
  /** 정산 완료를 아직 보내지 않았고(REJECTED 빼고) 다시 부를 시각이 지났거나 빈 요청(오래된 차례) */
  settlementNoticesDue?(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]>;
  /**
   * GAT-120 잔여(ADR-0404): 온세일 미룸 두 칸(onsale_deferred_since·until)만 쓴다. undefined면 두 칸을 비운다. 진행률·updated_at은 건드리지 않는다.
   * 선택 메서드다(없는 대역은 미룸을 남기지 않아 틱마다 달력을 다시 보고, 70분 상한을 세지 못한다)
   */
  markOnsaleDeferral?(requestId: string, deferral: OnsaleDeferral | undefined): Promise<void>;
  /** 그 요청에서 지금 처리할 수 있는 항목(신청됨·PENDING/UNKNOWN·next_attempt_at <= now)을 준다 */
  dueItems(requestId: string, nowMs: number, limit: number): Promise<readonly EventRefundItem[]>;
  /** 신청 창의 기한이 지났고 아직 창 닫기를 하지 않은 연기 요청을 찾는다(신청 창 상태이거나, 신청하지 않은 항목이 남았다) */
  dueWindowClosures(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]>;
}

/** 결제사 호출 기록. 자동 정지의 1분 창·연속 실패·실패 금액을 센다 */
export interface EventRefundAttemptStore {
  record(attempt: EventRefundAttempt): Promise<void>;
  window(pg: RefundPgProvider, sinceMs: number): Promise<EventRefundWindowStats>;
  /** 최근 시도(재개 조건, F-07-15 I-06): 호출·실패를 결제사별로 센다. REJECT는 어느 쪽도 아니다 */
  recent(sinceMs: number): Promise<readonly { pg: RefundPgProvider; outcome: EventRefundAttemptOutcome; atMs: number }[]>;
  /** 결제사 전체의 1분 창. 업무 거절률은 작업 전체를 멈추므로 결제사 몫과 따로 센다 */
  windowAll(sinceMs: number): Promise<EventRefundWindowStats>;
  consecutiveFailures(pg: RefundPgProvider): Promise<number>;
}

/**
 * 표 한 장을 환불하는 포트(회차 취소 전용 취소기, 연기는 예매 취소 Saga). 성공·재시도·실패를 돌려준다.
 * NOT_SENT는 결제사로 보내기 전의 실패(티켓 단계 등, BAT-420 GAT-110 E7)라 결제사 호출 기록·자동 정지에 넣지 않고 재시도한다
 */
export interface EventRefundCanceller {
  cancel(
    target: EventRefundTarget,
    q: {
      readonly requestId: string;
      /** 그 요청의 회차(ticket-svc 표 끝내기가 다른 회차 표를 막는 데 쓴다, BAT-420) */
      readonly eventId?: string;
      readonly cancellationId: string;
      readonly reason: 'EVENT_CANCELLED' | 'EVENT_POSTPONED';
      readonly nowMs: number;
      readonly deadlineMs: number;
    },
    /** ACCOUNT_PENDING: payment가 REFUND_ACCOUNT_REQUIRED로 답했다(가상계좌 결제의 계좌 대기, 결제사로 돈이 나가지 않음, BUILD_ORDER GAT-090) */
  ): Promise<{ readonly status: 'REFUNDED' | 'REFUND_PENDING' | 'FAILED' | 'ACCOUNT_PENDING'; readonly error?: string } | { readonly status: 'NOT_SENT'; readonly error: string }>;
}

/** 실패 건을 CS 처리함 '환급 실패'로 잇는 포트 */
export interface EventRefundFailureNotice {
  open(q: {
    readonly requestId: string;
    readonly orderId: string;
    readonly ticketId: string;
    readonly cancellationId: string;
    readonly attempts: number;
    readonly lastError: string;
    readonly nowMs: number;
  }): Promise<void>;
}

/** 자동 정지·창 닫힘을 ops-svc 경보로 남기는 포트(SEV2). 실패해도 환급 상태는 그대로다 */
export interface EventRefundAlert {
  raise(q: {
    readonly requestId: string;
    readonly eventId: string;
    readonly pg?: RefundPgProvider;
    readonly reason: string;
    readonly severity: 'SEV2' | 'SEV3';
    readonly detail: Record<string, unknown>;
    readonly nowMs: number;
  }): Promise<void>;
}

/** 팬 알림 Outbox 한 줄(trade.orders). 실제 발송은 core-svc notify가 맡는다 */
export interface EventRefundOutboxMessage {
  readonly topic: string;
  readonly key: string;
  readonly payload: Uint8Array;
}

/** 확정 안내에 함께 싣는 값 */
export interface ConfirmedNoticeFacts {
  /** 주문별 배상금(배상 대상 주문만) */
  readonly compensationByOrder?: ReadonlyMap<string, number>;
  /** 연기하기 전의 시작 시각(연기에만, 알 때만) */
  readonly originalStartsAtMs?: number;
}

/** 환불 완료·실패·연기 안내를 팬 알림 경로(Outbox)로 남기는 포트 */
export interface EventRefundFanNotifier {
  /** 회차 취소·연기 확정. 대상 주문마다 한 줄이고, 그 주문의 대상 표를 모두 싣는다 */
  confirmed(request: EventCancellationRequest, targets: readonly EventRefundTarget[], nowMs: number, facts?: ConfirmedNoticeFacts): readonly EventRefundOutboxMessage[];
  /** 한 장의 환급 완료 */
  refunded(request: EventCancellationRequest, item: EventRefundItem, target: EventRefundTarget | undefined, nowMs: number): EventRefundOutboxMessage;
  /** 한 장의 환급 실패(CS REFUND_FAILED와 별개로 팬에게도 알린다). 대상에서 사라진 표는 다른 길이 이미 끝냈으므로 알리지 않는다(undefined) */
  failed(request: EventCancellationRequest, item: EventRefundItem, target: EventRefundTarget | undefined, nowMs: number): EventRefundOutboxMessage | undefined;
}

/** ticket-svc TicketTransferService.WithdrawTransfersForEvent(F-05-11, R-T25 ③). 실패·시간 초과는 던진다 */
export interface EventTransferWithdrawals {
  withdrawForEvent(q: { readonly eventId: string; readonly postponedToMs?: number; readonly nowMs: number }): Promise<{ readonly withdrawn: readonly string[] }>;
}

/** 그 회차에서 지금 팔려 있는 매표소 판매(미리보기가 센다, ADR-0692) */
export interface WalkupSalesInEvent {
  soldIn(eventId: string): Promise<readonly { readonly tickets: number; readonly amount: number }[]>;
}

export interface EventRefundServiceDeps {
  readonly store: EventRefundStore;
  readonly targets: EventRefundTargets;
  /** 없으면 미리보기에 매표소 판매가 없다 */
  readonly walkups?: WalkupSalesInEvent;
  readonly canceller: EventRefundCanceller;
  readonly notice?: EventRefundFailureNotice;
  /** 자동 정지·창 닫힘을 ops-svc에 남긴다. 없으면 로그만 남긴다 */
  readonly alert?: EventRefundAlert;
  /** 팬 알림 Outbox. 없으면 알림을 남기지 않는다 */
  readonly fanNotifier?: EventRefundFanNotifier;
  /** 결제사 호출 기록. 없으면 자동 정지를 세지 않는다 */
  readonly attempts?: EventRefundAttemptStore;
  /** 그 결제사의 서킷이 열렸는지. 없으면 열리지 않은 것으로 본다 */
  readonly circuitOpen?: (pg: RefundPgProvider) => boolean;
  /** 결제사 서킷이 열려 그 몫을 멈춘 수(event_refund_circuit_pause_total{pg}, BAT-425, R-T45) */
  readonly circuitPauses?: { inc(pg: RefundPgProvider): void };
  readonly nowMs: () => number;
  readonly deadlineMs: () => number;
  /** 한 번에 결제사에 보내는 수. 기본 8 [가정] */
  readonly concurrency?: number;
  /** Start가 요청을 만든 뒤 바로 처리하는 최대 건수. 나머지는 백그라운드 실행기가 이어 간다 */
  readonly firstBatch?: number;
  /** 백그라운드 실행기가 한 요청에서 한 번에 처리하는 최대 건수. 기본 200 [가정] */
  readonly batchSize?: number;
  /** 확정 뒤 끝난 주문 쓸어 담기(BAT-420 GAT-110 H, ADR-0280 결정 4). 없으면(옛 조립) 쓸어 담지 않는다. 운영 조립은 꼭 넣는다 */
  readonly items?: EventRefundItemAdder;
  /** 끝나지 않은 주문이 있으면 COMPLETED로 가지 않는다(ADR-0280 결정 5). 없으면 완료를 미루지 않는다 */
  readonly openOrders?: EventOpenOrders;
  /** 회차 취소 요청 중 보류 취소의 환급 미룸(BAT-420 몫 D, gRPC SetEventRefundHold). 없으면 setHold가 실패한다 */
  readonly holds?: EventRefundHolds;
  /** 확정 때 남는 공제 차액 대상(입장 시작 뒤 공제하고 결제사로 보낸 사용자 취소). 없으면 찾지 않는다 */
  readonly gaps?: DeductionGapCancellations;
  /**
   * F-05-11 연기(POSTPONE) 확정 시작 때 ticket-svc WithdrawTransfersForEvent를 한 번 부른다.
   * 실패하면 EventRefundError('UNAVAILABLE')로 끝나 아무것도 쓰지 않는다. 없으면 부르지 않는다(옛 조립·단위 시험)
   */
  readonly transfers?: EventTransferWithdrawals;
  /** 남는 차액의 CS 처리함 건(REFUND_FAILED, category DEDUCTION_GAP) */
  readonly gapNotice?: DeductionGapNotice;
  /** 보충 2: 차액 대상의 입장 시작 시각은 대상 표가 아니라 회차 판매 설정(entryOpensAtMs)에서 읽는다(대상 0이어도 찾는다). 없으면 차액을 찾지 않는다 */
  readonly configs?: CancellationConfigs;
  /** 보충 2: 설정에 입장 시작이 없어 차액을 찾지 않을 때의 경고 등. 없으면 남기지 않는다 */
  readonly log?: { warn(o: object, msg: string): void; info?(o: object, msg: string): void };
  /**
   * 웨이브 끝 리뷰 K2: 항목 처리 전 주문 단위 잡기와 조건부 끝내기(transfer-refund §5 '일괄 환불 항목의 주인과 겹침 막기'). 운영 조립(start·relay)에는 꼭 넣는다.
   * 없으면(단위 시험·옛 조립) 한 프로세스 안에서만 겹침을 막고 끝내기는 store.updateItem(끝난 상태를 덮지 않음)이다
   */
  readonly claims?: EventRefundClaims;
  /**
   * 웨이브 끝 리뷰 C2·S1·다시 보기 2 N1·N2: 확정·항목 끝내기 트랜잭션에서 표시한 일괄 환불 실패 건(failure_case_at)·차액 건(deduction_gap_at)을
   * runDue 틱 끝에서 그 차례로 행마다 따로 연다(2xx를 받은 행만 연 시각을 쓴다, 5초 [가정] 예산·잇따른 무응답 멈춤). 꽂히면 처리 중에는 ops-svc를 부르지 않는다.
   * 없으면(옛 조립) 건을 표시와 함께 곧바로 연다(행마다 따로, 실패해도 나머지는 연다)
   */
  readonly csOutbox?: Pick<CsCaseOutbox, 'pendingGaps' | 'markGapOpened' | 'pendingItemFailures' | 'markItemFailureOpened'>;
  /**
   * 웨이브 끝 리뷰 C2: 지표 purchase_cs_case_open_failures_total{kind}. CS 건 열기가 실패한 행마다 하나.
   * 다시 보기 2 N1·N2: kind에 REFUND_FAILED·EVENT_REFUND_FAILED, 틱의 다시 열기를 멈추면 cut(purchase_cs_case_reopen_cut_total{reason})
   */
  readonly csCaseOpenFailures?: CsCaseOpenSignals;
  /**
   * 회차 취소가 확정된 뒤 발권 대기(APPROVED) 주문을 보상 세 걸음 큐에 넣는다(BAT-011, PRF-173, ADR-0354 결정 3).
   * 없으면 넣지 않는다(옛 조립·단위 시험). 큐는 그 회차에서 새로 만든 보상 행 수를 준다
   */
  readonly compensation?: { queue(eventId: string): Promise<number> };
  /**
   * F-07-8(ADR-0380 결정 1~3): payment-svc 정산 다시 계산 알리기. Start 커밋 뒤 보류 열기를 한 번, 요청이 COMPLETED가 된 뒤(또는 확정 + 3영업일 [가정]) 완료를 한 번 부른다.
   * 실패는 확정·환급을 막지 않고 실행기 틱이 1분 → 5분 → 15분, 그 뒤 15분마다 [가정] 다시 부른다. 없으면 알리지 않는다
   */
  readonly settlement?: SettlementRecalculationPort;
  /** F-07-8 I-07(R-T52): 결제사 몫마다 토큰 버킷. 결제사로 보내기 직전에 토큰을 기다린다. 없으면 기다리지 않는다 */
  readonly buckets?: PgTokenBuckets;
  /** F-07-8 I-06(R-T47 ③): 틱 끝의 배상 송금 결과 확정(RefreshCompensationTransfers). 없으면 하지 않는다 */
  readonly compensationRefresh?: { run(limit?: number): Promise<{ paid: number; failed: number; pending: number }> };
  /**
   * GAT-120 잔여(ADR-0404, ADR-0069 결정 10): 대형·중형 온세일 윈도우 달력. 새 묶음(Start 첫 묶음·재개·신청·창 닫기·실행기 틱)을 시작하기 전에 보고,
   * 창 안이면 미룸을 남기고 묶음을 시작하지 않는다. 이미 시작한 묶음은 끝낸다. 없으면 미루지 않는다
   */
  readonly onsaleCalendar?: EventRefundOnsaleCalendar;
  /** 관제가 일괄 환불의 새 묶음을 멈췄는가(명령 9). 이미 보낸 환급은 끝까지 본다 */
  readonly isBatchPaused?: () => boolean;
}

// ---- GAT-120 잔여: 온세일 윈도우 미루기(ADR-0404, docs/devops.md §8.2 '배경 작업 미루기') ----

/** 온세일 오픈 일정 원천(core-svc GET /internal/v1/events/onsale-opens, [fromMs, untilMs)). 실패·시간 초과·꼴 틀림은 던진다 */
export interface OnsaleOpensSource {
  opensBetween(fromMs: number, untilMs: number): Promise<readonly OnsaleOpen[]>;
}

/** 달력 한 번 읽기의 결과. degraded면 원천을 읽지 못해 마지막으로 읽은 일정(known)이나 빈 일정(!known)으로 판정한 것이다 */
export interface OnsaleCalendarRead {
  readonly window?: OnsaleWindow;
  readonly degraded: boolean;
  readonly known: boolean;
}

/** 일괄 환불이 보는 온세일 달력. 던지지 않는다 */
export interface EventRefundOnsaleCalendar {
  /** nowMs를 품은 대형·중형 이어진 창. exceptEventId(취소한 그 회차)의 오픈은 빼고 본다 */
  windowAt(nowMs: number, exceptEventId: string): Promise<OnsaleCalendarRead>;
}

// ---- F-07-8: 정산 다시 계산 알리기(ADR-0380 결정 2, transfer-refund §5 '정산 다시 계산 알리기') ----

/**
 * payment-svc 정산 내부 HTTP 두 경로(PUT …/event-recalculations/{requestId}, POST …/{requestId}/completion). 같은 요청 ID는 멱등이다.
 * 실패는 던진다(SettlementNoticeError, 메시지에 요청 ID만)
 */
export interface SettlementRecalculationPort {
  open(input: { requestId: string; eventId: string; kind: 'CANCEL' | 'POSTPONE'; confirmedAt: Date }): Promise<void>;
  complete(requestId: string, input: { completedAt: Date; partial: boolean }): Promise<void>;
}

/** 정산 알리기 상태(event_cancellation_request.settlement_*). 시각은 ms, 없으면 아직이다 */
export interface EventRefundSettlementNotice {
  readonly holdSentAtMs?: number;
  readonly completionSentAtMs?: number;
  readonly nextAtMs?: number;
  readonly failures: number;
}

// ---- 웨이브 끝 리뷰 K2·C2·S1: 일괄 환불 항목의 주인과 겹침 막기, CS 건 다시 열기 ----

/** 주문 단위 잡기의 기한 60초 [가정](transfer-refund §5 '일괄 환불 항목의 주인과 겹침 막기') */
export const EVENT_REFUND_CLAIM_MS = 60_000;
/** W9-fix1 N3: 표 한 장의 취소기 호출 한도 30초 [가정](transfer-refund §5 '잡기 늘리기'). 운영 조립의 deadlineMs가 쓴다 */
export const EVENT_REFUND_TICKET_DEADLINE_MS = 30_000;
/** W9-fix1 N3: 표를 보내기 전 남은 잡기 기한이 이보다 짧으면 늘린다 40초 [가정](표 한도 30초 + 끝내기 여유 10초) */
export const EVENT_REFUND_CLAIM_EXTEND_BELOW_MS = 40_000;

export interface EventRefundClaims {
  /**
   * 그 요청의 처리할 항목을 주문 단위로 잡는다(그 주문의 다른 잡기가 살아 있으면 잡지 않는다, 기한 지난 잡기는 다시 잡는다).
   * 잡은 주문의 처리할 항목(PENDING·UNKNOWN, 신청됨, 다음 시각 지남)을 준다. 요청이 실행 중(RUNNING·REFUND_WINDOW)이 아니거나 limitOrders가 0이면 빈 목록이다.
   * claimedUntilMs는 이 잡기의 기한(nowMs + EVENT_REFUND_CLAIM_MS)이다(W9-fix1 N3)
   */
  claimOrders(requestId: string, nowMs: number, limitOrders: number): Promise<{ readonly claimToken: string; readonly items: readonly EventRefundItem[]; readonly claimedUntilMs: number }>;
  /**
   * W9-fix1 N3(transfer-refund §5 '잡기 늘리기'): 같은 요청·같은 잡기 값·claimed_until > nowMs·PENDING·UNKNOWN인 행의 claimed_until을 nowMs + 60초로 한 문장으로 쓴다.
   * 늘린 새 기한을 주고, 0행이면(잡기를 잃었거나 기한이 지남) undefined다. 잡은 쪽은 표를 보내기 직전 남은 기한이 EVENT_REFUND_CLAIM_EXTEND_BELOW_MS보다 짧을 때만 부른다
   */
  extend(requestId: string, claimToken: string, nowMs: number): Promise<number | undefined>;
  /**
   * 잡기 값이 맞고 끝나지 않은(PENDING·UNKNOWN) 항목만 쓴다(조건부). 잡기를 잃었으면 false이고 아무것도 쓰지 않는다.
   * Outbox·취소 행 실패 표시(cancellationFailure)·차액 대상 표시(deductionGap)는 같은 트랜잭션이다
   */
  finish(q: {
    readonly requestId: string;
    readonly ticketId: string;
    readonly claimToken: string;
    readonly status: 'REFUNDED' | 'FAILED' | 'UNKNOWN' | 'PENDING' | 'ACCOUNT_PENDING';
    readonly attempts: number;
    readonly lastError?: string;
    readonly nextAttemptAtMs?: number;
    readonly outbox?: readonly EventRefundOutboxMessage[];
    readonly cancellationFailure?: { readonly lastError: string };
    readonly deductionGap?: { readonly cancellationId: string; readonly requestId: string };
    /** 다시 보기 2 N2: 같은 트랜잭션에서 그 항목에 failure_case_at을 쓴다(FAILED로 끝낼 때, 차액 건으로 대신하면 싣지 않음) */
    readonly failureCase?: true;
    /** 같은 트랜잭션에서 그 취소 행에 계좌 대기 표시를 쓴다(ACCOUNT_PENDING으로 끝낼 때, BUILD_ORDER GAT-090) */
    readonly accountPending?: true;
  }): Promise<boolean>;
  /** 그 잡기 값의 남은 잡기를 푼다(처리하지 않고 남긴 항목을 다른 쪽이 곧 잡게) */
  release(requestId: string, claimToken: string): Promise<void>;
}

/** 한 틱에 다시 여는 CS 건 수 [가정](종류마다: 차액·이상 표시·환급 실패·일괄 환불 실패) */
export const CS_CASE_REOPEN_BATCH = 100;

/** CS 건 열기 실패·다시 열기 멈춤 지표(purchase_cs_case_open_failures_total{kind}·purchase_cs_case_reopen_cut_total{reason}) */
export interface CsCaseOpenSignals {
  inc(kind: 'DEDUCTION_GAP' | 'FLAGGED' | 'REFUND_FAILED' | 'EVENT_REFUND_FAILED' | 'REFUND_ACCOUNT_PENDING'): void;
  cut?(reason: 'budget' | 'unreachable'): void;
}

/** 열지 않은 CS 건(차액·이상 표시·일괄 환불 실패·환급 실패)을 행마다 다시 연다. 한 틱에 종류마다 100건 [가정] */
export interface CsCaseOutbox {
  /** deduction_gap_at이 있고 deduction_gap_opened_at이 빈 행(표시 시각 순) */
  pendingGaps(limit: number): Promise<readonly { cancellationId: string; orderId: string; deductionAmount: number; requestId: string }[]>;
  /** ops-svc가 2xx로 받은 뒤에만 부른다. 이미 쓴 행은 그대로다 */
  markGapOpened(cancellationId: string, nowMs: number): Promise<void>;
  /** entry_recorded_at이 있고 entry_flag_opened_at이 빈, 아직 CS가 끝내지 않은(REQUESTED) 행(입장 시각 순) */
  pendingFlags(limit: number): Promise<readonly { cancellationId: string; orderId: string; ticketId: string; enteredAtMs: number }[]>;
  /** ops-svc가 2xx로 받은 뒤에만 부른다. 이미 쓴 행은 그대로다 */
  markFlagOpened(cancellationId: string, nowMs: number): Promise<void>;
  /**
   * 다시 보기 2 N2: failure_case_at이 있고 failure_case_opened_at이 빈 일괄 환불 항목(그 취소 행이 REFUNDED·VOIDED가 아님, 행이 없어도 넣음, failure_case_at 순)
   */
  pendingItemFailures(limit: number): Promise<readonly { requestId: string; orderId: string; ticketId: string; cancellationId: string; attempts: number; lastError: string }[]>;
  /** ops-svc가 2xx로 받은 뒤에만 부른다 */
  markItemFailureOpened(requestId: string, ticketId: string, nowMs: number): Promise<void>;
  /** 다시 보기 2 N2: refund_failed_at이 있고 refund_failed_opened_at이 빈, 회차 취소 요청 ID가 없는 REFUND_PENDING 행(refund_failed_at 순) */
  pendingRefundFailures(limit: number): Promise<readonly { cancellationId: string; orderId: string; attempts: number; lastError: string }[]>;
  /** ops-svc가 2xx로 받은 뒤에만 부른다 */
  markRefundFailureOpened(cancellationId: string, nowMs: number): Promise<void>;
  /**
   * 계좌 대기(BUILD_ORDER GAT-090, docs/features/payment.md §6 '계좌 대기'): refund_account_required_at이 있고 refund_account_case_opened_at이 빈 REFUND_PENDING 행
   * (회차 취소 요청 ID와 관계없이, refund_account_required_at 순). 없는 대역은 이 종류를 열지 않는다
   */
  pendingRefundAccounts?(limit: number): Promise<readonly { cancellationId: string; orderId: string }[]>;
  /** ops-svc가 2xx로 받은 뒤에만 부른다 */
  markRefundAccountOpened?(cancellationId: string, nowMs: number): Promise<void>;
}

/** CS 처리함 '환불 대기'(REFUND_ACCOUNT_PENDING, 대상 취소 ID, eventKey는 refund-account:{취소 ID}의 SHA-256 앞 16바이트 UUID). 2xx가 아니면 던진다 */
export interface RefundAccountNotice {
  open(q: { readonly cancellationId: string; readonly orderId: string; readonly nowMs: number }): Promise<void>;
}

// ---- BAT-420 몫 D(OPEN[45] 결정): 미룸·차액 건 ----

export interface EventRefundHolds {
  /**
   * 걸기: 같은 회차에 다른 요청 ID의 풀리지 않고 기한 안인 미룸이 있으면 EventRefundHoldError('ALREADY_EXISTS'). 같은 요청 ID면 expires_at만 바꾼다(늘리기·같은 값 멱등).
   * 풀기: 같은 요청 ID일 때만 released_at을 쓴다(다르면 아무것도 하지 않고 지금 상태를 준다)
   */
  set(i: EventRefundHoldInput): Promise<EventRefundHoldState>;
  /** 기한이 지났는데 풀리지 않은 미룸을 released_at으로 풀고 그 (회차, 요청) 목록을 준다(조건부 갱신, 한 번만) */
  releaseExpired(nowMs: number, limit: number): Promise<readonly { eventId: string; cancellationRequestId: string }[]>;
}

export interface DeductionGapCancellations {
  /** 그 회차에서 입장 시작 뒤에 접수돼 공제하고 결제사로 보낸 취소: reason USER, deduction_amount > 0, created_at ≥ entryOpensAt, status REFUND_PENDING·REFUNDED */
  list(eventId: string, entryOpensAtMs: number): Promise<readonly { cancellationId: string; orderId: string; ticketId: string; deductionAmount: number }[]>;
  /**
   * BAT-420 리뷰 D5: 그 표의 진행 중(REFUND_PENDING·REFUNDED) 사용자 취소(USER) 하나. 항목이 ticket-already-ended·cancellation-conflict로 끝날 때
   * 공제 > 0이면 일반 실패 대신 차액 건으로 보낸다(확정과 겹친 팬 공제 환급). 없으면 undefined
   */
  forTicket?(ticketId: string): Promise<{ cancellationId: string; orderId: string; ticketId: string; deductionAmount: number } | undefined>;
}

export interface DeductionGapNotice {
  /**
   * ops CS REFUND_FAILED(category DEDUCTION_GAP, sourceId = 취소 ID, eventKey = sha256(`deduction-gap:${id}`) 앞 16바이트 UUID).
   * 2xx를 받아야 연 것이다. 못 열면(401·5xx·시간 초과) 던진다(웨이브 끝 리뷰 S1, 부른 쪽이 경고·지표 뒤 다음 틱에 다시 연다)
   */
  open(q: { readonly cancellationId: string; readonly orderId: string; readonly deductionAmount: number; readonly requestId: string; readonly nowMs: number }): Promise<void>;
}

// ---- BAT-420 GAT-110 E·H: 회차 취소 전용 표 취소·보류 취소 전환·쓸어 담기·끝나지 않은 주문 ----

/** ticket-svc EventCancelTickets. 실패·시간 초과는 던진다 */
export interface EventTicketCancellations {
  eventCancel(q: {
    readonly cancellationRequestId: string;
    readonly eventId: string;
    readonly targets: readonly { readonly ticketId: string; readonly cancellationId: string }[];
    readonly deadlineMs: number;
  }): Promise<readonly { readonly ticketId: string; readonly result: 'CANCELED' | 'ALREADY_ENDED'; readonly orderId: string; readonly holderAccountId: string; readonly transferWithdrawn: boolean }[]>;
}

/**
 * 주문 행 잠금 안에서 status = 'REQUESTED'인 그 행만: reason EVENT_CANCELLED, deduction 0, refund = refundAmount, event_cancellation_request_id, refund_due_at 빔, REFUND_PENDING.
 * 이미 같은 요청 ID로 전환된 행(사유 EVENT_CANCELLED, REFUND_PENDING·REFUNDED)이면 바꾸지 않고 CONVERTED다(웨이브 끝 리뷰 K2 전환 멱등)
 */
export interface PendingCancellationConversions {
  convert(q: { readonly cancellationId: string; readonly eventCancellationRequestId: string; readonly refundAmount: number; readonly nowMs: number }): Promise<'CONVERTED' | 'NOT_REQUESTED'>;
}

/** 없는 (요청, 표)만 PENDING으로 더한다(cancellation_id 유일). 더한 항목을 돌려준다 */
export interface EventRefundItemAdder {
  /**
   * F-07-8 RV-18(R-T46 ④): extra.compensations는 확정 뒤 결제가 끝난 새 주문의 배상 행이다. 항목·Outbox와 같은 트랜잭션에 넣고, 같은 요청·주문은 유일 인덱스가 한 행으로 막는다.
   * 배상 행 쓰기가 실패하면 항목도 남지 않는다
   */
  addItems(requestId: string, items: readonly EventRefundItem[], outbox?: readonly EventRefundOutboxMessage[], extra?: { readonly compensations?: readonly CompensationRow[] }): Promise<readonly EventRefundItem[]>;
}

/** 그 회차의 끝나지 않은 주문 수(CREATED·AUTHENTICATED·ACCEPTED·RESERVED·AWAITING_DEPOSIT·APPROVED·UNKNOWN) */
export interface EventOpenOrders {
  count(eventId: string): Promise<number>;
}

export interface EventRefundPreviewInput {
  readonly eventId: string;
  readonly fault: EventRefundFault;
}

export interface EventRefundStartInput {
  readonly eventId: string;
  readonly requestId: string;
  readonly fault: EventRefundFault;
  readonly ruledBy: string;
  readonly confirmedBy: string;
  readonly fanNoticeReason?: string;
  readonly kind?: EventRefundKind;
  /** 판정 미리보기(dry_run)의 주문별 배상 목록. 있으면 확정은 이 금액을 다시 계산하지 않는다(BAT-425 RV-02) */
  readonly compensationOrders?: readonly CompensationOrder[];
  /** 연기(POSTPONE)의 새 시작 시각. 신청 창의 기본 닫힘 시각이다 */
  readonly postponedToMs?: number;
  /** 연기(POSTPONE)의 신청 창 닫힘 시각. 없으면 postponedToMs를 쓴다 */
  readonly refundWindowClosesAtMs?: number;
}

export interface EventRefundPauseInput {
  readonly requestId: string;
  readonly pg?: RefundPgProvider;
  readonly reason: string;
}

export interface EventRefundResumeInput {
  readonly requestId: string;
  readonly pg?: RefundPgProvider;
  readonly reason?: string;
}

export interface EventRefundApplyInput {
  readonly requestId: string;
  readonly ticketId: string;
  readonly applicationId?: string;
  readonly appliedAtMs?: number;
}

export interface EventRefundCloseWindowInput {
  readonly requestId: string;
  readonly closedBy: string;
  readonly reason: string;
}
