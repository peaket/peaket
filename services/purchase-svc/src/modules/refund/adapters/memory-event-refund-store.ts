// 회차 취소 일괄 환불의 메모리 저장소(단위 시험·로컬 대역).
import { EventRefundActiveConflict, type EventCancellationRequest, type EventRefundAttempt, type EventRefundAttemptOutcome, type EventRefundItem, type EventRefundWindowStats, type RefundPgProvider } from '../domain/event-refund.js';
import type { EventRefundAttemptStore, EventRefundItemAdder, EventRefundOutboxMessage, EventRefundSettlementNotice, EventRefundStore } from '../domain/event-refund-ports.js';
import type { CompensationRow } from '../domain/compensation.js';
import type { OnsaleDeferral } from '../domain/onsale-deferral.js';

/** 진행률 쓰기는 미룸 칸을 바꾸지 않는다(Drizzle requestColumns와 같다): 지금 값의 미룸을 그대로 둔다 */
function keepDeferral(current: EventCancellationRequest, written: EventCancellationRequest): EventCancellationRequest {
  const { onsaleDeferral: _ignored, ...rest } = written;
  return current.onsaleDeferral === undefined ? rest : { ...rest, onsaleDeferral: current.onsaleDeferral };
}

export class MemoryEventRefundStore implements EventRefundStore, EventRefundItemAdder {
  readonly requests = new Map<string, EventCancellationRequest>();
  readonly byRequest = new Map<string, Map<string, EventRefundItem>>();
  readonly outbox: EventRefundOutboxMessage[] = [];
  /** 항목 FAILED 때 그 취소 행에 남긴 실패 표시(취소 ID → 마지막 오류, 웨이브 끝 리뷰 K1·C1) */
  readonly cancellationFailures = new Map<string, string>();
  /** 공제 차액 대상 표시(취소 ID → 요청 ID, 웨이브 끝 리뷰 C2·S1). 처음 표시한 요청을 둔다 */
  readonly deductionGaps = new Map<string, string>();
  /** 일괄 환불 실패 건을 열 대상으로 표시한 항목(`요청 ID/표 ID`, 다시 보기 2 N2 failure_case_at). FAILED 쓰기와 함께 남긴다 */
  readonly failureCases = new Set<string>();
  /** 확정 때 만든 배상 행(BAT-425, ADR-0317). (요청, 주문) 하나만 둔다 */
  readonly compensations: CompensationRow[] = [];
  /** 정산 알리기 상태(F-07-8, 요청 ID → settlement_* 칸) */
  readonly settlementNotices = new Map<string, EventRefundSettlementNotice>();

  async find(requestId: string): Promise<EventCancellationRequest | undefined> {
    return this.requests.get(requestId);
  }

