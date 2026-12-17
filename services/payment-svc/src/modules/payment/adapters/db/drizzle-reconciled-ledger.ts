// 대사 완료 원장의 payment DB 어댑터(R-T16 ⑭, F-07-16 G-1, ADR-0434 결정 4·5).
// payment는 주문 1건당 1행이라 표 수가 없다. 이 어댑터는 금액·건수만 세고, 표 수는 purchase-svc가 맡는다.
// 승인은 approved_at이 KST 하루에 든 TICKET 결제(APPROVED·PARTIAL_CANCELED·CANCELED, DEPOSIT_CANCELED 제외),
// 환급은 canceled_at이 그 하루에 든 CANCELED payment_cancel 가운데 같은 결제·같은 취소 ID 사슬(payment_id, chain_base)마다
// 시도 번호가 가장 작은 행 하나만 센다. 뒤 시도의 표시용 CANCELED 행은 원장에 더하지 않았으므로 뺀다(날짜와 상관없이 대표를 고른 뒤 날짜를 거른다).
// 승인 뒤 다른 날 환급한 결제는 두 날에 나뉜다.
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
      // 사슬 기준은 attempt=0이면 멱등키 전체, attempt>=1이면 끝의 -a{attempt}(정확히 그 길이)만 뗀 나머지다.
      // 같은 결제·같은 사슬에 attempt가 더 작은 CANCELED 행이 있으면 뒤 시도의 표시용 행이므로 뺀다.
      // 안쪽 e에는 날짜 조건을 걸지 않는다: 다른 날의 실제 행도 표시 행을 막아야 그 날에 다시 잡히지 않는다.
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
            and not exists (
              select 1
                from payment_cancel e
               where e.payment_id = c.payment_id
                 and e.status = 'CANCELED'
                 and e.attempt < c.attempt
                 and (case when e.attempt = 0 then e.idempotency_key
                           else left(e.idempotency_key, char_length(e.idempotency_key) - char_length('-a' || e.attempt::text)) end)
                   = (case when c.attempt = 0 then c.idempotency_key
                           else left(c.idempotency_key, char_length(c.idempotency_key) - char_length('-a' || c.attempt::text)) end)
            )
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
