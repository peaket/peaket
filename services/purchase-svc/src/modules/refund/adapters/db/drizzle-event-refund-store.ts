// 회차 취소 일괄 환불의 purchase DB 저장소(BAT-425 GAT-120·GAT-130). 요청·진행률과 티켓별 취소 ID·상태·신청·재시도를 남긴다.
// 팬 알림은 항목 상태를 바꾸는 같은 트랜잭션의 Outbox 마지막 문장으로 넣는다(ADR-0116 결정 3).
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Clock, type Database, type DbTransaction, systemClock, writeOutbox } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import {
  EventRefundActiveConflict,
  EventRefundRequestClosed,
  type EventCancellationRequest,
  type EventRefundFault,
  type EventRefundItem,
  type EventRefundItemStatus,
  type EventRefundKind,
  type EventRefundProgress,
  type EventRefundStatus,
  type RefundPgProvider,
} from '../../domain/event-refund.js';
import type { EventRefundItemAdder, EventRefundOutboxMessage, EventRefundSettlementNotice, EventRefundStore } from '../../domain/event-refund-ports.js';
import type { CompensationRow } from '../../domain/compensation.js';
import type { OnsaleDeferral } from '../../domain/onsale-deferral.js';

interface RequestRow {
  id: string;
  event_id: string;
  kind: string;
  status: string;
  fault: string | null;
  fan_notice_reason: string | null;
  postponed_to: Date | string | null;
  refund_window_closes_at: Date | string | null;
  ruled_by: string | null;
  confirmed_by: string | null;
  target_orders: number;
  refund_total: number;
  compensation_targets: number;
  compensation_total: number;
  progress: EventRefundProgress | string;
  created_at: Date | string;
  updated_at: Date | string;
  /** GAT-120 잔여(ADR-0404, purchase 0047). 둘 다 있거나 둘 다 빈다 */
  onsale_deferred_since?: Date | string | null;
  onsale_deferred_until?: Date | string | null;
}

/** event_refund_item 행과 그 취소 행의 상태(잡기 어댑터도 같은 꼴로 읽는다) */
export interface ItemRow {
  request_id: string;
  ticket_id: string;
  order_id: string;
  cancellation_id: string;
  pg: string;
  status: string;
  attempts: number;
  last_error: string | null;
  applied_at: Date | string | null;
  next_attempt_at: Date | string | null;
  cancellation_status: string | null;
  refund_failed_at: Date | string | null;
}

const toRequest = (r: RequestRow): EventCancellationRequest => ({
  requestId: r.id,
  eventId: r.event_id,
  kind: r.kind as EventRefundKind,
  status: r.status as EventRefundStatus,
  ...(r.fault !== null ? { fault: r.fault as EventRefundFault } : {}),
  ...(r.fan_notice_reason !== null ? { fanNoticeReason: r.fan_notice_reason } : {}),
  ...(r.postponed_to !== null ? { postponedToMs: new Date(r.postponed_to).getTime() } : {}),
  ...(r.refund_window_closes_at !== null ? { refundWindowClosesAtMs: new Date(r.refund_window_closes_at).getTime() } : {}),
  targetOrders: Number(r.target_orders),
  refundTotal: Number(r.refund_total),
  compensationTargets: Number(r.compensation_targets),
  compensationTotal: Number(r.compensation_total),
  progress: typeof r.progress === 'string' ? (JSON.parse(r.progress) as EventRefundProgress) : r.progress,
  ...(r.ruled_by !== null ? { ruledBy: r.ruled_by } : {}),
  ...(r.confirmed_by !== null ? { confirmedBy: r.confirmed_by } : {}),
  createdAtMs: new Date(r.created_at).getTime(),
  updatedAtMs: new Date(r.updated_at).getTime(),
  ...(r.onsale_deferred_since != null && r.onsale_deferred_until != null
    ? { onsaleDeferral: { sinceMs: new Date(r.onsale_deferred_since).getTime(), untilMs: new Date(r.onsale_deferred_until).getTime() } }
    : {}),
});

