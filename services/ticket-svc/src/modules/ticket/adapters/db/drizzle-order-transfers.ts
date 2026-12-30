// 회차 취소·연기 알림의 양도 상황 읽기(ADR-0680). 무효가 되어 다시 발권한 표가 있으면 옛 표(VOIDED)는 뺀다.
// 요청을 거두는 일과 알림은 차례가 정해져 있지 않다. 그래서 아직 열린 요청도 거둘 요청으로 센다.
import type { Database } from '@peaket/platform';
import type { EventChange, OrderTransferReads, OrderTransfers } from '../../domain/order-transfers.js';

const WITHDRAW_REASON: Record<EventChange, string> = { CANCELLED: 'EVENT_CANCELLED', POSTPONED: 'EVENT_POSTPONED' };

/** ticket_order_idx(order_id)와 transfer_offer_ticket_idx(ticket_id, status)를 탄다 */
const READ_SQL = `
  with t as (
    select id, account_id, payer_account_id from ticket
     where order_id = $1::uuid and seat_id = any($2::uuid[]) and status <> 'VOIDED'
  )
  select array(select distinct account_id from t where account_id <> payer_account_id order by account_id) as holders,
         (select count(*)::int from transfer_offer o join t on t.id = o.ticket_id
           where o.status = 'OFFERED' or (o.status = 'WITHDRAWN' and o.withdraw_reason = $3)) as withdrawn_offers`;

export class DrizzleOrderTransferReads implements OrderTransferReads {
  constructor(private readonly database: Database) {}

  async read(q: { readonly orderId: string; readonly seatIds: readonly string[]; readonly change: EventChange }): Promise<OrderTransfers> {
    const { rows } = await this.database.pool.query<{ holders: string[]; withdrawn_offers: number }>(READ_SQL, [q.orderId, q.seatIds, WITHDRAW_REASON[q.change]]);
    return { holderAccountIds: rows[0]!.holders, withdrawnOffers: rows[0]!.withdrawn_offers };
  }
}
