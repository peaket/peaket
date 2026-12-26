// SCR-048 판매 승인·반려: 단추, 확인 창, 반려 사유(BAT-617). 창을 닫아도 쓰던 반려 사유는 남는다.
import { Overlay } from '@/shared/ui/Overlay';
import type { SaleReviewDetail } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { useReviewDecision } from '../model/use-review-decision';

export interface DecisionActionsProps {
  detail: SaleReviewDetail;
  draft: ApprovalDraft;
  /** 지금 상태를 다시 읽지 못했으면 그 까닭 */
  staleIssue: string | null;
  desk: ReviewDesk;
}

export function DecisionActions({ detail, draft, staleIssue, desk }: DecisionActionsProps) {
  const { write, busy } = desk;
  const { approvalIssues } = draft;
  const { confirm, openConfirm, closeConfirm, reason, setReason, rejectionIssue, run } = useReviewDecision({ detail, draft, staleIssue, desk });
  return (
    <>
      {write ? (
        <>
          <div className="divider" />
          <div className="col" style={{ gap: 10 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-primary" type="button" disabled={busy || approvalIssues.length > 0} onClick={() => openConfirm('approve')} aria-describedby="sr-approve-why">
                <i className="ic ic-check" aria-hidden="true" /> 판매 승인
              </button>
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => openConfirm('reject')}>
                반려
              </button>
            </div>
            <p className="hint" id="sr-approve-why">{approvalIssues[0] ?? '승인하면 비취소 회차의 판매를 열고 대기열 사본을 씁니다.'}</p>
          </div>
        </>
      ) : (
        <p className="t-sm muted">읽기 전용입니다. 승인·반려와 판매 중지·재개 요청은 operator·commander만 할 수 있습니다.</p>
      )}

      {confirm === 'approve' ? (
        <Overlay onClose={closeConfirm}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="sr-approve-t" aria-describedby="sr-approve-d" style={{ maxWidth: 480 }}>
            <h2 className="dialog-title" id="sr-approve-t">판매를 승인합니다</h2>
            <p className="t-sm" id="sr-approve-d">공연 단위로 승인하고 비취소 회차의 판매를 엽니다. 승인 뒤에는 판매 조건을 고칠 수 없습니다.</p>
            <dl className="kv card-flat pad">
              <dt>공연</dt><dd>{detail.title}</dd>
              <dt>회차</dt><dd>{detail.events.length}개</dd>
              <dt>공연장</dt><dd>{draft.selectedPlaceName ?? detail.placeName ?? '등록된 값 유지'}</dd>
              <dt>아티스트</dt><dd>{detail.artists.map((a) => a.name).join(', ') || '—'}</dd>
            </dl>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={closeConfirm}>돌아가기</button>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void run('approve')}>{busy ? '승인하는 중…' : '판매 승인'}</button>
            </div>
          </div>
        </Overlay>
      ) : null}

      {confirm === 'reject' ? (
        <Overlay onClose={closeConfirm}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="sr-reject-t" aria-describedby="sr-reject-d" style={{ maxWidth: 480 }}>
            <h2 className="dialog-title" id="sr-reject-t">판매 승인을 반려합니다</h2>
            <p className="t-sm" id="sr-reject-d">사유는 파트너 화면과 감사 기록에 남습니다. 1~1,000자로 적어 주세요.</p>
            <div className="field">
              <label className="label" htmlFor="sr-reject-reason">반려 사유 <span className="opt">(필수)</span></label>
              <textarea className={`input${rejectionIssue ? ' is-error' : ''}`} id="sr-reject-reason" maxLength={1000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
              {rejectionIssue ? <span className="error-msg" role="alert">{rejectionIssue}</span> : null}
            </div>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={closeConfirm}>닫기</button>
              <button className="btn btn-danger" type="button" disabled={busy || rejectionIssue !== null} onClick={() => void run('reject')}>{busy ? '반려하는 중…' : '반려'}</button>
            </div>
          </div>
        </Overlay>
      ) : null}
    </>
  );
}