export const toItem = (r: ItemRow): EventRefundItem => {
  // 환급 재시도 실행기가 order_cancellation을 REFUNDED/실패로 바꾸면 진행률도 그 값을 따른다.
  const status: EventRefundItemStatus =
    r.cancellation_status === 'REFUNDED' ? 'REFUNDED' : r.cancellation_status === 'VOIDED' || r.refund_failed_at !== null ? 'FAILED' : (r.status as EventRefundItemStatus);
  return {
    requestId: r.request_id,
    orderId: r.order_id,
    ticketId: r.ticket_id,
    cancellationId: r.cancellation_id,
    pg: r.pg as RefundPgProvider,
    status,
    attempts: Number(r.attempts),
    ...(r.last_error !== null ? { lastError: r.last_error } : {}),
    ...(r.applied_at !== null ? { appliedAtMs: new Date(r.applied_at).getTime() } : {}),
    ...(r.next_attempt_at !== null ? { nextAttemptAtMs: new Date(r.next_attempt_at).getTime() } : {}),
  };
};

@Injectable()
export class DrizzleEventRefundStore implements EventRefundStore, EventRefundItemAdder {
  private readonly clock: Clock;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    clock: Clock = systemClock,
  ) {
    this.clock = clock;
  }

  async find(requestId: string): Promise<EventCancellationRequest | undefined> {
    const r = await this.database.db.execute(sql`select * from event_cancellation_request where id = ${requestId}::uuid`);
    return r.rows[0] ? toRequest(r.rows[0] as unknown as RequestRow) : undefined;
  }

  async create(
    request: EventCancellationRequest,
    items: readonly EventRefundItem[],
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: { readonly deductionGaps?: readonly string[]; readonly compensations?: readonly CompensationRow[] } = {},
  ): Promise<EventCancellationRequest> {
    return this.database.transaction(async (tx) => {
      // 미룸 줄을 먼저 잠가, 최종 반려의 풀기와 이 확정 가운데 먼저 온 쪽이 이긴다(ADR-0721)
      const hold = await tx.execute(sql`
        select released_at from event_refund_hold
         where event_id = ${request.eventId}::uuid and cancellation_request_id = ${request.requestId}::uuid
         for update`);
      const isClosed = ((hold.rows[0] as { released_at: Date | string | null } | undefined)?.released_at ?? null) !== null;
      const inserted = await tx.execute(sql`
        insert into event_cancellation_request
          (id, event_id, kind, status, fault, fan_notice_reason, postponed_to, refund_window_closes_at, ruled_by, confirmed_by, target_orders, refund_total, compensation_targets, compensation_total, progress, created_at, updated_at)
        values (${request.requestId}::uuid, ${request.eventId}::uuid, ${request.kind}, ${request.status}, ${request.fault ?? null}, ${request.fanNoticeReason ?? null},
                ${request.postponedToMs !== undefined ? new Date(request.postponedToMs) : null}::timestamptz,
                ${request.refundWindowClosesAtMs !== undefined ? new Date(request.refundWindowClosesAtMs) : null}::timestamptz,
                ${request.ruledBy ?? null}, ${request.confirmedBy ?? null}, ${request.targetOrders}, ${request.refundTotal}, ${request.compensationTargets}, ${request.compensationTotal},
                ${JSON.stringify(request.progress)}::jsonb, ${new Date(request.createdAtMs)}::timestamptz, ${new Date(request.updatedAtMs)}::timestamptz)
        on conflict do nothing
        returning *`);
      if (!inserted.rows[0]) {
        const existing = await tx.execute(sql`select * from event_cancellation_request where id = ${request.requestId}::uuid`);
        if (existing.rows[0]) return toRequest(existing.rows[0] as unknown as RequestRow);
        // id가 아니라 event_cancellation_active_key(같은 회차의 진행 중 요청)와 부딪혔다. 500이 아니라 409 근거를 준다
        const active = await tx.execute(sql`
          select * from event_cancellation_request
           where event_id = ${request.eventId}::uuid
             and status in ('REQUESTED', 'JUDGED', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW')
           order by created_at limit 1`);
        const row = active.rows[0] as unknown as RequestRow | undefined;
        if (row) throw new EventRefundActiveConflict(row.id, row.event_id);
        throw new Error('event_cancellation_request를 쓰지 못했고 기존 요청도 없다');
      }
      // 확정은 시작하기 전에 미룸을 다시 건다. 풀려 있으면 그사이 반려된 요청이라 넣은 행까지 되돌린다
      if (isClosed) throw new EventRefundRequestClosed(request.requestId);
      for (const item of items) {
        await tx.execute(sql`
          insert into event_refund_item (request_id, ticket_id, order_id, cancellation_id, pg, status, attempts, last_error, applied_at, next_attempt_at, updated_at)
          values (${item.requestId}::uuid, ${item.ticketId}::uuid, ${item.orderId}::uuid, ${item.cancellationId}::uuid, ${item.pg}, ${item.status}, ${item.attempts}, ${item.lastError ?? null},
                  ${item.appliedAtMs !== undefined ? new Date(item.appliedAtMs) : null}::timestamptz,
                  ${item.nextAttemptAtMs !== undefined ? new Date(item.nextAttemptAtMs) : null}::timestamptz,
                  ${new Date(request.updatedAtMs)}::timestamptz)
          on conflict (request_id, ticket_id) do nothing`);
      }
      if (outbox.length > 0) await writeOutbox(tx, this.clock, outbox.map((m) => ({ topic: m.topic, key: m.key, payload: m.payload })));
      // 회차 취소(CANCEL) 확정은 그 회차의 열린 환급 미룸을 요청 ID와 관계없이 같은 트랜잭션에서 푼다(BAT-420 몫 D, R-T38 ③).
      // 그 뒤로는 진행 중 일괄 환불(RUNNING·PAUSED)이 마감 뒤 환급을 막고, 보류 취소는 이 요청이 전환한다
      if (request.kind === 'CANCEL') {
        await tx.execute(sql`
          update event_refund_hold set released_at = ${new Date(this.clock.now())}::timestamptz
           where event_id = ${request.eventId}::uuid and released_at is null`);
      }
      // 확정 때 찾은 공제 차액 대상을 요청 행과 같은 트랜잭션에서 표시한다(웨이브 끝 리뷰 C2·S1). CS 건은 일괄 환불 실행기 틱이 연다
      await markDeductionGaps(tx, extra.deductionGaps ?? [], request.requestId, this.clock.now());
      // 배상 행(BAT-425, ADR-0317): 요청·항목과 같은 트랜잭션이다. 같은 요청·주문의 다시 확정은 유일 인덱스가 한 행으로 막는다
      await insertCompensations(tx, extra.compensations ?? []);
      return toRequest(inserted.rows[0] as unknown as RequestRow);
    });
  }

  async update(request: EventCancellationRequest): Promise<void> {
    await this.database.db.execute(sql`update event_cancellation_request set ${requestColumns(request)} where id = ${request.requestId}::uuid`);
  }

  async updateActive(request: EventCancellationRequest): Promise<boolean> {
    const r = await this.database.db.execute(sql`
      update event_cancellation_request set ${requestColumns(request)}
       where id = ${request.requestId}::uuid and status in ('RUNNING', 'REFUND_WINDOW')
       returning id`);
    return r.rows.length > 0;
  }

  /**
   * W9-fix1 N8(transfer-refund §5 '멈춤 표시는 합쳐 쓴다'): 요청 행을 FOR NO KEY UPDATE(잡기와 같은 잠금)로 잡은 한 트랜잭션에서 지금 행을 읽어 next를 부르고,
   * 돌려준 값을 쓴다. 다른 쪽이 그 행을 잡고 있으면 읽기부터 기다리므로 next는 늘 커밋된 최신 멈춤을 받는다. undefined면 쓰지 않는다. 행이 없으면 undefined
   */
  async updateLocked(requestId: string, next: (current: EventCancellationRequest) => EventCancellationRequest | undefined): Promise<EventCancellationRequest | undefined> {
    return this.database.transaction(async (tx) => {
      const locked = await tx.execute(sql`select * from event_cancellation_request where id = ${requestId}::uuid for no key update`);
      const row = locked.rows[0] as unknown as RequestRow | undefined;
      if (!row) return undefined;
      const written = next(toRequest(row));
      if (written === undefined) return undefined;
      const r = await tx.execute(sql`update event_cancellation_request set ${requestColumns(written)} where id = ${requestId}::uuid returning *`);
      return toRequest(r.rows[0] as unknown as RequestRow);
    });
  }

  /**
   * 확정 뒤 끝난 주문의 표 더하기(BAT-420 GAT-110 H, ADR-0280 결정 4). 없는 (요청, 표)만 PENDING으로 더한다((request_id, ticket_id)·cancellation_id 유일).
   * 팬 확정 알림 Outbox는 같은 트랜잭션에, 실제로 더한 항목이 있을 때만 남긴다. 더한 항목을 돌려준다
   */
  async addItems(
    requestId: string,
    items: readonly EventRefundItem[],
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: { readonly compensations?: readonly CompensationRow[] } = {},
  ): Promise<readonly EventRefundItem[]> {
    return this.database.transaction(async (tx) => {
      const added: EventRefundItem[] = [];
      const nowMs = this.clock.now();
      for (const item of items) {
        const r = await tx.execute(sql`
          insert into event_refund_item (request_id, ticket_id, order_id, cancellation_id, pg, status, attempts, last_error, applied_at, next_attempt_at, updated_at)
          values (${requestId}::uuid, ${item.ticketId}::uuid, ${item.orderId}::uuid, ${item.cancellationId}::uuid, ${item.pg}, ${item.status}, ${item.attempts}, ${item.lastError ?? null},
                  ${item.appliedAtMs !== undefined ? new Date(item.appliedAtMs) : null}::timestamptz,
                  ${item.nextAttemptAtMs !== undefined ? new Date(item.nextAttemptAtMs) : null}::timestamptz,
                  ${new Date(nowMs)}::timestamptz)
          on conflict do nothing
          returning ticket_id`);
        if (r.rows.length > 0) added.push({ ...item, requestId });
      }
      // 확정 뒤 결제가 끝난 새 주문의 배상 행(F-07-8 RV-18, R-T46 ④). 항목과 같은 트랜잭션이라 배상 행 쓰기가 실패하면 항목도 남지 않는다
      await insertCompensations(tx, extra.compensations ?? []);
      if (added.length > 0 && outbox.length > 0) await writeOutbox(tx, this.clock, outbox.map((m) => ({ topic: m.topic, key: m.key, payload: m.payload })));
      return added;
    });
  }

  /** 정산 알리기 상태(F-07-8, purchase 0038 settlement_* 칸). 요청이 없으면 undefined */
  async settlementNotice(requestId: string): Promise<EventRefundSettlementNotice | undefined> {
    const r = await this.database.db.execute(sql`
      select settlement_hold_sent_at, settlement_completion_sent_at, settlement_next_at, settlement_notice_failures
        from event_cancellation_request where id = ${requestId}::uuid`);
    const row = r.rows[0] as unknown as NoticeRow | undefined;
    return row === undefined ? undefined : noticeOf(row);
  }

  /** 정산 알리기 칸만 쓴다(진행률·updated_at은 그대로) */
  async markSettlementNotice(requestId: string, state: EventRefundSettlementNotice): Promise<void> {
    const at = (ms: number | undefined) => (ms === undefined ? null : new Date(ms));
    await this.database.db.execute(sql`
      update event_cancellation_request
         set settlement_hold_sent_at = ${at(state.holdSentAtMs)}::timestamptz,
             settlement_completion_sent_at = ${at(state.completionSentAtMs)}::timestamptz,
             settlement_next_at = ${at(state.nextAtMs)}::timestamptz,
             settlement_notice_failures = ${state.failures}
       where id = ${requestId}::uuid`);
  }

  /** 온세일 미룸 두 칸만 쓴다(GAT-120 잔여, ADR-0404, purchase 0047). undefined면 비운다. 진행률·updated_at은 그대로 */
  async markOnsaleDeferral(requestId: string, deferral: OnsaleDeferral | undefined): Promise<void> {
    await this.database.db.execute(sql`
      update event_cancellation_request
         set onsale_deferred_since = ${deferral === undefined ? null : new Date(deferral.sinceMs)}::timestamptz,
             onsale_deferred_until = ${deferral === undefined ? null : new Date(deferral.untilMs)}::timestamptz
       where id = ${requestId}::uuid`);
  }

  /** 정산 완료를 아직 보내지 않았고 다시 부를 시각이 지났거나 빈 요청(REJECTED 빼고, 확정 차례) */
  async settlementNoticesDue(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]> {
    const r = await this.database.db.execute(sql`
      select * from event_cancellation_request
       where settlement_completion_sent_at is null
         and status <> 'REJECTED'
         and (settlement_next_at is null or settlement_next_at <= ${new Date(nowMs)}::timestamptz)
       order by created_at, id
       limit ${limit}`);
    return (r.rows as unknown as RequestRow[]).map(toRequest);
  }

  async items(requestId: string): Promise<readonly EventRefundItem[]> {
    const r = await this.database.db.execute(sql`
      select i.*, c.status as cancellation_status, c.refund_failed_at
        from event_refund_item i
        left join order_cancellation c on c.id = i.cancellation_id
       where i.request_id = ${requestId}::uuid
       order by i.ticket_id`);
    return (r.rows as unknown as ItemRow[]).map(toItem);
  }

  /**
   * 끝나지 않은(PENDING·UNKNOWN) 잡히지 않은 항목만 쓴다(웨이브 끝 리뷰 K2: 끝난 상태를 덮지 않고, 잡기를 거친 쪽의 처리를 건드리지 않는다).
   * 썼을 때만 같은 트랜잭션에 Outbox·취소 행 실패 표시(K1·C1)·차액 대상 표시(C2·S1)를 남긴다. 쓰지 않았으면 false
   */
  async updateItem(
    item: EventRefundItem,
    outbox: readonly EventRefundOutboxMessage[] = [],
    extra: {
      readonly cancellationFailure?: { readonly lastError: string };
      readonly deductionGap?: { readonly cancellationId: string; readonly requestId: string };
      readonly failureCase?: true;
      readonly accountPending?: true;
    } = {},
  ): Promise<boolean> {
    const { failureCase, ...side } = extra;
    return this.database.transaction(async (tx) => {
      // FAILED로 끝내며 failureCase가 있으면 같은 문장에서 일괄 환불 실패 건을 열 대상으로 표시한다(다시 보기 2 N2)
      const failureCaseAt = failureCase === true && item.status === 'FAILED' ? new Date(this.clock.now()) : null;
      const updated = await tx.execute(sql`
        update event_refund_item
           set status = ${item.status}, attempts = ${item.attempts}, last_error = ${item.lastError ?? null},
               applied_at = ${item.appliedAtMs !== undefined ? new Date(item.appliedAtMs) : null}::timestamptz,
               next_attempt_at = ${item.nextAttemptAtMs !== undefined ? new Date(item.nextAttemptAtMs) : null}::timestamptz,
               failure_case_at = coalesce(failure_case_at, ${failureCaseAt}::timestamptz),
               updated_at = now()
         where request_id = ${item.requestId}::uuid and ticket_id = ${item.ticketId}::uuid
           and status in ('PENDING', 'UNKNOWN') and claim_token is null
         returning cancellation_id`);
      const row = updated.rows[0] as { cancellation_id: string } | undefined;
      if (!row) return false;
      await finishSideWrites(tx, this.clock, { requestId: item.requestId, cancellationId: row.cancellation_id, outbox, ...side });
      return true;
    });
  }

  async markApplied(requestId: string, ticketId: string, appliedAtMs: number): Promise<boolean> {
    const r = await this.database.db.execute(sql`
      update event_refund_item
         set applied_at = ${new Date(appliedAtMs)}::timestamptz,
             next_attempt_at = ${new Date(appliedAtMs)}::timestamptz,
             updated_at = now()
       where request_id = ${requestId}::uuid
         and ticket_id = ${ticketId}::uuid
         and applied_at is null
         and status in ('PENDING', 'UNKNOWN')
       returning ticket_id`);
    return r.rows.length > 0;
  }

  async markNotApplied(requestId: string, ticketId: string): Promise<boolean> {
    const r = await this.database.db.execute(sql`
      update event_refund_item
         set status = 'NOT_APPLIED', next_attempt_at = null, updated_at = now()
       where request_id = ${requestId}::uuid
         and ticket_id = ${ticketId}::uuid
         and applied_at is null
         and status <> 'NOT_APPLIED'
       returning ticket_id`);
    return r.rows.length > 0;
  }

  async activeRequests(limit: number, after?: string): Promise<readonly EventCancellationRequest[]> {
    const r = await this.database.db.execute(sql`
      select * from event_cancellation_request
       where status in ('RUNNING', 'PAUSED', 'REFUND_WINDOW')
         ${after === undefined ? sql`` : sql`and id > ${after}::uuid`}
       order by id
       limit ${limit}`);
    return (r.rows as unknown as RequestRow[]).map(toRequest);
  }

  async dueItems(requestId: string, nowMs: number, limit: number): Promise<readonly EventRefundItem[]> {
    const r = await this.database.db.execute(sql`
      select i.*, c.status as cancellation_status, c.refund_failed_at
        from event_refund_item i
        left join order_cancellation c on c.id = i.cancellation_id
       where i.request_id = ${requestId}::uuid
         and i.status in ('PENDING', 'UNKNOWN')
         and i.applied_at is not null
         -- 팬 취소의 길이 먼저 끝낸 항목은 취소 행이 결과를 가진다(toItem). 잡기(claimOrders)도 집지 않으므로 여기서도 뺀다
         and (c.id is null or (c.status not in ('REFUNDED', 'VOIDED') and c.refund_failed_at is null))
         and (i.next_attempt_at is null or i.next_attempt_at <= ${new Date(nowMs)}::timestamptz)
       order by i.ticket_id
       limit ${limit}`);
    return (r.rows as unknown as ItemRow[]).map(toItem);
  }

  async dueWindowClosures(nowMs: number, limit: number): Promise<readonly EventCancellationRequest[]> {
    const r = await this.database.db.execute(sql`
      select * from event_cancellation_request
       where kind = 'POSTPONE'
         and status not in ('COMPLETED', 'REJECTED')
         and refund_window_closes_at is not null
         and refund_window_closes_at <= ${new Date(nowMs)}::timestamptz
         and (status = 'REFUND_WINDOW' or exists (
           select 1 from event_refund_item i
            where i.request_id = event_cancellation_request.id and i.applied_at is null and i.status in ('PENDING', 'UNKNOWN')))
       order by refund_window_closes_at, id
       limit ${limit}`);
    return (r.rows as unknown as RequestRow[]).map(toRequest);
  }
}

