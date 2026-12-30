// 예매 취소 Saga의 purchase DB 어댑터(GAT-080, docs/data.md order_cancellation).
// 주문·티켓·좌석은 purchase DB에서 읽고, 취소 행은 한 트랜잭션에 쓴다. 좌석 되돌리기는 inventory의 SeatSales를 쓴다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { DATABASE, type Database, type DbTransaction, IdempotencyStore } from '@peaket/platform';
import { and, eq, exists, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { SeatMap, SeatSales } from '../../../inventory/index.js';
import type { CancellationOrderView, CancellationReason, CancellationRecord, CancellationWriteOutcome, DueRefund, RefundAccountAnswer } from '../../domain/cancellation.js';
import { orderItemRefundKey, REFUND_ACCOUNT_MAX_ATTEMPTS } from '../../domain/cancellation.js';
import type { ApprovalRefundWrites, ApprovalWriteLost, CancellationClaims, CancellationConfigs, CancellationOrders, CancellationWrites, EntryRecords, RefundAccountWrites, RefundOpsStore, SeatReturnNotices, SeatReturns } from '../../domain/ports.js';
import { evaluateTicketRefundOp, type RefundOpConfirmResult, type RefundOpRearmResult, type RefundOpWriteResult, type RefundOpsCancellationRow, type RefundOpsCheckQuery, type RefundOpsCheckView } from '../../domain/refund-ops.js';
import { DrizzleOrderStore, type OrderNotice, orderCancellation, orderEvent, orderItem, purchaseOrder } from '../../../booking/index.js';
import { eventRefundItem } from './schema.js';

/** 같은 트랜잭션의 시도 올리기가 0행일 때 멱등 키 행까지 되돌리는 표지 */
class BeginAttemptNotApplied extends Error {}

/** 승인 환불이 본 값과 지금 값이 달라 approval_refund까지 되돌리는 표지 */
class ApprovalSeenChanged extends Error {}

/**
 * 재량 면제(order_cancellation.approval_kind). 티켓을 취소하지 않고 면제분만 부분 환급하므로(transfer-refund §3.2)
 * 항목 열쇠로 맞추지 않고 남은 환급액에서 따로 깎으며, 주문 상태 옮기기(T22~T25)의 셈에도 넣지 않는다(ADR-0423 결정 8)
 */
const WAIVER_KIND = 'DISCRETIONARY_WAIVER';
/** 팬이 신청한 연기 환급을 실행기가 이어받기까지 두는 틈 [가정]. 그동안 신청한 요청이 결제사 취소를 마친다 */
const POSTPONED_RUNNER_DELAY_MS = 60_000;

const cancellationRecordOf = (r: typeof orderCancellation.$inferSelect): CancellationRecord => ({
  cancellationId: r.id,
  orderId: r.orderId,
  ticketId: r.ticketId,
  refundAmount: r.refundAmount,
  state: r.status as CancellationRecord['state'],
  refundAttempts: r.refundAttempts,
  ...(r.approvalKind ? { kind: r.approvalKind } : {}),
});

/**
 * 승인의 취소 행: approval_id가 그 승인이거나 그 승인의 approval_refund.cancellation_id가 가리키는 행. 다른 승인이 만든 이상 표시 행을
 * 이어 받은 승인은 뒤의 것으로만 행을 찾는다(ADR-0473 결정 7). 그 행의 종류는 처음 승인의 것이라 kind는 approval_refund에서 읽는다
 */
async function approvalRowsOf(db: Database['db'] | DbTransaction, approvalId: string): Promise<CancellationRecord[]> {
  const rows = await db
    .select({ row: orderCancellation, kind: sql<string | null>`(select ar.kind from approval_refund ar where ar.approval_id = ${approvalId}::uuid)` })
    .from(orderCancellation)
    .where(or(eq(orderCancellation.approvalId, approvalId), eq(orderCancellation.id, sql`(select ar.cancellation_id from approval_refund ar where ar.approval_id = ${approvalId}::uuid)`)));
  return rows.map(({ row, kind }) => cancellationRecordOf({ ...row, approvalKind: kind ?? row.approvalKind }));
}

/**
 * 그 취소 행을 가진 승인 기록(approval_refund)의 상태를 승인마다 행 전체를 보고 맞춘다(F-06-3 T1). 이상 표시 행을 다른 승인이 이어 받았으면
 * 두 승인을 모두 맞춘다. 승인이 없는 취소(팬 취소 등)는 0행이다. order_id 조건은 approval_refund_order_idx를 타게 하려는 것이다
 */
async function syncApprovalStatus(tx: DbTransaction, q: { readonly cancellationId: string; readonly orderId: string }): Promise<void> {
  await tx.execute(sql`
    update approval_refund ar
    set status = (
      select case
        when bool_and(oc.status = 'VOIDED') then 'VOIDED'
        when bool_and(oc.status = 'REFUNDED') then 'REFUNDED'
        when bool_or(oc.status = 'REQUESTED') then 'REQUESTED'
        else 'REFUND_PENDING' end
      from order_cancellation oc
      where oc.approval_id = ar.approval_id or oc.id = ar.cancellation_id)
    where ar.approval_id = (select own.approval_id from order_cancellation own where own.id = ${q.cancellationId}::uuid)
       or (ar.order_id = ${q.orderId}::uuid and ar.cancellation_id = ${q.cancellationId}::uuid)`);
}

/** 남은 환급액 셈이 보는 주문 항목 칸 */
interface RefundItemRow {
  readonly orderId: string;
  readonly status: string;
  readonly lineNo: number;
  readonly ticketId: string | null;
  readonly unitPrice: number;
}

/**
 * 항목마다 남은 환급액(ADR-0400 결정 4 '주문 항목 합계 − 이미 환급한 몫', ADR-0423 결정 2·8). rows는 한 주문의 항목 전부(줄 번호 차례), active는 VOIDED 아닌 취소 행이다:
 * ① 항목 = 단가 − 그 항목 열쇠(티켓 ID, 티켓이 없으면 항목 열쇠)의 VOIDED 아닌 취소 행 금액(재량 면제 행 빼고). 0원 아래로 내려가지 않는다
 * ② 주문이 보상으로 끝났으면(COMPENSATED) 모든 항목 0원(보상 취소가 결제를 전액 취소한 몫)
 * ③ VOIDED 아닌 재량 면제 행 합을 (가) 이미 취소된 항목의 남은 공제에, (나) 남으면 취소되지 않은 항목에 줄 번호 차례로 깎는다.
 *    0원 항목은 건너뛰고 한 항목을 넘는 몫은 다음 항목으로 넘어간다
 */
function remainingRefundsOf<R extends RefundItemRow>(rows: readonly R[], active: readonly { ticketId: string; refundAmount: number; approvalKind: string | null }[]): { readonly row: R; readonly left: number }[] {
  if (rows[0]?.status === 'COMPENSATED') return rows.map((row) => ({ row, left: 0 }));
  const itemRows = active.filter((c) => c.approvalKind !== WAIVER_KIND);
  const items = rows.map((row) => {
    const key = row.ticketId ?? orderItemRefundKey(row.orderId, row.lineNo);
    const matched = itemRows.filter((c) => c.ticketId === key);
    const left = Math.max(0, row.unitPrice - matched.reduce((sum, c) => sum + c.refundAmount, 0));
    return { row, left, cancelled: matched.length > 0 };
  });
  let waiver = active.filter((c) => c.approvalKind === WAIVER_KIND).reduce((sum, c) => sum + c.refundAmount, 0);
  for (const item of [...items.filter((x) => x.cancelled), ...items.filter((x) => !x.cancelled)]) {
    if (waiver <= 0) break;
    const take = Math.min(item.left, waiver);
    item.left -= take;
    waiver -= take;
  }
  return items;
}

/** 주문·항목·회차 설정을 읽는 어댑터. 티켓 ID로 주문 한 장을 찾는다 */
@Injectable()
export class DrizzleCancellationOrders implements CancellationOrders {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject('REFUND_CANCELLATION_CONFIGS') private readonly configs: CancellationConfigs,
    @Optional() @Inject('REFUND_ENTRY_RECORDS') private readonly entryRecords?: EntryRecords,
  ) {}

  async findByTicket(ticketId: string): Promise<CancellationOrderView | undefined> {
    const [row] = await this.database.db
      .select({
        orderId: purchaseOrder.id,
        eventId: purchaseOrder.eventId,
        accountId: purchaseOrder.accountId,
        status: purchaseOrder.status,
        createdAt: purchaseOrder.createdAt,
        refundFees: purchaseOrder.refundFees,
        ticketId: orderItem.ticketId,
        seatId: orderItem.seatId,
        unitPrice: orderItem.unitPrice,
      })
      .from(orderItem)
      .innerJoin(purchaseOrder, eq(orderItem.orderId, purchaseOrder.id))
      .where(eq(orderItem.ticketId, ticketId))
      .limit(1);
    if (!row || row.ticketId === null) return undefined;
    const config = await this.configs.config(row.eventId);
    if (!config) return undefined;
    return {
      orderId: row.orderId,
      eventId: row.eventId,
      ticketId: row.ticketId,
      seatId: row.seatId,
      payerAccountId: row.accountId,
      ticketPrice: row.unitPrice,
      bookedAtMs: row.createdAt.getTime(),
      ...(row.refundFees !== null ? { refundFees: row.refundFees } : {}),
      saleEndsAtMs: config.saleEndsAtMs,
      ...(config.entryOpensAtMs !== undefined ? { entryOpensAtMs: config.entryOpensAtMs } : {}),
      orderStatus: row.status,
    };
  }

  /**
   * 주문 ID의 항목 전부(F-06-3 승인 환불), 줄 번호 차례. 항목마다 회차 설정을 읽는다.
   * 남은 환급액은 remainingRefundsOf가 셈한다
   */
  async byOrder(orderId: string): Promise<CancellationOrderView[]> {
    const rows = await this.database.db
      .select({
        orderId: purchaseOrder.id,
        eventId: purchaseOrder.eventId,
        accountId: purchaseOrder.accountId,
        status: purchaseOrder.status,
        createdAt: purchaseOrder.createdAt,
        paymentEventSeq: purchaseOrder.paymentEventSeq,
        lineNo: orderItem.lineNo,
        ticketId: orderItem.ticketId,
        seatId: orderItem.seatId,
        unitPrice: orderItem.unitPrice,
      })
      .from(orderItem)
      .innerJoin(purchaseOrder, eq(orderItem.orderId, purchaseOrder.id))
      .where(eq(orderItem.orderId, orderId))
      .orderBy(orderItem.lineNo);
    if (rows.length === 0) return [];
    const paid = await this.database.db
      .select({ occurredAt: orderEvent.occurredAt })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, orderId), eq(orderEvent.toStatus, 'CONFIRMED')))
      .orderBy(sql`${orderEvent.seq} desc`)
      .limit(1);
    const cancelled = await this.database.db
      .select({
        ticketId: orderCancellation.ticketId,
        refundAmount: orderCancellation.refundAmount,
        status: orderCancellation.status,
        approvalKind: orderCancellation.approvalKind,
        entryRecordedAt: orderCancellation.entryRecordedAt,
      })
      .from(orderCancellation)
      .where(eq(orderCancellation.orderId, orderId));
    const active = cancelled.filter((c) => c.status !== 'VOIDED');
    const items = remainingRefundsOf(rows, active);
    const out: CancellationOrderView[] = [];
    for (const { row, left } of items) {
      const config = await this.configs.config(row.eventId);
      if (!config) continue;
      out.push({
        orderId: row.orderId,
        eventId: row.eventId,
        ticketId: row.ticketId ?? '',
        seatId: row.seatId,
        payerAccountId: row.accountId,
        ticketPrice: row.unitPrice,
        bookedAtMs: row.createdAt.getTime(),
        saleEndsAtMs: config.saleEndsAtMs,
        ...(config.entryOpensAtMs !== undefined ? { entryOpensAtMs: config.entryOpensAtMs } : {}),
        ...(config.eventStartsAtMs !== undefined ? { eventStartsAtMs: config.eventStartsAtMs } : {}),
        orderStatus: row.status,
        issueGeneration: Number(row.paymentEventSeq),
        ...(paid[0]?.occurredAt ? { paidAtMs: paid[0].occurredAt.getTime() } : {}),
        refundableAmount: left,
        lineNo: row.lineNo,
        entryRecorded: row.ticketId === null ? false : (await this.#enteredPerTicketService(row.ticketId)) || active.some((c) => c.ticketId === row.ticketId && c.entryRecordedAt !== null),
      });
    }
    return out;
  }

  /** ticket-svc의 입장 기록. 포트가 없거나 읽지 못하면 false(취소 행의 입장 기록으로 가른다) */
  async #enteredPerTicketService(ticketId: string): Promise<boolean> {
    const records = await this.entryRecords?.lookup([ticketId], Date.now() + 2_000).catch(() => undefined);
    return records?.get(ticketId)?.entered === true;
  }

  /** 승인의 모든 취소 행(IR-21). 다중 티켓·다중 주문의 다시 오기를 한 번에 본다 */
  async approvalRefundOf(approvalId: string): Promise<CancellationRecord[]> {
    return approvalRowsOf(this.database.db, approvalId);
  }

  async cancellationsOf(orderId: string): Promise<CancellationRecord[]> {
    const rows = await this.database.db.select().from(orderCancellation).where(eq(orderCancellation.orderId, orderId));
    return rows.map(cancellationRecordOf);
  }

  async findCancellation(cancellationId: string): Promise<CancellationRecord | undefined> {
    const [row] = await this.database.db
      .select({
        cancellationId: orderCancellation.id,
        orderId: orderCancellation.orderId,
        ticketId: orderCancellation.ticketId,
        refundAmount: orderCancellation.refundAmount,
        deductionAmount: orderCancellation.deductionAmount,
        deductionBp: orderCancellation.deductionBp,
        reason: orderCancellation.reason,
        createdAt: orderCancellation.createdAt,
        state: orderCancellation.status,
        refundAttempts: orderCancellation.refundAttempts,
        refundAttempt: orderCancellation.refundAttempt,
        kind: orderCancellation.approvalKind,
        accountRequiredAt: orderCancellation.refundAccountRequiredAt,
        refundAccountIdemKey: orderCancellation.refundAccountIdemKey,
        refundAccountAnswer: orderCancellation.refundAccountAnswer,
      })
      .from(orderCancellation)
      .where(eq(orderCancellation.id, cancellationId))
      .limit(1);
    if (!row) return undefined;
    const { accountRequiredAt, refundAccountIdemKey, refundAccountAnswer, kind, ...rest } = row;
    return {
      ...rest,
      state: row.state as CancellationRecord['state'],
      reason: row.reason as CancellationRecord['reason'],
      ...(kind !== null ? { kind } : {}),
      ...(accountRequiredAt ? { refundAccountRequired: true } : {}),
      ...(refundAccountIdemKey !== null ? { refundAccountIdemKey } : {}),
      ...(refundAccountAnswer !== null ? { refundAccountAnswer: refundAccountAnswer as RefundAccountAnswer } : {}),
    };
  }
}

