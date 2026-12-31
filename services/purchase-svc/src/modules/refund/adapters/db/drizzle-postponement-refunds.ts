// 연기된 회차의 표가 환급을 신청할 수 있는지 읽는다(ADR-0671, docs/features/transfer-refund.md §5 '연기').
// 신청 기간이 열려 있거나 이미 신청한 표만 준다. 신청 표시(applied_at)는 취소 행을 만드는 트랜잭션이 쓴다(drizzle-cancellation.ts).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { PostponementRefund, PostponementRefunds } from '../../domain/ports.js';

interface Row {
  request_id: string;
  cancellation_id: string;
  applied: boolean;
  confirmed_at: Date | string;
  postponed_to: Date | string;
  closes_at: Date | string;
}

export class DrizzlePostponementRefunds implements PostponementRefunds {
  constructor(private readonly database: Database) {}

  async find(q: { readonly eventId: string; readonly ticketId: string; readonly nowMs: number }): Promise<PostponementRefund | undefined> {
    const r = await this.database.db.execute(sql`
      select r.id::text as request_id, i.cancellation_id::text as cancellation_id, i.applied_at is not null as applied,
             r.created_at as confirmed_at, r.postponed_to, r.refund_window_closes_at as closes_at
        from event_cancellation_request r
        join event_refund_item i on i.request_id = r.id and i.ticket_id = ${q.ticketId}::uuid
       where r.event_id = ${q.eventId}::uuid and r.kind = 'POSTPONE' and r.status in ('APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW')
         and i.status not in ('NOT_APPLIED', 'FAILED')
         and (i.applied_at is not null or r.refund_window_closes_at > ${new Date(q.nowMs)}::timestamptz)
       order by r.created_at desc
       limit 1`);
    const row = r.rows[0] as unknown as Row | undefined;
    if (!row) return undefined;
    return {
      requestId: row.request_id,
      cancellationId: row.cancellation_id,
      applied: row.applied,
      confirmedAtMs: new Date(row.confirmed_at).getTime(),
      postponedToMs: new Date(row.postponed_to).getTime(),
      refundWindowClosesAtMs: new Date(row.closes_at).getTime(),
    };
  }
}