interface NoticeRow {
  settlement_hold_sent_at: Date | string | null;
  settlement_completion_sent_at: Date | string | null;
  settlement_next_at: Date | string | null;
  settlement_notice_failures: number | string;
}

const noticeOf = (r: NoticeRow): EventRefundSettlementNotice => ({
  ...(r.settlement_hold_sent_at !== null ? { holdSentAtMs: new Date(r.settlement_hold_sent_at).getTime() } : {}),
  ...(r.settlement_completion_sent_at !== null ? { completionSentAtMs: new Date(r.settlement_completion_sent_at).getTime() } : {}),
  ...(r.settlement_next_at !== null ? { nextAtMs: new Date(r.settlement_next_at).getTime() } : {}),
  failures: Number(r.settlement_notice_failures),
});

/** 배상 행 넣기(확정·쓸어 담기 공용, ACCOUNT_PENDING). 같은 요청·주문은 유일 인덱스가 한 행으로 막는다 */
async function insertCompensations(tx: DbTransaction, rows: readonly CompensationRow[]): Promise<void> {
  for (const c of rows) {
    await tx.execute(sql`
      insert into compensation (id, event_cancellation_request_id, order_id, event_id, account_id, promoter_id, base_amount, amount, status, account_last4, transfer_id, receivable_id, failure_reason, account_notice_count, account_notice_next_at, created_at, updated_at)
      values (${c.id}::uuid, ${c.eventCancellationRequestId}::uuid, ${c.orderId}::uuid, ${c.eventId}::uuid, ${c.accountId}::uuid, ${c.promoterId ?? null}::uuid,
              ${c.baseAmount}, ${c.amount}, 'ACCOUNT_PENDING', null, null, null, null, 0, ${new Date(c.createdAtMs)}::timestamptz,
              ${new Date(c.createdAtMs)}::timestamptz, ${new Date(c.updatedAtMs)}::timestamptz)
      on conflict (event_cancellation_request_id, order_id) do nothing`);
  }
}

