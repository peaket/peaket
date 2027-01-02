// 매표소 판매 저장소의 purchase DB 구현(ADR-0648, docs/features/box-office.md §5).
// - 상태를 바꾸는 트랜잭션은 모두 READ COMMITTED이고 차례가 같다: walkup_sale 조건부 UPDATE(행 잠금) → seat_sale(좌석 ID 순) → 감사 기록 → 좌석 사건(마지막 문장, ADR-0645).
//   같은 판매를 두 쪽이 함께 바꾸면 뒤 쪽은 앞 쪽의 커밋을 기다린 뒤 조건이 맞지 않아 0행으로 끝난다.
// - 좌석의 이중 판매는 seat_sale_taken_key가 막는다. 겹치면 표지를 던져 트랜잭션째 되돌린다.
import { type Clock, type Database, type DbTransaction, uuidv7 } from '@peaket/platform';
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { sql, type SQL } from 'drizzle-orm';
import type { OutboxSeatSaleEvents } from '../../../inventory/index.js';
import type { AuditActor, CreateSaleResult, NewWalkupSale, RefundOpRequest, RefusedRefund, SalesPageKey, UnsettledEvent, WalkupBacklog, WalkupSaleStore, WalkupTotals, WalkupWindow } from '../../domain/ports.js';
import type { SellerTally } from '../../domain/seller-tally.js';
import { type EventPostponement, REFUND_MAX_ATTEMPT, refundTotalOf, type SeatRefunds, type WalkupCancelReason, type WalkupRefundStatus, type WalkupSale, type WalkupSaleStatus, type WalkupSeat, type WindowStatus } from '../../domain/walkup-sale.js';

const TX = { isolationLevel: 'read committed' } as const;
const UNIQUE_VIOLATION = '23505';

type Exec = Pick<DbTransaction, 'execute'>;
type AuditKind =
  | 'ENABLED' | 'DISABLED' | 'OPENED' | 'CLOSED' | 'HELD' | 'COLLECTING' | 'STOP_REQUESTED' | 'SOLD' | 'RELEASED'
  | 'TICKETS_ISSUED' | 'PRINTED' | 'REISSUED' | 'CANCELED' | 'REFUND_DONE' | 'REFUND_FAILED' | 'REFUND_RESENT' | 'REFUND_CONFIRMED';

/** 결과를 돌려주며 트랜잭션을 되돌리는 표지(오류가 아니다) */
class Rollback<T> extends Error {
  constructor(readonly result: T) {
    super('rollback');
  }
}

interface SaleRow {
  id: string;
  event_id: string;
  seller_account_id: string | null;
  device_id: string;
  status: WalkupSaleStatus;
  amount: number;
  refund_fees: RefundFeeBand[] | null;
  hold_expires_at: Date | string;
  created_at: Date | string;
  collecting_at: Date | string | null;
  stop_requested_at: Date | string | null;
  card_declined_at: Date | string | null;
  sold_at: Date | string | null;
  printed_at: Date | string | null;
  issue_generation: number;
  check_attempts: number;
  cancellation_id: string | null;
  cancel_reason: WalkupCancelReason | null;
  refund_amount: number | null;
  refund_status: WalkupRefundStatus | null;
  refund_attempt: number;
  canceled_at: Date | string | null;
  seats: SeatJson[];
}
interface SeatJson {
  seatId: string;
  index: number;
  sectionId: string;
  sectionIndex: number;
  seatOffset: number;
  tierId: string;
  tierName: string;
  label: string;
  gateZone: string;
  price: number;
  ticketId: string | null;
}

/** 판매와 좌석을 한 문장으로 읽는다(판매마다 좌석을 따로 묻지 않는다) */
const SALE = sql`
  s.id, s.event_id, s.seller_account_id, s.device_id, s.status, s.amount, s.refund_fees, s.hold_expires_at, s.created_at, s.collecting_at, s.stop_requested_at, s.card_declined_at, s.sold_at, s.printed_at,
  s.issue_generation, s.check_attempts, s.cancellation_id, s.cancel_reason, s.refund_amount, s.refund_status, s.refund_attempt, s.canceled_at,
  (select json_agg(json_build_object('seatId', i.seat_id, 'index', i.seat_index, 'sectionId', i.section_id, 'sectionIndex', i.section_index, 'seatOffset', i.seat_offset,
      'tierId', i.tier_id, 'tierName', i.tier_name, 'label', i.seat_label, 'gateZone', i.gate_zone, 'price', i.unit_price, 'ticketId', i.ticket_id) order by i.seat_id)
     from walkup_sale_item i where i.sale_id = s.id) as seats`;

