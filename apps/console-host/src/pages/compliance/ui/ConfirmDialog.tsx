// SCR-032 되돌릴 수 없는 처리를 보내기 전에 한 번 더 묻는 창. 실패하면 까닭을 이 창 안에 보이고 적은 사유를 남긴다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { Confirmation } from '../model/confirmations';

export interface ConfirmDialogProps {
  confirmation: Confirmation;
  busy: boolean;
  problem: string | null;
  onClose(): void;
}

export function ConfirmDialog({ confirmation: { title, body, confirmLabel, isDanger = false, reasonLabel, send }, busy, problem, onClose }: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form
        className="dialog legal-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="comp-confirm-h"
        aria-describedby="comp-confirm-d"
        onSubmit={(e) => {
          e.preventDefault();
          void send(reason).then((isDone) => {
            if (isDone) onClose();
          });
        }}
      >
        <h2 className="dialog-title" id="comp-confirm-h">
          {title}
        </h2>
        <div className="col" id="comp-confirm-d" style={{ gap: 6 }}>
          {body.map((line) => (
            <p key={line} className="t-sm">
              {line}
            </p>
          ))}
        </div>
        {reasonLabel ? (
          <label className="field">
            <span className="label">{reasonLabel}</span>
            <textarea className="textarea legal-textarea" rows={3} autoFocus maxLength={2000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : null}
        <div className="legal-dialog-foot">
          {problem ? (
            <p className="error-msg" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={onClose}>
              닫기
            </button>
            <button className={`btn ${isDanger ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={busy}>
              {busy ? '처리하는 중…' : confirmLabel}
            </button>
          </div>
        </div>
      </form>
    </Overlay>
  );
}