/** 요청 행에서 바꿀 수 있는 칸(update·updateActive·updateLocked가 같은 꼴로 쓴다) */
function requestColumns(request: EventCancellationRequest) {
  return sql`status = ${request.status}, fault = ${request.fault ?? null}, fan_notice_reason = ${request.fanNoticeReason ?? null},
             postponed_to = ${request.postponedToMs !== undefined ? new Date(request.postponedToMs) : null}::timestamptz,
             refund_window_closes_at = ${request.refundWindowClosesAtMs !== undefined ? new Date(request.refundWindowClosesAtMs) : null}::timestamptz,
             ruled_by = ${request.ruledBy ?? null}, confirmed_by = ${request.confirmedBy ?? null}, target_orders = ${request.targetOrders},
             refund_total = ${request.refundTotal}, compensation_targets = ${request.compensationTargets}, compensation_total = ${request.compensationTotal},
             progress = ${JSON.stringify(request.progress)}::jsonb, updated_at = ${new Date(request.updatedAtMs)}::timestamptz`;
}

/**
 * 공제 차액 대상 표시(웨이브 끝 리뷰 C2·S1, transfer-refund §5 '그래도 남는 건'). 아직 표시하지 않은 행에만 그 요청 ID와 시각을 쓴다(처음 표시한 요청이 남는다).
 * CS 건은 일괄 환불 실행기 틱이 deduction_gap_opened_at이 빈 행마다 연다
 */