/** order_cancellation 쓰기. 같은 취소 ID는 REPLAYED, 같은 티켓의 다른 진행 중 취소는 CONFLICT다 */
@Injectable()
export class DrizzleCancellationWrites implements CancellationWrites, ApprovalRefundWrites, CancellationClaims, RefundAccountWrites {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject('REFUND_ORDER_STORE') private readonly orders: DrizzleOrderStore,
  ) {}

  async create(q: Parameters<CancellationWrites['create']>[0]): Promise<CancellationWriteOutcome> {
    return this.database.transaction(async (tx) => {
      // 주문 행을 잠가 같은 티켓의 두 요청이 겹치지 않게 한다
      const [order] = await tx.select({ id: purchaseOrder.id, status: purchaseOrder.status }).from(purchaseOrder).where(eq(purchaseOrder.id, q.orderId)).for('no key update');
      if (!order) return { status: 'CONFLICT' } as const;
      const [same] = await tx.select().from(orderCancellation).where(eq(orderCancellation.id, q.cancellationId)).limit(1);
      if (same) {
        return {
          status: 'REPLAYED',
          cancellationId: same.id,
          refundAmount: same.refundAmount,
          state: same.status as 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED',
          refundAfterEntryClose: same.status === 'REQUESTED',
          refundAttempts: same.refundAttempts,
        } as const;
      }
      const [active] = await tx
        .select({ id: orderCancellation.id })
        .from(orderCancellation)
        .where(and(eq(orderCancellation.orderId, q.orderId), eq(orderCancellation.ticketId, q.ticketId), ne(orderCancellation.status, 'VOIDED')))
        .limit(1);
      if (active) return { status: 'CONFLICT' } as const;
      // 승인된 예외 환불이면 승인 단위 기록(approval_refund)도 같은 트랜잭션에 남긴다(F-06-3 T1, docs/data.md approval_refund).
      // 같은 승인의 여러 티켓·주문 행은 금액을 더한다(승인 금액 = 실제 환급 합). 취소 ID·티켓은 첫 행을 둔다
      if (q.approvalId !== undefined && q.kind !== undefined) {
        await tx.execute(sql`
          insert into approval_refund (approval_id, order_id, ticket_id, kind, amount, refund_amount, cancellation_id, status, created_at)
          values (${q.approvalId}::uuid, ${q.orderId}::uuid, ${q.ticketId}::uuid, ${q.kind}, ${q.refundAmount}, ${q.refundAmount}, ${q.cancellationId}::uuid, ${q.status}, ${new Date(q.nowMs)}::timestamptz)
          on conflict (approval_id) do update set
            amount = approval_refund.amount + excluded.amount,
            refund_amount = approval_refund.refund_amount + excluded.refund_amount,
            status = excluded.status`);
      }
      await this.#insertCancellation(tx, order.status, q);
      // 입장 시작 뒤의 취소는 입장 기록이 모일 때까지 환급을 기다린다. 바로 환급되지 않으므로 접수했다고 알린다(ADR-0680)
      if (q.status === 'REQUESTED' && q.reason === 'USER') await this.orders.announce(tx, { orderId: q.orderId, ticketId: q.ticketId, subjectId: q.cancellationId, notice: { type: 'CANCELLATION_REQUESTED' }, nowMs: q.nowMs });
      return { status: 'CREATED' } as const;
    });
  }

  /**
   * 취소 행 하나를 넣고 주문 상태(T22~T25)·이력·Outbox를 옮긴다. 부르는 쪽이 주문 행을 잠그고 그 상태를 넘긴다.
   * 돌려주는 값은 옮긴 뒤의 주문 상태다(같은 주문의 다음 행은 이 상태에서 출발한다)
   */
  async #insertCancellation(
    tx: DbTransaction,
    orderStatus: string,
    q: Parameters<CancellationWrites['create']>[0] & { readonly nextRefundAtMs?: number },
  ): Promise<string> {
    const now = new Date(q.nowMs);
    await tx.insert(orderCancellation).values({
      id: q.cancellationId,
      orderId: q.orderId,
      ticketId: q.ticketId,
      reason: q.reason,
      daysBefore: q.daysBefore,
      within24h: q.within24h,
      deductionBp: q.deductionBp,
      deductionAmount: q.deductionAmount,
      refundAmount: q.refundAmount,
      status: q.status,
      ...(q.eventCancellationRequestId !== undefined ? { eventCancellationRequestId: q.eventCancellationRequestId } : {}),
      // 부정 예매 운영자 취소(사유 FRAUD)의 사건·승인(BAT-415 몫 F, ADR-0171)
      ...(q.fraudCaseId !== undefined ? { fraudCaseId: q.fraudCaseId } : {}),
      ...(q.approvalId !== undefined ? { approvalId: q.approvalId } : {}),
      ...(q.kind !== undefined ? { approvalKind: q.kind } : {}),
      ...(q.refundDueAtMs !== undefined ? { refundDueAt: new Date(q.refundDueAtMs) } : {}),
      ...(q.nextRefundAtMs !== undefined ? { nextRefundAt: new Date(q.nextRefundAtMs) } : {}),
      createdAt: now,
      statusChangedAt: now,
    });
    // 팬이 연기 환급을 신청했다는 표시를 취소 행과 함께 쓴다. 신청 기간이 끝날 때 '신청 안 함'으로 닫히지 않고, 실행기는 1분 뒤부터 이 취소를 이어 끝낸다(ADR-0671)
    if (q.reason === 'EVENT_POSTPONED' && q.eventCancellationRequestId !== undefined) {
      await tx.execute(sql`
        update event_refund_item
           set applied_at = ${now}::timestamptz, next_attempt_at = ${new Date(q.nowMs + POSTPONED_RUNNER_DELAY_MS)}::timestamptz, updated_at = now()
         where request_id = ${q.eventCancellationRequestId}::uuid and ticket_id = ${q.ticketId}::uuid and applied_at is null`);
    }
    // 재량 면제는 티켓을 취소하지 않으므로 주문 상태와 주문 사건을 그대로 둔다(ADR-0423 결정 8, 시험 이의 10)
    if (q.kind === WAIVER_KIND) return orderStatus;
    // 부분 환불·전액 환불을 주문 상태(T22~T25)와 이력·Outbox에 남긴다. 아직 환급이 끝나지 않은 취소가 있으면
    // 전액 취소라도 REFUNDED가 아니라 PARTIALLY_REFUNDED다(환급 성공 때 updateStatus가 T23/T24로 마무리한다). 재량 면제 행은 셈에서 뺀다
    const counts = await tx.execute(cancelCountsOf(q.orderId));
    const total = Number((counts.rows[0] as { total: number | string }).total);
    const cancelled = Number((counts.rows[0] as { cancelled: number | string }).cancelled);
    const refunded = Number((counts.rows[0] as { refunded: number | string }).refunded);
    const transition = orderTransitionAfterCancel(orderStatus, total, cancelled, refunded);
    if (transition === undefined) return orderStatus;
    // 주문을 REFUNDED로 끝내는 전이(T23·T24)는 그 취소의 환급액을 사건에 싣는다(OrderEvent.refundAmount, F-04-2)
    const applied = await this.orders.transition(tx, { orderId: q.orderId, transition, actor: q.actor, ...(endsRefunded(transition) ? { refundAmount: q.refundAmount } : {}) });
    if (applied.status !== 'APPLIED') throw new Error(`주문 상태 전이에 실패했다: ${transition} ${applied.reason}`);
    return applied.order.status;
  }

  async beginApproval(q: Parameters<ApprovalRefundWrites['beginApproval']>[0]): Promise<{ readonly status: 'CREATED' } | ApprovalWriteLost> {
    const orderIds = q.seen.map((o) => o.orderId);
    return this.#approvalTransaction(async (tx) => {
      const statuses = await this.#lockOrders(tx, orderIds);
      const replayed = await this.#claimApproval(tx, q, q.rows[0]!, q.rows.reduce((sum, r) => sum + r.refundAmount, 0), q.status);
      if (replayed) return replayed;
      const active = await tx
        .select({ orderId: orderCancellation.orderId, rows: sql<string>`count(*)`, refundSum: sql<string>`sum(${orderCancellation.refundAmount})` })
        .from(orderCancellation)
        .where(and(inArray(orderCancellation.orderId, orderIds), ne(orderCancellation.status, 'VOIDED')))
        .groupBy(orderCancellation.orderId);
      const activeOf = new Map(active.map((a) => [a.orderId, a]));
      for (const seen of q.seen) {
        const now = activeOf.get(seen.orderId);
        if (statuses.get(seen.orderId) !== seen.orderStatus || Number(now?.rows ?? 0) !== seen.activeRows || Number(now?.refundSum ?? 0) !== seen.activeRefundSum) throw new ApprovalSeenChanged();
      }
      for (const row of q.rows) {
        const next = await this.#insertCancellation(tx, statuses.get(row.orderId)!, {
          ...row,
          reason: q.reason,
          // 승인된 예외 환불은 취소 수수료를 떼지 않는다(transfer-refund §7.2 '실행')
          daysBefore: 0,
          within24h: false,
          deductionBp: 0,
          deductionAmount: 0,
          status: q.status,
          nowMs: q.nowMs,
          actor: q.actor,
          kind: q.kind,
          approvalId: q.approvalId,
          ...(q.refundDueAtMs !== undefined ? { refundDueAtMs: q.refundDueAtMs } : {}),
          ...(q.nextRefundAtMs !== undefined ? { nextRefundAtMs: q.nextRefundAtMs } : {}),
        });
        statuses.set(row.orderId, next);
      }
      return { status: 'CREATED' } as const;
    });
  }

  async resumeForApproval(q: Parameters<ApprovalRefundWrites['resumeForApproval']>[0]): Promise<{ readonly status: 'RESUMED' } | ApprovalWriteLost> {
    const first = q.cancellations[0]!;
    return this.#approvalTransaction(async (tx) => {
      await this.#lockOrders(tx, q.cancellations.map((c) => c.orderId));
      const [held] = await tx.select({ ticketId: orderCancellation.ticketId }).from(orderCancellation).where(eq(orderCancellation.id, first.cancellationId)).limit(1);
      if (!held) throw new ApprovalSeenChanged();
      const replayed = await this.#claimApproval(tx, q, { ...first, ticketId: held.ticketId }, q.cancellations.reduce((sum, c) => sum + c.refundAmount, 0), 'REFUND_PENDING');
      if (replayed) return replayed;
      // 이상 표시된 행(entry_recorded_at)은 환급 실행기가 손을 떼 CS의 새 승인만 끝낼 수 있으므로 다른 승인의 것도 받는다(ADR-0473 결정 7).
      // approval_refund는 행 하나만 가리킬 수 있어 하나를 이어 받을 때만이다
      const takesFlagged = q.cancellations.length === 1 ? isNotNull(orderCancellation.entryRecordedAt) : undefined;
      for (const c of q.cancellations) {
        // 처음 승인 ID·종류·입장 기록은 바꾸지 않는다: 처음 승인의 다시 실행이 자기 행을 찾고, 누가 왜 만든 취소인지 행에 남는다
        const updated = await tx
          .update(orderCancellation)
          .set({ status: 'REFUND_PENDING', approvalId: sql`coalesce(${orderCancellation.approvalId}, ${q.approvalId}::uuid)`, refundDueAt: new Date(q.nowMs), nextRefundAt: new Date(q.nextRefundAtMs), statusChangedAt: new Date(q.nowMs) })
          .where(
            and(
              eq(orderCancellation.id, c.cancellationId),
              eq(orderCancellation.status, 'REQUESTED'),
              eq(orderCancellation.refundAmount, c.refundAmount),
              or(isNull(orderCancellation.approvalId), eq(orderCancellation.approvalId, q.approvalId), takesFlagged),
            ),
          )
          .returning({ id: orderCancellation.id });
        if (updated.length === 0) throw new ApprovalSeenChanged();
      }
      await syncApprovalStatus(tx, first);
      return { status: 'RESUMED' } as const;
    });
  }

  async #approvalTransaction<T>(write: (tx: DbTransaction) => Promise<T>): Promise<T | { readonly status: 'CHANGED' }> {
    try {
      return await this.database.transaction(write);
    } catch (err) {
      if (err instanceof ApprovalSeenChanged) return { status: 'CHANGED' };
      throw err;
    }
  }

  /** 주문 행을 주문 ID 차례로 잠그고 상태를 읽는다. 같은 주문들을 반대 차례로 묶은 두 승인이 교착하지 않게 한다 */
  async #lockOrders(tx: DbTransaction, orderIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await tx
      .select({ id: purchaseOrder.id, status: purchaseOrder.status })
      .from(purchaseOrder)
      .where(inArray(purchaseOrder.id, [...new Set(orderIds)]))
      .orderBy(purchaseOrder.id)
      .for('no key update');
    return new Map(rows.map((r) => [r.id, r.status]));
  }

  /**
   * 승인 단위 기록(approval_refund, docs/data.md)을 승인의 합계로 한 번만 넣는다. 주문 ID·티켓·취소 ID는 첫 행의 것이다.
   * 이미 있으면 같은 승인이 먼저 적은 것이라 그 행들을 돌려준다(ADR-0473 결정 3)
   */
  async #claimApproval(
    tx: DbTransaction,
    q: { readonly approvalId: string; readonly kind: string; readonly nowMs: number },
    first: { readonly cancellationId: string; readonly orderId: string; readonly ticketId: string },
    total: number,
    status: 'REFUND_PENDING' | 'REQUESTED',
  ): Promise<{ readonly status: 'REPLAYED'; readonly rows: readonly CancellationRecord[] } | undefined> {
    const inserted = await tx.execute(sql`
      insert into approval_refund (approval_id, order_id, ticket_id, kind, amount, refund_amount, cancellation_id, status, created_at)
      values (${q.approvalId}::uuid, ${first.orderId}::uuid, ${first.ticketId}::uuid, ${q.kind}, ${total}, ${total}, ${first.cancellationId}::uuid, ${status}, ${new Date(q.nowMs)}::timestamptz)
      on conflict (approval_id) do nothing
      returning approval_id`);
    if (inserted.rows.length > 0) return undefined;
    return { status: 'REPLAYED', rows: await approvalRowsOf(tx, q.approvalId) };
  }

  async updateStatus(q: { readonly cancellationId: string; readonly status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED'; readonly nowMs: number; readonly answer?: { readonly idempotencyKey: string; readonly answer: RefundAccountAnswer }; readonly refundDueAtMs?: number }): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const [row] = await tx
        .select({
          orderId: orderCancellation.orderId,
          ticketId: orderCancellation.ticketId,
          reason: orderCancellation.reason,
          refundAmount: orderCancellation.refundAmount,
          approvalKind: orderCancellation.approvalKind,
        })
        .from(orderCancellation)
        .where(eq(orderCancellation.id, q.cancellationId))
        .limit(1);
      if (!row) return false;
      // 잠금 차례는 create와 같게 주문 행을 먼저 잡는다(취소 행 → 주문 행으로 잡으면 create와 엇갈려 교착이 날 수 있다)
      const [order] = await tx.select({ id: purchaseOrder.id, status: purchaseOrder.status }).from(purchaseOrder).where(eq(purchaseOrder.id, row.orderId)).for('no key update');
      if (!order) return false;
      // REFUNDED는 결제사 취소를 보낸 REFUND_PENDING만 바꾼다. 그사이 CS가 무효(VOIDED)로 끝낸 취소를 덮지 않고, 주문 전이(T23·T24)도 하지 않는다(BAT-420 A3).
      // REFUND_PENDING·REQUESTED로는 끝난(환급·무효) 행을 되돌리지 않는다. VOIDED는 CS 몫이라 조건 없이 쓴다
      const guard =
        q.status === 'REFUNDED'
          ? eq(orderCancellation.status, 'REFUND_PENDING')
          : q.status === 'VOIDED'
            ? and(ne(orderCancellation.status, 'REFUNDED'), ne(orderCancellation.status, 'VOIDED'))
            : and(ne(orderCancellation.status, 'REFUNDED'), ne(orderCancellation.status, 'VOIDED'));
      const updated = await tx
        .update(orderCancellation)
        .set({
          status: q.status,
          statusChangedAt: new Date(q.nowMs),
          nextRefundAt: null,
          ...(q.refundDueAtMs === undefined ? {} : { refundDueAt: new Date(q.refundDueAtMs) }),
          // 답은 상태 전이와 같은 문장에서 쓴다(재시작·다른 파드 재생, RV-24)
          ...(q.answer === undefined ? {} : { refundAccountAnswer: q.answer.answer }),
        })
        .where(guard ? and(eq(orderCancellation.id, q.cancellationId), guard) : eq(orderCancellation.id, q.cancellationId))
        .returning({ id: orderCancellation.id });
      if (updated.length === 0) return false;
      await syncApprovalStatus(tx, { cancellationId: q.cancellationId, orderId: row.orderId });
      // REFUNDED로 끝내면 그 취소의 항목이 ACCOUNT_PENDING일 때만 같은 트랜잭션에서 항목도 끝낸다(일괄 환불 실행기 소유 항목은 건드리지 않는다, FIX-ticket-cancel-refund-2026-12-17)
      if (q.status === 'REFUNDED') {
        await tx.execute(sql`
          update event_refund_item
             set status = 'REFUNDED', next_attempt_at = null, updated_at = now()
           where cancellation_id = ${q.cancellationId}::uuid
             and status = 'ACCOUNT_PENDING'`);
      }
      const announce = (notice: OrderNotice): Promise<void> => this.orders.announce(tx, { orderId: row.orderId, ticketId: row.ticketId, subjectId: q.cancellationId, notice, nowMs: q.nowMs });
      if (q.status === 'VOIDED') await announce({ type: 'CANCELLATION_VOIDED' });
      if (q.status !== 'REFUNDED') return true;
      const refundCompleted: OrderNotice = { type: 'REFUND_COMPLETED', refundAmount: row.refundAmount, refundReason: row.reason };
      // 재량 면제 행의 환급 완료는 주문 상태를 옮기지 않는다(티켓을 취소하지 않는다, ADR-0423 결정 8)
      if (row.approvalKind === WAIVER_KIND) {
        await announce(refundCompleted);
        return true;
      }
      // 모든 항목의 취소가 환급으로 끝났으면 주문을 REFUNDED(T23·T24)로 마무리한다(재량 면제 행은 셈에서 뺀다)
      const counts = await tx.execute(cancelCountsOf(row.orderId));
      const total = Number((counts.rows[0] as { total: number | string }).total);
      const cancelled = Number((counts.rows[0] as { cancelled: number | string }).cancelled);
      const refunded = Number((counts.rows[0] as { refunded: number | string }).refunded);
      const transition = orderTransitionAfterCancel(order.status, total, cancelled, refunded);
      if (transition !== undefined) {
        // 이 환급 완료가 주문을 REFUNDED로 끝내면 그 취소의 환급액을 사건에 싣는다(OrderEvent.refundAmount, F-04-2)
        const applied = await this.orders.transition(tx, { orderId: row.orderId, transition, actor: 'system:cancellation-refund', ...(endsRefunded(transition) ? { refundAmount: row.refundAmount } : {}) });
        if (applied.status !== 'APPLIED') throw new Error(`주문 상태 전이에 실패했다: ${transition} ${applied.reason}`);
      }
      await announce(refundCompleted);
      return true;
    });
  }

  /** REFUND_PENDING 행에만 다음 재시도를 적는다(그사이 무효·환급으로 끝난 행을 되돌리지 않는다, BAT-420 A3) */
  async scheduleRefundRetry(q: { readonly cancellationId: string; readonly attempts: number; readonly nextRetryAtMs: number; readonly lastError: string; readonly nowMs: number }): Promise<boolean> {
    const updated = await this.database.db
      .update(orderCancellation)
      .set({
        status: 'REFUND_PENDING',
        refundAttempts: q.attempts,
        nextRefundAt: new Date(q.nextRetryAtMs),
        refundLastError: q.lastError,
        statusChangedAt: new Date(q.nowMs),
      })
      .where(and(eq(orderCancellation.id, q.cancellationId), eq(orderCancellation.status, 'REFUND_PENDING')))
      .returning({ id: orderCancellation.id });
    return updated.length > 0;
  }

  /**
   * REFUND_PENDING 행에만 CS 처리함 대상 표시를 남긴다(BAT-420 A3). 계좌 대기 표시와 답은 같은 문장에서 쓴다(RV-24).
   * 그 취소의 항목이 ACCOUNT_PENDING이면 같은 트랜잭션에서 항목도 FAILED·failure_case_at으로 끝낸다(다른 상태 항목은 건드리지 않는다, FIX-ticket-cancel-refund-2026-12-17)
   */
  async markRefundFailed(q: { readonly cancellationId: string; readonly attempts: number; readonly lastError: string; readonly nowMs: number; readonly answer?: { readonly idempotencyKey: string; readonly answer: RefundAccountAnswer } }): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .update(orderCancellation)
        .set({
          status: 'REFUND_PENDING',
          refundAttempts: q.attempts,
          nextRefundAt: null,
          // 계좌 거절 뒤의 업무 거절은 계좌 대기를 풀고 CS '환급 실패'로 넘긴다
          refundAccountRequiredAt: null,
          refundFailedAt: new Date(q.nowMs),
          refundLastError: q.lastError,
          statusChangedAt: new Date(q.nowMs),
          ...(q.answer === undefined ? {} : { refundAccountAnswer: q.answer.answer }),
        })
        .where(and(eq(orderCancellation.id, q.cancellationId), eq(orderCancellation.status, 'REFUND_PENDING')))
        .returning({ orderId: orderCancellation.orderId, ticketId: orderCancellation.ticketId });
      const [failed] = updated;
      if (!failed) return false;
      await tx.execute(sql`
        update event_refund_item
           set status = 'FAILED',
               attempts = ${q.attempts},
               last_error = ${q.lastError},
               next_attempt_at = null,
               failure_case_at = coalesce(failure_case_at, ${new Date(q.nowMs)}::timestamptz),
               updated_at = now()
         where cancellation_id = ${q.cancellationId}::uuid
           and status = 'ACCOUNT_PENDING'`);
      await this.orders.announce(tx, { ...failed, subjectId: q.cancellationId, notice: { type: 'REFUND_FAILED', fanNoticeReason: q.lastError }, nowMs: q.nowMs });
      return true;
    });
  }

  /**
   * 계좌 대기(BUILD_ORDER GAT-090): REFUND_PENDING 행에만 refund_account_required_at을 쓰고(이미 있으면 그대로) next_refund_at을 비운다.
   * 재시도 횟수·실패 표시는 그대로다(재시도·자동 정지 셈 밖, docs/features/payment.md §6 '계좌 대기')
   */
  async markRefundAccountRequired(q: { readonly cancellationId: string; readonly nowMs: number }): Promise<boolean> {
    const updated = await this.database.db
      .update(orderCancellation)
      .set({
        nextRefundAt: null,
        refundAccountRequiredAt: sql`coalesce(${orderCancellation.refundAccountRequiredAt}, ${new Date(q.nowMs)}::timestamptz)`,
        refundAccountNoticeNextAt: sql`coalesce(${orderCancellation.refundAccountNoticeNextAt}, ${new Date(q.nowMs)}::timestamptz)`,
        refundLastError: 'REFUND_ACCOUNT_REQUIRED',
        statusChangedAt: new Date(q.nowMs),
      })
      .where(and(eq(orderCancellation.id, q.cancellationId), eq(orderCancellation.status, 'REFUND_PENDING')))
      .returning({ id: orderCancellation.id });
    return updated.length > 0;
  }

  /**
   * 지연 환급 계좌 다시 받기 시도(0030, BAT-425, ADR-0316 결정 4): 취소 행을 잠그고 REFUND_PENDING·계좌 대기·refund_attempt = oldAttempt·
   * 3회 [가정] 미만일 때만 1 올린다. 커밋한 뒤에 부르는 쪽이 결제사를 부른다(결제사를 트랜잭션 안에서 부르지 않는다).
   * 그사이 다른 요청이 올렸으면(조건부 0행) undefined라 동시 두 요청에서 하나만 오른다
   */
  async beginAttempt(q: {
    readonly cancellationId: string;
    readonly oldAttempt: number;
    readonly nowMs: number;
    readonly idempotency?: { readonly accountRef: string; readonly key: string; readonly requestHash: Uint8Array; readonly operation: 'REFUND_ACCOUNT' };
  }): Promise<
    | { readonly attempt: number; readonly orderId: string; readonly ticketId: string; readonly refundAmount: number; readonly reason: CancellationReason; readonly retryAttempts: number }
    | undefined
  > {
    return this.database.transaction(async (tx) => {
      if (q.idempotency === undefined) return this.#beginAttemptTx(tx, q);
      // 같은 계정·작업·키를 같은 트랜잭션의 첫 쓰기로 잡는다(플랫폼 IdempotencyStore, BAT-425 RV-03).
      // 같은 키의 다시 부름은 시도를 올리지 않고 그 시도의 값으로 조회·정산 길을 이어 간다
      const idempotency = new IdempotencyStore({ clock: { now: () => q.nowMs, monotonicMs: () => q.nowMs }, table: 'order_idempotency' });
      try {
        return await idempotency.run(
          tx,
          { accountRef: q.idempotency.accountRef, operation: q.idempotency.operation, key: q.idempotency.key, requestHash: q.idempotency.requestHash },
          {
            execute: async () => {
              const value = await this.#beginAttemptTx(tx, q, q.idempotency!.key);
              // 다른 요청이 먼저 시도를 올렸다: 키 행도 남기지 않고 되돌린다(다음 요청이 처음부터 다시 본다)
              if (value === undefined) throw new BeginAttemptNotApplied();
              return { resultRef: q.cancellationId, value };
            },
            replay: async () => this.#replayAttempt(tx, q.cancellationId),
          },
        );
      } catch (err) {
        if (err instanceof BeginAttemptNotApplied) return undefined;
        throw err;
      }
    });
  }

  /** 시도를 1 올린다. idemKey가 있으면 그 키도 같은 행에 적는다(같은 키 재요청은 이 시도를 그대로 쓴다) */
  async #beginAttemptTx(
    tx: DbTransaction,
    q: { readonly cancellationId: string; readonly oldAttempt: number; readonly nowMs: number },
    idemKey?: string,
  ): Promise<
    | { readonly attempt: number; readonly orderId: string; readonly ticketId: string; readonly refundAmount: number; readonly reason: CancellationReason; readonly retryAttempts: number }
    | undefined
  > {
    const [row] = await tx
      .select({
        orderId: orderCancellation.orderId,
        ticketId: orderCancellation.ticketId,
        refundAmount: orderCancellation.refundAmount,
        reason: orderCancellation.reason,
        status: orderCancellation.status,
        refundAttempts: orderCancellation.refundAttempts,
        refundAttempt: orderCancellation.refundAttempt,
        accountRequiredAt: orderCancellation.refundAccountRequiredAt,
      })
      .from(orderCancellation)
      .where(eq(orderCancellation.id, q.cancellationId))
      .for('update');
    if (!row || row.status !== 'REFUND_PENDING' || row.accountRequiredAt === null) return undefined;
    if (row.refundAttempt !== q.oldAttempt || row.refundAttempt >= REFUND_ACCOUNT_MAX_ATTEMPTS) return undefined;
    const attempt = row.refundAttempt + 1;
    const updated = await tx
      .update(orderCancellation)
      .set({
        refundAttempt: attempt,
        nextRefundAt: null,
        statusChangedAt: new Date(q.nowMs),
        ...(idemKey === undefined ? {} : { refundAccountIdemKey: idemKey }),
      })
      .where(and(eq(orderCancellation.id, q.cancellationId), eq(orderCancellation.refundAttempt, q.oldAttempt), eq(orderCancellation.status, 'REFUND_PENDING')))
      .returning({ id: orderCancellation.id });
    if (updated.length === 0) return undefined;
    return { attempt, orderId: row.orderId, ticketId: row.ticketId, refundAmount: row.refundAmount, reason: row.reason as CancellationReason, retryAttempts: row.refundAttempts };
  }

  /** 같은 키의 다시 부름: 시도를 올리지 않고 그 행의 시도 값으로 결제사 조회·정산을 이어 간다 */
  async #replayAttempt(
    tx: DbTransaction,
    cancellationId: string,
  ): Promise<{ readonly attempt: number; readonly orderId: string; readonly ticketId: string; readonly refundAmount: number; readonly reason: CancellationReason; readonly retryAttempts: number } | undefined> {
    const [row] = await tx
      .select({
        orderId: orderCancellation.orderId,
        ticketId: orderCancellation.ticketId,
        refundAmount: orderCancellation.refundAmount,
        reason: orderCancellation.reason,
        status: orderCancellation.status,
        refundAttempts: orderCancellation.refundAttempts,
        refundAttempt: orderCancellation.refundAttempt,
      })
      .from(orderCancellation)
      .where(eq(orderCancellation.id, cancellationId))
      .for('update');
    if (row === undefined || row.status !== 'REFUND_PENDING') return undefined;
    return { attempt: row.refundAttempt, orderId: row.orderId, ticketId: row.ticketId, refundAmount: row.refundAmount, reason: row.reason as CancellationReason, retryAttempts: row.refundAttempts };
  }

  /** 같은 키의 첫 답을 취소 행에 적는다(0031, BAT-425 RV-03). 그 사이 다른 키가 덮었으면 쓰지 않는다. refundAttempt가 있으면 시도 번호도 되돌린다(ADR-0474 결정 3) */
  async saveAnswer(q: Parameters<NonNullable<RefundAccountWrites['saveAnswer']>>[0]): Promise<void> {
    const { refundAttempt: restored, onlyIfAttempt } = q;
    // 그사이 다른 요청이 시도를 더 올렸으면 번호는 두고 답만 쓴다
    const refundAttempt =
      restored === undefined || onlyIfAttempt === undefined ? restored : sql`case when ${orderCancellation.refundAttempt} = ${onlyIfAttempt} then ${restored}::int else ${orderCancellation.refundAttempt} end`;
    await this.database.db
      .update(orderCancellation)
      .set({ refundAccountAnswer: q.answer, statusChangedAt: new Date(q.nowMs), ...(refundAttempt === undefined ? {} : { refundAttempt }) })
      .where(and(eq(orderCancellation.id, q.cancellationId), eq(orderCancellation.refundAccountIdemKey, q.idempotencyKey)));
  }

  /** 계좌 대기 표시를 지운다(REFUND_PENDING만). 결과 모름이면 다음 재시도 시각을 함께 쓰고, 답도 같은 문장에서 쓴다(BAT-425 RV-24) */
  async clearWaiting(q: {
    readonly cancellationId: string;
    readonly nextRefundAtMs?: number;
    readonly lastError?: string;
    readonly nowMs: number;
    readonly answer?: { readonly idempotencyKey: string; readonly answer: RefundAccountAnswer };
    readonly refundAttempt?: number;
    readonly onlyIfAttempt?: number;
  }): Promise<void> {
    await this.database.db
      .update(orderCancellation)
      .set({
        refundAccountRequiredAt: null,
        refundAccountNoticeNextAt: null,
        nextRefundAt: q.nextRefundAtMs === undefined ? null : new Date(q.nextRefundAtMs),
        ...(q.lastError !== undefined ? { refundLastError: q.lastError } : {}),
        // payment가 새 시도 행을 만들지 않았으면 시도 번호를 되돌린다(RV-28). 다음 재시도가 앞 시도(a0)를 계속 조회한다
        ...(q.refundAttempt === undefined ? {} : { refundAttempt: q.refundAttempt }),
        statusChangedAt: new Date(q.nowMs),
        ...(q.answer === undefined ? {} : { refundAccountAnswer: q.answer.answer }),
      })
      .where(
        and(
          eq(orderCancellation.id, q.cancellationId),
          eq(orderCancellation.status, 'REFUND_PENDING'),
          // 그사이 다른 요청이 시도를 더 올렸으면 이 요청의 되돌리기를 덮어쓰지 않는다
          q.onlyIfAttempt === undefined ? undefined : eq(orderCancellation.refundAttempt, q.onlyIfAttempt),
        ),
      );
  }

  /** RefundAccountWrites.markFailed: 계좌 다시 받기의 업무 거절을 기존 CS '환급 실패' 표시로 잇는다(답도 같은 문장) */
  async markFailed(q: { readonly cancellationId: string; readonly attempts: number; readonly lastError: string; readonly nowMs: number; readonly answer?: { readonly idempotencyKey: string; readonly answer: RefundAccountAnswer } }): Promise<boolean> {
    return this.markRefundFailed(q);
  }

  /**
   * 같은 계정·작업·키의 멱등 기록 지문(플랫폼 IdempotencyStore, order_idempotency). 없으면 undefined.
   * 같은 키의 답을 재생하기 전에 현재 지문과 견주어 다르면 422 idempotency-key-reused다(RV-24)
   */
  async requestHashOf(q: { readonly accountRef: string; readonly key: string; readonly operation: 'REFUND_ACCOUNT' }): Promise<Uint8Array | undefined> {
    const r = await this.database.db.execute(sql`
      select request_hash from order_idempotency
      where account_ref = ${q.accountRef} and operation = ${q.operation} and idempotency_key = ${q.key}::uuid
      limit 1`);
    return (r.rows[0] as { request_hash: Buffer } | undefined)?.request_hash;
  }

  async dueRefunds(nowMs: number, limit: number): Promise<readonly DueRefund[]> {
    const now = new Date(nowMs);
    const held = holdOpenFor(now);
    const running = eventRefundRunning();
    const rows = await this.database.db
      .select({
        cancellationId: orderCancellation.id,
        orderId: orderCancellation.orderId,
        ticketId: orderCancellation.ticketId,
        amount: orderCancellation.refundAmount,
        reason: orderCancellation.reason,
        status: orderCancellation.status,
        attempts: orderCancellation.refundAttempts,
        refundAttempt: orderCancellation.refundAttempt,
        refundDueAt: orderCancellation.refundDueAt,
        nextRefundAt: orderCancellation.nextRefundAt,
        createdAt: orderCancellation.createdAt,
        eventCancellationRequestId: orderCancellation.eventCancellationRequestId,
      })
      .from(orderCancellation)
      .where(
        and(
          isNull(orderCancellation.refundFailedAt),
          // 계좌 대기 행은 계좌를 다시 받기 전까지 집지 않는다(BUILD_ORDER GAT-090, next_refund_at이 비어 있어도)
          isNull(orderCancellation.refundAccountRequiredAt),
          or(
            // 입장 기록이 나온 보류 취소(entry_recorded_at)는 CS 처리함 '이상 표시'가 처리하므로 더 집지 않는다(BAT-420 P-T19 ①)
            // 회차 취소 요청의 미룸이 걸렸거나(BAT-420 몫 D) 그 회차의 일괄 환불이 진행 중(RUNNING·PAUSED)이면 집지 않는다. 결과 모름 재시도(REFUND_PENDING)는 미루지 않는다
            and(eq(orderCancellation.status, 'REQUESTED'), lte(orderCancellation.refundDueAt, now), isNull(orderCancellation.entryRecordedAt), sql`not ${held}`, sql`not ${running}`),
            // 회차 취소 요청이 만들거나 전환한 행(연기 신청 환급 행 포함)은 일괄 환불 실행기만 결제사로 보낸다(웨이브 끝 리뷰 K1·C1,
            // transfer-refund §5 '일괄 환불 항목의 주인과 겹침 막기'). 요청의 진행 상태와 관계없이 뺀다. 부정 예매·팬 행(요청 ID 없음)은 지금처럼 집는다.
            // 예외: 그 항목이 ACCOUNT_PENDING이고 계좌 다시 받기로 계좌 대기 표시가 지워진 행은 환급 실행기가 같은 시도 번호로 계좌 없이 조회·재시도한다
            // (FIX-ticket-cancel-refund-2026-12-17, transfer-refund §3.1·§5 '주인'). 항목이 PENDING·UNKNOWN·REFUNDED·FAILED·NOT_APPLIED이거나 없으면 집지 않는다
            and(
              eq(orderCancellation.status, 'REFUND_PENDING'),
              or(
                isNull(orderCancellation.eventCancellationRequestId),
                and(
                  isNotNull(orderCancellation.eventCancellationRequestId),
                  exists(
                    this.database.db
                      .select({ one: sql`1` })
                      .from(eventRefundItem)
                      .where(and(eq(eventRefundItem.cancellationId, orderCancellation.id), eq(eventRefundItem.status, 'ACCOUNT_PENDING'))),
                  ),
                ),
              ),
              or(isNull(orderCancellation.nextRefundAt), lte(orderCancellation.nextRefundAt, now)),
            ),
          ),
        ),
      )
      .orderBy(sql`coalesce(${orderCancellation.nextRefundAt}, ${orderCancellation.refundDueAt}, ${orderCancellation.createdAt})`)
      .limit(limit);
    const due: DueRefund[] = rows.map((r) => ({
      cancellationId: r.cancellationId,
      orderId: r.orderId,
      ticketId: r.ticketId,
      amount: r.amount,
      reason: r.reason as CancellationReason,
      status: r.status as 'REQUESTED' | 'REFUND_PENDING',
      attempts: r.attempts,
      refundAttempt: r.refundAttempt,
      ...(r.eventCancellationRequestId !== null ? { eventOwned: true as const } : {}),
    }));
    // 미룸 때문에 집지 않은 마감 지난 보류 취소는 따로 읽어 held로 싣는다(실행기가 세기만 한다). 따로 읽어 위 묶음 자리를 차지하지 않는다
    const heldRows = await this.database.db
      .select({ cancellationId: orderCancellation.id, orderId: orderCancellation.orderId, ticketId: orderCancellation.ticketId, amount: orderCancellation.refundAmount, reason: orderCancellation.reason })
      .from(orderCancellation)
      .where(
        and(
          isNull(orderCancellation.refundFailedAt),
          eq(orderCancellation.status, 'REQUESTED'),
          lte(orderCancellation.refundDueAt, now),
          isNull(orderCancellation.entryRecordedAt),
          sql`${held}`,
        ),
      )
      .orderBy(orderCancellation.refundDueAt)
      .limit(limit);
    for (const r of heldRows) {
      due.push({ cancellationId: r.cancellationId, orderId: r.orderId, ticketId: r.ticketId, amount: r.amount, reason: r.reason as CancellationReason, status: 'REQUESTED', attempts: 0, held: true });
    }
    return due;
  }

  /**
   * 보류 취소 조건부 집기(BAT-420 GAT-090 A2, docs/data.md §5): REQUESTED이고 입장 기록이 없는 행만 REFUND_PENDING(다음 재시도 시각 빔)으로 바꾼다.
   * 실행기 둘이 겹쳐도 한쪽만 true라 결제사 호출은 한 번이다
   */
  async claimDue(cancellationId: string, nowMs: number): Promise<boolean> {
    const now = new Date(nowMs);
    // 조회와 집기 사이에 걸린 미룸·시작된 일괄 환불도 이 한 문장이 막는다(BAT-420 몫 D, GAT-090 D4)
    const updated = await this.database.db
      .update(orderCancellation)
      .set({ status: 'REFUND_PENDING', nextRefundAt: null, statusChangedAt: now })
      .where(
        and(
          eq(orderCancellation.id, cancellationId),
          eq(orderCancellation.status, 'REQUESTED'),
          isNull(orderCancellation.entryRecordedAt),
          sql`not ${holdOpenFor(now)}`,
          sql`not ${eventRefundRunning()}`,
        ),
      )
      .returning({ id: orderCancellation.id });
    return updated.length > 0;
  }

  /**
   * 입장 기록이 나온 보류 취소(REQUESTED)에 가장 이른 입장 시각을 쓰고 refund_due_at을 비운다(BAT-420 P-T19 ①). 상태는 그대로다.
   * entry_flag_opened_at은 비운 채 둔다. CS '이상 표시' 건을 ops-svc가 2xx로 받은 뒤에 CsCaseOutbox.markFlagOpened가 쓴다(웨이브 끝 리뷰 S1)
   */
  async markEntryRecorded(cancellationId: string, enteredAtMs: number, _nowMs: number): Promise<boolean> {
    const updated = await this.database.db
      .update(orderCancellation)
      .set({ entryRecordedAt: new Date(enteredAtMs), refundDueAt: null })
      .where(and(eq(orderCancellation.id, cancellationId), eq(orderCancellation.status, 'REQUESTED'), isNull(orderCancellation.entryRecordedAt)))
      .returning({ id: orderCancellation.id });
    return updated.length > 0;
  }

  /**
   * 마감을 기다리는 보류 취소가 있는 회차를 (가장 이른 refund_due_at, 회차 ID) 차례로(offline-gate §7.3 '환급 잇기').
   * after는 앞 틱이 마지막으로 본 (dueAtMs, 회차 ID) 쌍이다. 그 회차가 당겨져 기다리는 행이 없어져도 자리를 잃지 않는다(RV-17).
   */
  async waitingEvents(nowMs: number, limit: number, after?: { dueAtMs: number; eventId: string }): Promise<{ eventId: string; dueAtMs: number }[]> {
    const now = new Date(nowMs);
    const afterFilter =
      after === undefined
        ? sql`true`
        : sql`(w.due_at > ${new Date(after.dueAtMs)} or (w.due_at = ${new Date(after.dueAtMs)} and w.event_id::text > ${after.eventId}))`;
    const rows = (
      await this.database.db.execute(sql`
        select w.event_id::text as event_id, w.due_at
        from (
          select po.event_id as event_id, min(oc.refund_due_at) as due_at
          from order_cancellation oc
          join purchase_order po on po.id = oc.order_id
          where oc.status = 'REQUESTED'
            and oc.entry_recorded_at is null
            and oc.event_cancellation_request_id is null
            and oc.refund_due_at > ${now}
          group by po.event_id
        ) w
        where ${afterFilter}
        order by w.due_at asc, w.event_id::text asc
        limit ${limit}
      `)
    ).rows as unknown as { event_id: string; due_at: Date | string }[];
    return rows.map((r) => ({ eventId: r.event_id, dueAtMs: r.due_at instanceof Date ? r.due_at.getTime() : Date.parse(r.due_at) }));
  }

  /**
   * 그 회차의 REQUESTED∧입장 기록 없음∧회차 취소 아님∧refund_due_at > 마감인 행만 마감 시각으로 당긴다.
   * 같은 값이거나 더 이른 행은 건드리지 않고, 상태는 바꾸지 않는다(환급 자체는 지금의 환급 실행기 몫).
   */
  async pullDue(eventId: string, closedAtMs: number): Promise<number> {
    const res = await this.database.db.execute(sql`
      update order_cancellation oc
      set refund_due_at = ${new Date(closedAtMs)}
      from purchase_order po
      where po.id = oc.order_id
        and po.event_id = ${eventId}
        and oc.status = 'REQUESTED'
        and oc.entry_recorded_at is null
        and oc.event_cancellation_request_id is null
        and oc.refund_due_at > ${new Date(closedAtMs)}
    `);
    return res.rowCount ?? res.rows.length;
  }
}

