// SCR-049 지급 묶음 반려 창. 사유가 있어야 보내고, 실패하면 사유를 남긴 채 까닭을 보인다.
import { Overlay } from '@/shared/ui/Overlay';
import type { BatchDecision } from '../model/use-batch-decision';

export function BatchRejectDialog({ decision, busy }: { decision: BatchDecision; busy: boolean }) {
  const { closeReject, rejectReason, setRejectReason, rejectProblem, rejectBatch } = decision;
  return (
    <Overlay onClose={busy ? undefined : closeReject}>
      <form
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reject-title"
        style={{ maxWidth: 480 }}
        onSubmit={(e) => {
          e.preventDefault();
          void rejectBatch();
        }}
      >
        <h2 className="dialog-title" id="reject-title">지급 묶음을 반려합니다</h2>
        <p className="t-sm">반려 사유는 감사 기록에 남습니다. 정산서는 다시 확정되어 다음 묶음에 들어갑니다.</p>
        <div className="field">
          <label className="label" htmlFor="reject-reason">반려 사유 <span className="opt">(필수)</span></label>
          <textarea id="reject-reason" className="textarea" maxLength={2000} value={rejectReason} disabled={busy} onChange={(e) => setRejectReason(e.target.value)} />
        </div>
        {rejectProblem ? <p className="error-msg" role="alert">{rejectProblem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={closeReject} disabled={busy}>닫기</button>
          <button className="btn btn-danger" type="submit" disabled={busy || rejectReason.trim() === ''}>반려</button>
        </div>
      </form>
    </Overlay>
  );
}