  async create(
    request: EventCancellationRequest,
    items: readonly EventRefundItem[],
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: { readonly deductionGaps?: readonly string[]; readonly compensations?: readonly CompensationRow[] } = {},
  ): Promise<EventCancellationRequest> {
    const existing = this.requests.get(request.requestId);
    if (existing) return existing;
    const active = [...this.requests.values()].find(
      (r) => r.eventId === request.eventId && ['REQUESTED', 'JUDGED', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW'].includes(r.status),
    );
    if (active) throw new EventRefundActiveConflict(active.requestId, active.eventId);
    this.requests.set(request.requestId, request);
    this.byRequest.set(request.requestId, new Map(items.map((i) => [i.ticketId, i])));
    this.outbox.push(...outbox);
    for (const id of extra.deductionGaps ?? []) if (!this.deductionGaps.has(id)) this.deductionGaps.set(id, request.requestId);
    for (const c of extra.compensations ?? []) {
      if (!this.compensations.some((x) => x.eventCancellationRequestId === c.eventCancellationRequestId && x.orderId === c.orderId)) this.compensations.push(c);
    }
    return request;
  }

  async update(request: EventCancellationRequest): Promise<void> {
    const current = this.requests.get(request.requestId);
    if (!current) throw new Error(`회차 취소 요청이 없다: ${request.requestId}`);
    this.requests.set(request.requestId, keepDeferral(current, request));
  }

  async updateActive(request: EventCancellationRequest): Promise<boolean> {
    const current = this.requests.get(request.requestId);
    if (!current || (current.status !== 'RUNNING' && current.status !== 'REFUND_WINDOW')) return false;
    this.requests.set(request.requestId, keepDeferral(current, request));
    return true;
  }

  /** 온세일 미룸 칸만 쓴다(DB의 onsale_deferred_since·until처럼 진행률 쓰기와 따로, GAT-120 잔여) */
  async markOnsaleDeferral(requestId: string, deferral: OnsaleDeferral | undefined): Promise<void> {
    const current = this.requests.get(requestId);
    if (!current) return;
    const { onsaleDeferral: _old, ...rest } = current;
    this.requests.set(requestId, deferral === undefined ? rest : { ...rest, onsaleDeferral: { ...deferral } });
  }

  /**
   * W9-fix1 N8: 지금 값을 읽고 next를 불러 돌려준 값을 쓴다. 읽기와 쓰기 사이에 기다림이 없어(next는 동기) 한 프로세스 안에서는 요청 행 잠금과 같다.
   * next가 undefined면 쓰지 않는다. 요청이 없으면 undefined
   */
  async updateLocked(requestId: string, next: (current: EventCancellationRequest) => EventCancellationRequest | undefined): Promise<EventCancellationRequest | undefined> {
    const current = this.requests.get(requestId);
    if (!current) return undefined;
    const written = next(current);
    if (written === undefined) return undefined;
    const kept = keepDeferral(current, written);
    this.requests.set(requestId, kept);
    return kept;
  }

  async items(requestId: string): Promise<readonly EventRefundItem[]> {
    return [...(this.byRequest.get(requestId)?.values() ?? [])];
  }

  /** 확정 뒤 끝난 주문의 표 더하기(BAT-420 GAT-110 H). 없는 (요청, 표)만 더하고, 더한 것이 있을 때만 Outbox를 남긴다 */
  async addItems(
    requestId: string,
    items: readonly EventRefundItem[],
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: { readonly compensations?: readonly CompensationRow[] } = {},
  ): Promise<readonly EventRefundItem[]> {
    const existing = this.byRequest.get(requestId);
    if (!existing) throw new Error(`회차 취소 요청이 없다: ${requestId}`);
    const cancellationIds = new Set([...existing.values()].map((i) => i.cancellationId));
    const added = items.filter((i) => !existing.has(i.ticketId) && !cancellationIds.has(i.cancellationId));
    for (const i of added) existing.set(i.ticketId, i);
    if (added.length > 0) this.outbox.push(...outbox);
    // 확정 뒤 결제가 끝난 새 주문의 배상 행(F-07-8 RV-18). 같은 요청·주문은 한 행이다
    for (const c of extra.compensations ?? []) {
      if (!this.compensations.some((x) => x.eventCancellationRequestId === c.eventCancellationRequestId && x.orderId === c.orderId)) this.compensations.push(c);
    }
    return added;
  }

  async settlementNotice(requestId: string): Promise<EventRefundSettlementNotice | undefined> {
    return this.requests.has(requestId) ? (this.settlementNotices.get(requestId) ?? { failures: 0 }) : undefined;
  }

  async markSettlementNotice(requestId: string, state: EventRefundSettlementNotice): Promise<void> {
    if (this.requests.has(requestId)) this.settlementNotices.set(requestId, { ...state });
  }

  async settlementNoticesDue(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]> {
    return [...this.requests.values()]
      .filter((r) => {
        const n = this.settlementNotices.get(r.requestId);
        return r.status !== 'REJECTED' && n?.completionSentAtMs === undefined && (n?.nextAtMs === undefined || n.nextAtMs <= nowMs);
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
      .slice(0, limit);
  }

  /**
   * 끝나지 않은(PENDING·UNKNOWN) 항목만 쓴다(웨이브 끝 리뷰 K2: 끝난 상태를 덮지 않는다). 썼을 때만 Outbox와
   * 취소 행 실패 표시(K1·C1, cancellationFailures)·차액 대상 표시(C2·S1, deductionGaps)·일괄 환불 실패 건 표시(다시 보기 2 N2, failureCases)를 남긴다. 쓰지 않았으면 false
   */
  async updateItem(
    item: EventRefundItem,
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: {
      readonly cancellationFailure?: { readonly lastError: string };
      readonly deductionGap?: { readonly cancellationId: string; readonly requestId: string };
      readonly failureCase?: true;
    } = {},
  ): Promise<boolean> {
    const items = this.byRequest.get(item.requestId);
    const current = items?.get(item.ticketId);
    if (!items || !current) throw new Error(`회차 취소 항목이 없다: ${item.requestId}/${item.ticketId}`);
    if (current.status !== 'PENDING' && current.status !== 'UNKNOWN') return false;
    items.set(item.ticketId, item);
    this.outbox.push(...outbox);
    if (extra.cancellationFailure && !this.cancellationFailures.has(item.cancellationId)) this.cancellationFailures.set(item.cancellationId, extra.cancellationFailure.lastError);
    if (extra.deductionGap && !this.deductionGaps.has(extra.deductionGap.cancellationId)) this.deductionGaps.set(extra.deductionGap.cancellationId, extra.deductionGap.requestId);
    if (extra.failureCase === true && item.status === 'FAILED') this.failureCases.add(`${item.requestId}/${item.ticketId}`);
    return true;
  }

  async markApplied(requestId: string, ticketId: string, appliedAtMs: number): Promise<boolean> {
    const items = this.byRequest.get(requestId);
    const item = items?.get(ticketId);
    if (!items || !item || item.appliedAtMs !== undefined || item.status === 'NOT_APPLIED' || item.status === 'REFUNDED' || item.status === 'FAILED') return false;
    items.set(ticketId, { ...item, appliedAtMs, nextAttemptAtMs: appliedAtMs });
    return true;
  }

  async markNotApplied(requestId: string, ticketId: string): Promise<boolean> {
    const items = this.byRequest.get(requestId);
    const item = items?.get(ticketId);
    if (!items || !item || item.appliedAtMs !== undefined || item.status === 'NOT_APPLIED') return false;
    items.set(ticketId, { ...item, status: 'NOT_APPLIED', nextAttemptAtMs: undefined });
    return true;
  }

  async activeRequests(limit: number, after?: string): Promise<readonly EventCancellationRequest[]> {
    return [...this.requests.values()]
      .filter((r) => (r.status === 'RUNNING' || r.status === 'PAUSED' || r.status === 'REFUND_WINDOW') && (after === undefined || r.requestId > after))
      .sort((a, b) => (a.requestId < b.requestId ? -1 : 1))
      .slice(0, limit);
  }

  async dueItems(requestId: string, nowMs: number, limit: number): Promise<readonly EventRefundItem[]> {
    return (await this.items(requestId))
      .filter((i) => (i.status === 'PENDING' || i.status === 'UNKNOWN') && i.appliedAtMs !== undefined && (i.nextAttemptAtMs === undefined || i.nextAttemptAtMs <= nowMs))
      .slice(0, limit);
  }

  async dueWindowClosures(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]> {
    return [...this.requests.values()]
      .filter((r) => r.kind === 'POSTPONE' && r.status !== 'COMPLETED' && r.status !== 'REJECTED' && r.refundWindowClosesAtMs !== undefined && r.refundWindowClosesAtMs <= nowMs)
      .filter((r) => r.status === 'REFUND_WINDOW' || [...(this.byRequest.get(r.requestId)?.values() ?? [])].some((i) => i.appliedAtMs === undefined && (i.status === 'PENDING' || i.status === 'UNKNOWN')))
      .slice(0, limit);
  }
}

export class MemoryEventRefundAttemptStore implements EventRefundAttemptStore {
  readonly attempts: EventRefundAttempt[] = [];

  async record(attempt: EventRefundAttempt): Promise<void> {
    this.attempts.push(attempt);
  }

  async window(pg: RefundPgProvider, sinceMs: number): Promise<EventRefundWindowStats> {
    return this.#window(this.attempts.filter((a) => a.pg === pg && a.atMs >= sinceMs));
  }

  async windowAll(sinceMs: number): Promise<EventRefundWindowStats> {
    return this.#window(this.attempts.filter((a) => a.atMs >= sinceMs));
  }

  async recent(sinceMs: number): Promise<readonly { pg: RefundPgProvider; outcome: EventRefundAttemptOutcome; atMs: number }[]> {
    return this.attempts.filter((a) => a.atMs > sinceMs).map((a) => ({ pg: a.pg, outcome: a.outcome, atMs: a.atMs }));
  }

  #window(rows: readonly EventRefundAttempt[]): EventRefundWindowStats {
    return {
      calls: rows.length,
      failures: rows.filter((a) => a.outcome === 'FAILURE' || a.outcome === 'UNKNOWN').length,
      rejects: rows.filter((a) => a.outcome === 'REJECT').length,
      failedAmount: rows.filter((a) => a.outcome === 'FAILURE' || a.outcome === 'UNKNOWN').reduce((sum, a) => sum + a.amount, 0),
    };
  }

  async consecutiveFailures(pg: RefundPgProvider): Promise<number> {
    let n = 0;
    for (let i = this.attempts.length - 1; i >= 0; i--) {
      const a = this.attempts[i]!;
      if (a.pg !== pg) continue;
      if (a.outcome === 'SUCCESS') break;
      n++;
    }
    return n;
  }
}
