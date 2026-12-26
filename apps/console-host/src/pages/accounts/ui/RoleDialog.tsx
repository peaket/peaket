'use client';
// SCR-064 역할 변경 대화상자(d5 §7.12 '역할 변경 재인증'). 바꿀 역할과 사유를 받아 재인증·If-Match를 붙여 보낸다.
// commander가 되거나 commander에서 바뀌면 다른 commander의 승인(2인)으로 넘어간다(authz-matrix §6.1, POL-038 ⑨).
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { resultMessage } from '../model/account-actions';
import { accountChanged, accountDetailQuery, accountListChanged } from '../model/accounts-api';
import { accountName, roleChoicesFor, roleLabel, type AccountRow, type AccountRole } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useWriteError } from '../model/use-write-error';

export interface RoleDialogProps {
  account: AccountRow;
  /** 읽은 판(상세 응답의 ETag). 역할 변경의 If-Match로 싣는다 */
  etag: string | null;
  actorRole: string;
  desk: AccountDesk;
  onClose(): void;
  /** 바로 바뀌지 않고 승인 업무로 넘어갔다 */
  onApprovalRequested(): void;
}

export function RoleDialog({ account, etag, actorRole, desk, onClose, onApprovalRequested }: RoleDialogProps) {
  const choices = roleChoicesFor(actorRole, account.role).filter((r) => r !== account.role);
  const [role, setRole] = useState<AccountRole | ''>(choices[0] ?? '');
  const [reason, setReason] = useState('');
  const { error, clearError, showError } = useWriteError(desk.notify);
  const busy = desk.isBusy;

  const submit = async () => {
    if (busy || role === '') return;
    const { client, notify } = desk;
    const { adminAccountId } = account;
    clearError();
    const out = await desk.run((actions) => actions.changeRole(account, role, reason, etag), { reauthTarget: `${accountName(account)}의 역할` });
    if (!out) return;
    if (out.kind === 'done') {
      client.setQueryData(accountDetailQuery(adminAccountId).queryKey, (old) => old && { ...old, detail: { ...old.detail, ...out.value } });
      onClose();
      void accountChanged(client, adminAccountId);
      void accountListChanged(client);
      notify('역할을 바꿨습니다. 그 계정의 모든 세션이 끝났습니다.');
      return;
    }
    if (out.kind === 'approval') {
      onClose();
      void accountChanged(client, adminAccountId);
      onApprovalRequested();
      notify(`승인 업무로 넘겼습니다${out.approvalId ? ` (${out.approvalId})` : ''}. 다른 commander가 승인하면 바뀝니다.`);
      return;
    }
    showError(resultMessage(out));
    if (out.kind === 'problem' && out.status === 412) void accountChanged(client, adminAccountId);
  };

  const twoPerson = account.role === 'commander' || role === 'commander';
  const blocked = choices.length === 0;

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="dialog col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="acc-role-h"
        aria-describedby="acc-role-d"
        style={{ gap: 12, maxWidth: 520 }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 className="dialog-title" id="acc-role-h">
          역할 바꾸기
        </h2>
        <p className="t-sm muted" id="acc-role-d">
          {accountName(account)} · {account.emailMasked || '이메일 없음'} · 지금 {roleLabel(account.role)}
        </p>
        {blocked ? (
          <p className="t-sm" role="alert">
            {actorRole === 'operator' ? 'operator는 파트너 계정의 역할만 바꿀 수 있습니다.' : '바꿀 수 있는 역할이 없습니다.'}
          </p>
        ) : (
          <>
            <label className="field">
              <span className="label">바꿀 역할 (필수)</span>
              <select className="input" value={role} onChange={(e) => setRole(e.currentTarget.value as AccountRole)} required>
                <option value="">고르세요</option>
                {choices.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
              <span className="hint">파트너 역할과 관제 역할 사이는 바꿀 수 없습니다. 자기 계정은 바꿀 수 없습니다.</span>
            </label>
            <label className="field">
              <span className="label">바꾸는 사유 (필수)</span>
              <textarea className="input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required />
              <span className="hint">권한 이력에 남고 3년 보관합니다. 1~500자로 적어 주세요.</span>
            </label>
            {twoPerson ? (
              <div className="banner banner-info">
                <i className="ic ic-clock" aria-hidden="true" />
                <div className="banner-body">
                  commander 역할의 부여·회수는 바로 바뀌지 않습니다. 요청을 승인 업무로 넘기고, 요청자가 아닌 다른 commander가 승인하면 바뀝니다.
                </div>
              </div>
            ) : null}
          </>
        )}
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            바꾸지 않고 닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy || blocked || role === '' || reason.trim() === ''}>
            {busy ? '처리 중…' : '역할 바꾸기'}
          </button>
        </div>
        <p className="t-xs muted">바꾸기 직전에 비밀번호·인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 바뀌면 그 계정의 모든 세션이 끝납니다.</p>
      </form>
    </Overlay>
  );
}
