// SCR-049 ⑤ 미수금 칸: 필터와 표. 동작을 누르면 부르는 쪽이 확인 대화상자를 연다.
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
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
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <label className="t-xs muted" htmlFor="receivable-filter">미수금 필터</label>
          <select
            id="receivable-filter"
            className="input input-sm"
            value={onlyPendingReceivables ? 'PENDING' : 'ALL'}
            onChange={(e) => setOnlyPendingReceivables(e.target.value === 'PENDING')}
          >
            <option value="ALL">전체</option>
            <option value="PENDING">처리할 미수금(OPEN·BILLED)</option>
          </select>
          <span className="t-xs muted">상계 → 보증 → 청구 → 손실</span>
        </div>
      </div>
      <div className="widget-body col" style={{ gap: 8 }}>
        {receivablesRead.isPending ? <p className="t-sm muted" role="status">미수금을 불러오는 중…</p> : null}
        {rows.length === 0 && receivablesRead.isSuccess ? <p className="t-sm muted">{onlyPendingReceivables ? '처리할 미수금이 없습니다.' : '미수금이 없습니다.'}</p> : null}
        {rows.length === 0 && receivablesRead.isError ? <p className="t-sm muted">미수금을 받지 못했습니다.</p> : null}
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
      </div>
    </section>
  );
}