/** 그 취소의 회차에 풀리지 않고 기한 안인 환급 미룸이 있는가(BAT-420 몫 D, event_refund_hold) */
function holdOpenFor(now: Date) {
  return sql`exists (
    select 1 from purchase_order ho join event_refund_hold h on h.event_id = ho.event_id
     where ho.id = ${orderCancellation.orderId} and h.released_at is null and h.expires_at > ${now}::timestamptz)`;
}

/** 그 취소의 회차에 진행 중(RUNNING·PAUSED)인 회차 취소 일괄 환불이 있는가(그 실행기가 보류 취소를 전환한다, BAT-420 몫 D) */
function eventRefundRunning() {
  return sql`exists (
    select 1 from purchase_order ro join event_cancellation_request r on r.event_id = ro.event_id
     where ro.id = ${orderCancellation.orderId} and r.kind = 'CANCEL' and r.status in ('RUNNING', 'PAUSED'))`;
}

/**
 * 주문 상태 옮기기 셈: 항목 수, VOIDED 아닌 취소 행 수, 환급으로 끝난 취소 행 수. 재량 면제 행은 티켓을 취소하지 않으므로 세지 않는다(ADR-0423 결정 8)
 */
function cancelCountsOf(orderId: string) {
  return sql`
    select (select count(*)::int from order_item where order_id = ${orderId}::uuid) as total,
           (select count(*)::int from order_cancellation where order_id = ${orderId}::uuid and status <> 'VOIDED' and approval_kind is distinct from ${WAIVER_KIND}) as cancelled,
           (select count(*)::int from order_cancellation where order_id = ${orderId}::uuid and status = 'REFUNDED' and approval_kind is distinct from ${WAIVER_KIND}) as refunded`;
}

