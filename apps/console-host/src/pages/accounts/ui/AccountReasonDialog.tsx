// SCR-064 사유를 받는 확인 창(재초대·계정 삭제). 재인증은 보낸 뒤 이 창 위에 뜬다. 보내지 못하면 적은 사유와 함께 남는다.
import { useState, type ReactNode } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { accountName, badgeOf, reasonIssue, roleLabel, type AccountRow } from '../model/accounts';

export interface AccountReasonDialogProps {
  account: AccountRow;
  title: string;
  /** 무슨 일이 일어나는지 */
  children: ReactNode;
  reasonLabel: string;
  reasonHint: string;
  submitText: string;
  closeText: string;
  /** 되돌릴 수 없는 일 */
  isDanger?: boolean;
  isBusy: boolean;
  error: string | null;
  onSubmit(reason: string): void;
  onClose(): void;
}

export function AccountReasonDialog({ account, title, children, reasonLabel, reasonHint, submitText, closeText, isDanger = false, isBusy, error, onSubmit, onClose }: AccountReasonDialogProps) {
  const [reason, setReason] = useState('');
  const canSend = !isBusy && reasonIssue(reason) === null;
  return (
    <Overlay onClose={isBusy ? () => undefined : onClose}>
      <form
        className="dialog col"
        role={isDanger ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="acc-reason-h"
        aria-describedby="acc-reason-d"
        aria-busy={isBusy || undefined}
        style={{ gap: 12, maxWidth: 520 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) onSubmit(reason);
        }}
      >
        <h2 className="dialog-title" id="acc-reason-h">
          {title}
        </h2>
        <p className="t-sm muted">
          {accountName(account)} · {account.emailMasked || '이메일 없음'} · {roleLabel(account.role)} · 지금 {badgeOf(account).label}
        </p>
        <div className="t-sm" id="acc-reason-d">
          {children}
        </div>
        <label className="field">
          <span className="label">{reasonLabel} (필수)</span>
          <textarea className="textarea" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required />
          <span className="hint">{reasonHint}</span>
        </label>
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <p className="t-xs muted">[{submitText}]를 누르면 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={isBusy}>
            {closeText}
          </button>
          <button className={`btn ${isDanger ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={!canSend}>
            {isBusy ? '처리 중…' : submitText}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
