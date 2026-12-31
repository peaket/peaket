'use client';
// SCR-064 지정 대화상자(d5 §7.12 ⑤, authz-matrix §3.7). 개인정보 보호책임자가 정한 사람을 commander가 근거와 함께 기록하거나 거둔다.
// 고를 수 없는 지정은 숨기지 않고 까닭을 보인다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { resultMessage } from '../model/account-actions';
import { accountChanged, accountListChanged } from '../model/accounts-api';
import { accountName, DESIGNATION_KINDS, designationBlock, designationLabel, type AccountRow, type DesignationKind } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useWriteError } from '../model/use-write-error';

const WHAT: Record<DesignationKind, string> = {
  FRAUD_INVESTIGATOR: '부정 거래 조사 메뉴를 열고 사건·소명·조치 요청을 다룹니다.',
  ACCESS_REVIEWER: '관리 계정의 접속기록을 정기 점검합니다.',
  PSEUDONYM_HANDLER: '분석 저장소의 이름을 가린 기록을 다룹니다.',
};

export interface DesignationDialogProps {
  account: AccountRow;
  actorAccountId: string;
  desk: AccountDesk;
  onClose(): void;
}

export function DesignationDialog({ account, actorAccountId, desk, onClose }: DesignationDialogProps) {
  const [kind, setKind] = useState<DesignationKind | ''>('');
  const [basis, setBasis] = useState('');
  const { error, clearError, showError } = useWriteError(desk.notify);
  const busy = desk.isBusy;

  const submit = async (action: 'grant' | 'revoke', designation: DesignationKind) => {
    const { client, notify } = desk;
    const label = designationLabel(designation);
    const isGrant = action === 'grant';
    clearError();
    const out = await desk.run((actions) => (isGrant ? actions.grantDesignation(account, designation, basis) : actions.revokeDesignation(account, designation)), {
      reauthTarget: `${accountName(account)}의 ${label} 지정${isGrant ? '' : ' 거두기'}`,
    });
    if (!out) return;
    if (out.kind === 'done') {
      onClose();
      void accountChanged(client, account.adminAccountId);
      void accountListChanged(client);
      notify(isGrant ? `${label}으로 지정했습니다.` : `${label} 지정을 거두었습니다.`);
      return;
    }
    showError(resultMessage(out));
    if (out.kind === 'problem' && out.status === 409) void accountChanged(client, account.adminAccountId);
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="dialog col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="acc-des-h"
        aria-describedby="acc-des-d"
        style={{ gap: 12, maxWidth: 520 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && kind !== '' && basis.trim() !== '') void submit('grant', kind);
        }}
      >
        <h2 className="dialog-title" id="acc-des-h">
          지정 관리
        </h2>
        <p className="t-sm muted" id="acc-des-d">
          {accountName(account)} · {account.emailMasked || '이메일 없음'} · 개인정보 보호책임자가 정한 사람만 지정합니다.
        </p>
        <ul className="col" style={{ gap: 8, listStyle: 'none', margin: 0, padding: 0 }}>
          {DESIGNATION_KINDS.map((k) => {
            const has = account.designations.includes(k);
            const block = has ? null : designationBlock(account, actorAccountId, k);
            return (
              <li key={k} className="card-flat pad row between" style={{ gap: 10, alignItems: 'flex-start' }}>
                <label className="check-row t-sm" style={{ alignItems: 'flex-start' }}>
                  <input className="rd" type="radio" name="designation" checked={has || kind === k} disabled={busy || has || block !== null} onChange={() => setKind(k)} />
                  <span className="col" style={{ gap: 2 }}>
                    <strong className="fw-b">{designationLabel(k)}</strong>
                    <span className="t-xs muted">{block ?? WHAT[k]}</span>
                  </span>
                </label>
                {has ? (
                  <button className="btn btn-danger-outline btn-sm" type="button" disabled={busy} onClick={() => void submit('revoke', k)}>
                    지정 거두기
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {kind !== '' ? (
          <label className="field">
            <span className="label">지정 근거 (필수)</span>
            <input className="input" maxLength={200} value={basis} onChange={(e) => setBasis(e.target.value)} placeholder="예: 개인정보 보호책임자 지정 문서 2026-12" />
            <span className="hint">지정 문서 번호처럼 나중에 찾을 수 있는 근거를 1~200자로 적습니다. 권한 이력에 3년 남습니다.</span>
          </label>
        ) : null}
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy || kind === '' || basis.trim() === ''}>
            {busy ? '처리 중…' : '지정하기'}
          </button>
        </div>
        <p className="t-xs muted">지정과 거두기 직전에 비밀번호·인증 앱 코드·패스키로 다시 확인합니다. 지정받은 사람은 다시 로그인하거나 화면을 새로 열면 메뉴가 바뀝니다.</p>
      </form>
    </Overlay>
  );
}