/** 도착이 REFUNDED인 취소 뒤 전이(T23·T24) */
const endsRefunded = (t: string): boolean => t === 'T23' || t === 'T24';

/** 취소 뒤 주문 상태 전이. 모든 항목이 취소됐으면 REFUNDED, 아니면 PARTIALLY_REFUNDED */
export function orderTransitionAfterCancel(status: string, total: number, cancelled: number, refunded = 0): 'T22' | 'T23' | 'T24' | 'T25' | undefined {
  if (total <= 0) return undefined;
  const all = cancelled >= total;
  const allRefunded = all && refunded >= total;
  if (status === 'CONFIRMED') return allRefunded ? 'T24' : 'T22';
  if (status === 'PARTIALLY_REFUNDED') return allRefunded ? 'T23' : 'T25';
  return undefined;
}

/** 도구 실행 중 조건이 바뀌거나 경합이 났다: op 행까지 되돌리고 CONFLICT로 답한다 */
class RefundOpConflict extends Error {}

interface RefundOpDbRow {
  approval_id: string;
  kind: string;
  cancellation_id: string;
  order_id: string;
  amount: number | string;
  attempt: number | string;
  requested_by: string | null;
  approved_by: string | null;
  result: unknown;
}

/** 재생 판정이 op 행과 견주는 요청 칸(요청자·승인자는 확인 실행만 견준다) */
interface RefundOpRequest {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly attempt: number;
  readonly requestedBy?: string;
  readonly approvedBy?: string;
}

