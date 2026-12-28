// SCR-073 되돌리기 어려운 동작(제출·활성)의 확인 창. 실패하면 창을 둔 채 까닭을 보인다.
import type { ReactNode } from 'react';
import { Overlay } from '@/shared/ui/Overlay';

export interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  busy: boolean;
  problem: string | null;
  onConfirm(): void;
  onClose(): void;
  children: ReactNode;
}

export function ConfirmDialog({ title, confirmLabel, busy, problem, onConfirm, onClose, children }: ConfirmDialogProps) {
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nt-confirm-h"
        aria-describedby="nt-confirm-d"
        style={{ maxWidth: 480 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onConfirm();
        }}
      >
        <h2 className="dialog-title" id="nt-confirm-h">
          {title}
        </h2>
        <div className="col t-sm" id="nt-confirm-d" style={{ gap: 8 }}>
          {children}
        </div>
        {problem ? (
          <p className="error-msg" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
