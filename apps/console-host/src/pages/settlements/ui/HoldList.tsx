// SCR-049 고른 묶음에서 빠졌거나 보류된 정산서와 그 까닭.
import { countText } from '@/shared/lib/count';
import { holdLabel, won, type BatchDetail } from '../model/settlement-payout';

export function HoldList({ detail }: { detail: BatchDetail | null }) {
  return (
    <section className="widget" aria-labelledby="h-holds">
      <div className="widget-head"><h2 className="t-sm fw-b" id="h-holds">제외·보류</h2><span className="badge">{countText(detail !== null, detail?.holds.length ?? 0)}</span></div>
      <div className="widget-body col" style={{ gap: 8 }}>
        {detail?.holds.length === 0 ? <p className="t-sm muted">보류된 정산서가 없습니다.</p> : null}
        {detail?.holds.map((s) => (
          <div key={s.statementId} className="card-flat pad col" style={{ gap: 2 }}>
            <span className="t-sm fw-b">{holdLabel(s.holdReason)}</span>
            <span className="t-xs">정산서 {s.statementId}</span>
            <span className="t-xs muted">{won(s.payoutAmount)} · {s.status}</span>
            {s.holdReason === 'BALANCE' ? <span className="t-xs">잔액이 생긴 뒤 증빙(잔액 확인)으로 다시 확정합니다.</span> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