const msOf = (v: unknown): number | null => (v === null || v === undefined ? null : v instanceof Date ? v.getTime() : Date.parse(String(v)));
const nullableText = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function refundOpsRowOf(r: Record<string, unknown>): RefundOpsCancellationRow {
  return {
    cancellationId: String(r.id),
    orderId: String(r.order_id),
    ticketId: String(r.ticket_id),
    reason: String(r.reason),
    refundAmount: Number(r.refund_amount),
    status: r.status as RefundOpsCancellationRow['status'],
    refundAttempt: Number(r.refund_attempt),
    refundAttempts: Number(r.refund_attempts),
    refundFailedAt: msOf(r.refund_failed_at),
    refundFailedOpenedAt: msOf(r.refund_failed_opened_at),
    refundAccountRequiredAt: msOf(r.refund_account_required_at),
    entryRecordedAt: msOf(r.entry_recorded_at),
    eventCancellationRequestId: nullableText(r.event_cancellation_request_id),
    nextRefundAt: msOf(r.next_refund_at),
    refundLastError: nullableText(r.refund_last_error),
    approvalId: nullableText(r.approval_id),
    approvalKind: nullableText(r.approval_kind),
  };
}

function opResultOf(v: unknown): unknown {
  return typeof v === 'string' ? (JSON.parse(v) as unknown) : v;
}

