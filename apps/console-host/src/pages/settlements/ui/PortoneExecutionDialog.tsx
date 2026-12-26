// SCR-049 포트원 일괄 지급 실행 기록의 확인 창. 적은 ID와 묶음을 한 번 더 보인다.
import { Overlay } from '@/shared/ui/Overlay';
import { won, type BatchRow } from '../model/settlement-payout';
import type { PortoneExecution } from '../model/use-portone-execution';

export interface PortoneExecutionDialogProps {
  portone: PortoneExecution;
  selectedBatch: BatchRow | null;
  busy: boolean;
}

export function PortoneExecutionDialog({ portone, selectedBatch, busy }: PortoneExecutionDialogProps) {
  const { closePortone, bulkPayoutId, recordPortone } = portone;
  return (
    <Overlay onClose={closePortone}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="portone-title" style={{ maxWidth: 480 }}>
        <h2 className="dialog-title" id="portone-title">포트원 일괄 지급 실행을 기록합니다</h2>
        <p className="t-sm">콘솔에서 일괄 지급을 실행한 뒤 일괄 지급 ID를 적어 주세요. 기록하면 30분마다 지급 내역과 대조합니다.</p>
        <dl className="kv"><dt>일괄 지급 ID</dt><dd>{bulkPayoutId}</dd><dt>묶음</dt><dd>{selectedBatch ? `${selectedBatch.batchId} · ${won(selectedBatch.totalAmount)}` : '—'}</dd></dl>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={closePortone}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void recordPortone()}>기록하기</button>
        </div>
      </div>
    </Overlay>
  );
}
