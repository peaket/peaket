// SCR-027 정산서 맨 위의 금액 요약과 배상 요약(d5 §6.10, ADR-0673).
import type { CompensationSummary } from '@/shared/api/partner-live';
import { type SettleTotals, wonText } from '../../model/settle-live';

export function SettleTotalTiles({ totals }: { totals: SettleTotals }) {
  const tiles = [
    { label: '판매 대금', amount: totals.gross },
    { label: '환급', amount: totals.refund },
    { label: '중개수수료와 부가세', amount: totals.commissionWithVat },
    { label: '미수금 상계', amount: totals.offset },
    { label: '지급액', amount: totals.payout },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {tiles.map(({ label, amount }) => (
        <div key={label} className="stat">
          <span className="stat-label">{label}</span>
          <span className="stat-value">{wonText(amount)}</span>
        </div>
      ))}
    </div>
  );
}

/** PEAKET이 먼저 보낸 배상금과 돌려받은 금액. 배상이 없으면 그리지 않는다 */
export function CompensationCard({ summary }: { summary: CompensationSummary }) {
  if (summary.count === 0) return null;
  const recovered = [
    { label: '정산금에서 상계', amount: summary.offsetAmount },
    { label: '보증으로 충당', amount: summary.guaranteeAmount },
    { label: '청구해 받음', amount: summary.collectedAmount },
    { label: '청구 중', amount: summary.billedAmount },
    { label: '남은 금액', amount: summary.remainingAmount },
  ];
  return (
    <section className="card pad-lg col" style={{ gap: 10 }} aria-labelledby="ps-comp-h">
      <h3 className="t-md fw-b" id="ps-comp-h">
        배상
      </h3>
      <p className="t-sm">
        PEAKET이 먼저 보낸 배상금 {summary.count.toLocaleString('ko-KR')}건, 합계 <strong>{wonText(summary.totalAmount)}</strong>
      </p>
      <dl className="kv" style={{ rowGap: 6 }}>
        {recovered.map(({ label, amount }) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd>{wonText(amount)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
