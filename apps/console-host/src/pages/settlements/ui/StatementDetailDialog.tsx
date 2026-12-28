// SCR-049 정산서 상세(d5 §7.10 ②): 지급액이 나온 셈과 이 정산서의 지급 건. 조정은 여기서 하지 않고 CS 처리함과 승인 업무에서 한다.
import { useQuery } from '@tanstack/react-query';
import { accountText } from '@/shared/lib/bank-name';
import { Overlay } from '@/shared/ui/Overlay';
import { payoutBatchQuery } from '../model/payout-queries';
import { amountLines, formatDateKst, holdLabel, promoterText, signedWon, statusLabel, storeLabel, won, type StatementRow } from '../model/settlement-payout';
import { StatementTarget } from './StatementTarget';

export function StatementDetailDialog({ statement: s, onClose }: { statement: StatementRow; onClose(): void }) {
  return (
    <Overlay onClose={onClose}>
      <section className="dialog desk-dialog" role="dialog" aria-modal="true" aria-labelledby="statement-title" style={{ maxWidth: 560 }}>
        <h2 className="dialog-title" id="statement-title">{promoterText(s.promoterName)} 정산서</h2>
        <dl className="kv">
          <dt>대상</dt><dd><StatementTarget statement={s} /></dd>
          <dt>결제 상점</dt><dd>{storeLabel(s)}</dd>
          <dt>지급일</dt><dd>{formatDateKst(s.payoutDate)}</dd>
          <dt>상태</dt><dd>{statusLabel(s.status)}{s.holdReason ? ` · ${holdLabel(s.holdReason)}` : ''}</dd>
          <dt>정산 계좌</dt><dd>{s.payoutBankCode ? accountText(s.payoutBankCode, s.payoutAccountLast4) : '없음'}</dd>
          {s.revision > 1 ? <><dt>판</dt><dd>{s.revision}번째(다시 계산함)</dd></> : null}
        </dl>
        <h3 className="t-sm fw-b">지급액 셈</h3>
        <dl className="kv">
          {amountLines(s).map(({ label, amount }) => (
            <AmountLine key={label} label={label} text={signedWon(amount)} />
          ))}
          <dt className="fw-b">지급액</dt><dd className="num fw-b">{won(s.payoutAmount)}</dd>
        </dl>
        {s.excludedCount > 0 ? <p className="hint">대사가 끝나지 않은 결제 {s.excludedCount}건은 이번 계산에서 뺐습니다.</p> : null}
        <h3 className="t-sm fw-b">지급 건</h3>
        {s.payoutBatchId ? <StatementPayouts batchId={s.payoutBatchId} statementId={s.statementId} /> : <p className="t-sm muted">아직 지급 묶음에 들어가지 않았습니다.</p>}
        <p className="t-xs muted">수기 조정 요청은 CS 책임자가 CS 처리함의 정산 이의 건과 승인 업무에서 합니다. commander가 승인한 조정은 위 &apos;수기 조정&apos;에 더해집니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>닫기</button>
        </div>
      </section>
    </Overlay>
  );
}

function AmountLine({ label, text }: { label: string; text: string }) {
  return <><dt>{label}</dt><dd className="num">{text}</dd></>;
}

/** 지급 건은 묶음 상세에만 있다. 이 정산서의 것만 추린다 */
function StatementPayouts({ batchId, statementId }: { batchId: string; statementId: string }) {
  const { data, isError, refetch } = useQuery({ ...payoutBatchQuery(batchId) });
  if (!data) {
    if (!isError) return <p className="t-sm muted" role="status">지급 건을 불러오는 중…</p>;
    return (
      <div className="row wrap" role="alert" style={{ gap: 8 }}>
        <p className="t-sm">지급 건을 불러오지 못했습니다.</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>다시 시도</button>
      </div>
    );
  }
  const payouts = data.payouts.filter((p) => p.statementId === statementId);
  if (payouts.length === 0) return <p className="t-sm muted">아직 지급 건이 없습니다. 묶음을 승인한 뒤 만들어집니다.</p>;
  return (
    <ul className="col" style={{ gap: 6 }}>
      {payouts.map((p) => (
        <li key={p.payoutId} className="row between" style={{ gap: 8 }}>
          <span className="hash">{p.refPayoutId}</span>
          <span className="row" style={{ gap: 6 }}>
            <span className="t-sm num">{won(p.amount)}</span>
            <span className="badge">{statusLabel(p.status)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