/**
 * 운영 결제 도구 2·3의 purchase DB 저장소(0051, ADR-0477). 재전송·확인 실행은 한 트랜잭션에서
 * 주문 행 → order_cancellation 행 잠금 순서로 같은 조건을 다시 보고 op 행·도메인 행·주문·Outbox를 함께 쓴다. 결제사·티켓을 부르지 않는다
 */
@Injectable()
export class DrizzleRefundOps implements RefundOpsStore {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly orders: DrizzleOrderStore,
  ) {}

  async check(q: RefundOpsCheckQuery): Promise<RefundOpsCheckView> {
    const row = await this.#readRow(this.database.db, q.cancellationId);
    const verdict = evaluateTicketRefundOp(row, q);
    return {
      eligible: verdict.eligible,
      ...(verdict.eligible ? {} : { code: verdict.code }),
      targetId: q.targetId,
      orderId: q.orderId,
      amount: q.amount,
      cancellationId: q.cancellationId,
      attempt: q.attempt,
    };
  }

  async resend(q: { readonly approvalId: string; readonly cancellationId: string; readonly orderId: string; readonly attempt: number; readonly amount: number; readonly nowMs: number }): Promise<RefundOpWriteResult> {
    const kind = 'REFUND_RESEND' as const;
    try {
      return await this.database.transaction(async (tx) => {
        const existing = await this.#readOp(tx, q.approvalId);
        if (existing) return this.#replayOp(existing, kind, { cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, attempt: q.attempt });
        const target = await this.#lockTarget(tx, q.cancellationId);
        if (target.status === 'INELIGIBLE') return target;
        const { row } = target;
        const raced = await this.#readOp(tx, q.approvalId);
        if (raced) return this.#replayOp(raced, kind, { cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, attempt: q.attempt });
        const verdict = evaluateTicketRefundOp(row, { action: 'REFUND_RESEND', targetId: q.cancellationId, orderId: q.orderId, cancellationId: q.cancellationId, attempt: q.attempt, amount: q.amount });
        if (!verdict.eligible) return { status: 'INELIGIBLE', code: verdict.code } as const;
        const result: RefundOpRearmResult = {
          outcome: 'REARMED',
          kind: 'REFUND_RESEND',
          cancellationId: row.cancellationId,
          orderId: row.orderId,
          amount: row.refundAmount,
          paymentAttempt: q.attempt,
          refundAttempt: row.refundAttempt,
          requeuedAt: new Date(q.nowMs).toISOString(),
        };
        if (!(await this.#insertOp(tx, q.approvalId, kind, row.cancellationId, row.orderId, row.refundAmount, q.attempt, null, null, result, q.nowMs))) {
          return this.#replayWinner(tx, q.approvalId, kind, { cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, attempt: q.attempt });
        }
        const updated = await tx.execute(sql`
          update order_cancellation
             set status = 'REFUND_PENDING', refund_failed_at = null, refund_failed_opened_at = null, refund_account_required_at = null,
                 refund_attempts = 0, next_refund_at = ${new Date(q.nowMs)}::timestamptz, status_changed_at = ${new Date(q.nowMs)}::timestamptz
           where id = ${row.cancellationId}::uuid and status = 'REFUND_PENDING' and refund_failed_at is not null
           returning id`);
        if ((updated.rowCount ?? updated.rows.length) === 0) throw new RefundOpConflict();
        return { status: 'OK', result } as const;
      });
    } catch (e) {
      if (e instanceof RefundOpConflict) return { status: 'CONFLICT' };
      throw e;
    }
  }

  async confirm(q: {
    readonly approvalId: string;
    readonly requestedBy: string;
    readonly approvedBy: string;
    readonly cancellationId: string;
    readonly orderId: string;
    readonly attempt: number;
    readonly amount: number;
    readonly nowMs: number;
  }): Promise<RefundOpWriteResult> {
    const kind = 'REFUND_CONFIRM' as const;
    const request = { cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, attempt: q.attempt, requestedBy: q.requestedBy, approvedBy: q.approvedBy };
    try {
      return await this.database.transaction(async (tx) => {
        const existing = await this.#readOp(tx, q.approvalId);
        if (existing) return this.#replayOp(existing, kind, request);
        const target = await this.#lockTarget(tx, q.cancellationId);
        if (target.status === 'INELIGIBLE') return target;
        const { order, row } = target;
        const raced = await this.#readOp(tx, q.approvalId);
        if (raced) return this.#replayOp(raced, kind, request);
        if (row.orderId.toLowerCase() !== q.orderId.toLowerCase()) return { status: 'INELIGIBLE', code: 'ORDER_MISMATCH' } as const;
        if (row.refundAmount !== q.amount) return { status: 'INELIGIBLE', code: 'AMOUNT_MISMATCH' } as const;
        if (row.status === 'REFUNDED') {
          const already: RefundOpConfirmResult = { outcome: 'ALREADY_REFUNDED', kind: 'REFUND_CONFIRM', cancellationId: row.cancellationId, orderId: row.orderId, amount: q.amount, attempt: q.attempt, orderStatus: order.status };
          if (!(await this.#insertOp(tx, q.approvalId, kind, row.cancellationId, row.orderId, q.amount, q.attempt, q.requestedBy, q.approvedBy, already, q.nowMs))) {
            return this.#replayWinner(tx, q.approvalId, kind, request);
          }
          return { status: 'OK', result: already } as const;
        }
        const verdict = evaluateTicketRefundOp(row, { action: 'RECORD_PG_REFUND', targetId: q.cancellationId, orderId: q.orderId, cancellationId: q.cancellationId, attempt: q.attempt, amount: q.amount });
        if (!verdict.eligible) return { status: 'INELIGIBLE', code: verdict.code } as const;
        const transition = await this.#transitionAfterRefund(tx, row, order.status);
        const nextOrderStatus = transition === undefined ? order.status : endsRefunded(transition) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        const result: RefundOpConfirmResult = {
          outcome: 'REFUNDED',
          kind: 'REFUND_CONFIRM',
          cancellationId: row.cancellationId,
          orderId: row.orderId,
          amount: q.amount,
          attempt: q.attempt,
          orderStatus: nextOrderStatus,
        };
        if (!(await this.#insertOp(tx, q.approvalId, kind, row.cancellationId, row.orderId, q.amount, q.attempt, q.requestedBy, q.approvedBy, result, q.nowMs))) {
          return this.#replayWinner(tx, q.approvalId, kind, request);
        }
        const now = new Date(q.nowMs);
        const updated = await tx.execute(sql`
          update order_cancellation
             set status = 'REFUNDED', status_changed_at = ${now}::timestamptz, refund_failed_at = null, refund_failed_opened_at = null, next_refund_at = null
           where id = ${row.cancellationId}::uuid and status = 'REFUND_PENDING' and refund_failed_at is not null
           returning id`);
        if ((updated.rowCount ?? updated.rows.length) === 0) throw new RefundOpConflict();
        await syncApprovalStatus(tx, { cancellationId: row.cancellationId, orderId: row.orderId });
        await tx.execute(sql`
          update event_refund_item
             set status = 'REFUNDED', next_attempt_at = null, updated_at = now()
           where cancellation_id = ${row.cancellationId}::uuid and status = 'ACCOUNT_PENDING'`);
        if (transition !== undefined) {
          const applied = await this.orders.transition(tx, {
            orderId: row.orderId,
            transition,
            actor: 'system:cancellation-refund',
            ...(endsRefunded(transition) ? { refundAmount: row.refundAmount } : {}),
          });
          if (applied.status !== 'APPLIED') throw new Error(`주문 상태 전이에 실패했다: ${transition} ${applied.reason}`);
        }
        await this.orders.announce(tx, { orderId: row.orderId, ticketId: row.ticketId, subjectId: row.cancellationId, notice: { type: 'REFUND_COMPLETED', refundAmount: row.refundAmount, refundReason: row.reason }, nowMs: q.nowMs });
        return { status: 'OK', result } as const;
      });
    } catch (e) {
      if (e instanceof RefundOpConflict) return { status: 'CONFLICT' };
      throw e;
    }
  }

  /**
   * 도구 대상 잠금: 주문 행 → order_cancellation 행 차례다. 취소 행이나 주문이 없으면 받지 않는 까닭을 준다.
   * 잠금 없이 읽은 주문 ID로 주문을 먼저 잠그고, 취소 행은 잠근 뒤 다시 읽은 값을 준다
   */
  async #lockTarget(tx: DbTransaction, cancellationId: string) {
    const probe = (await tx.execute(sql`select order_id from order_cancellation where id = ${cancellationId}::uuid limit 1`)).rows[0] as { order_id?: string } | undefined;
    if (!probe?.order_id) return { status: 'INELIGIBLE', code: 'CANCELLATION_NOT_FOUND' } as const;
    const order = (await tx.execute(sql`select id, status from purchase_order where id = ${probe.order_id}::uuid for no key update`)).rows[0] as { id: string; status: string } | undefined;
    if (!order) return { status: 'INELIGIBLE', code: 'ORDER_NOT_FOUND' } as const;
    const row = await this.#readRow(tx, cancellationId, true);
    if (!row) return { status: 'INELIGIBLE', code: 'CANCELLATION_NOT_FOUND' } as const;
    return { status: 'LOCKED', order, row } as const;
  }

  /** 이 취소가 환급으로 끝난 뒤의 주문 전이(아직 바꾸지 않은 이 행을 환급으로 센다). 재량 면제 행은 주문을 옮기지 않는다(ADR-0423 결정 8) */
  async #transitionAfterRefund(tx: DbTransaction, row: RefundOpsCancellationRow, orderStatus: string): Promise<ReturnType<typeof orderTransitionAfterCancel>> {
    if (row.approvalKind === WAIVER_KIND) return undefined;
    const counts = (await tx.execute(cancelCountsOf(row.orderId))).rows[0] as { total: number | string; cancelled: number | string; refunded: number | string };
    return orderTransitionAfterCancel(orderStatus, Number(counts.total), Number(counts.cancelled), Number(counts.refunded) + 1);
  }

  async #readRow(db: Database['db'] | DbTransaction, cancellationId: string, lock = false): Promise<RefundOpsCancellationRow | undefined> {
    const res = await db.execute(sql`
      select id, order_id, ticket_id, reason, refund_amount, status, refund_attempt, refund_attempts, refund_failed_at, refund_failed_opened_at,
             refund_account_required_at, entry_recorded_at, event_cancellation_request_id, next_refund_at, refund_last_error, approval_id, approval_kind
        from order_cancellation where id = ${cancellationId}::uuid limit 1 ${lock ? sql`for update` : sql``}`);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? refundOpsRowOf(row) : undefined;
  }

  async #readOp(tx: DbTransaction, approvalId: string): Promise<RefundOpDbRow | undefined> {
    const res = await tx.execute(sql`
      select approval_id, kind, cancellation_id, order_id, amount, attempt, requested_by, approved_by, result
        from order_cancellation_refund_op where approval_id = ${approvalId}::uuid limit 1`);
    return res.rows[0] as unknown as RefundOpDbRow | undefined;
  }

  async #insertOp(
    tx: DbTransaction,
    approvalId: string,
    kind: 'REFUND_RESEND' | 'REFUND_CONFIRM',
    cancellationId: string,
    orderId: string,
    amount: number,
    attempt: number,
    requestedBy: string | null,
    approvedBy: string | null,
    result: RefundOpRearmResult | RefundOpConfirmResult,
    nowMs: number,
  ): Promise<boolean> {
    const inserted = await tx.execute(sql`
      insert into order_cancellation_refund_op (approval_id, kind, cancellation_id, order_id, amount, attempt, requested_by, approved_by, result, created_at)
      values (${approvalId}::uuid, ${kind}, ${cancellationId}::uuid, ${orderId}::uuid, ${amount}, ${attempt}, ${requestedBy}, ${approvedBy}, ${JSON.stringify(result)}::jsonb, ${new Date(nowMs)}::timestamptz)
      on conflict (approval_id) do nothing
      returning approval_id`);
    return inserted.rows.length > 0;
  }

  /** op 행 넣기가 겹쳐 졌다: 이긴 행으로 답한다. 이긴 행이 보이지 않으면 트랜잭션째 되돌리고 CONFLICT다 */
  async #replayWinner(tx: DbTransaction, approvalId: string, kind: 'REFUND_RESEND' | 'REFUND_CONFIRM', q: RefundOpRequest): Promise<RefundOpWriteResult> {
    const winner = await this.#readOp(tx, approvalId);
    if (!winner) throw new RefundOpConflict();
    return this.#replayOp(winner, kind, q);
  }

  #replayOp(existing: RefundOpDbRow, kind: 'REFUND_RESEND' | 'REFUND_CONFIRM', q: RefundOpRequest): RefundOpWriteResult {
    const same =
      existing.kind === kind &&
      existing.cancellation_id.toLowerCase() === q.cancellationId.toLowerCase() &&
      existing.order_id.toLowerCase() === q.orderId.toLowerCase() &&
      Number(existing.amount) === q.amount &&
      Number(existing.attempt) === q.attempt &&
      (q.requestedBy === undefined || existing.requested_by === q.requestedBy) &&
      (q.approvedBy === undefined || existing.approved_by === q.approvedBy);
    if (!same) return { status: 'CONFLICT' };
    return { status: 'OK', result: opResultOf(existing.result) as RefundOpRearmResult | RefundOpConfirmResult };
  }
}

