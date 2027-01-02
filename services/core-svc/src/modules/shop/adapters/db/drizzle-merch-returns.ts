// 반품 뒷일의 PostgreSQL 저장소(core_app, ADR-0628). 바꾸는 일은 모두 주문 행을 먼저 잠근다(구매자 취소·환급과 같은 차례).
import { sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, uuidv7, writeOutbox } from '@peaket/platform';
import { caseRequestOutbox } from '../../../support/index.js';
import type { ShopOrderDetail, ShopOrderItem } from '../../domain/merch-order.js';
import { decisionsFor, MERCH_RETURN_CASE, mayBeLateRefund, type MerchReturnFact, type MerchReturnStore, planReturnRefund, rejectionOf, RETURN_ARRIVAL_DELAY_MS, type ReturnDecision, type ReturnUpdate, statusAfterAccept, statusAfterDeny } from '../../domain/merch-return.js';
import type { RefundRow } from '../../domain/merch-ports.js';
import { itemOf, orderOf, refundOf } from './drizzle-merch-orders.js';

type Row = Record<string, unknown>;
const dateOf = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const rowsOf = (r: { rows: unknown[] }): Row[] => r.rows as Row[];

/** 환급해도 되는 반품(isReturnAccepted와 같은 조건) */
const ACCEPTED = sql`(i.status = 'RETURN_RECEIVED' or (i.status = 'DISPUTED' and i.return_accepted_at is not null))`;

export class DrizzleMerchReturnStore implements MerchReturnStore {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async ordersToRefund(limit: number): Promise<string[]> {
    // 다른 항목을 기다리는 에스크로 주문은 여기서 뺀다. 두면 오래된 것이 앞자리를 차지해 뒤 주문이 밀린다
    const r = await this.db.db.execute(sql`
      select i.order_id as id, min(i.return_requested_at) as asked from merch_order_item i join merch_order o on o.id = i.order_id
      where ${ACCEPTED} and o.status = 'PAID'
        and not exists (select 1 from merch_refund f where f.order_id = i.order_id and f.kind = 'RETURN' and i.id = any(f.item_ids))
        and not (o.pg_store = 'ESCROW' and o.purchase_confirmed_at is null and (o.escrow or o.escrow_checked_at is null) and exists (
          select 1 from merch_order_item w where w.order_id = i.order_id and w.status not in ('RETURN_RECEIVED', 'CANCELLED', 'REFUNDED') and not (w.status = 'DISPUTED' and w.return_accepted_at is not null)))
      group by i.order_id order by asked limit ${limit}`);
    return rowsOf(r).map((x) => String(x.id));
  }

