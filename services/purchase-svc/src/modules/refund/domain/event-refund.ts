// 회차 취소 일괄 환불의 값·상태(BAT-425 GAT-120·GAT-130, docs/features/transfer-refund.md §5, refund.proto).
// 취소(CANCEL)는 확정 즉시 전 대상을 환불하고, 연기(POSTPONE)는 환급 신청 창(REFUND_WINDOW)을 연다.
// 자동 정지·재시도·백그라운드 실행기·팬 알림·배상 연결은 이 파일의 값으로만 판단한다.
import { hashUuid } from './hash-uuid.js';
import type { OnsaleDeferral } from './onsale-deferral.js';

/** 같은 회차에 진행 중인 회차 취소·연기 요청이 이미 있을 때(0016 event_cancellation_active_key) */
export class EventRefundActiveConflict extends Error {
  constructor(
    readonly requestId: string,
    readonly eventId: string,
  ) {
    super('같은 회차에 진행 중인 회차 취소 요청이 있습니다');
    this.name = 'EventRefundActiveConflict';
  }
}

/** 관제가 최종 반려한 요청의 늦은 시작(미룸이 그 요청 ID로 풀려 있다, ADR-0721) */
export class EventRefundRequestClosed extends Error {
  constructor(readonly requestId: string) {
    super('반려된 회차 취소 요청입니다');
    this.name = 'EventRefundRequestClosed';
  }
}

export const EVENT_REFUND_KINDS = ['CANCEL', 'POSTPONE'] as const;
export type EventRefundKind = (typeof EVENT_REFUND_KINDS)[number];

export const EVENT_REFUND_FAULTS = ['ORGANIZER', 'FORCE_MAJEURE', 'CONTENT_CHANGE'] as const;
export type EventRefundFault = (typeof EVENT_REFUND_FAULTS)[number];

