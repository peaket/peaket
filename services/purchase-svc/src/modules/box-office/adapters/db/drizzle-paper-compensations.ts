// 종이 표의 회차 취소 배상(ADR-0691). 온라인 주문과 같은 표(compensation)에 두고 order_id에 판매 번호를 넣는다. 그래서 송금 결과 확정과 정산 상계가 같은 길을 탄다.
// 구매자 계정이 없어 account_id는 비고 received_by(표를 확인한 관리 계정)가 있다. 팬 목록은 주문 표와 이어 읽으므로 이 줄이 나오지 않는다.
import type { Clock, Database } from '@peaket/platform';
import { uuidv7 } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import type { CompensableCancellation, PaperCompensation, PaperCompensationStatus } from '../../domain/paper-claim.js';
import type { PaperCompensations } from '../../domain/ports.js';

interface Row {
  id: string;
  order_id: string;
  event_id: string;
  amount: number;
  status: PaperCompensationStatus;
  received_by: string;
  account_last4: string | null;
}

const compensationOf = (r: Row): PaperCompensation => ({
  compensationId: r.id,
  saleId: r.order_id,
  eventId: r.event_id,
  amount: r.amount,
  status: r.status,
  receivedBy: r.received_by,
  ...(r.account_last4 !== null ? { accountLast4: r.account_last4 } : {}),
});

export class DrizzlePaperCompensations implements PaperCompensations {
  constructor(private readonly o: { readonly database: Database; readonly clock: Clock }) {}

  async compensableCancellation(eventId: string): Promise<CompensableCancellation | undefined> {
    const r = await this.o.database.db.execute(sql`
      select id, fault from event_cancellation_request
       where event_id = ${eventId}::uuid and kind = 'CANCEL' and status in ('RUNNING', 'PAUSED', 'COMPLETED') and fault in ('ORGANIZER', 'CONTENT_CHANGE')
       order by created_at desc limit 1`);
    const row = r.rows[0] as { id: string; fault: CompensableCancellation['fault'] } | undefined;
    return row && { requestId: row.id, fault: row.fault };
  }

  ofSale(saleId: string): Promise<PaperCompensation | undefined> {
    return this.#one(sql`order_id = ${saleId}::uuid`);
  }

  find(compensationId: string): Promise<PaperCompensation | undefined> {
    return this.#one(sql`id = ${compensationId}::uuid`);
  }

  async create(q: Parameters<PaperCompensations['create']>[0]): Promise<PaperCompensation> {
    const at = sql`${new Date(q.nowMs)}::timestamptz`;
    await this.o.database.db.execute(sql`
      insert into compensation (id, event_cancellation_request_id, order_id, event_id, received_by, base_amount, amount, status, created_at, updated_at)
      values (${uuidv7(this.o.clock)}::uuid, ${q.requestId}::uuid, ${q.saleId}::uuid, ${q.eventId}::uuid, ${q.receivedBy}::uuid, ${q.baseAmount}, ${q.amount}, 'ACCOUNT_PENDING', ${at}, ${at})
      on conflict (event_cancellation_request_id, order_id) do nothing`);
    const created = await this.ofSale(q.saleId);
    if (!created) throw new Error('방금 접수한 배상을 읽지 못했다');
    return created;
  }

  async saveTransfer(q: Parameters<PaperCompensations['saveTransfer']>[0]): Promise<void> {
    await this.o.database.db.execute(sql`
      update compensation set status = ${q.status}, account_last4 = ${q.accountLast4}, transfer_id = ${q.transferId ?? null}, receivable_id = ${q.receivableId ?? null}::uuid,
             failure_reason = ${q.failureReason ?? null}, updated_at = ${new Date(q.nowMs)}::timestamptz
       where id = ${q.compensationId}::uuid and status = 'ACCOUNT_PENDING'`);
  }

  async #one(where: SQL): Promise<PaperCompensation | undefined> {
    const r = await this.o.database.db.execute(sql`
      select id, order_id, event_id, amount, status, received_by, account_last4 from compensation where ${where} and received_by is not null limit 1`);
    const row = r.rows[0] as unknown as Row | undefined;
    return row && compensationOf(row);
  }
}