  async openRefund(orderId: string, refundId: string, nowMs: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const detail = await this.#locked(tx, orderId);
      if (!detail) return false;
      const prior = rowsOf(await tx.execute(sql`select * from merch_refund where order_id = ${orderId} and kind = 'RETURN'`)).map(refundOf);
      const plan = planReturnRefund(detail, prior);
      if (!plan) return false;
      const now = new Date(nowMs);
      const ids = sql.param(plan.itemIds);
      await tx.execute(sql`
        insert into merch_refund (id, order_id, item_ids, amount, return_fee, reason, status, kind, attempts, next_at, alerted, created_at, updated_at)
        values (${refundId}, ${orderId}, ${ids}::uuid[], ${plan.amount}, ${plan.returnFee}, 'RETURN', 'REQUESTED', 'RETURN', 0, ${now}, false, ${now}, ${now})`);
      await tx.execute(sql`insert into merch_refund_item (refund_id, item_id) select ${refundId}::uuid, unnest(${ids}::uuid[])`);
      return true;
    });
  }

  async openDelayCases(nowMs: number, limit: number): Promise<number> {
    return this.db.transaction(async (tx) => {
      const due = rowsOf(
        await tx.execute(sql`
          update merch_order_item set return_case_at = ${new Date(nowMs)} where id in (
            select id from merch_order_item where status = 'RETURN_REQUESTED' and return_case_at is null
              and (ticket_linked or return_requested_at <= ${new Date(nowMs - RETURN_ARRIVAL_DELAY_MS)})
            order by return_requested_at limit ${limit} for update skip locked)
          returning id, event_id`),
      );
      await writeOutbox(tx, this.clock, due.map((r) => caseRequestOutbox({ eventKey: uuidv7(this.clock), kind: 'RETURN_DELAYED', sourceId: String(r.id), category: MERCH_RETURN_CASE, followUp: false, createdAtMs: nowMs, eventId: r.event_id as string | null })));
      return due.length;
    });
  }

  async openLateRefundCases(nowMs: number, limit: number): Promise<number> {
    return this.db.transaction(async (tx) => {
      const seen = rowsOf(
        await tx.execute(sql`
          update merch_refund f set late_checked_at = ${new Date(nowMs)} where f.id in (
            select id from merch_refund where kind = 'RETURN' and status = 'CANCELLED' and late_checked_at is null
            order by updated_at limit ${limit} for update skip locked)
          returning f.item_ids[1] as item_id, f.updated_at as refunded_at,
            (select max(i.return_received_at) from merch_order_item i where i.id = any(f.item_ids)) as received_at,
            (select i.event_id from merch_order_item i where i.id = f.item_ids[1]) as event_id`),
      );
      const late = seen.filter((r) => r.received_at !== null && mayBeLateRefund(dateOf(r.received_at).getTime(), dateOf(r.refunded_at).getTime()));
      await writeOutbox(tx, this.clock, late.map((r) => caseRequestOutbox({ eventKey: uuidv7(this.clock), kind: 'COMPENSATION_PENDING', sourceId: String(r.item_id), category: MERCH_RETURN_CASE, followUp: false, createdAtMs: nowMs, eventId: r.event_id as string | null })));
      return late.length;
    });
  }

  async find(itemId: string): Promise<MerchReturnFact | undefined> {
    const row = rowsOf(
      await this.db.db.execute(sql`select i.*, o.order_number, o.id as merch_order_id from merch_order_item i join merch_order o on o.id = i.order_id where i.id = ${itemId} and i.return_requested_at is not null`),
    )[0];
    if (!row) return undefined;
    const i = itemOf(row);
    const refund = (await this.refundsOf(i.orderId)).find((r) => r.kind === 'RETURN' && r.itemIds.includes(itemId));
    return factOf(i, orderOf({ ...row, id: row.merch_order_id, status: 'PAID' }).orderNumber, refund);
  }

  async decide(i: { itemId: string; decision: ReturnDecision; nowMs: number }): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'> {
    return this.db.transaction(async (tx) => {
      const order = rowsOf(await tx.execute(sql`select order_id from merch_order_item where id = ${i.itemId}`))[0];
      const item = order && (await this.#locked(tx, String(order.order_id)))?.items.find((x) => x.itemId === i.itemId);
      if (!item || !item.returnRequestedAt) return 'NOT_FOUND';
      if (i.decision === 'ACCEPT' ? item.returnAcceptedAt : item.returnResolvedAt) return 'OK';
      if (!decisionsFor(item).includes(i.decision)) return 'CONFLICT';
      const now = new Date(i.nowMs);
      await tx.execute(
        i.decision === 'ACCEPT'
          ? sql`update merch_order_item set status = ${statusAfterAccept(item.status)}, return_accepted_at = ${now}, return_received_at = coalesce(return_received_at, ${now}) where id = ${i.itemId}`
          : sql`update merch_order_item set status = ${statusAfterDeny(item)}, return_resolved_at = ${now} where id = ${i.itemId}`,
      );
      return 'OK';
    });
  }

  async refundsOf(orderId: string): Promise<RefundRow[]> {
    return rowsOf(await this.db.db.execute(sql`select f.* from merch_refund f where f.order_id = ${orderId} and not exists (select 1 from merch_refund n where n.replaces_refund_id = f.id) order by f.created_at, f.id`)).map(refundOf);
  }

  async updatesSince(sinceMs: number, limit: number): Promise<ReturnUpdate[]> {
    const since = new Date(sinceMs);
    const r = await this.db.db.execute(sql`
      select u.*, o.account_id from (
        select i.id, i.order_id, 'REJECTED' as result, i.return_received_at as at from merch_order_item i
          where i.status = 'DISPUTED' and i.return_accepted_at is null and case when i.reject_reason is json object then (i.reject_reason::jsonb ->> 'rejectedAt')::timestamptz >= ${since} end
        union all
        select i.id, i.order_id, 'DENIED', i.return_resolved_at from merch_order_item i where i.return_resolved_at >= ${since}
        union all
        select f.id, f.order_id, case when f.status = 'CANCELLED' then 'REFUNDED' else 'ACCOUNT_REQUIRED' end, f.updated_at from merch_refund f
          where f.kind = 'RETURN' and f.updated_at >= ${since} and (f.status = 'CANCELLED' or (f.status = 'REJECTED' and f.fail_reason = 'REFUND_ACCOUNT_REQUIRED'))
      ) u join merch_order o on o.id = u.order_id
      where o.account_id is not null order by u.at limit ${limit}`);
    return rowsOf(r).map((x) => ({ targetId: String(x.id), orderId: String(x.order_id), accountId: String(x.account_id), result: x.result as ReturnUpdate['result'] }));
  }

  async #locked(tx: DbTransaction, orderId: string): Promise<Pick<ShopOrderDetail, 'order' | 'items'> | undefined> {
    const order = rowsOf(await tx.execute(sql`select * from merch_order where id = ${orderId} for update`))[0];
    if (!order) return undefined;
    const items = rowsOf(await tx.execute(sql`select * from merch_order_item where order_id = ${orderId} order by id for update`)).map(itemOf);
    return { order: orderOf(order), items };
  }
}

/** 항목 하나를 CS가 판단할 모양으로. 메모리 저장소도 쓴다 */
export function factOf(i: ShopOrderItem, orderNumber: string, refund: RefundRow | undefined): MerchReturnFact {
  return {
    itemId: i.itemId,
    orderId: i.orderId,
    orderNumber,
    productName: i.productName,
    quantity: i.quantity,
    goodsAmount: i.quantity * i.unitAmount,
    returnFee: i.returnFee ?? 0,
    status: i.status,
    reason: i.returnReason ?? '',
    requestedAtMs: i.returnRequestedAt?.getTime() ?? 0,
    receivedAtMs: i.returnReceivedAt?.getTime() ?? null,
    refund: refund?.status === 'CANCELLED' && refund.refundedAtMs ? { amount: refund.amount, refundedAtMs: refund.refundedAtMs, waitedForAccount: !!refund.replacesRefundId } : null,
    rejection: rejectionOf(i.rejectReason),
    ticketLinked: i.ticketLinked,
    decisions: decisionsFor(i),
  };
}
