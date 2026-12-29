// SCR-048 판매 중지된 공연의 회차 취소 요청(commander, d5 §7.9 ④, ADR-0123 결정 6). 회차를 골라 요청하면 회차 취소 판정(SCR-047)으로 넘어간다.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { Overlay } from '@/shared/ui/Overlay';
import { eventCancellationProblem, type EventCancellationProblem } from '../model/event-cancellation';
import { eventTimesText } from '../model/labels';
import { suspensionTargets, type SaleReviewDetail } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export function CancelEventDialog({ detail, desk, onClose }: { detail: SaleReviewDetail; desk: ReviewDesk; onClose(): void }) {
  const { busy, setBusy } = desk;
  const navigate = useNavigate();
  const sendOnce = useSendOnce();
  const targets = suspensionTargets(detail);
  const [eventId, setEventId] = useState(targets.length === 1 ? targets[0]!.eventId : '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<EventCancellationProblem | null>(null);
  const [isReauthOpen, setReauthOpen] = useState(false);

  const askReauth = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const issue = (eventId === '' && '취소할 회차를 골라 주세요') || (reason.trim() === '' && '사유를 적어 주세요') || null;
    setProblem(issue ? { text: issue, requestId: null } : null);
    if (!issue) setReauthOpen(true);
  };

  const send = async (token: string) => {
    setReauthOpen(false);
    setBusy(true);
    setProblem(null);
    const body = { eventId, reason: reason.trim() };
    try {
      const { createOpsEventCancellation } = await ops();
      const { data } = await sendOnce(body, (key) => createOpsEventCancellation(body, { headers: { 'Idempotency-Key': key, 'X-Reauth-Token': token } }));
      onClose();
      navigate(`/cancellations/${data.requestId}`);
    } catch (e) {
      // 같은 내용으로 다시 보내면 처음 요청의 답을 받으므로, 답을 듣지 못했을 때도 창과 글을 남긴다
      setProblem(isOutcomeUnknown(e) ? { text: OUTCOME_UNKNOWN_TEXT, requestId: null } : eventCancellationProblem(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Overlay onClose={busy ? () => undefined : onClose}>
        <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-cancel-t" aria-describedby="sr-cancel-d" style={{ maxWidth: 520 }} onSubmit={askReauth} noValidate>
          <h2 className="dialog-title" id="sr-cancel-t">회차 취소를 요청합니다</h2>
          <p className="t-sm" id="sr-cancel-d">
            요청하면 회차 취소 판정으로 넘어갑니다. 귀책을 판정하고 다른 분이 확정하기 전에는 환불하지 않습니다. 판매 중지는 그대로 이어집니다.
          </p>
          <fieldset className="col" style={{ gap: 8, border: 0, margin: 0, padding: 0 }} disabled={busy}>
            <legend className="label" style={{ marginBottom: 8 }}>취소할 회차 (필수)</legend>
            {targets.length === 0 ? <p className="t-sm muted">취소하지 않은 회차가 없습니다.</p> : null}
            {targets.map((e) => (
              <label className="check-row" key={e.eventId} htmlFor={`sr-cancel-${e.eventId}`}>
                <input className="rd" type="radio" id={`sr-cancel-${e.eventId}`} name="sr-cancel-event" checked={eventId === e.eventId} onChange={() => setEventId(e.eventId)} />
                {eventTimesText(e)}
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label className="label" htmlFor="sr-cancel-reason">사유 <span className="opt">(필수)</span></label>
            <textarea className="textarea" id="sr-cancel-reason" maxLength={1000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </div>
          {problem ? (
            <p className="error-msg" role="alert">
              {problem.text}
              {problem.requestId ? <Link to={`/cancellations/${problem.requestId}`}>진행 중인 요청 열기</Link> : null}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
            <button className="btn btn-danger" type="submit" disabled={busy || targets.length === 0}>{busy ? '보내는 중…' : '회차 취소를 요청합니다'}</button>
          </div>
        </form>
      </Overlay>
      <ReauthDialog
        open={isReauthOpen}
        title="회차 취소 요청 전에 다시 인증합니다"
        description="비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={(token) => void send(token)}
        onClose={() => setReauthOpen(false)}
      />
    </>
  );
}