export const EVENT_REFUND_STATUSES = ['REQUESTED', 'JUDGED', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED', 'REJECTED'] as const;
export type EventRefundStatus = (typeof EVENT_REFUND_STATUSES)[number];

/** ACCOUNT_PENDING: 가상계좌 결제라 환불 계좌를 기다린다. 다시 보내지 않고 COMPLETED 셈에서는 끝난 항목이다(docs/features/payment.md §6 '계좌 대기', BUILD_ORDER GAT-090, R-T40) */
export const EVENT_REFUND_ITEM_STATUSES = ['PENDING', 'REFUNDED', 'FAILED', 'UNKNOWN', 'NOT_APPLIED', 'ACCOUNT_PENDING'] as const;
export type EventRefundItemStatus = (typeof EVENT_REFUND_ITEM_STATUSES)[number];

export const REFUND_JOB_STATES = ['RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED'] as const;
export type RefundJobState = (typeof REFUND_JOB_STATES)[number];

export const REFUND_PAUSE_REASONS = ['AUTO_FAILURE_RATE', 'AUTO_CONSECUTIVE_FAILURES', 'AUTO_CIRCUIT_OPEN', 'AUTO_REJECT_RATE', 'AUTO_FAILED_AMOUNT', 'MANUAL'] as const;
export type RefundPauseReason = (typeof REFUND_PAUSE_REASONS)[number];

export const REFUND_PG_PROVIDERS = ['TOSS', 'PORTONE', 'SIMULATOR'] as const;
export type RefundPgProvider = (typeof REFUND_PG_PROVIDERS)[number];

/** 결제사 호출 한 번의 결과. 자동 정지의 1분 창을 세는 데 쓴다 */
export const EVENT_REFUND_ATTEMPT_OUTCOMES = ['SUCCESS', 'FAILURE', 'REJECT', 'UNKNOWN'] as const;
export type EventRefundAttemptOutcome = (typeof EVENT_REFUND_ATTEMPT_OUTCOMES)[number];

/**
 * 자동 정지 기준(추천 적용 2026-10-28, 기술 검토 중간-045, docs/features/transfer-refund.md §5).
 * 실패 금액 기준은 정본에 숫자가 없어 구현에서 500만 원 [가정]으로 더했다(2026-11-15, R-583).
 * 1분 창의 호출이 20건 [가정] 이상일 때만 비율을 센다.
 */
export const EVENT_REFUND_AUTO_STOP = {
  windowMs: 60_000,
  minCalls: 20,
  failureRateBp: 500,
  rejectRateBp: 500,
  consecutiveFailures: 20,
  failedAmount: 5_000_000,
  maxAttempts: 5,
} as const;

/** 재시도 간격 1분→5분→15분→1시간→6시간 [가정](기존 예매 취소 환급 재시도와 같은 차례) */
export function eventRefundRetryDelayMs(attempts: number): number {
  const table = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
  return table[Math.max(0, Math.min(table.length - 1, attempts - 1))]!;
}

/** 환불 대상 한 장. purchase DB의 주문·항목과 회차 판매 설정에서 만든다 */
export interface EventRefundTarget {
  readonly orderId: string;
  readonly ticketId: string;
  readonly seatId: string;
  readonly payerAccountId: string;
  readonly ticketPrice: number;
  readonly bookedAtMs: number;
  readonly saleEndsAtMs: number;
  readonly entryOpensAtMs?: number;
  readonly pg: RefundPgProvider;
  /** 진행 중 취소가 입장 시작 뒤 보류(REQUESTED)면 그 취소 행 ID(BAT-420 GAT-110 E, 보류 취소 전환) */
  readonly pendingCancellationId?: string;
  /**
   * 입장 기록이 나와 CS가 무효로 끝낸 팬 취소가 있고, 결제사로 보낸 적이 없다. 표는 끝났지만 돈은 돌려주지 않았으므로
   * 회차 취소가 환급한다(소유자 결정 2026-12-24, transfer-refund §5 '입장 상태와 대상')
   */
  readonly voidedAfterEntry?: boolean;
  /** 가상계좌로 결제했다. 환급받을 계좌를 받아야 한다 */
  readonly virtualAccount?: boolean;
}

/** 미리보기 예상 시간의 결제사 처리 한도 초당 300건 [가정](BAT-420 GAT-110 W) */
export const EVENT_REFUND_ESTIMATE_TPS = 300;

/** 미리보기의 주문 단위 배상 한 줄(dry_run.compensationOrders, BAT-425 ADR-0317). owner가 compensation.ts를 거쳐 내보낸다 */
export interface CompensationOrder {
  readonly orderId: string;
  readonly baseAmount: number;
  readonly amount: number;
}

/**
 * 배상 대상 주문을 주문 단위로 묶어 금액을 한 번만 계산한다(transfer-refund §5 '미리보기 값', §6).
 * FORCE_MAJEURE·0원 주문은 목록에 넣지 않는다(배상 행 0). 차례는 주문 ID 오름차순이라 같은 대상이면 늘 같은 목록이다
 */
export function compensationOrdersOf(targets: readonly EventRefundTarget[], fault: EventRefundFault): readonly CompensationOrder[] {
  const byOrder = new Map<string, number>();
  for (const t of targets) byOrder.set(t.orderId, (byOrder.get(t.orderId) ?? 0) + t.ticketPrice);
  const orders: CompensationOrder[] = [];
  for (const [orderId, baseAmount] of [...byOrder.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const amount = compensationAmount(baseAmount, fault);
    if (amount > 0) orders.push({ orderId, baseAmount, amount });
  }
  return orders;
}

/**
 * 주문 단위 미리보기(BAT-420 GAT-110 W, R-T37 ①, docs/features/transfer-refund.md §5 '판정·미리보기·확정의 차례'):
 * 대상 주문 수 = 주문 수, 환급 총액 = 대상 표 권면 합, 배상 = 주문마다 그 주문의 대상 표 권면 합에 compensationAmount(원 미만 올림 한 번),
 * 결제사별 주문 수(그 결제사의 대상 표가 있는 주문)·예상 시간 ceil(그 결제사의 대상 표 수 / 초당 300건).
 * BAT-425: 주문별 배상 목록(compensationOrders)은 배상 행이 있을 때만 싣는다(빈 목록이면 칸이 없다)
 */
export function eventRefundPreviewOf(targets: readonly EventRefundTarget[], fault: EventRefundFault): EventRefundPreview {
  const orderTotals = new Map<string, number>();
  const byPg = new Map<RefundPgProvider, { orders: Set<string>; tickets: number }>();
  let refundTotal = 0;
  for (const t of targets) {
    refundTotal += t.ticketPrice;
    orderTotals.set(t.orderId, (orderTotals.get(t.orderId) ?? 0) + t.ticketPrice);
    const p = byPg.get(t.pg) ?? { orders: new Set<string>(), tickets: 0 };
    p.orders.add(t.orderId);
    p.tickets++;
    byPg.set(t.pg, p);
  }
  const compensationOrders = compensationOrdersOf(targets, fault);
  let compensationTotal = 0;
  for (const o of compensationOrders) compensationTotal += o.amount;
  return {
    targetOrders: orderTotals.size,
    refundTotal,
    compensationTargets: compensationOrders.length,
    compensationTotal,
    ...(compensationOrders.length > 0 ? { compensationOrders } : {}),
    perPg: [...byPg.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([pg, p]) => ({ pg, orders: p.orders.size, estimatedSeconds: Math.ceil(p.tickets / EVENT_REFUND_ESTIMATE_TPS) })),
  };
}

/** 회차 취소 요청을 끝내지 못하게 막는 '끝나지 않은 주문' 상태(BAT-420 GAT-110 H, R-T37 ⑥, ADR-0280 결정 5). 드리즐 SQL도 이 목록을 쓴다 */
export const EVENT_OPEN_ORDER_STATUSES = ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'AWAITING_DEPOSIT', 'APPROVED', 'UNKNOWN'] as const;
const OPEN_ORDER_SET: ReadonlySet<string> = new Set(EVENT_OPEN_ORDER_STATUSES);

/** 회차 취소 요청을 끝내지 못하게 막는 '끝나지 않은 주문' 상태인가. 목록 밖 값은 거짓이다 */
export function isEventOrderOpen(status: string): boolean {
  return OPEN_ORDER_SET.has(status);
}

export interface EventRefundItem {
  readonly requestId: string;
  readonly orderId: string;
  readonly ticketId: string;
  readonly cancellationId: string;
  readonly pg: RefundPgProvider;
  readonly status: EventRefundItemStatus;
  readonly attempts: number;
  readonly lastError?: string;
  /** 연기(POSTPONE)에서 팬이 환급을 신청한 시각. CANCEL은 만들 때 채운다 */
  readonly appliedAtMs?: number;
  /** 재시도 실행기가 이 시각 뒤에 다시 본다. 없으면 바로 본다 */
  readonly nextAttemptAtMs?: number;
}

/** 결제사 호출 한 번의 기록(자동 정지의 1분 창·연속 실패·실패 금액) */
export interface EventRefundAttempt {
  readonly requestId: string;
  readonly ticketId: string;
  readonly pg: RefundPgProvider;
  readonly amount: number;
  readonly outcome: EventRefundAttemptOutcome;
  readonly atMs: number;
}

export interface EventRefundWindowStats {
  readonly calls: number;
  readonly failures: number;
  readonly rejects: number;
  readonly failedAmount: number;
}

export interface EventRefundPgProgress {
  readonly pg: RefundPgProvider;
  readonly state: RefundJobState;
  readonly pauseReason?: RefundPauseReason;
  /** 멈춘 시각. 멈춤을 다시 알리는 기준이다. 이 칸이 생기기 전의 진행률에는 없다 */
  readonly pausedAtMs?: number;
  readonly done: number;
  readonly failed: number;
  readonly unknown: number;
  readonly notApplied: number;
  /** 최근 5분 시도 집계(재개 조건, F-07-15 I-06). 옛 진행률에는 없다 */
  readonly recentCalls?: number;
  readonly recentFailures?: number;
}

/** 결제사 몫 하나의 멈춤 */
export interface RefundPause {
  readonly pg: RefundPgProvider;
  readonly reason: RefundPauseReason;
  readonly pausedAtMs?: number;
}

export interface EventRefundProgress {
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  readonly notApplied: number;
  /** 환급을 신청한 항목 수. 신청 기간 중의 신청하지 않은 항목은 notApplied에 아직 들지 않아, 뺄셈으로는 셀 수 없다. 작업을 조회할 때만 싣는다 */
  readonly applied?: number;
  /** 계좌 대기 항목 수(BUILD_ORDER GAT-090, R-T40). 옛 진행률(JSON)에는 없을 수 있다 */
  readonly accountPending?: number;
  readonly perPg: readonly EventRefundPgProgress[];
}

export interface EventCancellationRequest {
  readonly requestId: string;
  readonly eventId: string;
  readonly kind: EventRefundKind;
  readonly status: EventRefundStatus;
  readonly fault?: EventRefundFault;
  readonly fanNoticeReason?: string;
  /** 연기된 회차의 새 시작 시각. 연기(POSTPONE)에만 있다 */
  readonly postponedToMs?: number;
  /** 환급 신청 창이 닫히는 시각. 연기(POSTPONE)에만 있다 */
  readonly refundWindowClosesAtMs?: number;
  readonly targetOrders: number;
  readonly refundTotal: number;
  readonly compensationTargets: number;
  readonly compensationTotal: number;
  readonly progress: EventRefundProgress;
  readonly ruledBy?: string;
  readonly confirmedBy?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  /**
   * 온세일 윈도우 미룸(GAT-120 잔여, ADR-0404, purchase 0047 onsale_deferred_since·until). 있으면 untilMs 전에는 새 묶음을 시작하지 않는다.
   * 진행률 쓰기(update·updateLocked)는 이 값을 쓰지 않고 저장소 markOnsaleDeferral만 쓴다
   */
  readonly onsaleDeferral?: OnsaleDeferral;
}

/** 회차 취소로 돌려줄 매표소 판매. 환불은 매표소 실행기가 한다 */
export interface WalkupRefundEstimate {
  readonly sales: number;
  readonly tickets: number;
  readonly refundTotal: number;
  /** 산 사람이 모두 종이 표로 배상을 접수했을 때의 합 */
  readonly compensationMax: number;
}

/** @param sales 지금 팔려 있는 매표소 판매마다의 장수와 금액 */
export function walkupRefundEstimateOf(sales: readonly { readonly tickets: number; readonly amount: number }[], fault: EventRefundFault): WalkupRefundEstimate | undefined {
  if (sales.length === 0) return undefined;
  const sum = (valueOf: (sale: { readonly tickets: number; readonly amount: number }) => number): number => sales.reduce((total, sale) => total + valueOf(sale), 0);
  return { sales: sales.length, tickets: sum((s) => s.tickets), refundTotal: sum((s) => s.amount), compensationMax: sum((s) => compensationAmount(s.amount, fault)) };
}

export interface EventRefundPreview {
  readonly targetOrders: number;
  readonly refundTotal: number;
  readonly compensationTargets: number;
  readonly compensationTotal: number;
  /** 함께 돌려줄 매표소 판매(ADR-0692). 위의 값에 들지 않는다. 매표소 판매가 없으면 칸이 없다 */
  readonly walkup?: WalkupRefundEstimate;
  /** 주문별 배상 목록(BAT-425, ADR-0317). 배상 행이 있을 때만 있다(dry_run.compensationOrders) */
  readonly compensationOrders?: readonly CompensationOrder[];
  readonly perPg: readonly { readonly pg: RefundPgProvider; readonly orders: number; readonly estimatedSeconds: number }[];
}

/** 배상금은 실제 결제 금액의 10%, 원 미만 올림. 불가항력은 배상하지 않는다(transfer-refund §6) */
export function compensationAmount(ticketPrice: number, fault: EventRefundFault): number {
  if (!Number.isSafeInteger(ticketPrice) || ticketPrice < 0) throw new RangeError(`티켓 금액은 0 이상의 정수다: ${String(ticketPrice)}`);
  if (fault === 'FORCE_MAJEURE') return 0;
  return Math.ceil(ticketPrice / 10);
}

/** 같은 요청·티켓의 재시도가 같은 결제사 멱등키(cancel-{cancellationId})를 쓰게 하는 결정적 UUID */
export function eventRefundCancellationId(requestId: string, ticketId: string): string {
  return hashUuid(`${requestId}:${ticketId}`);
}

/**
 * 진행률. 결제사 몫의 상태는 멈춤(PAUSED) → 신청 창(REFUND_WINDOW) → 끝(COMPLETED) → 실행(RUNNING) 차례로 고른다.
 * `windowOpen`이면 아직 끝나지 않은 몫을 REFUND_WINDOW로 보인다(연기 확정 뒤 신청을 기다리는 동안).
 */
const accountPendingOf = (items: readonly EventRefundItem[]): number => items.filter((i) => i.status === 'ACCOUNT_PENDING').length;

export function progressOf(
  items: readonly EventRefundItem[],
  paused: readonly RefundPause[] = [],
  windowOpen = false,
): EventRefundProgress {
  const byPg = new Map<RefundPgProvider, { total: number; done: number; failed: number; unknown: number; notApplied: number; accountPending: number }>();
  for (const item of items) {
    const p = byPg.get(item.pg) ?? { total: 0, done: 0, failed: 0, unknown: 0, notApplied: 0, accountPending: 0 };
    p.total++;
    if (item.status === 'REFUNDED') p.done++;
    else if (item.status === 'FAILED') p.failed++;
    else if (item.status === 'UNKNOWN') p.unknown++;
    else if (item.status === 'NOT_APPLIED') p.notApplied++;
    else if (item.status === 'ACCOUNT_PENDING') p.accountPending++;
    byPg.set(item.pg, p);
  }
  const perPg: EventRefundPgProgress[] = [...byPg.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pg, p]) => {
      const pause = paused.find((x) => x.pg === pg);
      // 계좌 대기는 다시 보내지 않는 끝난 항목이다(R-T40 ④)
      const terminal = p.done + p.failed + p.notApplied + p.accountPending === p.total;
      const state: RefundJobState = pause ? 'PAUSED' : terminal ? 'COMPLETED' : windowOpen ? 'REFUND_WINDOW' : 'RUNNING';
      return {
        pg,
        state,
        ...(pause ? { pauseReason: pause.reason, ...(pause.pausedAtMs !== undefined ? { pausedAtMs: pause.pausedAtMs } : {}) } : {}),
        done: p.done,
        failed: p.failed,
        unknown: p.unknown,
        notApplied: p.notApplied,
      };
    });
  return {
    total: items.length,
    done: items.filter((i) => i.status === 'REFUNDED').length,
    failed: items.filter((i) => i.status === 'FAILED').length,
    notApplied: items.filter((i) => i.status === 'NOT_APPLIED').length,
    // 계좌 대기가 있을 때만 싣는다(없으면 0으로 읽는다)
    ...(accountPendingOf(items) > 0 ? { accountPending: accountPendingOf(items) } : {}),
    perPg,
  };
}