/** 좌석 DB 되돌리기. inventory SeatSales.returnSold가 seat_sale RETURNED·purchase_quota 감소·RETURNED 사건을 한 트랜잭션에 한다 */
@Injectable()
export class DrizzleSeatReturns implements SeatReturns {
  constructor(
    @Inject('REFUND_SEAT_SALES') private readonly sales: SeatSales,
    @Inject('REFUND_SEAT_MAP') private readonly seatMap: SeatMap,
    @Inject('REFUND_SEAT_NOTICES') private readonly notices?: SeatReturnNotices,
  ) {}

  async returnSold(q: { readonly eventId: string; readonly orderId: string; readonly seatId: string; readonly accountId: string; readonly saleEndsAtMs: number }): Promise<number> {
    const [seat] = await this.seatMap.resolve(q.eventId, [q.seatId]);
    if (!seat) throw new Error('좌석맵에서 취소 좌석을 찾지 못했다');
    const changed = await this.sales.returnSold({ eventId: q.eventId, orderId: q.orderId, seatIds: [q.seatId], accountId: q.accountId, places: [{ seatId: q.seatId, tierId: seat.tierId, sectionId: seat.sectionId }] });
    // 비트맵·델타는 DB가 RETURNED로 바뀐 뒤에만 한다. Redis가 실패하면 취소 행을 만들지 않아 같은 취소 ID의 재시도가 둘을 다시 한다
    if (this.notices) await this.notices.returnSold({ eventId: q.eventId, seats: [seat], keepUntilMs: q.saleEndsAtMs + 24 * 60 * 60_000 });
    return changed;
  }
}
