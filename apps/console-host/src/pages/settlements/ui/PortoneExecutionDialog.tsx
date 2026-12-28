// SCR-049 포트원 일괄 지급 실행 기록의 확인 창. 적은 ID와 묶음을 한 번 더 보인다.
import { Overlay } from '@/shared/ui/Overlay';
import { formatDateKst, won, type BatchRow } from '../model/settlement-payout';
import type { PortoneExecution } from '../model/use-portone-execution';

export interface PortoneExecutionDialogProps {
  portone: PortoneExecution;
  selectedBatch: BatchRow | null;
  busy: boolean;
}

export function PortoneExecutionDialog({ portone, selectedBatch, busy }: PortoneExecutionDialogProps) {
  const { closePortone, bulkPayoutId, problem, recordPortone } = portone;
  return (
    <Overlay onClose={busy ? undefined : closePortone}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="portone-title"
        style={{ maxWidth: 480 }}
        onSubmit={(e) => {
          e.preventDefault();
          void recordPortone();
        }}
      >
        <h2 className="dialog-title" id="portone-title">포트원 일괄 지급 실행을 기록합니다</h2>
        <p className="t-sm">포트원 콘솔에서 실행한 일괄 지급이 이 묶음의 것인지 확인해 주세요. 기록하면 30분마다 지급 내역과 대조합니다.</p>
        <dl className="kv">
          <dt>일괄 지급 ID</dt><dd>{bulkPayoutId.trim()}</dd>
          <dt>묶음</dt><dd>{selectedBatch ? `포트원 · ${formatDateKst(selectedBatch.payoutDate)} 지급 · 정산서 ${selectedBatch.statementCount}건 · ${won(selectedBatch.totalAmount)}` : '—'}</dd>
        </dl>
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={closePortone} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>기록하기</button>
        </div>
      </form>
    </Overlay>
  );
}