/**
 * W9-fix1 N8(transfer-refund §5 '멈춤 표시는 합쳐 쓴다'): 지금 DB의 멈춤에 빼기(lift) 먼저, 그다음 더하기(add)를 한 결과.
 * 이미 멈춘 결제사는 DB 사유를 두고 MANUAL만 사유를 바꾼다(멈춘 시각은 처음 것이다). 빼기 목록 밖의 멈춤은 그대로 남는다(실행이 읽은 목록으로 통째로 덮지 않는다)
 */
export function mergePauses(
  current: readonly RefundPause[],
  delta: { readonly add?: readonly RefundPause[]; readonly lift?: readonly RefundPgProvider[] },
): RefundPause[] {
  const lift = new Set(delta.lift ?? []);
  const merged = current.filter((p) => !lift.has(p.pg));
  for (const a of delta.add ?? []) {
    const at = merged.findIndex((p) => p.pg === a.pg);
    if (at < 0) merged.push(a);
    else if (a.reason === 'MANUAL') merged[at] = { ...merged[at]!, reason: 'MANUAL' };
  }
  return merged;
}

/** 1분 창의 비율(기준점, 10000분의 1) */
export function rateBp(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part * 10_000) / whole);
}

/**
 * 관제 진행률에 실을 '지금 미루는 중'인 온세일 미룸(F-07-15-defer, transfer-refund §5 '관제 진행률에 싣기', R-T53 ⑪).
 * 기록이 남아 있어도 상한에 닿아 보내는 중·다시 볼 시각이 지남·멈춤·끝이면 미루는 중이 아니다. 그래서 요청이 RUNNING·REFUND_WINDOW이고
 * 다시 볼 시각이 지금(서버 시계) 뒤일 때만 그 미룸을 준다. 창 규칙은 다시 계산하지 않는다(ADR-0442: 판정은 @peaket/onsale-window 한 곳)
 */
export function activeOnsaleDeferralOf(request: Pick<EventCancellationRequest, 'status' | 'onsaleDeferral'>, nowMs: number): OnsaleDeferral | undefined {
  const d = request.onsaleDeferral;
  if (d === undefined) return undefined;
  if (request.status !== 'RUNNING' && request.status !== 'REFUND_WINDOW') return undefined;
  return d.untilMs > nowMs ? d : undefined;
}
