// 팬 조회(SCR-066, F-06-5)의 ticket DB 읽기. ticket·transfer_offer를 읽기만 한다.
// 지금 보유자(account_id) 묶음의 티켓과, 그 묶음이 보냈거나 받은 양도 요청을 최신순 키셋으로 준다.
// 닉네임은 여기서 읽지 않는다(application이 identity에서 받아 가린다).
import type { Database } from '@peaket/platform';
import { encodeCursor, type FanPageQuery, type FanTicketPage, type FanTicketReads, type FanTransferPage } from '../../domain/fan-ticket-query.js';

interface TicketRow {
  id: string;
  order_id: string;
  event_id: string;
  seat_label: string;
  status: string;
  transfer_locked: boolean;
  holder_is_payer: boolean;
  created_at: Date | string;
}

interface TransferRow {
  id: string;
  ticket_id: string;
  from_account_id: string;
  to_account_id: string;
  status: string;
  created_at: Date | string;
  decided_at: Date | string | null;
}

const TICKET_SQL = `select t.id, t.order_id, t.event_id, coalesce(nullif(t.seat_label, ''), t.seat_id::text) as seat_label, t.status,
  (t.fraud_lock_case_id is not null) as transfer_locked, (t.account_id = t.payer_account_id) as holder_is_payer, t.created_at
  from ticket t where t.account_id = any($1::uuid[]) order by t.created_at desc, t.id desc limit $2`;
const TICKET_BEFORE_SQL = `select t.id, t.order_id, t.event_id, coalesce(nullif(t.seat_label, ''), t.seat_id::text) as seat_label, t.status,
  (t.fraud_lock_case_id is not null) as transfer_locked, (t.account_id = t.payer_account_id) as holder_is_payer, t.created_at
  from ticket t where t.account_id = any($1::uuid[]) and (t.created_at, t.id) < ($3::timestamptz, $4::uuid)
  order by t.created_at desc, t.id desc limit $2`;
const TRANSFER_SQL = `select o.id, o.ticket_id, o.from_account_id, o.to_account_id, o.status, o.created_at, o.decided_at
  from transfer_offer o where (o.from_account_id = any($1::uuid[]) or o.to_account_id = any($1::uuid[]))
  order by o.created_at desc, o.id desc limit $2`;
const TRANSFER_BEFORE_SQL = `select o.id, o.ticket_id, o.from_account_id, o.to_account_id, o.status, o.created_at, o.decided_at
  from transfer_offer o where (o.from_account_id = any($1::uuid[]) or o.to_account_id = any($1::uuid[]))
  and (o.created_at, o.id) < ($3::timestamptz, $4::uuid) order by o.created_at desc, o.id desc limit $2`;

/** 커서(`발권·생성 ms|ID`)를 푼다. 도메인이 이미 검사했고, 방어적으로 모양이 틀리면 null(첫 쪽)이다 */
const splitCursor = (after: string | null): { at: Date; id: string } | null => {
  if (after === null) return null;
  const at = after.indexOf('|');
  if (at <= 0) return null;
  const ms = Number(after.slice(0, at));
  const id = after.slice(at + 1);
  return Number.isFinite(ms) && /^[0-9a-f-]{36}$/.test(id) ? { at: new Date(ms), id } : null;
};

export class DrizzleFanTicketReads implements FanTicketReads {
  constructor(private readonly database: Database) {}

  async listTickets(accountIds: readonly string[], q: FanPageQuery): Promise<FanTicketPage> {
    if (accountIds.length === 0) return { items: [], nextCursor: null };
    const before = splitCursor(q.after);
    const params: unknown[] = [accountIds, q.limit + 1];
    if (before !== null) params.push(before.at, before.id);
    const rows = await this.database.pool.query(before === null ? TICKET_SQL : TICKET_BEFORE_SQL, params);
    const all = rows.rows as TicketRow[];
    const items = all.slice(0, q.limit).map((r) => ({
      ticketId: r.id,
      orderId: r.order_id,
      eventId: r.event_id,
      seatLabel: r.seat_label,
      status: r.status,
      transferLocked: r.transfer_locked === true,
      holderIsPayer: r.holder_is_payer === true,
      issuedAtMs: new Date(r.created_at).getTime(),
    }));
    const last = items[items.length - 1];
    return { items, nextCursor: all.length > q.limit && last ? encodeCursor(`${last.issuedAtMs}|${last.ticketId}`) : null };
  }

  async listTransfers(accountIds: readonly string[], q: FanPageQuery): Promise<FanTransferPage> {
    if (accountIds.length === 0) return { items: [], nextCursor: null };
    const before = splitCursor(q.after);
    const params: unknown[] = [accountIds, q.limit + 1];
    if (before !== null) params.push(before.at, before.id);
    const rows = await this.database.pool.query(before === null ? TRANSFER_SQL : TRANSFER_BEFORE_SQL, params);
    const ids = new Set(accountIds);
    const all = rows.rows as TransferRow[];
    const items = all.slice(0, q.limit).map((r) => {
      const sent = ids.has(r.from_account_id);
      return {
        offerId: r.id,
        ticketId: r.ticket_id,
        direction: sent ? ('SENT' as const) : ('RECEIVED' as const),
        counterpartAccountId: sent ? r.to_account_id : r.from_account_id,
        status: r.status,
        createdAtMs: new Date(r.created_at).getTime(),
        closedAtMs: r.decided_at === null ? null : new Date(r.decided_at).getTime(),
        counterpartNicknameMasked: null,
      };
    });
    const last = items[items.length - 1];
    return { items, nextCursor: all.length > q.limit && last ? encodeCursor(`${last.createdAtMs}|${last.offerId}`) : null };
  }
}
