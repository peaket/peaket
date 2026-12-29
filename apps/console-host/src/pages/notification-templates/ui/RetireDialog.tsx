// SCR-073 중지·폐기 대화상자(openapi createOpsNotificationTemplateRetirement). 사유가 필수이고, 긴급이면 한 번 더 확인한다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { REASON_MAX, retireIssue } from '../model/notification-templates';

export function RetireDialog({
  title,
  busy,
  problem,
  onConfirm,
  onClose,
}: {
  title: string;
  busy: boolean;
  problem: string | null;
  onConfirm: (input: { reason: string; emergency: boolean }) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const issue = retireIssue({ reason });
  const ready = issue === null && !busy && (!emergency || confirmed);
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nt-retire-h"
        style={{ maxWidth: 520 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onConfirm({ reason: reason.trim(), emergency });
        }}
      >
        <h2 className="dialog-title" id="nt-retire-h">
          중지·폐기 · {title}
        </h2>
        <p className="t-sm">사용 중인 버전을 내립니다. 긴급 중지는 알림톡을 바로 멈추고 문자 대체·이메일·웹 푸시로 보냅니다. 되돌리려면 다시 사용을 시작해야 합니다.</p>
        <label className="field" htmlFor="nt-retire-reason">
          <span className="label">사유(필수, {REASON_MAX}자까지)</span>
          <textarea className="textarea" id="nt-retire-reason" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.currentTarget.value)} autoFocus disabled={busy} />
        </label>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input className="cb" type="checkbox" checked={emergency} onChange={(e) => { setEmergency(e.currentTarget.checked); setConfirmed(false); }} disabled={busy} />
          <span className="t-sm">긴급 중지(지금 알림톡을 멈추고 문자·이메일·웹 푸시로 보냅니다)</span>
        </label>
        {emergency ? (
          <label className="row" style={{ gap: 8, alignItems: 'center' }}>
            <input className="cb" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} disabled={busy} />
            <span className="t-sm">법정 고지·금액·일시가 틀렸음을 확인했고 지금 멈추는 데 동의합니다</span>
          </label>
        ) : null}
        {issue ? (
          <p className="hint" role="status">
            {issue}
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
          <button className="btn btn-danger" type="submit" disabled={!ready}>
            {emergency ? '긴급 중지' : '폐기'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