const ms = (v: Date | string): number => new Date(v).getTime();
const time = (atMs: number): SQL => sql`${new Date(atMs)}::timestamptz`;
const uuids = (ids: readonly string[]): SQL => sql`array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;

const seatOf = (s: SeatJson): WalkupSeat => {
  const { ticketId, ...rest } = s;
  return ticketId === null ? rest : { ...rest, ticketId };
};

function saleOf(r: SaleRow): WalkupSale {
  const { cancellation_id: cancellationId, cancel_reason: reason, refund_amount: refundAmount, refund_status: refundStatus, canceled_at: canceledAt } = r;
  return {
    saleId: r.id,
    eventId: r.event_id,
    ...(r.seller_account_id !== null ? { sellerAccountId: r.seller_account_id } : {}),
    deviceId: r.device_id,
    status: r.status,
    seats: r.seats.map(seatOf),
    amount: r.amount,
    ...(r.refund_fees !== null ? { refundFees: r.refund_fees } : {}),
    createdAtMs: ms(r.created_at),
    holdExpiresAtMs: ms(r.hold_expires_at),
    ...(r.collecting_at !== null ? { collectingAtMs: ms(r.collecting_at) } : {}),
    ...(r.stop_requested_at !== null ? { stopRequestedAtMs: ms(r.stop_requested_at) } : {}),
    ...(r.card_declined_at !== null ? { cardDeclinedAtMs: ms(r.card_declined_at) } : {}),
    ...(r.sold_at !== null ? { soldAtMs: ms(r.sold_at) } : {}),
    ...(r.printed_at !== null ? { printedAtMs: ms(r.printed_at) } : {}),
    issueGeneration: r.issue_generation,
    checkAttempts: r.check_attempts,
    ...(cancellationId !== null && reason !== null && refundAmount !== null && refundStatus !== null && canceledAt !== null
      ? { cancellation: { cancellationId, reason, refundAmount, refundStatus, refundAttempt: r.refund_attempt, canceledAtMs: ms(canceledAt) } }
      : {}),
  };
}

/** PostgreSQL 유일 위반이면 그 제약 이름 */
function violatedKey(e: unknown): string | undefined {
  for (let cause: unknown = e; typeof cause === 'object' && cause !== null; cause = (cause as { cause?: unknown }).cause) {
    const { code, constraint } = cause as { code?: unknown; constraint?: unknown };
    if (code === UNIQUE_VIOLATION && typeof constraint === 'string') return constraint;
  }
  return undefined;
}

export interface DrizzleWalkupSaleStoreOptions {
  readonly database: Database;
  readonly clock: Clock;
  /** 좌석 판매 사건(trade.seats). 없으면 내지 않는다(시험 조립) */
  readonly seatEvents?: Pick<OutboxSeatSaleEvents, 'publish'>;
}

export class DrizzleWalkupSaleStore implements WalkupSaleStore {
  constructor(private readonly o: DrizzleWalkupSaleStoreOptions) {}

  async window(eventId: string): Promise<WalkupWindow | undefined> {
    const r = await this.#db.execute(sql`select enabled, status from walkup_window where event_id = ${eventId}::uuid`);
    const row = r.rows[0] as { enabled: boolean; status: WindowStatus } | undefined;
    return row && { eventId, enabled: row.enabled, status: row.status };
  }

  async setEnabled(q: { eventId: string; enabled: boolean; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.o.database.transaction(async (tx) => {
      const changed = await tx.execute(sql`
        insert into walkup_window (event_id, enabled, status, updated_at) values (${q.eventId}::uuid, ${q.enabled}, 'READY', ${time(q.nowMs)})
        on conflict (event_id) do update set enabled = excluded.enabled, updated_at = excluded.updated_at where walkup_window.status = 'READY'
        returning event_id`);
      if (changed.rows.length === 0) return false;
      await this.#audit(tx, { eventId: q.eventId, kind: q.enabled ? 'ENABLED' : 'DISABLED', actor: q.actor, nowMs: q.nowMs });
      return true;
    }, TX);
  }

  async open(q: { eventId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#moveWindow(q, 'OPEN', sql`enabled`);
  }

  async close(q: { eventId: string; actor: AuditActor; nowMs: number; force?: boolean }): Promise<boolean> {
    const settled = sql`not exists (select 1 from walkup_sale s where s.event_id = walkup_window.event_id and s.status in ('HELD', 'COLLECTING'))`;
    return this.#moveWindow(q, 'CLOSED', q.force === true ? sql`true` : settled);
  }

  /** 상태를 바꾼다. 이미 그 상태면 감사 기록 없이 true, 조건이 맞지 않으면 false */
  async #moveWindow(q: { eventId: string; actor: AuditActor; nowMs: number }, to: 'OPEN' | 'CLOSED', when: SQL): Promise<boolean> {
    return this.o.database.transaction(async (tx) => {
      // 판매 만들기(create)가 이 행을 공유 잠금으로 읽는다. 닫기는 만들던 판매가 커밋한 뒤에 남은 판매를 센다
      await tx.execute(sql`select 1 from walkup_window where event_id = ${q.eventId}::uuid for update`);
      const moved = await tx.execute(sql`update walkup_window set status = ${to}, updated_at = ${time(q.nowMs)} where event_id = ${q.eventId}::uuid and status <> ${to} and ${when} returning event_id`);
      if (moved.rows.length > 0) {
        await this.#audit(tx, { eventId: q.eventId, kind: to === 'OPEN' ? 'OPENED' : 'CLOSED', actor: q.actor, nowMs: q.nowMs });
        return true;
      }
      const already = await tx.execute(sql`select 1 from walkup_window where event_id = ${q.eventId}::uuid and status = ${to}`);
      return already.rows.length > 0;
    }, TX);
  }

  async unsettledCount(eventId: string): Promise<number> {
    const r = await this.#db.execute(sql`select count(*)::int as n from walkup_sale where event_id = ${eventId}::uuid and status in ('HELD', 'COLLECTING')`);
    return (r.rows[0] as { n: number }).n;
  }

  async totals(eventId: string): Promise<WalkupTotals> {
    const r = await this.#db.execute(sql`
      select coalesce(sum(n) filter (where status = 'SOLD'), 0)::int as sold,
             coalesce(sum(n) filter (where status = 'CANCELED'), 0)::int as canceled,
             coalesce(sum(amount - coalesce(refund_amount, 0)), 0)::int as amount
        from (select s.status, s.amount, s.refund_amount, (select count(*) from walkup_sale_item i where i.sale_id = s.id) as n
                from walkup_sale s where s.event_id = ${eventId}::uuid and s.status in ('SOLD', 'CANCELED')) t`);
    const row = r.rows[0] as { sold: number; canceled: number; amount: number };
    return { soldCount: row.sold, soldAmount: row.amount, canceledCount: row.canceled };
  }

  async onlineOrdersInProgress(eventId: string): Promise<number> {
    const r = await this.#db.execute(sql`
      select count(*)::int as n from purchase_order where event_id = ${eventId}::uuid and status in ('CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED')`);
    return (r.rows[0] as { n: number }).n;
  }

  async eventCancelled(eventId: string): Promise<boolean> {
    const r = await this.#db.execute(sql`select 1 from event_cancellation_request where event_id = ${eventId}::uuid and kind = 'CANCEL' and status in ('RUNNING', 'PAUSED', 'COMPLETED') limit 1`);
    return r.rows.length > 0;
  }

  async postponement(eventId: string): Promise<EventPostponement | undefined> {
    const r = await this.#db.execute(sql`
      select id, created_at, postponed_to, refund_window_closes_at from event_cancellation_request
       where event_id = ${eventId}::uuid and kind = 'POSTPONE' and status in ('APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW') and postponed_to is not null and refund_window_closes_at is not null
       order by created_at desc limit 1`);
    const row = r.rows[0] as { id: string; created_at: Date | string; postponed_to: Date | string; refund_window_closes_at: Date | string } | undefined;
    return row && { requestId: row.id, confirmedAtMs: ms(row.created_at), postponedToMs: ms(row.postponed_to), refundWindowClosesAtMs: ms(row.refund_window_closes_at) };
  }

  async blockedSeatIds(q: { eventId: string; entryOpensAtMs: number }): Promise<ReadonlySet<string>> {
    // 입장 시작 뒤 취소된 표의 좌석은 비트가 바로 꺼지지만, 끊긴 스캐너를 지나 이미 앉은 사람이 있을 수 있다(docs/features/box-office.md §3)
    const r = await this.#db.execute(sql`
      select seat_id from seat_sale where event_id = ${q.eventId}::uuid and status in ('PENDING', 'SOLD', 'RESERVED')
      union
      select i.seat_id from order_cancellation c
        join purchase_order o on o.id = c.order_id
        join order_item i on i.order_id = c.order_id and i.ticket_id = c.ticket_id
       where o.event_id = ${q.eventId}::uuid and c.status <> 'VOIDED' and (c.status = 'REQUESTED' or c.created_at >= ${time(q.entryOpensAtMs)})`);
    return new Set((r.rows as { seat_id: string }[]).map((x) => x.seat_id));
  }

  async create(sale: NewWalkupSale): Promise<CreateSaleResult> {
    try {
      return await this.o.database.transaction(async (tx): Promise<CreateSaleResult> => {
        const open = await tx.execute(sql`select 1 from walkup_window where event_id = ${sale.eventId}::uuid and enabled and status = 'OPEN' for share`);
        if (open.rows.length === 0) return 'WINDOW_NOT_OPEN';
        await tx.execute(sql`
          insert into walkup_sale (id, event_id, seller_account_id, device_id, status, amount, refund_fees, idempotency_key, hold_expires_at, created_at, next_check_at)
          values (${sale.saleId}::uuid, ${sale.eventId}::uuid, ${sale.sellerAccountId}::uuid, ${sale.deviceId}, 'HELD', ${sale.amount}, ${sale.refundFees ? JSON.stringify(sale.refundFees) : null}::jsonb, ${sale.idempotencyKey},
                  ${time(sale.holdExpiresAtMs)}, ${time(sale.nowMs)}, ${time(sale.holdExpiresAtMs)})`);
        await tx.execute(sql`
          insert into walkup_sale_item (sale_id, seat_id, seat_index, section_id, section_index, seat_offset, tier_id, tier_name, seat_label, gate_zone, unit_price)
          values ${sql.join(
            sale.seats.map((s) => sql`(${sale.saleId}::uuid, ${s.seatId}::uuid, ${s.index}, ${s.sectionId}, ${s.sectionIndex}, ${s.seatOffset}, ${s.tierId}, ${s.tierName}, ${s.label}, ${s.gateZone}, ${s.price})`),
            sql`, `,
          )}`);
        await this.#audit(tx, { eventId: sale.eventId, saleId: sale.saleId, kind: 'HELD', actor: { accountId: sale.sellerAccountId, deviceId: sale.deviceId }, amount: sale.amount, nowMs: sale.nowMs });
        return 'CREATED';
      }, TX);
    } catch (e) {
      // 같은 멱등 키도 여기로 온다: 부르는 쪽이 멱등 키로 다시 읽는다
      if (violatedKey(e) !== undefined) return 'HELD_SALE_EXISTS';
      throw e;
    }
  }

  async find(saleId: string): Promise<WalkupSale | undefined> {
    return (await this.#sales(sql`where s.id = ${saleId}::uuid`))[0];
  }

  async findByIdempotencyKey(q: { eventId: string; sellerAccountId: string; idempotencyKey: string }): Promise<WalkupSale | undefined> {
    return (await this.#sales(sql`where s.event_id = ${q.eventId}::uuid and s.seller_account_id = ${q.sellerAccountId}::uuid and s.idempotency_key = ${q.idempotencyKey}`))[0];
  }

  async list(q: { eventId: string; sellerAccountId?: string; status?: WalkupSaleStatus; limit: number }): Promise<WalkupSale[]> {
    return this.#sales(sql`
      where s.event_id = ${q.eventId}::uuid
        ${q.sellerAccountId === undefined ? sql`` : sql`and s.seller_account_id = ${q.sellerAccountId}::uuid`}
        ${q.status === undefined ? sql`` : sql`and s.status = ${q.status}`}
      order by s.created_at desc, s.id desc limit ${q.limit}`);
  }

  async startCollecting(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<'STARTED' | 'SEAT_TAKEN' | 'CONFLICT'> {
    try {
      return await this.o.database.transaction(async (tx): Promise<'STARTED' | 'CONFLICT'> => {
        const sale = await this.#change(tx, q.saleId, sql`status = 'COLLECTING', collecting_at = ${time(q.nowMs)}, next_check_at = ${time(q.nowMs + 1_000)}, check_attempts = 0`, sql`status = 'HELD' and hold_expires_at > ${time(q.nowMs)}`);
        if (!sale) return 'CONFLICT';
        const inserted = await tx.execute(sql`
          insert into seat_sale (event_id, seat_id, order_id, account_id, channel, status, reserved_at)
          select ${sale.eventId}::uuid, i.seat_id, i.sale_id, null, 'WALKUP', 'PENDING', ${time(q.nowMs)} from walkup_sale_item i where i.sale_id = ${q.saleId}::uuid order by i.seat_id
          on conflict (event_id, seat_id) where status in ('PENDING', 'SOLD') do nothing
          returning seat_id`);
        if (inserted.rows.length !== sale.seats.length) throw new Rollback('SEAT_TAKEN' as const);
        await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'COLLECTING', actor: q.actor, amount: sale.amount, nowMs: q.nowMs });
        await this.#publish(tx, sale, 'PENDING');
        return 'STARTED';
      }, TX);
    } catch (e) {
      if (e instanceof Rollback) return 'SEAT_TAKEN';
      throw e;
    }
  }

  async requestStop(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const sale = await this.#change(tx, q.saleId, sql`stop_requested_at = coalesce(stop_requested_at, ${time(q.nowMs)}), next_check_at = ${time(q.nowMs)}`, sql`status = 'COLLECTING'`);
      if (!sale) return false;
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'STOP_REQUESTED', actor: q.actor, nowMs: q.nowMs });
      return true;
    });
  }

  async markSold(q: { saleId: string; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const sale = await this.#change(tx, q.saleId, sql`status = 'SOLD', sold_at = ${time(q.nowMs)}, next_check_at = ${time(q.nowMs)}, check_attempts = 0`, sql`status = 'COLLECTING'`);
      if (!sale) return false;
      const sold = await tx.execute(sql`
        update seat_sale set status = 'SOLD' where event_id = ${sale.eventId}::uuid and order_id = ${q.saleId}::uuid and seat_id = any(${uuids(sale.seats.map((s) => s.seatId))}) and status = 'PENDING' returning seat_id`);
      if (sold.rows.length !== sale.seats.length) throw new Error('결제 중인 매표소 판매의 좌석 판매 행이 모자란다(코드 오류)');
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'SOLD', actor: {}, amount: sale.amount, nowMs: q.nowMs });
      await this.#publish(tx, sale, 'SOLD');
      return true;
    });
  }

  async releaseSale(q: { saleId: string; from: 'HELD' | 'COLLECTING'; detail: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const sale = await this.#change(tx, q.saleId, sql`status = 'RELEASED', next_check_at = null`, sql`status = ${q.from}`);
      if (!sale) return false;
      const removed = await tx.execute(sql`
        delete from seat_sale where event_id = ${sale.eventId}::uuid and order_id = ${q.saleId}::uuid and seat_id = any(${uuids(sale.seats.map((s) => s.seatId))}) and status = 'PENDING' returning seat_id`);
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'RELEASED', actor: q.actor, detail: q.detail, nowMs: q.nowMs });
      if (removed.rows.length > 0) await this.#publish(tx, sale, 'AVAILABLE');
      return true;
    });
  }

  async saveTickets(q: { saleId: string; generation: number; tickets: ReadonlyMap<string, string>; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const sale = await this.#change(tx, q.saleId, sql`next_check_at = null, check_attempts = 0`, sql`status = 'SOLD' and issue_generation = ${q.generation}`);
      if (!sale) return false;
      await tx.execute(sql`
        update walkup_sale_item i set ticket_id = t.ticket_id
          from (values ${sql.join([...q.tickets].map(([seatId, ticketId]) => sql`(${seatId}::uuid, ${ticketId}::uuid)`), sql`, `)}) as t(seat_id, ticket_id)
         where i.sale_id = ${q.saleId}::uuid and i.seat_id = t.seat_id`);
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'TICKETS_ISSUED', actor: {}, nowMs: q.nowMs });
      return true;
    });
  }

  async nextGeneration(q: { saleId: string; from: number; detail: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const sale = await this.#change(
        tx,
        q.saleId,
        sql`issue_generation = issue_generation + 1, printed_at = null, next_check_at = ${time(q.nowMs)}, check_attempts = 0`,
        sql`status = 'SOLD' and issue_generation = ${q.from}`,
      );
      if (!sale) return false;
      await tx.execute(sql`update walkup_sale_item set ticket_id = null where sale_id = ${q.saleId}::uuid`);
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'REISSUED', actor: q.actor, detail: q.detail, nowMs: q.nowMs });
      return true;
    });
  }

  async confirmPrint(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#inTx(async (tx) => {
      const printed = await this.#change(tx, q.saleId, sql`printed_at = ${time(q.nowMs)}`, sql`status = 'SOLD' and printed_at is null and not exists (select 1 from walkup_sale_item i where i.sale_id = walkup_sale.id and i.ticket_id is null)`);
      if (printed) {
        await this.#audit(tx, { eventId: printed.eventId, saleId: q.saleId, kind: 'PRINTED', actor: q.actor, nowMs: q.nowMs });
        return true;
      }
      const already = await tx.execute(sql`select 1 from walkup_sale where id = ${q.saleId}::uuid and status = 'SOLD' and printed_at is not null`);
      return already.rows.length > 0;
    });
  }

  async cancel(q: { saleId: string; cancellationId: string; reason: WalkupCancelReason; refunds: SeatRefunds; note?: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const refundAmount = refundTotalOf(q.refunds);
    // 돌려줄 돈이 없으면 결제사를 부르지 않는다
    const refundStatus: WalkupRefundStatus = refundAmount === 0 ? 'DONE' : 'PENDING';
    return this.#inTx(async (tx) => {
      const sale = await this.#change(
        tx,
        q.saleId,
        sql`status = 'CANCELED', canceled_at = ${time(q.nowMs)}, cancellation_id = ${q.cancellationId}::uuid, cancel_reason = ${q.reason}, refund_amount = ${refundAmount}, refund_status = ${refundStatus},
            next_check_at = ${refundStatus === 'PENDING' ? time(q.nowMs) : sql`null`}, check_attempts = 0`,
        sql`status = 'SOLD'`,
      );
      if (!sale) return false;
      await tx.execute(sql`
        update seat_sale set status = 'RETURNED' where event_id = ${sale.eventId}::uuid and order_id = ${q.saleId}::uuid and seat_id = any(${uuids(sale.seats.map((s) => s.seatId))}) and status = 'SOLD'`);
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: 'CANCELED', actor: q.actor, amount: refundAmount, detail: q.note ? `${q.reason}: ${q.note}` : q.reason, nowMs: q.nowMs });
      await this.#publish(tx, sale, 'RETURNED', q.refunds);
      return true;
    });
  }

  async setRefundStatus(q: { saleId: string; status: Exclude<WalkupRefundStatus, 'PENDING'>; nowMs: number }): Promise<void> {
    await this.#inTx(async (tx) => {
      const failedAt = q.status === 'FAILED' ? time(q.nowMs) : sql`null`;
      const sale = await this.#change(tx, q.saleId, sql`refund_status = ${q.status}, refund_failed_at = ${failedAt}, refund_case_opened_at = null, next_check_at = null`, sql`refund_status = 'PENDING'`);
      if (!sale) return false;
      await this.#audit(tx, { eventId: sale.eventId, saleId: q.saleId, kind: q.status === 'DONE' ? 'REFUND_DONE' : 'REFUND_FAILED', actor: {}, nowMs: q.nowMs, ...(sale.cancellation ? { amount: sale.cancellation.refundAmount } : {}) });
      return true;
    });
  }

  async findByCancellation(cancellationId: string): Promise<WalkupSale | undefined> {
    return (await this.#sales(sql`where s.cancellation_id = ${cancellationId}::uuid`))[0];
  }

  async findByTicket(ticketId: string): Promise<WalkupSale | undefined> {
    return (await this.#sales(sql`where s.id = (select i.sale_id from walkup_sale_item i where i.ticket_id = ${ticketId}::uuid)`))[0];
  }

  async resendRefund(q: RefundOpRequest): Promise<boolean> {
    const set = sql`refund_status = 'PENDING', refund_attempt = refund_attempt + 1, next_check_at = ${time(q.nowMs)}, check_attempts = 0`;
    return this.#runRefundOp(q, 'REFUND_RESENT', set, sql`refund_attempt < ${REFUND_MAX_ATTEMPT}`);
  }

  async confirmRefund(q: RefundOpRequest): Promise<boolean> {
    return this.#runRefundOp(q, 'REFUND_CONFIRMED', sql`refund_status = 'DONE'`, sql`true`);
  }

  /** 거절된 환불에만 하고, 승인 번호를 함께 적어 같은 승인의 되풀이를 알아본다 */
  async #runRefundOp(q: RefundOpRequest, kind: 'REFUND_RESENT' | 'REFUND_CONFIRMED', set: SQL, when: SQL): Promise<boolean> {
    const found = await this.findByCancellation(q.cancellationId);
    if (!found) return false;
    return this.#inTx(async (tx) => {
      const sale = await this.#change(tx, found.saleId, sql`${set}, refund_failed_at = null, refund_case_opened_at = null, refund_op_approval_id = ${q.approvalId}::uuid`, sql`refund_status = 'FAILED' and ${when}`);
      if (!sale) {
        const already = await tx.execute(sql`select 1 from walkup_sale where id = ${found.saleId}::uuid and refund_op_approval_id = ${q.approvalId}::uuid`);
        return already.rows.length > 0;
      }
      await this.#audit(tx, { eventId: sale.eventId, saleId: sale.saleId, kind, actor: {}, detail: q.approvalId, nowMs: q.nowMs, ...(sale.cancellation ? { amount: sale.cancellation.refundAmount } : {}) });
      return true;
    });
  }

  async claimDue(q: { nowMs: number; holdMs: number; limit: number }): Promise<WalkupSale[]> {
    const claimed = await this.#db.execute(sql`
      with due as (select id from walkup_sale where next_check_at <= ${time(q.nowMs)} order by next_check_at limit ${q.limit} for update skip locked)
      update walkup_sale s set next_check_at = ${time(q.nowMs + q.holdMs)}, check_attempts = s.check_attempts + 1 from due where s.id = due.id returning s.id`);
    const ids = (claimed.rows as { id: string }[]).map((r) => r.id);
    return ids.length === 0 ? [] : this.#sales(sql`where s.id = any(${uuids(ids)})`);
  }

  async scheduleCheck(q: { saleId: string; atMs: number | undefined; cardDeclinedAtMs?: number }): Promise<void> {
    const declined = q.cardDeclinedAtMs === undefined ? sql`` : sql`, card_declined_at = ${time(q.cardDeclinedAtMs)}`;
    await this.#db.execute(sql`update walkup_sale set next_check_at = ${q.atMs === undefined ? sql`null` : time(q.atMs)}${declined} where id = ${q.saleId}::uuid`);
  }

  async salesOfCancelledEvents(limit: number): Promise<WalkupSale[]> {
    return this.#sales(sql`
      where s.status in ('HELD', 'COLLECTING', 'SOLD')
        and exists (select 1 from event_cancellation_request c where c.event_id = s.event_id and c.kind = 'CANCEL' and c.status in ('RUNNING', 'PAUSED', 'COMPLETED'))
      order by s.id limit ${limit}`);
  }

  async windowsOpenThroughPostponement(limit: number): Promise<string[]> {
    // 바뀐 일시에 다시 연 매표소는 연 시각(updated_at)이 연기 확정보다 늦어 걸리지 않는다
    const r = await this.#db.execute(sql`
      select w.event_id from walkup_window w
       where w.status = 'OPEN' and exists (select 1 from event_cancellation_request c where c.event_id = w.event_id and c.kind = 'POSTPONE' and c.created_at > w.updated_at)
       order by w.event_id limit ${limit}`);
    return (r.rows as { event_id: string }[]).map((x) => x.event_id);
  }

  async unfinishedSales(eventId: string): Promise<WalkupSale[]> {
    return this.#sales(sql`where s.event_id = ${eventId}::uuid and s.status in ('HELD', 'COLLECTING') order by s.id`);
  }

  async refusedRefundsToReport(limit: number): Promise<RefusedRefund[]> {
    const r = await this.#db.execute(sql`
      select id, event_id::text as event_id, cancellation_id, refund_attempt, refund_amount from walkup_sale
       where refund_failed_at is not null and refund_case_opened_at is null order by refund_failed_at, id limit ${limit}`);
    return (r.rows as { id: string; event_id: string; cancellation_id: string; refund_attempt: number; refund_amount: number }[]).map((x) => ({ saleId: x.id, eventId: x.event_id, cancellationId: x.cancellation_id, refundAttempt: x.refund_attempt, amount: x.refund_amount }));
  }

  async markRefusalReported(q: { saleId: string; refundAttempt: number; nowMs: number }): Promise<void> {
    await this.#db.execute(sql`update walkup_sale set refund_case_opened_at = ${time(q.nowMs)} where id = ${q.saleId}::uuid and refund_attempt = ${q.refundAttempt} and refund_failed_at is not null`);
  }

  async unsettledEventsToReport(limit: number): Promise<UnsettledEvent[]> {
    // 결제나 발권이 남은 판매는 다음에 볼 시각이 꼭 있다(부분 색인 walkup_sale_due_idx로 읽는다)
    const r = await this.#db.execute(sql`
      select s.event_id, count(*)::int as n from walkup_sale s join walkup_window w on w.event_id = s.event_id
       where s.next_check_at is not null and s.status in ('COLLECTING', 'SOLD') and w.unsettled_reported_at is null
       group by s.event_id order by s.event_id limit ${limit}`);
    return (r.rows as { event_id: string; n: number }[]).map((x) => ({ eventId: x.event_id, saleCount: x.n }));
  }

  async markUnsettledReported(q: { eventId: string; nowMs: number }): Promise<void> {
    await this.#db.execute(sql`update walkup_window set unsettled_reported_at = ${time(q.nowMs)} where event_id = ${q.eventId}::uuid`);
  }

  async backlog(): Promise<WalkupBacklog> {
    const r = await this.#db.execute(sql`
      select (select min(collecting_at) from walkup_sale where next_check_at is not null and status = 'COLLECTING') as collecting,
             (select min(canceled_at) from walkup_sale where next_check_at is not null and refund_status = 'PENDING') as refund,
             (select count(*)::int from walkup_sale where refund_failed_at is not null) as refused`);
    const row = r.rows[0] as { collecting: Date | string | null; refund: Date | string | null; refused: number };
    return {
      ...(row.collecting !== null ? { oldestCollectingAtMs: ms(row.collecting) } : {}),
      ...(row.refund !== null ? { oldestRefundAtMs: ms(row.refund) } : {}),
      refusedRefunds: row.refused,
    };
  }

  async enabledUnopenedEvents(limit: number): Promise<string[]> {
    const r = await this.#db.execute(sql`select event_id from walkup_window where enabled and status = 'READY' order by updated_at desc, event_id limit ${limit}`);
    return (r.rows as { event_id: string }[]).map((x) => x.event_id);
  }

  async sellerTallies(eventId: string): Promise<SellerTally[]> {
    const r = await this.#db.execute(sql`
      select seller_account_id, count(*)::int as sales, count(*) filter (where cancel_reason in ('MISTAKE', 'CUSTOMER'))::int as canceled, sum(issue_generation - 1)::int as reissues
        from walkup_sale where event_id = ${eventId}::uuid and seller_account_id is not null and status in ('SOLD', 'CANCELED') group by seller_account_id order by seller_account_id`);
    return (r.rows as { seller_account_id: string; sales: number; canceled: number; reissues: number }[]).map((x) => ({ sellerAccountId: x.seller_account_id, saleCount: x.sales, canceledCount: x.canceled, reissueCount: x.reissues }));
  }

  async soldSales(q: { eventId: string; after?: SalesPageKey; limit: number }): Promise<WalkupSale[]> {
    return this.#sales(sql`
      where s.event_id = ${q.eventId}::uuid and s.status in ('SOLD', 'CANCELED')
        ${q.after === undefined ? sql`` : sql`and (s.created_at, s.id) > (${time(q.after.createdAtMs)}, ${q.after.saleId}::uuid)`}
      order by s.created_at, s.id limit ${q.limit}`);
  }

  get #db(): Exec {
    return this.o.database.db;
  }

  #inTx(work: (tx: DbTransaction) => Promise<boolean>): Promise<boolean> {
    return this.o.database.transaction(work, TX);
  }

  async #sales(where: SQL, exec: Exec = this.#db): Promise<WalkupSale[]> {
    const r = await exec.execute(sql`select ${SALE} from walkup_sale s ${where}`);
    return (r.rows as unknown as SaleRow[]).map(saleOf);
  }

  /** 조건이 맞을 때만 판매 행을 바꾸고 바뀐 뒤의 판매를 돌려준다. 행 잠금은 커밋까지 이어진다 */
  async #change(tx: DbTransaction, saleId: string, set: SQL, when: SQL): Promise<WalkupSale | undefined> {
    const changed = await tx.execute(sql`update walkup_sale set ${set} where id = ${saleId}::uuid and ${when} returning id`);
    return changed.rows.length === 0 ? undefined : (await this.#sales(sql`where s.id = ${saleId}::uuid`, tx))[0];
  }

  async #audit(tx: DbTransaction, e: { eventId: string; saleId?: string; kind: AuditKind; actor: AuditActor; amount?: number; detail?: string; nowMs: number }): Promise<void> {
    await tx.execute(sql`
      insert into walkup_sale_event (id, event_id, sale_id, kind, actor_account_id, device_id, amount, detail, occurred_at)
      values (${uuidv7(this.o.clock)}::uuid, ${e.eventId}::uuid, ${e.saleId ?? null}::uuid, ${e.kind}, ${e.actor.accountId ?? null}::uuid, ${e.actor.deviceId ?? null}, ${e.amount ?? null}::int, ${e.detail ?? null}, ${time(e.nowMs)})`);
  }

  async #publish(tx: DbTransaction, sale: WalkupSale, type: 'PENDING' | 'SOLD' | 'AVAILABLE' | 'RETURNED', refunds?: SeatRefunds): Promise<void> {
    const seats = sale.seats.map(({ seatId, tierId, sectionId, price }) => ({
      seatId,
      tierId,
      sectionId,
      walkup: { orderId: sale.saleId, price, ...(refunds ? { refundAmount: refunds.get(seatId) ?? 0 } : {}) },
    }));
    await this.o.seatEvents?.publish(tx, { type, eventId: sale.eventId, seats });
  }
}

/** 결제 사건의 주문이 매표소 판매인가(온라인 결제 결과 소비자가 묻는다) */
export function walkupSalePresence(database: Database): { has(saleId: string): Promise<boolean> } {
  return { has: async (saleId) => (await database.db.execute(sql`select 1 from walkup_sale where id = ${saleId}::uuid`)).rows.length > 0 };
}
