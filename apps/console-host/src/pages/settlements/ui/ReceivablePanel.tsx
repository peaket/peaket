// SCR-049 ⑤ 미수금 칸: 필터와 표. 동작을 누르면 부르는 쪽이 확인 대화상자를 연다.
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { countText } from '@/shared/lib/count';
import { useLayout } from '@/shared/lib/layout';
import type { ReceivableActionView, ReceivableRow } from '../model/settlement-payout';
import type { ReceivablesRead } from '../model/use-receivables-read';
import { ReceivableTable } from './ReceivableTable';

export interface ReceivablePanelProps {
  receivables: ReceivablesRead;
  role: ConsoleRole | null;
  onAction(row: ReceivableRow, action: ReceivableActionView): void;
}

export function ReceivablePanel({ receivables, role, onAction }: ReceivablePanelProps) {
  const layout = useLayout();
  const { receivablesRead, rows, onlyPendingReceivables, setOnlyPendingReceivables, loadMoreReceivables } = receivables;
  return (
    <section className="widget" aria-labelledby="h-receivables">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-receivables">미수금</h2>
        <span className="badge">{countText(receivablesRead.data !== undefined, rows.length)}</span>
        <div className="actions">
          <select
            id="receivable-filter"
            className="input input-sm"
            aria-label="미수금 필터"
            style={{ width: 'auto' }}
            value={onlyPendingReceivables ? 'PENDING' : 'ALL'}
            onChange={(e) => setOnlyPendingReceivables(e.target.value === 'PENDING')}
          >
            <option value="ALL">전체</option>
            <option value="PENDING">처리할 미수금</option>
          </select>
        </div>
      </div>
      <div className="widget-body col" style={{ gap: 8 }}>
        <p className="t-xs muted">파트너에게 돌려받을 돈입니다. 다음 정산에서 먼저 빼고(상계), 남으면 보증 → 청구 → 손실 차례로 처리합니다.</p>
        {receivablesRead.isPending ? <p className="t-sm muted" role="status">미수금을 불러오는 중…</p> : null}
        {rows.length === 0 && receivablesRead.isSuccess ? <p className="t-sm muted">{onlyPendingReceivables ? '처리할 미수금이 없습니다.' : '미수금이 없습니다.'}</p> : null}
        {rows.length === 0 && receivablesRead.isError ? (
          <div className="row wrap" role="alert" style={{ gap: 8 }}>
            <p className="t-sm">미수금을 받지 못했습니다.</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void receivablesRead.refetch()}>다시 시도</button>
          </div>
        ) : null}
        {rows.length > 0 ? (
          <ReceivableTable
            rows={rows}
            role={role}
            layout={layout}
            now={new Date()}
            onAction={onAction}
            nextCursor={receivablesRead.data?.nextCursor}
            moreBusy={receivablesRead.isFetchingNextPage}
            onMore={() => void loadMoreReceivables()}
          />
        ) : null}
      </div>
    </section>
  );
}
