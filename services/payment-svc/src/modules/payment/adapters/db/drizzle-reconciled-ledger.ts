// 대사 완료 원장의 payment DB 어댑터(R-T16 ⑭, F-07-16 G-1, ADR-0434 결정 4·5).
// payment는 주문 1건당 1행이라 표 수가 없다. 이 어댑터는 금액·건수만 세고, 표 수는 purchase-svc가 맡는다.
// 승인은 approved_at이 KST 하루에 든 TICKET 결제(APPROVED·PARTIAL_CANCELED·CANCELED, DEPOSIT_CANCELED 제외),
// 환급은 canceled_at이 그 하루에 든 CANCELED payment_cancel이다. 승인 뒤 다른 날 환급한 결제는 두 날에 나뉜다.
import type { Database } from '@peaket/platform';
import type { PgName } from '../../domain/payment-gateway.js';
import { reconRangeOf } from '../../domain/reconciliation.js';
import type { ReconciledLedgerEvent, ReconciledLedgerReader, ReconciledLedgerRunStatus } from '../../domain/reconciled-ledger.js';

interface RunRow {
  pg: string;
  status: string;
}
interface TotalRow {
  event_id: string;
  approved_count: string | number;
  approved_amount: string | number;
}
interface RefundRow {
  event_id: string;
  refunded_count: string | number;
  refunded_amount: string | number;
}

const safe = (value: string | number, field: string): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`대사 원장 숫자가 범위를 벗어났다: ${field}`);
  return n;
};

export class DrizzleReconciledLedger implements ReconciledLedgerReader {
  constructor(private readonly o: { database: Database }) {}

  async runsFor(reportDate: string): Promise<ReadonlyMap<PgName, ReconciledLedgerRunStatus>> {
    const r = await this.o.database.pool.query<RunRow>('select pg, status from reconciliation_run where recon_date = $1::date', [reportDate]);
    const runs = new Map<PgName, ReconciledLedgerRunStatus>();
    for (const row of r.rows) {
      if (row.pg === 'TOSS' || row.pg === 'PORTONE' || row.pg === 'SIMULATOR') {
        if (row.status === 'RUNNING' || row.status === 'DONE' || row.status === 'FAILED') runs.set(row.pg, row.status);
      }
    }
    return runs;
  }

  async totals(reportDate: string): Promise<readonly ReconciledLedgerEvent[]> {
    const { fromMs, toMs } = reconRangeOf(reportDate);
    const from = new Date(fromMs);
    const to = new Date(toMs);
    const [approved, refunded] = await Promise.all([
      this.o.database.pool.query<TotalRow>(
        `select p.event_id::text as event_id,
                count(*)::bigint as approved_count,
                coalesce(sum(p.amount), 0)::bigint as approved_amount
           from payment p
          where p.event_id is not null
            and p.order_kind = 'TICKET'
            and p.approved_at >= $1 and p.approved_at < $2
            and p.status in ('APPROVED', 'PARTIAL_CANCELED', 'CANCELED')
            and (p.failure_category is null or p.failure_category <> 'DEPOSIT_CANCELED')
          group by p.event_id`,
        [from, to],
      ),
      this.o.database.pool.query<RefundRow>(
        `select p.event_id::text as event_id,
                count(*)::bigint as refunded_count,
                coalesce(sum(c.amount), 0)::bigint as refunded_amount
           from payment_cancel c
           join payment p on p.id = c.payment_id
          where c.status = 'CANCELED'
            and c.canceled_at >= $1 and c.canceled_at < $2
            and p.event_id is not null
            and p.order_kind = 'TICKET'
          group by p.event_id`,
        [from, to],
      ),
    ]);
    const byEvent = new Map<string, ReconciledLedgerEvent>();
    for (const row of approved.rows) {
      byEvent.set(row.event_id, {
        eventId: row.event_id,
        approvedCount: safe(row.approved_count, 'approved_count'),
        approvedAmount: safe(row.approved_amount, 'approved_amount'),
        refundedCount: 0,
        refundedAmount: 0,
      });
    }
    for (const row of refunded.rows) {
      const current = byEvent.get(row.event_id) ?? { eventId: row.event_id, approvedCount: 0, approvedAmount: 0, refundedCount: 0, refundedAmount: 0 };
      current.refundedCount = safe(row.refunded_count, 'refunded_count');
      current.refundedAmount = safe(row.refunded_amount, 'refunded_amount');
      byEvent.set(row.event_id, current);
    }
    return [...byEvent.values()].sort((a, b) => a.eventId.localeCompare(b.eventId));
  }
}
