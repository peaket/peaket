// 감사 원장 내보내기 대화상자(SCR-031 ④, ADR-0679). 총괄 책임자가 사유를 적어 내보낸다. 받은 원문은 화면에 그리지 않는다.
import { useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';

export interface LedgerExportDialogProps {
  /** 내보낼 기간과 조건을 사람이 읽는 글로 */
  scope: string;
  busy: boolean;
  error: string | null;
  onConfirm(reason: string): void;
  onClose(): void;
}

export function LedgerExportDialog({ scope, busy, error, onConfirm, onClose }: LedgerExportDialogProps) {
  const [reason, setReason] = useState('');
  const isBlocked = busy || reason.trim() === '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isBlocked) onConfirm(reason.trim());
  };
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="ledger-export-t" aria-describedby="ledger-export-d" style={{ maxWidth: 520 }} onSubmit={submit}>
        <h2 className="dialog-title" id="ledger-export-t">
          감사 원장 내보내기
        </h2>
        <p className="t-sm" id="ledger-export-d">
          감독 기관에 내는 원본입니다. 화면에서 가린 사유까지 원문 그대로 들어 있으니 필요한 만큼만 내보내세요. 누가 왜 내보냈는지는 기록에 남습니다.
        </p>
        <dl className="cmd-kv">
          <dt>내보낼 기록</dt>
          <dd>{scope}</dd>
        </dl>
        <div className="field">
          <label className="label" htmlFor="ledger-export-reason">
            내보내는 사유와 받는 곳 <span className="opt">(필수, 2,000자)</span>
          </label>
          <textarea className="textarea" id="ledger-export-reason" rows={3} maxLength={2000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} autoFocus />
        </div>
        {error ? (
          <p className="error-msg" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={isBlocked}>
            {busy ? '내보내는 중…' : '원장 내보내기'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
