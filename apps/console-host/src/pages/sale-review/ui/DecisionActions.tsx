// SCR-048 판매 승인·반려: 단추, 확인 창, 반려 사유(BAT-617). 창을 닫아도 쓰던 반려 사유는 남는다.
import type { FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { SaleReviewDetail } from '../model/sale-review';
import { REVIEW_CHECKS, type ApprovalDraft } from '../model/use-approval-draft';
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
  const { busy } = desk;
  const { approvalIssues, checked } = draft;
  const { confirm, openConfirm, closeConfirm, reason, setReason, problem, run } = useReviewDecision({ detail, draft, staleIssue, desk });
  const unchecked = REVIEW_CHECKS.filter((c) => !checked.has(c.key));
  return (
    <>
      <div className="col" style={{ gap: 10 }}>
        <p className="t-sm fw-b">
          {REVIEW_CHECKS.length - unchecked.length}/{REVIEW_CHECKS.length} 확인
        </p>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-primary" type="button" disabled={busy || approvalIssues.length > 0} onClick={() => openConfirm('approve')} aria-describedby="sr-approve-why">
            <i className="ic ic-check" aria-hidden="true" /> 판매 승인
          </button>
          <button className="btn btn-outline" type="button" disabled={busy || staleIssue !== null} onClick={() => openConfirm('reject')}>
            반려
          </button>
        </div>
        <p className="hint" id="sr-approve-why">{approvalIssues[0] ?? '판매 조건은 파트너가 정합니다. 확인과 반려만 할 수 있습니다.'}</p>
      </div>

      {confirm === 'approve' ? (
        <Overlay onClose={busy ? () => undefined : closeConfirm}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="sr-approve-t" aria-describedby="sr-approve-d" style={{ maxWidth: 480 }}>
            <h2 className="dialog-title" id="sr-approve-t">판매를 승인합니다</h2>
            <p className="t-sm" id="sr-approve-d">취소되지 않은 회차를 모두 공개하고, 오픈 시각에 판매를 엽니다. 승인 뒤에 파트너가 판매 조건을 바꾸면 다시 승인을 받습니다.</p>
            <dl className="kv card-flat pad">
              <dt>공연</dt><dd>{detail.title}</dd>
              <dt>회차</dt><dd>{detail.events.length}개</dd>
              <dt>공연장</dt><dd>{draft.selectedPlaceName ?? detail.placeName ?? '등록된 값 유지'}</dd>
              <dt>아티스트</dt><dd>{detail.artists.map((a) => a.name).join(', ') || '—'}</dd>
            </dl>
            {unchecked.length > 0 ? (
              <div className="banner banner-warning" role="note">
                <div className="banner-body">
                  <span className="banner-title">아직 확인했다고 표시하지 않은 항목이 {unchecked.length}가지 있습니다</span>
                  {unchecked.map((c) => c.label).join(', ')}
                </div>
              </div>
            ) : null}
            {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={closeConfirm} disabled={busy}>돌아가기</button>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void run('approve')}>{busy ? '승인하는 중…' : '판매 승인'}</button>
            </div>
          </div>
        </Overlay>
      ) : null}

      {confirm === 'reject' ? (
        <Overlay onClose={busy ? () => undefined : closeConfirm}>
          <form
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sr-reject-t"
            aria-describedby="sr-reject-d"
            style={{ maxWidth: 480 }}
            noValidate
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void run('reject');
            }}
          >
            <h2 className="dialog-title" id="sr-reject-t">판매 승인을 반려합니다</h2>
            <p className="t-sm" id="sr-reject-d">사유는 파트너 화면과 감사 기록에 남습니다. 무엇을 고쳐야 하는지 1,000자까지 적어 주세요.</p>
            <div className="field">
              <label className="label" htmlFor="sr-reject-reason">반려 사유 <span className="opt">(필수)</span></label>
              <textarea className={`textarea${problem ? ' is-error' : ''}`} id="sr-reject-reason" maxLength={1000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
              {problem ? <span className="error-msg" role="alert">{problem}</span> : null}
            </div>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={closeConfirm} disabled={busy}>닫기</button>
              <button className="btn btn-danger" type="submit" disabled={busy}>{busy ? '반려하는 중…' : '반려'}</button>
            </div>
          </form>
        </Overlay>
      ) : null}
    </>
  );
}
