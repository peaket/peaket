// SCR-073 내부 검토 대화상자(openapi createOpsNotificationTemplateReview). 승인은 C1~C10 전부, 반려는 사유가 필수다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { CHECK_IDS, CHECK_LABEL, CHECK_QUESTION, NOTE_MAX, reviewIssue } from '../model/notification-templates';

export function ReviewDialog({
  title,
  busy,
  problem,
  onConfirm,
  onClose,
}: {
  title: string;
  busy: boolean;
  problem: string | null;
  onConfirm: (input: { decision: 'APPROVED' | 'REJECTED'; checks: string[]; note: string }) => void;
  onClose: () => void;
}) {
  const [checks, setChecks] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const approveIssue = reviewIssue({ decision: 'APPROVED', checks, note });
  const rejectIssue = reviewIssue({ decision: 'REJECTED', checks, note });
  const toggle = (id: string) => setChecks((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <section className="dialog desk-dialog" role="dialog" aria-modal="true" aria-labelledby="nt-review-h" style={{ maxWidth: 560 }}>
        <h2 className="dialog-title" id="nt-review-h">
          내부 검토 · {title}
        </h2>
        <p className="t-sm">확인한 항목만 승인할 수 있습니다. 반려하면 버전은 초안으로 돌아가고 사유가 기록에 남습니다.</p>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label">검토 항목</legend>
          <div style={{ display: 'grid', gap: 6 }}>
            {CHECK_IDS.map((id) => (
              <label key={id} className="row" style={{ gap: 8, alignItems: 'center' }}>
                <input className="cb" type="checkbox" checked={checks.includes(id)} onChange={() => toggle(id)} disabled={busy} />
                <span className="t-sm">
                  <strong>{CHECK_LABEL[id]}</strong> {CHECK_QUESTION[id]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field" htmlFor="nt-review-note">
          <span className="label">메모({NOTE_MAX}자까지)</span>
          <textarea className="textarea" id="nt-review-note" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={busy} />
          <span className="hint">반려하면 사유를 꼭 적습니다. 승인할 때는 시험 발송(C9)의 내부 수신자·시각·결과를 적어 두세요. 전화번호는 적지 않습니다.</span>
        </label>
        {approveIssue ? (
          <p className="hint" role="status">
            {approveIssue}
          </p>
        ) : null}
        {problem ? (
          <p className="error-msg" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-danger" type="button" disabled={busy || rejectIssue !== null} onClick={() => rejectIssue === null && onConfirm({ decision: 'REJECTED', checks, note: note.trim() })}>
            반려
          </button>
          <button className="btn btn-primary" type="button" disabled={busy || approveIssue !== null} onClick={() => approveIssue === null && onConfirm({ decision: 'APPROVED', checks, note: note.trim() })}>
            승인
          </button>
        </div>
      </section>
    </Overlay>
  );
}