export async function markDeductionGaps(tx: DbTransaction, cancellationIds: readonly string[], requestId: string, nowMs: number): Promise<void> {
  const ids = [...new Set(cancellationIds)];
  if (ids.length === 0) return;
  await tx.execute(sql`
    update order_cancellation
       set deduction_gap_at = ${new Date(nowMs)}::timestamptz, deduction_gap_request_id = ${requestId}::uuid
     where id = any(${`{${ids.join(',')}}`}::uuid[]) and deduction_gap_at is null`);
}

/**
 * 항목 쓰기와 같은 트랜잭션의 뒤따르는 쓰기(웨이브 끝 리뷰 K1·C1·C2). 차례: 취소 행 실패 표시 → 차액 대상 표시 → 팬 알림 Outbox(마지막 문장, ADR-0116 결정 3).
 * 실패 표시는 이 요청이 만들거나 전환한 REFUND_PENDING 행에만 쓴다. 다른 실행기가 맡은 행(전환에서 진 팬 보류 취소 등)이나 끝난 행은 건드리지 않는다
 */
export async function finishSideWrites(
  tx: DbTransaction,
  clock: Clock,
  w: {
    readonly requestId: string;
    readonly cancellationId: string;
    readonly outbox?: readonly EventRefundOutboxMessage[];
    readonly cancellationFailure?: { readonly lastError: string };
    readonly deductionGap?: { readonly cancellationId: string; readonly requestId: string };
    /** 항목을 ACCOUNT_PENDING으로 끝냈다: 그 취소 행을 계좌 대기로 둔다(BUILD_ORDER GAT-090) */
    readonly accountPending?: true;
  },
): Promise<void> {
  const nowMs = clock.now();
  if (w.accountPending) {
    // 계좌 대기(docs/features/payment.md §6 '계좌 대기'): 팬에게 계좌를 묻는 첫 안내가 바로 나가게 보낼 시각도 함께 쓴다. 재시도 횟수는 그대로, next_refund_at 빔. 이미 쓴 시각은 두고(coalesce) CS '환불 대기' 건은 틱 끝 다시 열기가 연다
    await tx.execute(sql`
      update order_cancellation
         set refund_account_required_at = coalesce(refund_account_required_at, ${new Date(nowMs)}::timestamptz),
             refund_account_notice_next_at = coalesce(refund_account_notice_next_at, ${new Date(nowMs)}::timestamptz),
             next_refund_at = null
       where id = ${w.cancellationId}::uuid
         and event_cancellation_request_id = ${w.requestId}::uuid
         and status = 'REFUND_PENDING'`);
  }
  if (w.cancellationFailure) {
    await tx.execute(sql`
      update order_cancellation
         set refund_failed_at = ${new Date(nowMs)}::timestamptz, refund_last_error = ${w.cancellationFailure.lastError}, next_refund_at = null
       where id = ${w.cancellationId}::uuid
         and event_cancellation_request_id = ${w.requestId}::uuid
         and status = 'REFUND_PENDING'
         and refund_failed_at is null`);
  }
  if (w.deductionGap) await markDeductionGaps(tx, [w.deductionGap.cancellationId], w.deductionGap.requestId, nowMs);
  const outbox = w.outbox ?? [];
  if (outbox.length > 0) await writeOutbox(tx, clock, outbox.map((m) => ({ topic: m.topic, key: m.key, payload: m.payload })));
}
