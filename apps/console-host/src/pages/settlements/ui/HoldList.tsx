// SCR-049 고른 묶음에서 빠졌거나 보류된 정산서와 그 까닭.
import { countText } from '@/shared/lib/count';
import { holdLabel, promoterText, won, type BatchDetail } from '../model/settlement-payout';
import { StatementTarget } from './StatementTarget';

export interface HoldListProps {
  detail: BatchDetail | null;
  /** 고른 묶음이 있는가. 없으면 보일 것이 없다고 적는다 */
  hasBatch: boolean;
}

export function HoldList({ detail, hasBatch }: HoldListProps) {
  return (
    <section className="widget" aria-labelledby="h-holds">
      <div className="widget-head"><h2 className="t-sm fw-b" id="h-holds">제외·보류</h2><span className="badge">{countText(detail !== null, detail?.holds.length ?? 0)}</span></div>
      <div className="widget-body col" style={{ gap: 8 }}>
        {!detail ? <p className="t-sm muted">{hasBatch ? '고른 묶음을 읽으면 빠진 정산서가 보입니다.' : '이 지급일에는 지급 묶음이 없습니다. 보류된 정산서는 정산서 표의 상태 거르기에서 봅니다.'}</p> : null}
        {detail?.holds.length === 0 ? <p className="t-sm muted">보류된 정산서가 없습니다.</p> : null}
        {detail?.holds.map((s) => (
          <div key={s.statementId} className="card-flat pad col" style={{ gap: 2 }}>
            <span className="t-sm fw-b">{holdLabel(s.holdReason)}</span>
            <span className="t-xs">{promoterText(s.promoterName)} · <StatementTarget statement={s} /></span>
            <span className="t-xs muted num">{won(s.payoutAmount)}</span>
            {s.holdReason === 'BALANCE' ? <span className="t-xs">잔액이 생긴 뒤 증빙(잔액 확인)으로 다시 확정합니다.</span> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
