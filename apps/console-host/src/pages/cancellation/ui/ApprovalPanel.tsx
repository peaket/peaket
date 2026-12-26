// SCR-047 ④ 2인 확정. 확정 직전에 admin 재인증을 받고, 받은 토큰은 그 요청의 헤더로 한 번만 쓴다.
import { useState } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';

export interface ApprovalPanelProps {
  detail: DetailView;
  /** 확정 대기인가(다시 읽지 못했으면 아니다) */
  isPendingApproval: boolean;
  canApprove: boolean;
  desk: CancellationDesk;
}

export function ApprovalPanel({ detail, isPendingApproval, canApprove, desk }: ApprovalPanelProps) {
  const { setNotice, busy, setBusy, refreshAfter, tellWriteProblem } = desk;
  const [reauthOpen, setReauthOpen] = useState(false);

  const approve = async (token: string) => {
    setReauthOpen(false);
    setBusy('approve');
    setNotice(null);
    try {
      const [{ createOpsEventCancellationApproval }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      await createOpsEventCancellationApproval(detail.requestId, { headers: { 'X-Reauth-Token': token } });
      await refreshAfter('확정했습니다. 일괄 환불 작업을 시작했습니다.');
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <section className="widget" aria-labelledby="h-approve">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-approve">
            ④ 2인 확정
          </h2>
          <span className={`badge ${isPendingApproval ? 'badge-warning' : 'badge'}`}>{isPendingApproval ? '확정 대기' : '확정 불가'}</span>
        </div>
        <div className="widget-body" style={{ gap: 10 }}>
          <p className="t-sm">
            판정한 분은 두 번째 승인을 할 수 없습니다. {detail.judgedBy ? `판정자: ${detail.judgedBy}` : '아직 판정자가 없습니다.'}
          </p>
          <p className="t-sm muted">확정하면 실행된 환불은 되돌릴 수 없습니다. 확정 직전에 admin 재인증(비밀번호·인증 앱 코드·패스키)을 받습니다.</p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setReauthOpen(true)}
              disabled={!canApprove || busy !== null}
              title={!canApprove ? '확정 대기(PENDING_APPROVAL)에서만 확정할 수 있습니다' : undefined}
            >
              {busy === 'approve' ? '확정 중…' : 'admin 재인증하고 확정'}
            </button>
          </div>
          {!canApprove ? <p className="hint">확정은 PENDING_APPROVAL에서만 하고, viewer·CS는 할 수 없습니다.</p> : null}
        </div>
      </section>

      <ReauthDialog open={reauthOpen} onClose={() => setReauthOpen(false)} onDone={(token) => void approve(token)} />
    </>
  );
}
