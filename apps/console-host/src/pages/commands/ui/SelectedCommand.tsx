// SCR-030 고른 명령의 카드와 반려 칸. 되돌리기·사후 검토 대화상자는 CommandDialogs가 화면 끝에 그린다.
import type { CardState } from '../model/card-state';
import type { CommandDetail } from '../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../model/command-form';
import type { CommandDecisions } from '../model/use-command-decisions';
import { CommandCard } from './connected/CommandCard';

export interface SelectedCommandProps {
  detail: CommandDetail;
  card: CardState;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  busy: boolean;
  decisions: CommandDecisions;
  onPostReview(): void;
}

export function SelectedCommand({ detail, card, role, layout, busy, decisions, onPostReview }: SelectedCommandProps) {
  const { isRejectOpen, rejectReason } = decisions;
  return (
    <div className="col" style={{ gap: 12, marginTop: 12 }}>
      <CommandCard
        detail={detail}
        state={card}
        role={role}
        layout={layout}
        busy={busy}
        onApprove={decisions.approve}
        onReject={decisions.openReject}
        onRetry={decisions.retry}
        onRevert={decisions.openRevert}
        {...(detail.commandId ? { onPostReview } : {})}
      />
      {isRejectOpen ? (
        <div className="widget" style={{ padding: 12 }}>
          <label className="t-sm" htmlFor="reject-reason">반려 사유</label>
          <textarea id="reject-reason" className="input" rows={3} maxLength={2000} value={rejectReason} onChange={(e) => decisions.setRejectReason(e.currentTarget.value)} />
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn btn-primary" type="button" disabled={busy || rejectReason.trim() === ''} onClick={decisions.reject}>반려 확정</button>
            <button className="btn btn-ghost" type="button" onClick={decisions.closeReject}>취소</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
