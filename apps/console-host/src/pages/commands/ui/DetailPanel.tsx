// SCR-030 오른쪽 상세 판: 고른 명령의 상세와 승인·반려·되돌리기. 되돌리기·사후 검토 대화상자는 CommandDialogs가 화면 끝에 그린다.
import type { CardState } from '../model/card-state';
import type { CommandDetail } from '../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../model/command-form';
import type { CommandDecisions } from '../model/use-command-decisions';
import { CommandCard } from './connected/CommandCard';

function RejectForm({ decisions, busy }: { decisions: CommandDecisions; busy: boolean }) {
  const { rejectReason } = decisions;
  return (
    <form
      className="col"
      style={{ gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (rejectReason.trim() !== '') decisions.reject();
      }}
    >
      <label className="field" htmlFor="reject-reason">
        <span className="label">반려 사유(필수)</span>
        <textarea id="reject-reason" className="textarea" rows={3} maxLength={2000} value={rejectReason} onChange={(e) => decisions.setRejectReason(e.currentTarget.value)} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || rejectReason.trim() === ''}>
          반려 확정
        </button>
        <button className="btn btn-ghost" type="button" onClick={decisions.closeReject}>
          취소
        </button>
      </div>
    </form>
  );
}

export interface DetailPanelProps {
  detail: CommandDetail | null;
  card: CardState | null;
  /** 마지막 읽기가 실패했다 */
  isUnreadable: boolean;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  myAccountId: string | null;
  busy: boolean;
  decisions: CommandDecisions;
  onExtend(): void;
  onPostReview(): void;
  onReload(): void;
  onBack(): void;
}

export function DetailPanel({ detail, card, isUnreadable, role, layout, myAccountId, busy, decisions, onExtend, onPostReview, onReload, onBack }: DetailPanelProps) {
  return (
    <section className="widget" aria-labelledby="h-detail">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-detail">
          명령 상세
        </h2>
        <button className="actions btn btn-ghost btn-sm" type="button" onClick={onBack}>
          <i className="ic ic-arrow-left" aria-hidden="true" />
          목록으로
        </button>
      </div>
      <div className="widget-body cmd-panel">
        {isUnreadable ? (
          <div className="banner banner-danger" role="alert">
            <div className="banner-body">{detail ? '명령 상태를 다시 읽지 못했습니다. 아래는 앞서 받은 상태입니다.' : '명령 상세를 불러오지 못했습니다.'}</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
              다시 시도
            </button>
          </div>
        ) : null}
        {!detail && !isUnreadable ? (
          <p className="t-sm muted" role="status">
            불러오는 중…
          </p>
        ) : null}
        {detail && card ? (
          <CommandCard
            detail={detail}
            state={card}
            role={role}
            layout={layout}
            myAccountId={myAccountId}
            busy={busy}
            onApprove={decisions.approve}
            onReject={decisions.openReject}
            onRetry={decisions.retry}
            onRevert={decisions.openRevert}
            onExtend={onExtend}
            onPostReview={onPostReview}
          >
            {decisions.isRejectOpen ? <RejectForm decisions={decisions} busy={busy} /> : null}
          </CommandCard>
        ) : null}
      </div>
    </section>
  );
}
