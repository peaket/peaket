// SCR-045 문의 답변 칸(d5 §7.6 '{ 답변 } [[ 답변 보내기 ]] [ 진행 경과 남기기 ]'). props만으로 그리고 호출은 연결 화면이 한다.
// 보낸 글은 팬에게 바로 알려지고 고칠 수 없으므로 그 사실을 단추 옆에 늘 적어 둔다.
import { replyLength, REPLY_MAX, type InquiryReplyKind, type ReplyAvailability } from '../model/inquiry-reply';

export function InquiryReplyForm({
  availability,
  body,
  busy,
  error,
  onBody,
  onSend,
}: {
  availability: ReplyAvailability;
  body: string;
  busy: boolean;
  error: string | null;
  onBody: (v: string) => void;
  onSend: (kind: InquiryReplyKind) => void;
}) {
  if (availability.state === 'none') return null;
  if (availability.state === 'blocked') return <p className="t-xs muted">{availability.reason}</p>;
  return (
    <section aria-labelledby="h-inquiry-reply" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-inquiry-reply">
        답변
      </h3>
      <label className="field">
        <span className="field-label">팬에게 보낼 글</span>
        <textarea className="textarea" rows={5} value={body} disabled={busy} onChange={(e) => onBody(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'inquiry-reply-e inquiry-reply-h' : 'inquiry-reply-h'} />
      </label>
      {error ? (
        <p className="error-msg" id="inquiry-reply-e" role="alert">
          {error}
        </p>
      ) : null}
      <p className="t-xs muted" id="inquiry-reply-h">
        {replyLength(body).toLocaleString('ko-KR')} / {REPLY_MAX.toLocaleString('ko-KR')}자 · 보내면 팬에게 바로 알리고 고칠 수 없습니다. 팬에게는 '피켓 고객센터'로 보입니다.
      </p>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => onSend('ANSWER')}>
          {busy ? '보내는 중…' : '답변 보내기'}
        </button>
        <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => onSend('PROGRESS')}>
          진행 경과 남기기
        </button>
      </div>
      <p className="t-xs muted">답변을 보낸 뒤 문의를 끝내려면 위의 [해결로 닫기]를 누릅니다.</p>
    </section>
  );
}
