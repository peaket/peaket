// 결제 뒤 미발권(TICKET_NOT_ISSUED)의 CS '다시 발권' 저장소(F-06-3 T3, ADR-0106).
// 발권 재시도 큐(ticket_issue_job)의 다음 시도 시각을 지금으로 당기고 임대를 놓는다. 실행기(1초 틱)가 다음 바퀴에 집는다.
// 이미 실행기가 임대를 쥐고 있으면 건드리지 않고 ok로 답한다(중복 실행 방지). 주문이 APPROVED가 아니면 not-approved,
// 큐 행이 없으면 not-found다. 임대가 지난 행은 다시 잡을 수 있으므로 당긴다.
import type { Database } from '@peaket/platform';
import type { TicketIssueRequeue, TicketIssueRequeueResult } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DrizzleTicketIssueRequeue implements TicketIssueRequeue {
  constructor(private readonly database: Database) {}

  async requeue(orderId: string): Promise<TicketIssueRequeueResult> {
    if (!UUID.test(orderId)) return 'not-found';
    const updated = await this.database.pool.query(
      `update ticket_issue_job j
          set next_attempt_at = now(), lease_until = null
         from purchase_order o
        where j.order_id = $1::uuid and o.id = j.order_id and o.status = 'APPROVED'
          and (j.lease_until is null or j.lease_until < now())
        returning j.order_id`,
      [orderId],
    );
    if ((updated.rowCount ?? 0) > 0) return 'ok';
    const found = await this.database.pool.query(
      `select o.status, j.lease_until
         from ticket_issue_job j join purchase_order o on o.id = j.order_id
        where j.order_id = $1::uuid`,
      [orderId],
    );
    if ((found.rowCount ?? 0) === 0) return 'not-found';
    const row = found.rows[0] as { status?: string; lease_until?: Date | string | null };
    if (row.status !== 'APPROVED') return 'not-approved';
    // APPROVED인데 갱신하지 못한 까닭은 아직 유효한 임대를 실행기가 쥐고 있을 때뿐이다. 이미 발권 중이므로 ok다.
    return 'ok';
  }
}
