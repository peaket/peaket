// SCR-049 ⑥ 결제사 지급 가능 잔액. 그 지급일의 묶음마다 묶을 때 본 값이다(d5 §7.10, ADR-0062·0108).
import { StaffName } from '@/features/staff-name';
import { formatKst, storeLabel, won, type BatchRow } from '../model/settlement-payout';

export function PgBalancePanel({ batches }: { batches: readonly BatchRow[] }) {
  if (batches.length === 0) return null;
  return (
    <section className="payout-balances" aria-label="결제사 지급 가능 잔액">
      {batches.map((b) => (
        <BalanceTile key={b.batchId} batch={b} />
      ))}
    </section>
  );
}

function BalanceTile({ batch }: { batch: BatchRow }) {
  const { pgBalance } = batch;
  const difference = pgBalance && pgBalance.ledgerAmount !== null ? pgBalance.amount - pgBalance.ledgerAmount : 0;
  return (
    <div className="stat">
      <span className="stat-label">{storeLabel(batch)} 지급 가능 잔액</span>
      <strong className="stat-value num" style={{ fontSize: 22, lineHeight: '28px' }}>{pgBalance ? won(pgBalance.amount) : '—'}</strong>
      {pgBalance ? (
        <span className="stat-meta">
          {pgBalance.isTyped ? '운영자 입력 · 포트원 콘솔 기준' : '결제사 조회'}
          {pgBalance.observedBy ? <> · <StaffName accountId={pgBalance.observedBy} /></> : null} · {formatKst(pgBalance.observedAt)}
        </span>
      ) : (
        <span className="stat-meta">{batch.pg === 'TOSS' ? '이 묶음에는 확인한 잔액이 남아 있지 않습니다. 지급을 요청하기 직전에 서버가 다시 확인합니다.' : '확인을 요청할 때 운영자가 포트원 콘솔에서 보고 적습니다.'}</span>
      )}
      {pgBalance && pgBalance.pendingAmount !== null ? <span className="stat-meta">정산 대기 {won(pgBalance.pendingAmount)}(정산 주기가 지나면 줄 수 있습니다)</span> : null}
      {pgBalance && pgBalance.ledgerAmount !== null ? (
        <span className="stat-meta">
          이체 원장 계산값 {won(pgBalance.ledgerAmount)}
          {difference !== 0 ? <strong> · 차이 {won(Math.abs(difference))} · 작은 값으로 판정합니다</strong> : ' · 입력값과 같습니다'}
        </span>
      ) : null}
    </div>
  );
}
